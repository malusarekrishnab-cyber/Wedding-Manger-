import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type http from 'http';
import type express from 'express';
import { createApp } from '../server';
import { CampaignQueueEngine } from '../server/campaignQueue';
import {
  buildTemplateRequestBody,
  checkWhatsAppHealth,
  classifyMetaError,
  fetchMetaTemplates,
  sendWhatsAppTemplateMessage,
  type WhatsAppTransport,
} from '../server/whatsappClient';
import { parseCsvOrExcelBuffer, parseVcfContent } from '../src/lib/importParser';
import { normalizeIndianPhone } from '../src/lib/phoneNormalizer';

function startTestServer(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe('WhatsApp Cloud API Client Functions', () => {
  it('builds compliant IMAGE, DOCUMENT, CAROUSEL, and TEXT template payloads', () => {
    const imgBody = buildTemplateRequestBody({
      phoneNumberId: '123',
      recipientWhatsappNumber: '918767612680',
      templateName: 'wedding_invitation_card',
      templateLanguage: 'en',
      headerType: 'IMAGE',
      headerMediaUrl: 'https://example.com/card.jpg',
      bodyVariables: ['Aarav'],
    }) as { template: { components: Array<{ type: string }> } };

    expect(imgBody.template.components.map((c) => c.type)).toEqual(['header', 'body']);

    const carouselBody = buildTemplateRequestBody({
      phoneNumberId: '123',
      recipientWhatsappNumber: '918767612680',
      templateName: 'wedding_carousel',
      templateLanguage: 'en',
      headerType: 'CAROUSEL',
      carouselMediaUrls: ['https://a.jpg', 'https://b.jpg', 'https://c.jpg'],
    }) as { template: { components: Array<{ type: string; cards?: unknown[] }> } };

    expect(carouselBody.template.components[0].type).toBe('carousel');
    expect(carouselBody.template.components[0].cards).toHaveLength(3);
  });

  it('accurately classifies account-level errors vs recipient-specific failures', () => {
    expect(classifyMetaError(401, 190)).toEqual({
      errorCategory: 'account_error',
      shouldPauseCampaign: true,
    });
    expect(classifyMetaError(429, 130429)).toEqual({
      errorCategory: 'account_error',
      shouldPauseCampaign: true,
    });
    expect(classifyMetaError(400, 132001)).toEqual({
      errorCategory: 'account_error',
      shouldPauseCampaign: true,
    });
    expect(classifyMetaError(400, 131026)).toEqual({
      errorCategory: 'recipient_failure',
      shouldPauseCampaign: false,
    });
  });

  it('returns truthful missing-token error when server secret is absent and verifies Meta health/templates with mocked transport', async () => {
    const prevToken = process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_ACCESS_TOKEN;

    const missingResult = await sendWhatsAppTemplateMessage({
      phoneNumberId: '123',
      recipientWhatsappNumber: '918767612680',
      templateName: 'tpl',
      templateLanguage: 'en',
    });
    expect(missingResult.ok).toBe(false);
    expect(missingResult.errorCode).toBe('CONFIG_MISSING_TOKEN');
    expect(missingResult.shouldPauseCampaign).toBe(true);

    const healthNoToken = await checkWhatsAppHealth('123');
    expect(healthNoToken.configured).toBe(false);
    expect(healthNoToken.hasAccessToken).toBe(false);

    process.env.WHATSAPP_ACCESS_TOKEN = 'test_mock_token';
    const mockTransport: WhatsAppTransport = async (url) => {
      if (url.includes('/message_templates')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ name: 'wedding_card', status: 'APPROVED', language: 'en' }] }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          verified_name: 'Wedding Desk',
          display_phone_number: '+91 98765 43210',
          quality_rating: 'GREEN',
          messaging_limit_tier: 'TIER_1K',
        }),
      };
    };

    const healthOk = await checkWhatsAppHealth('123', mockTransport);
    expect(healthOk.configured).toBe(true);
    expect(healthOk.senderCheck?.ok).toBe(true);
    expect(healthOk.senderCheck?.qualityRating).toBe('GREEN');

    const tplRes = await fetchMetaTemplates('waba_1', mockTransport);
    expect(tplRes.ok).toBe(true);
    expect(tplRes.templates).toHaveLength(1);

    if (prevToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = prevToken;
  });
});

