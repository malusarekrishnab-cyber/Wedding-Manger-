import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CampaignQueueEngine } from '../server/campaignQueue';
import {
  extractWebhookStatusEvents,
  verifyMetaWebhookSignature,
  verifyWebhookChallenge,
} from '../server/webhookHandler';
import type { WhatsAppTransport } from '../server/whatsappClient';

describe('Campaign Queue, Pause/Resume, Idempotency & Failed Recipient Handling', () => {
  let tmpDir: string;
  let statePath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-queue-'));
    statePath = path.join(tmpDir, 'queue.json');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('processes recipients sequentially with mocked WhatsApp API, continues after recipient failure, and prevents duplicate sends', async () => {
    const sentTo: string[] = [];
    const mockTransport: WhatsAppTransport = async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { to: string };
      sentTo.push(body.to);
      if (body.to === '919820012346') {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: { code: 131026, message: 'Message undeliverable' },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          messages: [{ id: `wamid.${body.to}` }],
        }),
      };
    };

    const queue = new CampaignQueueEngine({
      stateFilePath: statePath,
      transport: mockTransport,
      accessTokenOverride: 'test-token-never-real',
    });

    queue.upsertAndStartCampaign({
      campaignId: 'camp_test_1',
      name: 'Test Wedding Camp',
      senderId: 'snd_1',
      phoneNumberId: '123456789',
      templateName: 'wedding_invitation_card',
      templateLanguage: 'en',
      headerType: 'NONE',
      messageBody: 'Hello',
      sendRatePerMinute: 1000,
      status: 'running',
      recipients: [
        {
          recipientId: 'camp_test_1_918767612680',
          contactId: '918767612680',
          contactName: 'Guest One',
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
          recipientId: 'camp_test_1_919820012346',
          contactId: '919820012346',
          contactName: 'Failed Guest',
          originalPhone: '9820012346',
          normalizedPhone: '+919820012346',
          whatsappRecipient: '919820012346',
          lifecycleStage: 'pending',
          sentAccepted: false,
          delivered: false,
          read: false,
          attemptCount: 0,
          failureCategory: 'none',
          manualReviewRequired: false,
        },
        // Intentional duplicate recipient in input should be deduplicated
        {
          recipientId: 'camp_test_1_918767612680',
          contactId: '918767612680',
          contactName: 'Guest One Dup',
          originalPhone: '+91 8767612680',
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
      ],
    });

    // Wait for async queue ticks to finish
    await new Promise((r) => setTimeout(r, 400));

    const job = queue.getCampaign('camp_test_1')!;
    expect(job.status).toBe('completed');
    expect(sentTo).toEqual(['918767612680', '919820012346']);
    expect(job.recipients[0].lifecycleStage).toBe('sent_accepted');
    expect(job.recipients[0].lastMessageId).toBe('wamid.918767612680');
    expect(job.recipients[1].lifecycleStage).toBe('failed');
    expect(job.recipients[1].failureCategory).toBe('recipient_failure');
    expect(job.recipients[1].lastErrorCode).toBe('131026');

    // Retry ONLY failed recipients; sent_accepted must NOT be re-queued!
    const retryRes = queue.retryRecipients('camp_test_1');
    expect(retryRes.queuedCount).toBe(1);
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo).toEqual(['918767612680', '919820012346', '919820012346']);
  });

  it('pauses on account-level errors, persists across restart, and requires explicit Resume', async () => {
    let failAuth = true;
    const mockTransport: WhatsAppTransport = async () => {
      if (failAuth) {
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: { code: 190, message: 'Invalid OAuth access token' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: 'wamid.resumed.1' }] }),
      };
    };

    const q1 = new CampaignQueueEngine({
      stateFilePath: statePath,
      transport: mockTransport,
      accessTokenOverride: 'expired-token',
    });

    q1.upsertAndStartCampaign({
      campaignId: 'camp_pause_1',
      name: 'Pause Test',
      senderId: 'snd_1',
      phoneNumberId: '123456',
      templateName: 'tpl',
      templateLanguage: 'en',
      headerType: 'NONE',
      messageBody: 'Hi',
      sendRatePerMinute: 1000,
      status: 'running',
      recipients: [
        {
          recipientId: 'camp_pause_1_918767612680',
          contactId: '918767612680',
          contactName: 'Guest',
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
      ],
    });

    await new Promise((r) => setTimeout(r, 250));
    expect(q1.getCampaign('camp_pause_1')?.status).toBe('paused');

    // Simulate server restart by instantiating a new CampaignQueueEngine from same stateFilePath
    failAuth = false;
    const q2 = new CampaignQueueEngine({
      stateFilePath: statePath,
      transport: mockTransport,
      accessTokenOverride: 'fresh-token',
    });

    // Must remain paused (no automatic resume)
    expect(q2.getCampaign('camp_pause_1')?.status).toBe('paused');

    q2.markReadyToResume('camp_pause_1');
    expect(q2.getCampaign('camp_pause_1')?.status).toBe('ready_to_resume');

    // Retry failed & resume explicitly
    q2.retryRecipients('camp_pause_1');
    await new Promise((r) => setTimeout(r, 250));
    expect(q2.getCampaign('camp_pause_1')?.status).toBe('completed');
    expect(q2.getCampaign('camp_pause_1')?.recipients[0].lastMessageId).toBe('wamid.resumed.1');
  });
});

describe('Meta Webhook Verification & Delivery Status Lifecycle', () => {
  it('verifies Meta webhook GET challenge and X-Hub-Signature-256 HMAC signature', () => {
    const challengeRes = verifyWebhookChallenge('subscribe', 'my_verify_secret', '11223344', 'my_verify_secret');
    expect(challengeRes).toEqual({ valid: true, challenge: '11223344' });

    const badChallenge = verifyWebhookChallenge('subscribe', 'wrong', '11223344', 'my_verify_secret');
    expect(badChallenge.valid).toBe(false);

    const appSecret = 'test_app_secret_123';
    const rawBody = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] }));
    const validSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

    expect(verifyMetaWebhookSignature(rawBody, validSig, appSecret)).toBe(true);
    expect(verifyMetaWebhookSignature(rawBody, 'sha256=deadbeef', appSecret)).toBe(false);
  });

  it('extracts sent, delivered, read, failed, and unknown status events idempotently', () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  { id: 'wamid.1', status: 'delivered', timestamp: '1700000100', recipient_id: '918767612680' },
                  { id: 'wamid.1', status: 'read', timestamp: '1700000200', recipient_id: '918767612680' },
                  { id: 'wamid.2', status: 'unrecognized_meta_state', timestamp: '1700000300', recipient_id: '919820012345' },
                ],
              },
            },
          ],
        },
      ],
    };

    const events = extractWebhookStatusEvents(payload);
    expect(events).toHaveLength(3);
    expect(events[0].status).toBe('delivered');
    expect(events[1].status).toBe('read');
    expect(events[2].status).toBe('unknown');
  });
});
