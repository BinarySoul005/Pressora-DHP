import nodemailer from 'nodemailer';

export interface EmailDispatchResult {
  status: 'sent' | 'logged_only' | 'failed';
  provider: 'smtp' | 'resend' | 'log';
  detail: string | null;
}

export function normalizeSmtpPass(host: string, pass: string): string {
  const trimmed = String(pass || '').trim();
  if (host.trim().toLowerCase().includes('gmail.com')) {
    return trimmed.replace(/\s+/g, '');
  }
  return trimmed;
}

export function getEmailConfig(): {
  provider: 'smtp' | 'resend' | 'log';
  configured: boolean;
  fromAddress: string;
} {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const fromAddress =
    process.env.MAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    smtpUser ||
    'Pressora Print Studio <noreply@pressora.in>';

  if (resendKey) {
    return { provider: 'resend', configured: true, fromAddress };
  }
  if (smtpHost && smtpUser && smtpPass) {
    return { provider: 'smtp', configured: true, fromAddress };
  }
  return { provider: 'log', configured: false, fromAddress };
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  text: string;
}): Promise<EmailDispatchResult> {
  const cfg = getEmailConfig();

  if (cfg.provider === 'resend') {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.fromAddress,
          to: [params.to],
          subject: params.subject,
          text: params.text,
        }),
      });
      const body = (await res.json()) as { id?: string; message?: string };
      if (!res.ok) {
        return {
          status: 'failed',
          provider: 'resend',
          detail: body.message || `Resend HTTP ${res.status}`,
        };
      }
      return {
        status: 'sent',
        provider: 'resend',
        detail: body.id ? `Message ID: ${body.id}` : 'Delivered via Resend',
      };
    } catch (err) {
      return {
        status: 'failed',
        provider: 'resend',
        detail: err instanceof Error ? err.message : 'Resend delivery failed',
      };
    }
  }

  if (cfg.provider === 'smtp') {
    try {
      const host = process.env.SMTP_HOST!.trim();
      const port = Number(process.env.SMTP_PORT || 587);
      const secure = port === 465 || process.env.SMTP_SECURE === 'true';
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
        auth: {
          user: process.env.SMTP_USER!.trim(),
          pass: normalizeSmtpPass(host, process.env.SMTP_PASS!),
        },
      });
      const info = await transporter.sendMail({
        from: cfg.fromAddress,
        to: params.to,
        subject: params.subject,
        text: params.text,
      });
      return {
        status: 'sent',
        provider: 'smtp',
        detail: info.messageId ? `Message ID: ${info.messageId}` : 'Delivered via SMTP',
      };
    } catch (err) {
      return {
        status: 'failed',
        provider: 'smtp',
        detail: err instanceof Error ? err.message : 'SMTP delivery failed',
      };
    }
  }

  return {
    status: 'logged_only',
    provider: 'log',
    detail: 'Recorded in workshop log (configure SMTP_* or RESEND_API_KEY for live inbox delivery).',
  };
}
