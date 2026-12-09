import { apiFetch } from './apiClient';
import { recordEmailLogInSupabase } from './supabaseDb';
import type { EmailLog } from './types';

export async function dispatchAndLogEmail(params: {
  userId: string;
  orderId?: string | null;
  to: string;
  subject: string;
  text: string;
  eventType: EmailLog['eventType'];
}): Promise<{
  status: 'sent' | 'failed' | 'logged_only';
  provider: 'smtp' | 'resend' | 'log';
  detail: string | null;
}> {
  let status: 'sent' | 'failed' | 'logged_only' = 'failed';
  let provider: 'smtp' | 'resend' | 'log' = 'log';
  let detail: string | null = null;

  try {
    const res = await apiFetch('/api/emails/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      skipAuthRedirect: true,
      body: JSON.stringify({
        to: params.to,
        subject: params.subject,
        text: params.text,
        eventType: params.eventType,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      status = data.status || 'logged_only';
      provider = data.provider || 'log';
      detail = data.detail || null;
    } else {
      const errData = await res.json().catch(() => ({}));
      status = 'failed';
      provider = 'log';
      detail = errData.error || `HTTP ${res.status}`;
    }
  } catch (err) {
    status = 'failed';
    provider = 'log';
    detail = err instanceof Error ? err.message : 'Network error dispatching email';
  }

  try {
    await recordEmailLogInSupabase({
      userId: params.userId,
      orderId: params.orderId ?? null,
      recipient: params.to,
      subject: params.subject,
      eventType: params.eventType,
      status,
      provider,
      detail,
    });
  } catch (logErr) {
    console.warn('Could not persist email log to Supabase:', logErr);
  }

  return { status, provider, detail };
}
