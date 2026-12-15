import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import {
  sendWhatsAppTemplateMessage,
  type WhatsAppSendResult,
  type WhatsAppTransport,
} from './whatsappClient.ts';
import type { ParsedWebhookStatus } from './webhookHandler.ts';

export type QueueCampaignStatus =
  | 'draft'
  | 'running'
  | 'paused'
  | 'ready_to_resume'
  | 'stopped'
  | 'completed'
  | 'failed';

export interface QueuedRecipient {
  recipientId: string;
  contactId: string;
  contactName: string;
  originalPhone: string;
  normalizedPhone: string;
  whatsappRecipient: string;
  lifecycleStage: 'pending' | 'sent_accepted' | 'delivered' | 'read' | 'failed' | 'unknown' | 'manually_sent';
  sentAccepted: boolean;
  delivered: boolean;
  read: boolean;
  attemptCount: number;
  lastMessageId?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  failureCategory: 'none' | 'invalid_format' | 'recipient_failure' | 'account_error' | 'unknown_outcome' | 'manual_review';
  manualReviewRequired: boolean;
  manuallySentAt?: string;
  manuallySentBy?: string;
}

export interface QueuedAttempt {
  id: string;
  idempotencyKey: string;
  campaignId: string;
  recipientId: string;
  contactId: string;
  whatsappRecipient: string;
  attemptNumber: number;
  status: 'queued' | 'sent_accepted' | 'delivered' | 'read' | 'failed' | 'unknown' | 'manually_sent';
  whatsappMessageId?: string;
  apiResponseSummary?: string;
  errorCode?: string;
  errorDescription?: string;
  errorCategory?: string;
  isMock: boolean;
  createdAtIso: string;
  updatedAtIso: string;
  deliveredAt?: string;
  readAt?: string;
}

export interface PersistedCampaignJob {
  campaignId: string;
  name: string;
  senderId: string;
  phoneNumberId: string;
  templateName: string;
  templateLanguage: string;
  headerType: 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'CAROUSEL';
  headerMediaUrl?: string;
  carouselMediaUrls?: string[];
  messageBody: string;
  sendRatePerMinute: number;
  status: QueueCampaignStatus;
  pauseReason?: string;
  recipients: QueuedRecipient[];
  attempts: QueuedAttempt[];
  executedIdempotencyKeys: string[];
  startedAtIso?: string;
  completedAtIso?: string;
  updatedAtIso: string;
}

export interface PersistedStoreState {
  campaigns: Record<string, PersistedCampaignJob>;
  webhookEvents: Array<ParsedWebhookStatus & { signatureVerified: boolean; campaignId?: string }>;
  processedWebhookEventIds: string[];
}

export class CampaignQueueEngine extends EventEmitter {
  private stateFilePath: string;
  private state: PersistedStoreState;
  private activeTimers = new Map<string, NodeJS.Timeout>();
  private processingCampaigns = new Set<string>();
  private transport?: WhatsAppTransport;
  private accessTokenOverride?: string;

