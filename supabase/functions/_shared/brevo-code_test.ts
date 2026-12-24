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

async function configured(check: () => Promise<void>) {
  const prior = new Map(Object.keys(credentials).map((name) => [name, Deno.env.get(name)]));
  try {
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
  return [message.email, message.code, credentials.BREVO_API_KEY].every((value) =>
    !details.includes(value)
  );
}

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
