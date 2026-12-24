// Import only the SMTP transport and MIME composer. Neither the other
// functions' dependency graph nor this module needs the test account API.
// deno-lint-ignore no-import-prefix -- Exact package and integrity pinned in deno.lock.
import Mail, { type SendMailOptions } from "npm:nodemailer@11.1.0/lib/mailer";
// deno-lint-ignore no-import-prefix -- Same audited package as the composer above.
import SMTPTransport, { type SMTPTransportOptions } from "npm:nodemailer@11.1.0/lib/smtp-transport";

export type SmtpDelivery = (
  options: SMTPTransportOptions,
  message: SendMailOptions,
) => Promise<{ accepted?: string[]; rejected?: string[] }>;

export const deliverSmtp: SmtpDelivery = async (options, message) => {
  const client = new Mail(new SMTPTransport(options), options);
  try {
    const { accepted, rejected } = await client.sendMail(message);
    return { accepted, rejected };
  } finally {
    client.close();
  }
};