  constructor(options?: {
    stateFilePath?: string;
    transport?: WhatsAppTransport;
    accessTokenOverride?: string;
  }) {
    super();
    const defaultPath = path.resolve(process.cwd(), '.data', 'wedding-queue-state.json');
    this.stateFilePath = options?.stateFilePath || defaultPath;
    this.transport = options?.transport;
    this.accessTokenOverride = options?.accessTokenOverride;
    this.state = this.loadState();

    // If server restarted while a campaign was 'running', transition safely to 'ready_to_resume'
    // or resume? Wait: prompt says: "Do not lose queue state after refresh, server restart, or redeployment."
    // Marking interrupted running campaigns as 'ready_to_resume' with clear note OR resuming?
    // Actually: "Sending must be controlled by an explicit administrator action. Do not automatically resume a paused campaign after a messaging limit reset. Show Ready to Resume and wait for the administrator to click Resume."
    // If server restarts mid-run, keeping status 'ready_to_resume' if it was running ensures no silent uncontrolled sends, while preserving every pending/sent recipient!
    let changed = false;
    for (const job of Object.values(this.state.campaigns)) {
      if (job.status === 'running') {
        job.status = 'ready_to_resume';
        job.pauseReason = 'Server restarted during active run. Click Resume to continue from the next pending recipient.';
        job.updatedAtIso = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) {
      this.persistState();
    }
  }

  private loadState(): PersistedStoreState {
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const raw = fs.readFileSync(this.stateFilePath, 'utf8');
        const parsed = JSON.parse(raw) as PersistedStoreState;
        return {
          campaigns: parsed.campaigns || {},
          webhookEvents: parsed.webhookEvents || [],
          processedWebhookEventIds: parsed.processedWebhookEventIds || [],
        };
      }
    } catch (err) {
      console.error('Failed to load persisted queue state:', err);
    }
    return {
      campaigns: {},
      webhookEvents: [],
      processedWebhookEventIds: [],
    };
  }

  private persistState(): void {
    const dir = path.dirname(this.stateFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.stateFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.stateFilePath);
  }

  public getCampaign(campaignId: string): PersistedCampaignJob | undefined {
    return this.state.campaigns[campaignId];
  }

  public getAllCampaigns(): PersistedCampaignJob[] {
    return Object.values(this.state.campaigns);
  }

  public getWebhookEvents(): Array<ParsedWebhookStatus & { signatureVerified: boolean; campaignId?: string }> {
    return this.state.webhookEvents.slice(-200);
  }

  public upsertAndStartCampaign(jobInput: Omit<PersistedCampaignJob, 'attempts' | 'executedIdempotencyKeys' | 'updatedAtIso'>): PersistedCampaignJob {
    const existing = this.state.campaigns[jobInput.campaignId];
    // Deduplicate recipients by whatsappRecipient
    const dedupedMap = new Map<string, QueuedRecipient>();
    for (const r of jobInput.recipients) {
      if (!dedupedMap.has(r.whatsappRecipient)) {
        dedupedMap.set(r.whatsappRecipient, r);
      }
    }

    const mergedRecipients: QueuedRecipient[] = Array.from(dedupedMap.values()).map((r) => {
      const prev = existing?.recipients.find((er) => er.whatsappRecipient === r.whatsappRecipient);
      if (prev && (prev.sentAccepted || prev.delivered || prev.read || prev.lifecycleStage === 'manually_sent')) {
        return prev; // Never overwrite already sent/delivered/read recipients
      }
      return prev ? { ...r, ...prev, contactName: r.contactName } : r;
    });

    const job: PersistedCampaignJob = {
      ...jobInput,
      recipients: mergedRecipients,
      attempts: existing?.attempts || [],
      executedIdempotencyKeys: existing?.executedIdempotencyKeys || [],
      startedAtIso: existing?.startedAtIso || new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
      status: 'running',
      pauseReason: undefined,
    };

    this.state.campaigns[job.campaignId] = job;
    this.persistState();
    this.emit('update', { campaignId: job.campaignId, job });
    this.scheduleNextTick(job.campaignId, 50);
    return job;
  }

  public pauseCampaign(campaignId: string, reason = 'Paused by administrator'): PersistedCampaignJob | undefined {
    const job = this.state.campaigns[campaignId];
    if (!job) return undefined;
    this.clearTimer(campaignId);
    if (job.status === 'running') {
      job.status = 'paused';
      job.pauseReason = reason;
      job.updatedAtIso = new Date().toISOString();
      this.persistState();
      this.emit('update', { campaignId, job });
    }
    return job;
  }

  public stopCampaign(campaignId: string): PersistedCampaignJob | undefined {
    const job = this.state.campaigns[campaignId];
    if (!job) return undefined;
    this.clearTimer(campaignId);
    job.status = 'stopped';
    job.pauseReason = 'Stopped by administrator. Messages already accepted by WhatsApp cannot be recalled.';
    job.updatedAtIso = new Date().toISOString();
    this.persistState();
    this.emit('update', { campaignId, job });
    return job;
  }

  public markReadyToResume(campaignId: string, reason = 'Ready to Resume — click Resume when ready.'): PersistedCampaignJob | undefined {
    const job = this.state.campaigns[campaignId];
    if (!job) return undefined;
    this.clearTimer(campaignId);
    job.status = 'ready_to_resume';
    job.pauseReason = reason;
    job.updatedAtIso = new Date().toISOString();
    this.persistState();
    this.emit('update', { campaignId, job });
    return job;
  }

  public resumeCampaign(campaignId: string): PersistedCampaignJob | undefined {
    const job = this.state.campaigns[campaignId];
    if (!job) return undefined;
    if (job.status === 'completed') return job;

    job.status = 'running';
    job.pauseReason = undefined;
    job.updatedAtIso = new Date().toISOString();
    this.persistState();
    this.emit('update', { campaignId, job });
    this.scheduleNextTick(campaignId, 50);
    return job;
  }

  /**
   * Retries ONLY failed recipients (never sent_accepted, delivered, read, unknown without check, or manually_sent).
   */
  public retryRecipients(campaignId: string, recipientIds?: string[]): {
    job?: PersistedCampaignJob;
    queuedCount: number;
    skippedUncertain: number;
  } {
    const job = this.state.campaigns[campaignId];
    if (!job) return { queuedCount: 0, skippedUncertain: 0 };

    let queuedCount = 0;
    let skippedUncertain = 0;

    for (const r of job.recipients) {
      if (recipientIds && !recipientIds.includes(r.recipientId)) continue;

      // Never retry already accepted/delivered/read/manually sent messages
      if (r.sentAccepted || r.delivered || r.read || r.lifecycleStage === 'manually_sent') {
        continue;
      }

      // Never auto-resend uncertain outcomes that already have a message ID without explicit manual review
      if (r.lifecycleStage === 'unknown' && r.lastMessageId && !recipientIds) {
        skippedUncertain++;
        continue;
      }

      if (r.lifecycleStage === 'failed' || (recipientIds && r.lifecycleStage === 'unknown')) {
        r.lifecycleStage = 'pending';
        r.failureCategory = 'none';
        r.manualReviewRequired = false;
        queuedCount++;
      }
    }

    if (queuedCount > 0) {
      job.status = 'running';
      job.pauseReason = undefined;
      job.updatedAtIso = new Date().toISOString();
      this.persistState();
      this.emit('update', { campaignId, job });
      this.scheduleNextTick(campaignId, 50);
    }

    return { job, queuedCount, skippedUncertain };
  }

  public markRecipientManuallySent(
    campaignId: string,
    recipientId: string,
    actorEmail: string
  ): PersistedCampaignJob | undefined {
    const job = this.state.campaigns[campaignId];
    if (!job) return undefined;
    const recipient = job.recipients.find((r) => r.recipientId === recipientId);
    if (!recipient) return undefined;

    const now = new Date().toISOString();
    recipient.lifecycleStage = 'manually_sent';
    recipient.manualReviewRequired = false;
    recipient.manuallySentAt = now;
    recipient.manuallySentBy = actorEmail;
    recipient.attemptCount += 1;

    job.attempts.push({
      id: `att_${campaignId}_${recipient.whatsappRecipient}_${recipient.attemptCount}`,
      idempotencyKey: `${campaignId}:${recipient.whatsappRecipient}:manual:${recipient.attemptCount}`,
      campaignId,
      recipientId: recipient.recipientId,
      contactId: recipient.contactId,
      whatsappRecipient: recipient.whatsappRecipient,
      attemptNumber: recipient.attemptCount,
      status: 'manually_sent',
      apiResponseSummary: `Marked manually sent by ${actorEmail}`,
      isMock: false,
      createdAtIso: now,
      updatedAtIso: now,
    });

    job.updatedAtIso = now;
    this.persistState();
    this.emit('update', { campaignId, job });
    return job;
  }

  public applyWebhookEvents(events: ParsedWebhookStatus[], signatureVerified: boolean): number {
    let applied = 0;

    for (const ev of events) {
      if (this.state.processedWebhookEventIds.includes(ev.eventId)) {
        continue; // Idempotent deduplication
      }
      this.state.processedWebhookEventIds.push(ev.eventId);
      if (this.state.processedWebhookEventIds.length > 5000) {
        this.state.processedWebhookEventIds = this.state.processedWebhookEventIds.slice(-3000);
      }

      let matchedCampaignId: string | undefined;

      for (const job of Object.values(this.state.campaigns)) {
        const attempt = job.attempts.find((a) => a.whatsappMessageId === ev.whatsappMessageId);
        const recipient = attempt
          ? job.recipients.find((r) => r.recipientId === attempt.recipientId)
          : job.recipients.find((r) => r.lastMessageId === ev.whatsappMessageId);

        if (!recipient) continue;
        matchedCampaignId = job.campaignId;

        if (ev.status === 'sent') {
          recipient.sentAccepted = true;
          if (recipient.lifecycleStage === 'pending' || recipient.lifecycleStage === 'unknown') {
            recipient.lifecycleStage = 'sent_accepted';
          }
          if (attempt && attempt.status === 'queued') {
            attempt.status = 'sent_accepted';
          }
        } else if (ev.status === 'delivered') {
          recipient.sentAccepted = true;
          recipient.delivered = true;
          if (recipient.lifecycleStage !== 'read') {
            recipient.lifecycleStage = 'delivered';
          }
          if (attempt) {
            attempt.status = 'delivered';
            attempt.deliveredAt = ev.timestampIso;
          }
        } else if (ev.status === 'read') {
          recipient.sentAccepted = true;
          recipient.delivered = true;
          recipient.read = true;
          recipient.lifecycleStage = 'read';
          if (attempt) {
            attempt.status = 'read';
            attempt.deliveredAt = attempt.deliveredAt || ev.timestampIso;
            attempt.readAt = ev.timestampIso;
          }
        } else if (ev.status === 'failed') {
          recipient.lifecycleStage = 'failed';
          recipient.lastErrorCode = ev.errorCode || 'WEBHOOK_FAILED';
          recipient.lastErrorMessage = ev.errorMessage || 'Delivery failed via webhook';
          recipient.failureCategory = 'recipient_failure';
          if (attempt) {
            attempt.status = 'failed';
            attempt.errorCode = ev.errorCode;
            attempt.errorDescription = ev.errorMessage;
          }
        } else {
          if (!recipient.sentAccepted && !recipient.delivered && !recipient.read) {
            recipient.lifecycleStage = 'unknown';
          }
        }

        if (attempt) {
          attempt.updatedAtIso = new Date().toISOString();
        }
        job.updatedAtIso = new Date().toISOString();
        this.emit('update', { campaignId: job.campaignId, job });
      }

      this.state.webhookEvents.push({
        ...ev,
        signatureVerified,
        campaignId: matchedCampaignId,
      });
      if (this.state.webhookEvents.length > 1000) {
        this.state.webhookEvents = this.state.webhookEvents.slice(-500);
      }
      applied++;
    }

    if (applied > 0) {
      this.persistState();
    }
    return applied;
  }

  private clearTimer(campaignId: string): void {
    const existing = this.activeTimers.get(campaignId);
    if (existing) {
      clearTimeout(existing);
      this.activeTimers.delete(campaignId);
    }
  }

  private scheduleNextTick(campaignId: string, delayMs: number): void {
    this.clearTimer(campaignId);
    const timer = setTimeout(() => {
      void this.processNextRecipient(campaignId);
    }, delayMs);
    this.activeTimers.set(campaignId, timer);
  }

  public async processNextRecipient(campaignId: string): Promise<void> {
    if (this.processingCampaigns.has(campaignId)) return;
    const job = this.state.campaigns[campaignId];
    if (!job || job.status !== 'running') return;

    this.processingCampaigns.add(campaignId);
    try {
      const nextRecipient = job.recipients.find((r) => r.lifecycleStage === 'pending');
      if (!nextRecipient) {
        job.status = 'completed';
        job.completedAtIso = new Date().toISOString();
        job.updatedAtIso = job.completedAtIso;
        this.persistState();
        this.emit('update', { campaignId, job });
        return;
      }

      const nextAttemptNumber = nextRecipient.attemptCount + 1;
      const idempotencyKey = `${campaignId}:${nextRecipient.whatsappRecipient}:attempt:${nextAttemptNumber}`;

      // Persistent duplicate-send protection for first send
      if (
        nextAttemptNumber === 1 &&
        job.executedIdempotencyKeys.includes(`${campaignId}:${nextRecipient.whatsappRecipient}`)
      ) {
        nextRecipient.lifecycleStage = 'unknown';
        nextRecipient.failureCategory = 'unknown_outcome';
        nextRecipient.manualReviewRequired = true;
        nextRecipient.lastErrorMessage = 'Duplicate-send guard prevented resending to already attempted recipient.';
        job.updatedAtIso = new Date().toISOString();
        this.persistState();
        this.emit('update', { campaignId, job });
        this.scheduleNextTick(campaignId, 100);
        return;
      }

      // Mark primary recipient key before external API call for crash-safe idempotency
      if (!job.executedIdempotencyKeys.includes(`${campaignId}:${nextRecipient.whatsappRecipient}`)) {
        job.executedIdempotencyKeys.push(`${campaignId}:${nextRecipient.whatsappRecipient}`);
      }

      const sendResult: WhatsAppSendResult = await sendWhatsAppTemplateMessage(
        {
          phoneNumberId: job.phoneNumberId,
          recipientWhatsappNumber: nextRecipient.whatsappRecipient,
          templateName: job.templateName,
          templateLanguage: job.templateLanguage,
          bodyVariables: nextRecipient.contactName ? [nextRecipient.contactName] : ['Guest'],
          headerType: job.headerType,
          headerMediaUrl: job.headerMediaUrl,
          carouselMediaUrls: job.carouselMediaUrls,
        },
        {
          transport: this.transport,
          accessTokenOverride: this.accessTokenOverride,
        }
      );

      const now = new Date().toISOString();
      nextRecipient.attemptCount = nextAttemptNumber;

      const attemptRecord: QueuedAttempt = {
        id: `att_${campaignId}_${nextRecipient.whatsappRecipient}_${nextAttemptNumber}`,
        idempotencyKey,
        campaignId,
        recipientId: nextRecipient.recipientId,
        contactId: nextRecipient.contactId,
        whatsappRecipient: nextRecipient.whatsappRecipient,
        attemptNumber: nextAttemptNumber,
        status: sendResult.ok ? 'sent_accepted' : 'failed',
        whatsappMessageId: sendResult.messageId,
        apiResponseSummary: sendResult.rawSummary,
        errorCode: sendResult.errorCode,
        errorDescription: sendResult.errorMessage,
        errorCategory: sendResult.errorCategory,
        isMock: sendResult.isMock,
        createdAtIso: now,
        updatedAtIso: now,
      };
      job.attempts.push(attemptRecord);

      if (sendResult.ok) {
        nextRecipient.sentAccepted = true;
        nextRecipient.lifecycleStage = 'sent_accepted';
        nextRecipient.lastMessageId = sendResult.messageId;
        nextRecipient.lastErrorCode = undefined;
        nextRecipient.lastErrorMessage = undefined;
        nextRecipient.failureCategory = 'none';
        nextRecipient.manualReviewRequired = false;
      } else {
        nextRecipient.lifecycleStage = 'failed';
        nextRecipient.lastErrorCode = sendResult.errorCode;
        nextRecipient.lastErrorMessage = sendResult.errorMessage;
        nextRecipient.failureCategory =
          sendResult.errorCategory === 'account_error' || sendResult.errorCategory === 'configuration_missing'
            ? 'account_error'
            : 'recipient_failure';
        nextRecipient.manualReviewRequired = sendResult.shouldPauseCampaign;

        if (sendResult.shouldPauseCampaign) {
          job.status = 'paused';
          job.pauseReason = sendResult.errorMessage || `Paused due to ${sendResult.errorCode}`;
          job.updatedAtIso = now;
          this.persistState();
          this.emit('update', { campaignId, job });
          return;
        }
      }

      job.updatedAtIso = now;
      this.persistState();
      this.emit('update', { campaignId, job });

      // Check if more pending remain
      const stillPending = job.recipients.some((r) => r.lifecycleStage === 'pending');
      if (stillPending && job.status === 'running') {
        const safeRate = Math.max(1, Math.min(1000, job.sendRatePerMinute || 20));
        const delayMs = Math.max(100, Math.round(60000 / safeRate));
        this.scheduleNextTick(campaignId, delayMs);
      } else if (!stillPending && job.status === 'running') {
        job.status = 'completed';
        job.completedAtIso = new Date().toISOString();
        job.updatedAtIso = job.completedAtIso;
        this.persistState();
        this.emit('update', { campaignId, job });
      }
    } finally {
      this.processingCampaigns.delete(campaignId);
    }
  }
}