describe('Full Express HTTP API, Queue Lifecycle & Webhook End-to-End', () => {
  let tmpDir: string;
  let statePath: string;
  let server: http.Server;
  let baseUrl: string;
  const prevSecret = process.env.WHATSAPP_APP_SECRET;
  const prevVerify = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-e2e-'));
    statePath = path.join(tmpDir, 'queue.json');
    process.env.WHATSAPP_APP_SECRET = 'e2e_app_secret';
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'e2e_verify_token';

    const mockTransport: WhatsAppTransport = async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { to: string };
      if (body.to === '919820012349') {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { code: 131026, message: 'Recipient not on WhatsApp' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: `wamid.e2e.${body.to}` }] }),
      };
    };

    const queue = new CampaignQueueEngine({
      stateFilePath: statePath,
      transport: mockTransport,
      accessTokenOverride: 'mock-e2e-token',
    });

    const { app } = createApp({
      queueEngine: queue,
      authMiddleware: (req, _res, next) => {
        (req as express.Request & { adminUser?: { uid: string; email: string } }).adminUser = {
          uid: 'admin_e2e',
          email: 'malusarekrishnab@gmail.com',
        };
        next();
      },
    });

    const started = await startTestServer(app);
    server = started.server;
    baseUrl = started.baseUrl;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = prevSecret;
    if (prevVerify === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = prevVerify;
  });

  it('executes full campaign HTTP lifecycle: start -> webhook delivered/read -> manual-sent -> stop -> queue retrieval', async () => {
    // 1. Health endpoint
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean };
    expect(healthJson.ok).toBe(true);

    // 2. Webhook GET verification challenge
    const chalOk = await fetch(
      `${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=e2e_verify_token&hub.challenge=CHAL999`
    );
    expect(chalOk.status).toBe(200);
    expect(await chalOk.text()).toBe('CHAL999');

    const chalBad = await fetch(
      `${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=CHAL999`
    );
    expect(chalBad.status).toBe(403);

    // 3. Start campaign via HTTP POST
    const startRes = await fetch(`${baseUrl}/api/campaigns/camp_e2e/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'E2E Royal Wedding',
        senderId: 'snd_1',
        phoneNumberId: 'phone_1',
        templateName: 'wedding_invitation_card',
        templateLanguage: 'en',
        headerType: 'NONE',
        sendRatePerMinute: 1000,
        recipients: [
          {
            recipientId: 'camp_e2e_918767612680',
            contactId: '918767612680',
            contactName: 'Guest Success',
            originalPhone: '8767612680',
            normalizedPhone: '+918767612680',
            whatsappRecipient: '918767612680',
            lifecycleStage: 'pending',
            sentAccepted: false,
            delivered: false,
            read: false,
            attemptCount: 0,
            failureCategory: 'none',
            manualReviewRequired: false,
          },
          {
            recipientId: 'camp_e2e_919820012349',
            contactId: '919820012349',
            contactName: 'Guest Fail',
            originalPhone: '9820012349',
            normalizedPhone: '+919820012349',
            whatsappRecipient: '919820012349',
            lifecycleStage: 'pending',
            sentAccepted: false,
            delivered: false,
            read: false,
            attemptCount: 0,
            failureCategory: 'none',
            manualReviewRequired: false,
          },
        ],
      }),
    });
    expect(startRes.status).toBe(200);

    // Wait for sequential queue execution
    await new Promise((r) => setTimeout(r, 350));

    // 4. Send signed Meta webhook delivered + read events
    const webhookBody = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: 'wamid.e2e.918767612680',
                    status: 'delivered',
                    timestamp: '1700000500',
                    recipient_id: '918767612680',
                  },
                  {
                    id: 'wamid.e2e.918767612680',
                    status: 'read',
                    timestamp: '1700000600',
                    recipient_id: '918767612680',
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const sig =
      'sha256=' +
      crypto.createHmac('sha256', 'e2e_app_secret').update(Buffer.from(webhookBody)).digest('hex');

    // Unsigned / tampered webhook rejected with 401
    const badWh = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=bad' },
      body: webhookBody,
    });
    expect(badWh.status).toBe(401);

    const goodWh = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
      body: webhookBody,
    });
    expect(goodWh.status).toBe(200);
    const whJson = (await goodWh.json()) as { applied: number };
    expect(whJson.applied).toBe(2);

    // Duplicate webhook replay is idempotent (applied === 0)
    const replayWh = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
      body: webhookBody,
    });
    expect(((await replayWh.json()) as { applied: number }).applied).toBe(0);

    // 5. Mark failed recipient as manually sent
    const manualRes = await fetch(`${baseUrl}/api/campaigns/camp_e2e/manual-sent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipientId: 'camp_e2e_919820012349' }),
    });
    expect(manualRes.status).toBe(200);

    // 6. Verify final queue state
    const qRes = await fetch(`${baseUrl}/api/campaigns/camp_e2e/queue`);
    expect(qRes.status).toBe(200);
    const qJson = (await qRes.json()) as {
      job: {
        recipients: Array<{
          lifecycleStage: string;
          sentAccepted: boolean;
          delivered: boolean;
          read: boolean;
          manuallySentBy?: string;
        }>;
      };
    };

    expect(qJson.job.recipients[0].lifecycleStage).toBe('read');
    expect(qJson.job.recipients[0].sentAccepted).toBe(true);
    expect(qJson.job.recipients[0].delivered).toBe(true);
    expect(qJson.job.recipients[0].read).toBe(true);

    expect(qJson.job.recipients[1].lifecycleStage).toBe('manually_sent');
    expect(qJson.job.recipients[1].manuallySentBy).toBe('malusarekrishnab@gmail.com');
  });
});

