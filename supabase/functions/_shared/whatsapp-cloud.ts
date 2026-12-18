// WhatsApp Business Cloud API template sender. Fails closed: without a token,
// phone number id and an approved template name for the touchpoint, nothing is
// sent and the caller records the reason. Only send to customers who opted in.

export type WhatsAppSendResult =
  | { status: 'disabled'; reason: string }
  | { status: 'sent'; messageId: string | null }
  | { status: 'failed'; error: string };

export interface WhatsAppTemplateMessage {
  to: string;
  template: string;
  language?: string;
  bodyParams?: string[];
  /** Dynamic suffix for a template URL button, if the template has one. */
  buttonUrlSuffix?: string | null;
}

const GRAPH_VERSION = 'v21.0';

/** Normalises a South African mobile number to E.164 digits without '+'. */
export function toWhatsAppNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (/^0[6-8]\d{8}$/.test(digits)) return `27${digits.slice(1)}`;
  if (/^27[6-8]\d{8}$/.test(digits)) return digits;
  return null;
}

/** Env var holding the approved template name for a touchpoint, e.g. WHATSAPP_TEMPLATE_SUPPLY_CHECK. */
export const templateEnvName = (touchpoint: string) => `WHATSAPP_TEMPLATE_${touchpoint.toUpperCase()}`;

export function whatsAppConfig(env: Record<string, string | undefined>, touchpoint: string):
  | { ok: true; token: string; phoneNumberId: string; template: string; language: string }
  | { ok: false; reason: string } {
  const token = env.WHATSAPP_CLOUD_TOKEN;
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
  const template = env[templateEnvName(touchpoint)];
  if (!token || !phoneNumberId) return { ok: false, reason: 'whatsapp_not_configured' };
  if (!template) return { ok: false, reason: 'whatsapp_template_not_configured' };
  return { ok: true, token, phoneNumberId, template, language: env.WHATSAPP_TEMPLATE_LANGUAGE || 'en' };
}

export async function sendWhatsAppTemplate(
  message: WhatsAppTemplateMessage,
  config: { token: string; phoneNumberId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<WhatsAppSendResult> {
  const to = toWhatsAppNumber(message.to);
  if (!to) return { status: 'disabled', reason: 'invalid_phone' };
  const components: unknown[] = [];
  if (message.bodyParams?.length) {
    components.push({ type: 'body', parameters: message.bodyParams.map((text) => ({ type: 'text', text: text.slice(0, 1000) })) });
  }
  if (message.buttonUrlSuffix) {
    components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: message.buttonUrlSuffix }] });
  }
  try {
    const response = await fetchImpl(`https://graph.facebook.com/${GRAPH_VERSION}/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: { name: message.template, language: { code: message.language ?? 'en' }, ...(components.length ? { components } : {}) },
      }),
    });
    const body = await response.json().catch(() => ({})) as { messages?: { id?: string }[]; error?: { message?: string } };
    if (!response.ok) return { status: 'failed', error: (body.error?.message ?? `HTTP ${response.status}`).slice(0, 300) };
    return { status: 'sent', messageId: body.messages?.[0]?.id ?? null };
  } catch (error) {
    return { status: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
  }
}
