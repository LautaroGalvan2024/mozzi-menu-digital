import { z } from "./deps.ts";
import { ApiError } from "./errors.ts";
import { deliverSmtp, type SmtpDelivery } from "./brevo-smtp.ts";

type VerificationMessage = { email: string; code: string };
export type SendCode = (message: VerificationMessage) => Promise<void>;

const accepted = z.object({ messageId: z.string().trim().min(1) });
const smtpHost = "smtp-relay.brevo.com";

function unavailable() {
  return new ApiError(
    503,
    "STORE_VERIFICATION_UNAVAILABLE",
    "No pudimos enviar el código. Volvé a intentar en unos minutos.",
  );
}

export async function sendStoreCode(
  { email, code }: VerificationMessage,
  send: typeof fetch = fetch,
  smtp: SmtpDelivery = deliverSmtp,
) {
  const subject = "Tu código de acceso a Mozzi";
  const intro = "Usá este código para ingresar a Mis pedidos en Mozzi.";
  const warning =
    "Vence en 10 minutos. No lo compartas con nadie. Si no lo pediste, ignorá este correo.";
  const textContent = `${intro}\n\n${code}\n\n${warning}`;
  const htmlContent =
    `<!doctype html><html lang="es"><body style="font:16px/1.5 Arial,sans-serif;color:#252820"><p>${intro}</p><p style="font-size:32px;font-weight:bold;letter-spacing:4px">${code}</p><p>${warning}</p></body></html>`;
  try {
    const sender = z.email().parse(Deno.env.get("BREVO_SENDER_EMAIL")?.trim());
    const name = Deno.env.get("BREVO_SENDER_NAME")?.trim() || "Mozzi";
    if (/[\r\n]/.test(name) || !z.email().safeParse(email).success || !/^\d{6}$/.test(code)) {
      throw unavailable();
    }
    const user = Deno.env.get("BREVO_SMTP_USER");
    const pass = Deno.env.get("BREVO_SMTP_PASS");
    // Selecting either SMTP variable opts into SMTP only. A partial setting,
    // rejection or ambiguous timeout must never trigger a second delivery.
    if (user !== undefined || pass !== undefined) {
      if (!user?.trim() || !pass?.trim() || /[\r\n]/.test(user + pass)) throw unavailable();
      const result = await smtp({
        host: smtpHost,
        port: 465,
        secure: true,
        requireTLS: true,
        tls: { servername: smtpHost, minVersion: "TLSv1.2", rejectUnauthorized: true },
        auth: { user: user.trim(), pass },
        forceAuth: true,
        logger: false,
        debug: false,
        transactionLog: false,
        disableFileAccess: true,
        disableUrlAccess: true,
        dnsTimeout: 4000,
        connectionTimeout: 6000,
        greetingTimeout: 5000,
        socketTimeout: 8000,
      }, {
        from: { address: sender, name },
        to: [{ address: email, name: "" }],
        subject,
        text: textContent,
        html: htmlContent,
      });
      if (
        result.accepted?.length !== 1 ||
        result.accepted[0]?.toLowerCase() !== email.toLowerCase() ||
        result.rejected?.length
      ) throw unavailable();
      return;
    }
    const key = Deno.env.get("BREVO_API_KEY")?.trim();
    if (!key) throw unavailable();
    const response = await send("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "api-key": key, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        sender: { email: sender, name },
        to: [{ email }],
        subject,
        textContent,
        htmlContent,
      }),
    });
    if (response.status !== 201) {
      await response.body?.cancel();
      throw unavailable();
    }
    accepted.parse(await response.json());
  } catch {
    // Brevo can include addresses and request data in errors. Never log or return them.
    throw unavailable();
  }
}
