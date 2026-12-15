export interface WhatsAppSendPayload {
  phoneNumberId: string;
  recipientWhatsappNumber: string; // 91XXXXXXXXXX
  templateName: string;
  templateLanguage: string;
  bodyVariables?: string[];
  headerMediaUrl?: string;
  headerType?: 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'CAROUSEL';
  carouselMediaUrls?: string[];
}

export interface WhatsAppSendResult {
  ok: boolean;
  messageId?: string;
  status: 'sent_accepted' | 'failed';
  errorCode?: string;
  errorMessage?: string;
  errorCategory: 'none' | 'account_error' | 'recipient_failure' | 'configuration_missing';
  shouldPauseCampaign: boolean;
  rawSummary: string;
  isMock: boolean;
}

export interface WhatsAppHealthResult {
  configured: boolean;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasWebhookVerifyToken: boolean;
  graphVersion: string;
  senderCheck?: {
    ok: boolean;
    verifiedName?: string;
    displayPhoneNumber?: string;
    qualityRating?: string;
    messagingLimitTier?: string;
    error?: string;
  };
}

export type WhatsAppTransport = (
  url: string,
  init: RequestInit
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const ACCOUNT_LEVEL_ERROR_CODES = new Set([
  '190', // Invalid / expired OAuth token
  '10', // Application does not have permission
  '200', // Permissions error
  '368', // Temporarily blocked for policies
  '80007', // Rate limit issues
  '130429', // Throughput / rate limit hit
  '131042', // Business eligibility payment issue
  '131048', // Spam rate limit hit
  '131056', // Pair rate limit hit
  '132000', // Template param count mismatch
  '132001', // Template does not exist
  '132005', // Template hydrated text too long
  '132007', // Template format policy violated
  '132012', // Template parameter format mismatch
  '132015', // Template paused
  '132016', // Template disabled
  '133010', // Account not registered
]);

export function classifyMetaError(
  httpStatus: number,
  errorCode?: string | number
): { errorCategory: 'account_error' | 'recipient_failure'; shouldPauseCampaign: boolean } {
  const codeStr = errorCode !== undefined ? String(errorCode) : '';
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429 || ACCOUNT_LEVEL_ERROR_CODES.has(codeStr)) {
    return { errorCategory: 'account_error', shouldPauseCampaign: true };
  }
  return { errorCategory: 'recipient_failure', shouldPauseCampaign: false };
}

export function buildTemplateRequestBody(payload: WhatsAppSendPayload): Record<string, unknown> {
  const components: Record<string, unknown>[] = [];

  if (payload.headerType === 'IMAGE' && payload.headerMediaUrl) {
    components.push({
      type: 'header',
      parameters: [
        {
          type: 'image',
          image: { link: payload.headerMediaUrl },
        },
      ],
    });
  } else if (payload.headerType === 'DOCUMENT' && payload.headerMediaUrl) {
    components.push({
      type: 'header',
      parameters: [
        {
          type: 'document',
          document: { link: payload.headerMediaUrl },
        },
      ],
    });
  }

  if (payload.bodyVariables && payload.bodyVariables.length > 0) {
    components.push({
      type: 'body',
      parameters: payload.bodyVariables.map((val) => ({
        type: 'text',
        text: val,
      })),
    });
  }

  if (payload.headerType === 'CAROUSEL' && payload.carouselMediaUrls && payload.carouselMediaUrls.length > 0) {
    components.push({
      type: 'carousel',
      cards: payload.carouselMediaUrls.slice(0, 3).map((url, idx) => ({
        card_index: idx,
        components: [
          {
            type: 'header',
            parameters: [{ type: 'image', image: { link: url } }],
          },
        ],
      })),
    });
  }

  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: payload.recipientWhatsappNumber,
    type: 'template',
    template: {
      name: payload.templateName,
      language: { code: payload.templateLanguage || 'en' },
      ...(components.length > 0 ? { components } : {}),
    },
  };
}

