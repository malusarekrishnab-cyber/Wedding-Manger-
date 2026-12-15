import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { requireAdminAuth, verifyAdminToken, type AuthenticatedAdminRequest } from './server/authMiddleware.ts';
import {
  checkWhatsAppHealth,
  fetchMetaTemplates,
  sendWhatsAppTemplateMessage,
} from './server/whatsappClient.ts';
import {
  extractWebhookStatusEvents,
  verifyMetaWebhookSignature,
  verifyWebhookChallenge,
} from './server/webhookHandler.ts';
import { CampaignQueueEngine } from './server/campaignQueue.ts';

export function createApp(
  queueEngineOrOptions?:
    | CampaignQueueEngine
    | { queueEngine?: CampaignQueueEngine; authMiddleware?: express.RequestHandler }
) {
  const app = express();
  const isEngine = queueEngineOrOptions instanceof CampaignQueueEngine;
  const queue = isEngine
    ? queueEngineOrOptions
    : queueEngineOrOptions?.queueEngine || new CampaignQueueEngine();
  const authGuard: express.RequestHandler = isEngine
    ? requireAdminAuth
    : queueEngineOrOptions?.authMiddleware || requireAdminAuth;

  app.set('trust proxy', 1);

  // Capture rawBody for Meta X-Hub-Signature-256 HMAC verification
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Health check (public minimal)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'wedding-manager', timestamp: new Date().toISOString() });
  });

  // --- Meta WhatsApp Cloud API Webhooks ---
  app.get('/api/webhooks/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'] ? String(req.query['hub.mode']) : undefined;
    const token = req.query['hub.verify_token'] ? String(req.query['hub.verify_token']) : undefined;
    const challenge = req.query['hub.challenge'] ? String(req.query['hub.challenge']) : undefined;
    const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || '';

    const result = verifyWebhookChallenge(mode, token, challenge, expectedToken);
    if (result.valid && result.challenge) {
      res.status(200).send(result.challenge);
      return;
    }
    res.status(403).json({ error: 'Webhook verification failed.' });
  });

  app.post('/api/webhooks/whatsapp', (req, res) => {
    const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || '';
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const sig = req.headers['x-hub-signature-256'] ? String(req.headers['x-hub-signature-256']) : undefined;

    if (!appSecret) {
      res.status(503).json({ error: 'WHATSAPP_APP_SECRET is not configured on the server.' });
      return;
    }

    const verified = verifyMetaWebhookSignature(rawBody, sig, appSecret);
    if (!verified) {
      res.status(401).json({ error: 'Invalid Meta webhook signature.' });
      return;
    }

    const events = extractWebhookStatusEvents(req.body);
    const appliedCount = queue.applyWebhookEvents(events, true);
    res.status(200).json({ ok: true, received: events.length, applied: appliedCount });
  });

  // --- Protected Administrator API Routes ---
  app.get('/api/whatsapp/health', authGuard, async (req: AuthenticatedAdminRequest, res) => {
    const phoneNumberId = req.query.phoneNumberId ? String(req.query.phoneNumberId).trim() : undefined;
    const health = await checkWhatsAppHealth(phoneNumberId);
    res.json(health);
  });

  app.get('/api/whatsapp/templates', authGuard, async (req: AuthenticatedAdminRequest, res) => {
    const wabaId = req.query.wabaId ? String(req.query.wabaId).trim() : '';
    const result = await fetchMetaTemplates(wabaId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/whatsapp/test-send', authGuard, async (req: AuthenticatedAdminRequest, res) => {
    const { phoneNumberId, recipientWhatsappNumber, templateName, templateLanguage, headerType, headerMediaUrl, bodyVariables } =
      req.body || {};

    if (!phoneNumberId || !recipientWhatsappNumber || !templateName) {
      res.status(400).json({ error: 'phoneNumberId, recipientWhatsappNumber, and templateName are required.' });
      return;
    }

    const result = await sendWhatsAppTemplateMessage({
      phoneNumberId: String(phoneNumberId),
      recipientWhatsappNumber: String(recipientWhatsappNumber),
      templateName: String(templateName),
      templateLanguage: String(templateLanguage || 'en'),
      headerType: headerType || 'NONE',
      headerMediaUrl: headerMediaUrl ? String(headerMediaUrl) : undefined,
      bodyVariables: Array.isArray(bodyVariables) ? bodyVariables.map(String) : undefined,
    });

    res.status(result.ok ? 200 : 400).json(result);
  });

  // --- Persistent Campaign Queue Endpoints ---
  app.get('/api/campaigns/queue', authGuard, (_req, res) => {
    res.json({
      campaigns: queue.getAllCampaigns(),
      webhookEvents: queue.getWebhookEvents(),
    });
  });

  app.get('/api/campaigns/:id/queue', authGuard, (req, res) => {
    const job = queue.getCampaign(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Campaign queue state not found.' });
      return;
    }
    res.json({ job });
  });

  app.post('/api/campaigns/:id/start', authGuard, (req, res) => {
    const campaignId = String(req.params.id);
    const {
      name,
      senderId,
      phoneNumberId,
      templateName,
      templateLanguage,
      headerType,
      headerMediaUrl,
      carouselMediaUrls,
      messageBody,
      sendRatePerMinute,
      recipients,
    } = req.body || {};

    if (!name || !phoneNumberId || !templateName || !Array.isArray(recipients) || recipients.length === 0) {
      res.status(400).json({
        error: 'Campaign name, active sender phoneNumberId, templateName, and at least one eligible recipient are required.',
      });
      return;
    }

    const job = queue.upsertAndStartCampaign({
      campaignId,
      name: String(name),
      senderId: String(senderId || ''),
      phoneNumberId: String(phoneNumberId),
      templateName: String(templateName),
      templateLanguage: String(templateLanguage || 'en'),
      headerType: headerType || 'NONE',
      headerMediaUrl: headerMediaUrl ? String(headerMediaUrl) : undefined,
      carouselMediaUrls: Array.isArray(carouselMediaUrls) ? carouselMediaUrls.map(String) : undefined,
      messageBody: String(messageBody || ''),
      sendRatePerMinute: Math.max(1, Math.min(1000, Number(sendRatePerMinute) || 20)),
      status: 'running',
      recipients,
    });

    res.json({ ok: true, job });
  });

  app.post('/api/campaigns/:id/pause', authGuard, (req, res) => {
    const job = queue.pauseCampaign(String(req.params.id), req.body?.reason);
    if (!job) {
      res.status(404).json({ error: 'Campaign queue not found.' });
      return;
    }
    res.json({ ok: true, job });
  });

  app.post('/api/campaigns/:id/stop', authGuard, (req, res) => {
    const job = queue.stopCampaign(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Campaign queue not found.' });
      return;
    }
    res.json({ ok: true, job });
  });

  app.post('/api/campaigns/:id/ready', authGuard, (req, res) => {
    const job = queue.markReadyToResume(String(req.params.id), req.body?.reason);
    if (!job) {
      res.status(404).json({ error: 'Campaign queue not found.' });
      return;
    }
    res.json({ ok: true, job });
  });

  app.post('/api/campaigns/:id/resume', authGuard, (req, res) => {
    const job = queue.resumeCampaign(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Campaign queue not found.' });
      return;
    }
    res.json({ ok: true, job });
  });

  app.post('/api/campaigns/:id/retry', authGuard, (req, res) => {
    const recipientIds = Array.isArray(req.body?.recipientIds)
      ? req.body.recipientIds.map(String)
      : undefined;
    const result = queue.retryRecipients(String(req.params.id), recipientIds);
    if (!result.job) {
      res.status(404).json({ error: 'Campaign queue not found.' });
      return;
    }
    res.json({ ok: true, ...result });
  });

  app.post('/api/campaigns/:id/manual-sent', authGuard, (req: AuthenticatedAdminRequest, res) => {
    const recipientId = req.body?.recipientId ? String(req.body.recipientId) : '';
    if (!recipientId) {
      res.status(400).json({ error: 'recipientId is required.' });
      return;
    }
    const job = queue.markRecipientManuallySent(
      String(req.params.id),
      recipientId,
      req.adminUser?.email || 'admin'
    );
    if (!job) {
      res.status(404).json({ error: 'Campaign or recipient not found.' });
      return;
    }
    res.json({ ok: true, job });
  });

  // Server-Sent Events stream for live campaign queue updates
  app.get('/api/campaigns/stream', async (req, res) => {
    const token = req.query.token ? String(req.query.token) : '';
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    // Verify token via authMiddleware helper
    try {
      const admin = await verifyAdminToken(token);
      if (!admin) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid token.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const onUpdate = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    queue.on('update', onUpdate);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      queue.off('update', onUpdate);
    });
  });

  return { app, queue };
}

async function startServer() {
  const { app } = createApp();
  const PORT = 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    // Initialize Vite asynchronously so port 3000 binds immediately without startup timeout
    const vitePromise = import('vite').then(({ createServer }) =>
      createServer({
        server: { middlewareMode: true },
        appType: 'spa',
      })
    );
    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Wedding Manager server running on http://0.0.0.0:${PORT}`);
  });
}

// Only auto-start when executed directly (not imported by Vitest)
const isTestEnv = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
if (!isTestEnv) {
  void startServer();
}
