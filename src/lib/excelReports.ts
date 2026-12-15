import * as XLSX from 'xlsx';
import type {
  CampaignRecipientRecord,
  CampaignRecord,
  ContactRecord,
  ImportRowRecord,
  MessageAttemptRecord,
  SenderRecord,
} from '../types/wedding';

export type ReportKey =
  | 'all_contacts'
  | 'sent_accepted'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'invalid_numbers'
  | 'pending'
  | 'duplicate_imports'
  | 'campaign_summary'
  | 'sender_usage';

export interface ReportDataBundle {
  contacts: ContactRecord[];
  campaigns: CampaignRecord[];
  recipients: CampaignRecipientRecord[];
  attempts: MessageAttemptRecord[];
  importRows: ImportRowRecord[];
  senders: SenderRecord[];
}

function formatTs(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export function buildReportRows(key: ReportKey, bundle: ReportDataBundle): {
  fileName: string;
  sheetName: string;
  rows: Record<string, unknown>[];
} {
  const attemptsByRecipient = new Map<string, MessageAttemptRecord[]>();
  for (const att of bundle.attempts) {
    const list = attemptsByRecipient.get(att.recipientId) || [];
    list.push(att);
    attemptsByRecipient.set(att.recipientId, list);
  }

  const campaignNameMap = new Map(bundle.campaigns.map((c) => [c.id, c.name]));

  const summarizeAttempts = (recipientId: string) => {
    const list = attemptsByRecipient.get(recipientId) || [];
    return list
      .map((a) => `#${a.attemptNumber}:${a.status}${a.errorCode ? `(${a.errorCode})` : ''}`)
      .join(' | ');
  };

  switch (key) {
    case 'all_contacts':
      return {
        fileName: 'All Contacts.xlsx',
        sheetName: 'All Contacts',
        rows: bundle.contacts.map((c) => ({
          'Contact ID': c.id,
          Name: c.name || '',
          'Alternate Names': (c.alternateNames || []).join(', '),
          'Original Phone': c.originalPhone,
          'Normalized Phone (E.164)': c.normalizedPhone,
          'WhatsApp Recipient': c.whatsappRecipient,
          'Country Code': c.countryCode,
          Status: c.status,
          'Consent Status': c.consentStatus,
          'Duplicate Imports Merged': c.duplicateCount,
          'Import Source': c.importSource,
          'Import Date': c.importDate || '',
          Notes: c.notes || '',
          'Created At': formatTs(c.createdAt),
          'Updated At': formatTs(c.updatedAt),
        })),
      };

    case 'sent_accepted':
      return {
        fileName: 'Sent Accepted.xlsx',
        sheetName: 'Sent Accepted',
        rows: bundle.recipients
          .filter((r) => r.sentAccepted || r.lifecycleStage === 'sent_accepted' || r.lifecycleStage === 'delivered' || r.lifecycleStage === 'read')
          .map((r) => ({
            'Campaign ID': r.campaignId,
            'Campaign Name': campaignNameMap.get(r.campaignId) || '',
            Name: r.contactName || '',
            'Original Phone': r.originalPhone || '',
            'Normalized Phone': r.normalizedPhone,
            'Lifecycle Stage': r.lifecycleStage,
            'Sent Accepted': r.sentAccepted ? 'Yes' : 'No',
            Delivered: r.delivered ? 'Yes' : 'No',
            Read: r.read ? 'Yes' : 'No',
            'Last Message ID': r.lastMessageId || '',
            'Attempt Count': r.attemptCount,
            'Attempt History': summarizeAttempts(r.id),
            'Updated At': formatTs(r.updatedAt),
          })),
      };

    case 'delivered':
      return {
        fileName: 'Delivered.xlsx',
        sheetName: 'Delivered',
        rows: bundle.recipients
          .filter((r) => r.delivered || r.lifecycleStage === 'delivered' || r.lifecycleStage === 'read')
          .map((r) => ({
            'Campaign ID': r.campaignId,
            'Campaign Name': campaignNameMap.get(r.campaignId) || '',
            Name: r.contactName || '',
            'Original Phone': r.originalPhone || '',
            'Normalized Phone': r.normalizedPhone,
            'Lifecycle Stage': r.lifecycleStage,
            Read: r.read ? 'Yes' : 'No',
            'Last Message ID': r.lastMessageId || '',
            'Attempt History': summarizeAttempts(r.id),
            'Updated At': formatTs(r.updatedAt),
          })),
      };

    case 'read':
      return {
        fileName: 'Read.xlsx',
        sheetName: 'Read',
        rows: bundle.recipients
          .filter((r) => r.read || r.lifecycleStage === 'read')
          .map((r) => ({
            'Campaign ID': r.campaignId,
            'Campaign Name': campaignNameMap.get(r.campaignId) || '',
            Name: r.contactName || '',
            'Original Phone': r.originalPhone || '',
            'Normalized Phone': r.normalizedPhone,
            'Last Message ID': r.lastMessageId || '',
            'Attempt History': summarizeAttempts(r.id),
            'Updated At': formatTs(r.updatedAt),
          })),
      };

    case 'failed':
      return {
        fileName: 'Failed.xlsx',
        sheetName: 'Failed',
        rows: bundle.recipients
          .filter((r) => r.lifecycleStage === 'failed' || r.lifecycleStage === 'unknown' || r.manualReviewRequired)
          .map((r) => ({
            'Campaign ID': r.campaignId,
            'Campaign Name': campaignNameMap.get(r.campaignId) || '',
            Name: r.contactName || '',
            'Original Phone': r.originalPhone || '',
            'Normalized Phone': r.normalizedPhone,
            Status: r.lifecycleStage,
            'Failure Category': r.failureCategory,
            'Error Code': r.lastErrorCode || '',
            'Error Reason': r.lastErrorMessage || '',
            'Attempt Count': r.attemptCount,
            'Attempt History': summarizeAttempts(r.id),
            'Updated At': formatTs(r.updatedAt),
          })),
      };

    case 'invalid_numbers':
      return {
        fileName: 'Invalid Numbers.xlsx',
        sheetName: 'Invalid Numbers',
        rows: bundle.importRows
          .filter((ir) => ir.classification === 'invalid' || ir.classification === 'manual_review')
          .map((ir) => ({
            'Import Job ID': ir.importJobId,
            'File Name': ir.fileName || '',
            'Row Index': ir.rowIndex,
            'Raw Name': ir.rawName || '',
            'Original Phone': ir.rawPhone,
            Classification: ir.classification,
            Reason: ir.reason,
            'Created At': formatTs(ir.createdAt),
          })),
      };

    case 'pending':
      return {
        fileName: 'Pending.xlsx',
        sheetName: 'Pending',
        rows: bundle.recipients
          .filter((r) => r.lifecycleStage === 'pending')
          .map((r) => ({
            'Campaign ID': r.campaignId,
            'Campaign Name': campaignNameMap.get(r.campaignId) || '',
            Name: r.contactName || '',
            'Original Phone': r.originalPhone || '',
            'Normalized Phone': r.normalizedPhone,
            'Attempt Count': r.attemptCount,
            'Created At': formatTs(r.createdAt),
          })),
      };

    case 'duplicate_imports':
      return {
        fileName: 'Duplicate Imports.xlsx',
        sheetName: 'Duplicate Imports',
        rows: bundle.importRows
          .filter((ir) => ir.classification === 'duplicate')
          .map((ir) => ({
            'Import Job ID': ir.importJobId,
            'File Name': ir.fileName || '',
            'Row Index': ir.rowIndex,
            'Raw Name': ir.rawName || '',
            'Original Phone': ir.rawPhone,
            'Normalized Phone': ir.normalizedPhone || '',
            'Matched Contact ID': ir.matchedContactId || '',
            Merged: ir.merged ? 'Yes' : 'No',
            Reason: ir.reason,
            'Created At': formatTs(ir.createdAt),
          })),
      };

    case 'campaign_summary':
      return {
        fileName: 'Campaign Summary.xlsx',
        sheetName: 'Campaign Summary',
        rows: bundle.campaigns.map((c) => ({
          'Campaign ID': c.id,
          Name: c.name,
          Status: c.status,
          'Pause Reason': c.pauseReason || '',
          'Template Name': c.templateName || '',
          'Send Rate / Min': c.sendRatePerMinute,
          'Total Targeted': c.totalTargeted,
          'Sent / Accepted': c.sentAcceptedCount,
          Delivered: c.deliveredCount,
          Read: c.readCount,
          Failed: c.failedCount,
          Pending: c.pendingCount,
          Unknown: c.unknownCount,
          'Manually Sent': c.manuallySentCount,
          'Started At': c.startedAt || '',
          'Completed At': c.completedAt || '',
          'Created At': formatTs(c.createdAt),
        })),
      };

    case 'sender_usage':
      return {
        fileName: 'Sender Usage Report.xlsx',
        sheetName: 'Sender Usage',
        rows: bundle.senders.map((s) => {
          const senderCampaigns = bundle.campaigns.filter((c) => c.senderId === s.id);
          const sentSum = senderCampaigns.reduce((acc, c) => acc + c.sentAcceptedCount, 0);
          return {
            'Sender ID': s.id,
            'Display Name': s.displayName,
            'Phone Number': s.phoneNumber || '',
            'Phone Number ID': s.phoneNumberId,
            'WABA ID': s.wabaId || '',
            'Connection Status': s.connectionStatus,
            'Quality Rating': s.qualityRating || 'Unavailable',
            'Messaging Limit Tier': s.messagingLimitTier || 'Unavailable',
            'API Health': s.apiHealth || 'Unknown',
            'Campaigns Used': senderCampaigns.length,
            'Messages Accepted': sentSum,
            'Last Checked': s.lastCheckedAt || '',
            'Last Error': s.lastError || '',
          };
        }),
      };
  }
}

export function generateExcelWorkbookBuffer(
  key: ReportKey,
  bundle: ReportDataBundle
): { fileName: string; buffer: Uint8Array; rowCount: number } {
  const { fileName, sheetName, rows } = buildReportRows(key, bundle);
  const safeRows =
    rows.length > 0
      ? rows
      : [{ Notice: 'No records matched this report filter at export time.' }];

  const worksheet = XLSX.utils.json_to_sheet(safeRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  const out = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  return {
    fileName,
    buffer: new Uint8Array(out),
    rowCount: rows.length,
  };
}

export function downloadExcelReport(key: ReportKey, bundle: ReportDataBundle): number {
  const { fileName, buffer, rowCount } = generateExcelWorkbookBuffer(key, bundle);
  const blob = new Blob([buffer as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return rowCount;
}
