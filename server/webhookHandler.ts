import crypto from 'crypto';

export interface ParsedWebhookStatus {
  eventId: string;
  whatsappMessageId: string;
  recipientWhatsappNumber: string;
  status: 'sent' | 'delivered' | 'read' | 'failed' | 'unknown';
  timestampIso: string;
  errorCode?: string;
  errorMessage?: string;
  rawSummary: string;
}

/**
 * Verifies Meta X-Hub-Signature-256 header against raw request body using WHATSAPP_APP_SECRET.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const providedHex = signatureHeader.slice('sha256='.length).trim();
  const expectedHex = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');

  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Handles Meta Webhook GET subscription verification handshake.
 */
export function verifyWebhookChallenge(
  mode: string | undefined,
  verifyToken: string | undefined,
  challenge: string | undefined,
  expectedVerifyToken: string
): { valid: boolean; challenge?: string } {
  if (!expectedVerifyToken) {
    return { valid: false };
  }
  if (mode === 'subscribe' && verifyToken === expectedVerifyToken && challenge) {
    return { valid: true, challenge };
  }
  return { valid: false };
}

/**
 * Parses Meta WhatsApp Business Platform webhook payload into normalized status updates.
 * Never fabricates delivered or read status — unknown statuses remain 'unknown'.
 */
export function extractWebhookStatusEvents(payload: unknown): ParsedWebhookStatus[] {
  const results: ParsedWebhookStatus[] = [];
  if (!payload || typeof payload !== 'object') return results;

  const root = payload as { entry?: Array<{ changes?: Array<{ value?: Record<string, unknown> }> }> };
  const entries = Array.isArray(root.entry) ? root.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change.value;
      if (!value || !Array.isArray(value.statuses)) continue;

      for (const rawStatus of value.statuses as Record<string, unknown>[]) {
        const messageId = rawStatus.id ? String(rawStatus.id) : '';
        if (!messageId) continue;

        const rawState = String(rawStatus.status || '').toLowerCase();
        const status: ParsedWebhookStatus['status'] =
          rawState === 'sent'
            ? 'sent'
            : rawState === 'delivered'
              ? 'delivered'
              : rawState === 'read'
                ? 'read'
                : rawState === 'failed'
                  ? 'failed'
                  : 'unknown';

        const recipientId = rawStatus.recipient_id ? String(rawStatus.recipient_id) : '';
        const tsNum = Number(rawStatus.timestamp);
        const timestampIso = Number.isFinite(tsNum) && tsNum > 0
          ? new Date(tsNum * 1000).toISOString()
          : new Date().toISOString();

        const errors = Array.isArray(rawStatus.errors)
          ? (rawStatus.errors as Record<string, unknown>[])
          : [];
        const firstErr = errors[0];
        const errorCode = firstErr?.code !== undefined ? String(firstErr.code) : undefined;
        const errorMessage = firstErr?.title
          ? String(firstErr.title)
          : firstErr?.message
            ? String(firstErr.message)
            : undefined;

        const eventId = `${messageId}_${status}_${rawStatus.timestamp || '0'}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);

        results.push({
          eventId,
          whatsappMessageId: messageId,
          recipientWhatsappNumber: recipientId,
          status,
          timestampIso,
          errorCode,
          errorMessage,
          rawSummary: JSON.stringify(rawStatus).slice(0, 900),
        });
      }
    }
  }

  return results;
}