export async function checkWhatsAppHealth(
  phoneNumberId?: string,
  transport: WhatsAppTransport = fetch
): Promise<WhatsAppHealthResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || '';
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || '';
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION?.trim() || 'v21.0';

  const base: WhatsAppHealthResult = {
    configured: Boolean(token && phoneNumberId),
    hasAccessToken: Boolean(token),
    hasAppSecret: Boolean(appSecret),
    hasWebhookVerifyToken: Boolean(verifyToken),
    graphVersion,
  };

  if (!token || !phoneNumberId) {
    return base;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const url = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}?fields=verified_name,display_phone_number,quality_rating,messaging_limit_tier`;
    const res = await transport(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = (data.error || {}) as Record<string, unknown>;
      return {
        ...base,
        senderCheck: {
          ok: false,
          error: String(errObj.message || `Meta API HTTP ${res.status}`),
        },
      };
    }

    return {
      ...base,
      senderCheck: {
        ok: true,
        verifiedName: data.verified_name ? String(data.verified_name) : undefined,
        displayPhoneNumber: data.display_phone_number ? String(data.display_phone_number) : undefined,
        qualityRating: data.quality_rating ? String(data.quality_rating) : undefined,
        messagingLimitTier: data.messaging_limit_tier ? String(data.messaging_limit_tier) : undefined,
      },
    };
  } catch (err) {
    return {
      ...base,
      senderCheck: {
        ok: false,
        error: err instanceof Error ? err.message : 'Network error reaching Meta Graph API',
      },
    };
  }
}

export async function fetchMetaTemplates(
  wabaId: string,
  transport: WhatsAppTransport = fetch
): Promise<{ ok: boolean; templates?: unknown[]; error?: string }> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION?.trim() || 'v21.0';
  if (!token) {
    return { ok: false, error: 'WHATSAPP_ACCESS_TOKEN server secret is not configured.' };
  }
  if (!wabaId) {
    return { ok: false, error: 'WhatsApp Business Account ID (WABA ID) is required.' };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const url = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/message_templates?limit=50`;
    const res = await transport(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = (data.error || {}) as Record<string, unknown>;
      return { ok: false, error: String(errObj.message || `Meta API HTTP ${res.status}`) };
    }
    return { ok: true, templates: Array.isArray(data.data) ? data.data : [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to fetch Meta templates' };
  }
}

export async function sendWhatsAppTemplateMessage(
  payload: WhatsAppSendPayload,
  options?: { transport?: WhatsAppTransport; accessTokenOverride?: string }
): Promise<WhatsAppSendResult> {
  const token = options?.accessTokenOverride ?? (process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '');
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION?.trim() || 'v21.0';
  const transport = options?.transport ?? fetch;

  if (!token) {
    return {
      ok: false,
      status: 'failed',
      errorCode: 'CONFIG_MISSING_TOKEN',
      errorMessage: 'Server secret WHATSAPP_ACCESS_TOKEN is not configured. Add it in Secrets to send real WhatsApp messages.',
      errorCategory: 'configuration_missing',
      shouldPauseCampaign: true,
      rawSummary: 'Missing WHATSAPP_ACCESS_TOKEN server secret',
      isMock: false,
    };
  }

  if (!payload.phoneNumberId) {
    return {
      ok: false,
      status: 'failed',
      errorCode: 'CONFIG_MISSING_SENDER',
      errorMessage: 'No active WhatsApp Business Phone Number ID selected.',
      errorCategory: 'configuration_missing',
      shouldPauseCampaign: true,
      rawSummary: 'Missing phoneNumberId',
      isMock: false,
    };
  }

  if (!/^91[6-9]\d{9}$/.test(payload.recipientWhatsappNumber)) {
    return {
      ok: false,
      status: 'failed',
      errorCode: 'INVALID_RECIPIENT_FORMAT',
      errorMessage: 'Recipient does not match canonical 91XXXXXXXXXX Indian mobile format.',
      errorCategory: 'recipient_failure',
      shouldPauseCampaign: false,
      rawSummary: `Rejected invalid format ${payload.recipientWhatsappNumber}`,
      isMock: false,
    };
  }

  const requestBody = buildTemplateRequestBody(payload);
  const url = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(payload.phoneNumberId)}/messages`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const res = await transport(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = (data.error || {}) as Record<string, unknown>;
      const code = errObj.code !== undefined ? String(errObj.code) : String(res.status);
      const message = String(errObj.message || `Meta Graph API error HTTP ${res.status}`);
      const classification = classifyMetaError(res.status, code);
      return {
        ok: false,
        status: 'failed',
        errorCode: code,
        errorMessage: message,
        errorCategory: classification.errorCategory,
        shouldPauseCampaign: classification.shouldPauseCampaign,
        rawSummary: JSON.stringify(errObj).slice(0, 900),
        isMock: false,
      };
    }

    const messages = Array.isArray(data.messages) ? (data.messages as Record<string, unknown>[]) : [];
    const messageId = messages[0]?.id ? String(messages[0].id) : undefined;

    return {
      ok: true,
      messageId,
      status: 'sent_accepted',
      errorCategory: 'none',
      shouldPauseCampaign: false,
      rawSummary: JSON.stringify(data).slice(0, 900),
      isMock: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Request error calling Meta Cloud API';
    return {
      ok: false,
      status: 'failed',
      errorCode: 'NETWORK_TIMEOUT',
      errorMessage: msg,
      errorCategory: 'recipient_failure',
      shouldPauseCampaign: false,
      rawSummary: msg,
      isMock: false,
    };
  }
}
