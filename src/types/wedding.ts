export type ConsentStatus = 'opted_in' | 'opted_out' | 'pending';

export type ContactStatus =
  | 'eligible'
  | 'sent_accepted'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'pending'
  | 'invalid'
  | 'unknown'
  | 'manual_review'
  | 'manually_sent';

export interface ContactRecord {
  id: string; // canonical whatsappRecipient: 91XXXXXXXXXX
  name?: string;
  originalPhone: string;
  normalizedPhone: string; // E.164: +91XXXXXXXXXX
  whatsappRecipient: string; // Digits-only: 91XXXXXXXXXX
  countryCode: string; // '+91'
  importSource: string;
  importJobId?: string;
  importDate?: string;
  alternateNames?: string[];
  notes?: string;
  consentStatus: ConsentStatus;
  status: ContactStatus;
  duplicateCount: number;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export type ImportFileType = 'xlsx' | 'xls' | 'csv' | 'vcf';
export type ImportClassification = 'unique' | 'duplicate' | 'invalid' | 'manual_review';

export interface ImportJobRecord {
  id: string;
  fileName: string;
  fileType: ImportFileType;
  status: 'preview' | 'processing' | 'completed' | 'failed';
  totalRows: number;
  validRows: number;
  uniqueContacts: number;
  duplicateRows: number;
  invalidRows: number;
  manualReviewRows: number;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ImportRowRecord {
  id: string;
  importJobId: string;
  rowIndex: number;
  rawName?: string;
  rawPhone: string;
  normalizedPhone?: string;
  whatsappRecipient?: string;
  classification: ImportClassification;
  reason: string;
  matchedContactId?: string;
  merged: boolean;
  fileName?: string;
  ownerUid: string;
  createdAt: unknown;
}

export type CampaignStatus =
  | 'draft'
  | 'running'
  | 'paused'
  | 'ready_to_resume'
  | 'stopped'
  | 'completed'
  | 'failed';

export interface CampaignRecord {
  id: string;
  name: string;
  description?: string;
  status: CampaignStatus;
  pauseReason?: string;
  senderId?: string;
  templateName?: string;
  templateLanguage?: string;
  messageBody?: string;
  mediaAssetIds?: string[];
  sendRatePerMinute: number;
  totalTargeted: number;
  sentAcceptedCount: number;
  deliveredCount: number;
  readCount: number;
  failedCount: number;
  pendingCount: number;
  unknownCount: number;
  manuallySentCount: number;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
  startedAt?: string;
  completedAt?: string;
}

export type LifecycleStage =
  | 'pending'
  | 'sent_accepted'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'unknown'
  | 'manually_sent';

export type FailureCategory =
  | 'none'
  | 'invalid_format'
  | 'recipient_failure'
  | 'account_error'
  | 'unknown_outcome'
  | 'manual_review';

export interface CampaignRecipientRecord {
  id: string; // `${campaignId}_${whatsappRecipient}`
  campaignId: string;
  contactId: string;
  contactName?: string;
  originalPhone?: string;
  normalizedPhone: string;
  whatsappRecipient: string;
  lifecycleStage: LifecycleStage;
  sentAccepted: boolean;
  delivered: boolean;
  read: boolean;
  attemptCount: number;
  lastMessageId?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  failureCategory: FailureCategory;
  manualReviewRequired: boolean;
  manuallySentAt?: string;
  manuallySentBy?: string;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface MessageAttemptRecord {
  id: string;
  idempotencyKey: string;
  campaignId: string;
  recipientId: string;
  contactId: string;
  whatsappRecipient: string;
  attemptNumber: number;
  status: 'queued' | LifecycleStage;
  whatsappMessageId?: string;
  apiResponseSummary?: string;
  errorCode?: string;
  errorDescription?: string;
  errorCategory?: string;
  isMock: boolean;
  deliveredAt?: string;
  readAt?: string;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface SenderRecord {
  id: string;
  displayName: string;
  phoneNumber?: string;
  phoneNumberId: string;
  wabaId?: string;
  businessId?: string;
  connectionStatus: 'disconnected' | 'configured_pending_token' | 'connected' | 'error';
  qualityRating?: string;
  messagingLimitTier?: string;
  apiHealth?: string;
  lastError?: string;
  lastCheckedAt?: string;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface TemplateRecord {
  id: string;
  name: string;
  language: string;
  category: 'MARKETING' | 'UTILITY';
  status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'LOCAL_DRAFT';
  headerType: 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'CAROUSEL';
  bodyText: string;
  footerText?: string;
  maxMediaCount: number;
  compatibilityNote?: string;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export type MediaRole = 'invitation_card' | 'photo_1' | 'photo_2';

export interface MediaAssetRecord {
  id: string;
  role: MediaRole;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  downloadUrl: string;
  ownerUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface WebhookEventRecord {
  id: string;
  eventId: string;
  whatsappMessageId?: string;
  status: 'sent' | 'delivered' | 'read' | 'failed' | 'unknown';
  recipientId?: string;
  campaignId?: string;
  errorCode?: string;
  errorMessage?: string;
  signatureVerified: boolean;
  rawSummary?: string;
  ownerUid: string;
  createdAt: unknown;
}

export interface AdminSettingsRecord {
  id: string;
  weddingTitle: string;
  coupleNames?: string;
  eventDate?: string;
  venue?: string;
  defaultCountryCode?: string;
  safeSendDelayMs: number;
  maxPerMinute: number;
  autoPauseOnAccountError: boolean;
  ownerUid: string;
  updatedAt: unknown;
}

export interface AuditLogRecord {
  id: string;
  action: string;
  actorEmail: string;
  actorUid: string;
  targetType?: string;
  targetId?: string;
  details?: string;
  ownerUid: string;
  createdAt: unknown;
}

export type DashboardMetricFilter =
  | 'total_contacts'
  | 'unique_contacts'
  | 'sent_accepted'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'pending'
  | 'invalid_numbers'
  | 'duplicate_imports'
  | 'unknown_status'
  | 'manual_review';
