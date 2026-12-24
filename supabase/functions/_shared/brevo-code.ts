import { z } from "./deps.ts";
import { ApiError } from "./errors.ts";

type VerificationMessage = { email: string; code: string };
export type SendCode = (message: VerificationMessage) => Promise<void>;

const accepted = z.object({ messageId: z.string().trim().min(1) });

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
) {
  const key = Deno.env.get("BREVO_API_KEY")?.trim();
  const sender = Deno.env.get("BREVO_SENDER_EMAIL")?.trim();
  const name = Deno.env.get("BREVO_SENDER_NAME")?.trim() || "Mozzi";
  if (!key || !z.email().safeParse(sender).success || /[\r\n]/.test(name)) throw unavailable();

  const intro = "Usá este código para ingresar a Mis pedidos en Mozzi.";
  const warning =
    "Vence en 10 minutos. No lo compartas con nadie. Si no lo pediste, ignorá este correo.";
  try {
    const response = await send("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "api-key": key, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        sender: { email: sender, name },
        to: [{ email }],
        subject: "Tu código de acceso a Mozzi",
        textContent: `${intro}\n\n${code}\n\n${warning}`,
        htmlContent:
          `<!doctype html><html lang="es"><body style="font:16px/1.5 Arial,sans-serif;color:#252820"><p>${intro}</p><p style="font-size:32px;font-weight:bold;letter-spacing:4px">${code}</p><p>${warning}</p></body></html>`,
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
