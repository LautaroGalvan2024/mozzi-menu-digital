import { sendStoreCode } from "./brevo-code.ts";
import { ApiError } from "./errors.ts";
import { assert, assertEquals, assertRejects } from "./test-assert.ts";

const message = { email: "recipient@example.com", code: "012345" };
const sender = "sender@example.com";
const credentials = {
  BREVO_API_KEY: "synthetic-test-key",
  BREVO_SENDER_EMAIL: sender,
  BREVO_SENDER_NAME: "Tienda de prueba",
};
const smtp = {
  BREVO_SMTP_USER: "synthetic-smtp-user@example.test",
  BREVO_SMTP_PASS: "synthetic-smtp-password",
};

async function configured(check: () => Promise<void>) {
  const prior = new Map(
    Object.keys({ ...credentials, ...smtp }).map((name) => [name, Deno.env.get(name)]),
  );
  try {
    for (const name of Object.keys(smtp)) Deno.env.delete(name);
    for (const [name, value] of Object.entries(credentials)) Deno.env.set(name, value);
    await check();
  } finally {
    for (const [name, value] of prior) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

Deno.test("Brevo delivery sends one transactional message and keeps the code out of the subject", () =>
  configured(async () => {
    for (const name of [credentials.BREVO_SENDER_NAME, "Mozzi"]) {
      if (name === "Mozzi") Deno.env.delete("BREVO_SENDER_NAME");
      let requests = 0;
      await sendStoreCode(message, (url, init) => {
        requests++;
        assertEquals(url, "https://api.brevo.com/v3/smtp/email");
        assertEquals(init?.method, "POST");
        assertEquals(init?.redirect, "error");
        assert(init?.signal instanceof AbortSignal);
        const headers = new Headers(init.headers);
        assertEquals(headers.get("api-key"), credentials.BREVO_API_KEY);
        assertEquals(headers.get("content-type"), "application/json");
        const body = JSON.parse(String(init.body));
        assertEquals(body.sender, { email: sender, name });
        assertEquals(body.to, [{ email: message.email }]);
        assert(!body.subject.includes(message.code));
        assert(!body.subject.includes(message.email));
        assert(!JSON.stringify(body).includes(credentials.BREVO_API_KEY));
        for (const content of [body.textContent, body.htmlContent]) {
          assert(content.includes(message.code) && content.includes("10 minutos"));
        }
        return Promise.resolve(Response.json({ messageId: "<test@example.com>" }, { status: 201 }));
      });
      assertEquals(requests, 1);
    }
  }));

function redacted(error: unknown) {
  if (
    !(error instanceof ApiError && error.status === 503 &&
      error.code === "STORE_VERIFICATION_UNAVAILABLE")
  ) return false;
  const details = String(error) + JSON.stringify(error);
  return [message.email, message.code, ...Object.values(credentials), ...Object.values(smtp)].every(
    (value) => !details.includes(value),
  );
}

Deno.test("SMTP uses implicit TLS on the fixed relay and accepts only the requested recipient", () =>
  configured(async () => {
    for (const [name, value] of Object.entries(smtp)) Deno.env.set(name, value);
    let messages = 0;
    let rest = 0;
    for (const withKey of [true, false]) {
      if (!withKey) Deno.env.delete("BREVO_API_KEY");
      await sendStoreCode(message, () => {
        rest++;
        throw new Error("Unexpected REST call");
      }, (options, content) => {
        messages++;
        assertEquals(options.host, "smtp-relay.brevo.com");
        assertEquals(options.port, 465);
        assert(options.secure && options.requireTLS && options.forceAuth);
        assert(options.tls?.rejectUnauthorized === true);
        assertEquals(options.tls?.servername, options.host);
        assertEquals(options.tls?.minVersion, "TLSv1.2");
        assertEquals(options.auth, { user: smtp.BREVO_SMTP_USER, pass: smtp.BREVO_SMTP_PASS });
        assert(!options.logger && !options.debug && !options.transactionLog);
        assert(options.disableFileAccess && options.disableUrlAccess);
        assertEquals(content.from, { address: sender, name: credentials.BREVO_SENDER_NAME });
        assertEquals(content.to, [{ address: message.email, name: "" }]);
        assert(!content.cc && !content.bcc && !content.headers);
        assert(!content.subject?.includes(message.code));
        assert(!JSON.stringify(content).includes(smtp.BREVO_SMTP_PASS));
        for (const body of [content.text, content.html]) {
          assert(
            typeof body === "string" && body.includes(message.code) && body.includes("10 minutos"),
          );
        }
        return Promise.resolve({ accepted: [message.email], rejected: [] });
      });
    }
    assertEquals(messages, 2);
    assertEquals(rest, 0);
  }));

Deno.test("partial SMTP configuration, unsafe headers and malformed verification data block both transports", () =>
  configured(async () => {
    let requests = 0;
    const blocked = () => {
      requests++;
      throw Error("Unexpected transport");
    };
    const rejected = () => assertRejects(() => sendStoreCode(message, blocked, blocked), redacted);
    Deno.env.set("BREVO_SMTP_PASS", smtp.BREVO_SMTP_PASS);
    await rejected();
    Deno.env.delete("BREVO_SMTP_PASS");
    Deno.env.set("BREVO_SMTP_USER", smtp.BREVO_SMTP_USER);
    await rejected();
    Deno.env.set("BREVO_SMTP_PASS", "   ");
    await rejected();
    Deno.env.set("BREVO_SMTP_PASS", smtp.BREVO_SMTP_PASS);
    for (
      const unsafe of [{ ...message, email: message.email + "\r\nBcc: private@example.test" }, {
        ...message,
        code: "<html>",
      }]
    ) {
      await assertRejects(() => sendStoreCode(unsafe, blocked, blocked), redacted);
    }
    Deno.env.set("BREVO_SENDER_NAME", "Sender\r\nX-Mailin-custom: private");
    await rejected();
    assertEquals(requests, 0);
  }));

Deno.test("SMTP errors and ambiguous deliveries remain private and never trigger REST retries", () =>
  configured(async () => {
    for (const [name, value] of Object.entries(smtp)) Deno.env.set(name, value);
    let rest = 0;
    let attempts = 0;
    const fallback = () => {
      rest++;
      throw Error("Unexpected fallback");
    };
    const sensitive = JSON.stringify({ ...message, ...smtp, ...credentials });
    for (
      const reply of [
        null,
        {},
        { accepted: [] },
        { accepted: ["other@example.test"] },
        { accepted: [message.email, "other@example.test"] },
        { accepted: [message.email], rejected: [message.email] },
      ]
    ) {
      await assertRejects(() =>
        sendStoreCode(message, fallback, () => {
          attempts++;
          return reply ? Promise.resolve(reply) : Promise.reject(new Error(sensitive));
        }), redacted);
    }
    assertEquals(attempts, 6);
    assertEquals(rest, 0);
  }));

Deno.test("no requests with missing or malformed Brevo configuration", () =>
  configured(async () => {
    let requests = 0;
    const send = () => {
      requests++;
      return Promise.resolve(new Response());
    };
    for (const name of ["BREVO_API_KEY", "BREVO_SENDER_EMAIL"] as const) {
      Deno.env.delete(name);
      await assertRejects(() => sendStoreCode(message, send), redacted);
      Deno.env.set(name, credentials[name]);
    }
    Deno.env.set("BREVO_SENDER_EMAIL", "invalid");
    await assertRejects(() => sendStoreCode(message, send), redacted);
    assertEquals(requests, 0);
  }));

Deno.test("Brevo fails closed without exposing provider errors, addresses, credentials or codes", () =>
  configured(async () => {
    const sensitive = JSON.stringify({ ...message, ...credentials });
    for (const status of [200, 400, 401, 429, 502]) {
      await assertRejects(
        () => sendStoreCode(message, () => Promise.resolve(new Response(sensitive, { status }))),
        redacted,
      );
    }
    for (const data of ["malformed", "{}", '{"messageId":" "}']) {
      await assertRejects(
        () => sendStoreCode(message, () => Promise.resolve(new Response(data, { status: 201 }))),
        redacted,
      );
    }
    await assertRejects(
      () => sendStoreCode(message, () => Promise.reject(new Error(sensitive))),
      redacted,
    );
  }));