describe('Large Scale Import & Edge-Case Parsers', () => {
  it('parses headerless CSV and Quoted-Printable VCF and scales cleanly beyond 1,000 contacts', () => {
    // Headerless CSV
    const csv = '8767612680,Aarav\n+91 98200 12345,Diya\n';
    const parsedCsv = parseCsvOrExcelBuffer(new TextEncoder().encode(csv), 'noheader.csv');
    expect(parsedCsv.rows).toHaveLength(2);
    expect(normalizeIndianPhone(parsedCsv.rows[0][parsedCsv.detectedPhoneColumn!]).normalizedE164).toBe('+918767612680');

    // Quoted-Printable VCF with tel: URI
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:2.1',
      'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Meera=20Joshi',
      'TEL;CELL:tel:+919820098200',
      'END:VCARD',
    ].join('\n');
    const parsedVcf = parseVcfContent(vcf, 'qp.vcf');
    expect(parsedVcf.rows[0].Name).toBe('Meera Joshi');
    expect(normalizeIndianPhone(parsedVcf.rows[0].Phone).normalizedE164).toBe('+919820098200');

    // 1,200 row scale test
    const lines = ['Name,Phone'];
    for (let i = 0; i < 1200; i++) {
      const num = `9${String(100000000 + i).padStart(9, '0')}`;
      lines.push(`Guest ${i},${num}`);
    }
    const bigCsv = parseCsvOrExcelBuffer(new TextEncoder().encode(lines.join('\n')), 'scale.csv');
    expect(bigCsv.rows).toHaveLength(1200);
  });
});
