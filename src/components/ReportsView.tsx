import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, Download, CheckCircle2 } from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import { buildReportRows, downloadExcelReport, type ReportKey } from '../lib/excelReports';

const REPORT_CATALOG: Array<{ key: ReportKey; title: string; description: string }> = [
  { key: 'all_contacts', title: '1. All Contacts.xlsx', description: 'Unique normalized contacts, original phone inputs, alternate names, consent, and duplicate counts.' },
  { key: 'sent_accepted', title: '2. Sent Accepted.xlsx', description: 'Recipients accepted by WhatsApp Cloud API including message IDs and attempt history.' },
  { key: 'delivered', title: '3. Delivered.xlsx', description: 'Recipients confirmed delivered via Meta webhook events.' },
  { key: 'read', title: '4. Read.xlsx', description: 'Recipients confirmed read by guest devices.' },
  { key: 'failed', title: '5. Failed.xlsx', description: 'Failed deliveries, unknown outcomes, error codes, and attempt history.' },
  { key: 'invalid_numbers', title: '6. Invalid Numbers.xlsx', description: 'Malformed or rejected phone entries from Excel, CSV, and VCF imports.' },
  { key: 'pending', title: '7. Pending.xlsx', description: 'Recipients still queued or waiting to be processed in campaigns.' },
  { key: 'duplicate_imports', title: '8. Duplicate Imports.xlsx', description: 'Duplicate import rows detected and merged across all upload jobs.' },
  { key: 'campaign_summary', title: '9. Campaign Summary.xlsx', description: 'Aggregate lifecycle counts, rates, pause reasons, and timestamps per campaign.' },
  { key: 'sender_usage', title: '10. Sender Usage Report.xlsx', description: 'Sender Phone Number IDs, connection status, quality ratings, and accepted counts.' },
];

export function ReportsView() {
  const {
    contacts,
    campaigns,
    campaignRecipients,
    messageAttempts,
    importRows,
    senders,
  } = useWedding();

  const [lastDownloaded, setLastDownloaded] = useState<string | null>(null);

  const bundle = useMemo(
    () => ({
      contacts,
      campaigns,
      recipients: campaignRecipients,
      attempts: messageAttempts,
      importRows,
      senders,
    }),
    [contacts, campaigns, campaignRecipients, messageAttempts, importRows, senders]
  );

  const handleDownload = (key: ReportKey, title: string) => {
    const count = downloadExcelReport(key, bundle);
    setLastDownloaded(`Downloaded ${title} (${count} record${count === 1 ? '' : 's'})`);
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-display font-bold text-white">Excel Reports Center</h1>
        <p className="text-sm text-slate-400">
          Every report below is generated directly from live Firestore collections with original inputs, canonical +91 numbers, timestamps, and attempt history.
        </p>
      </div>

      {lastDownloaded && (
        <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{lastDownloaded}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {REPORT_CATALOG.map((item) => {
          const preview = buildReportRows(item.key, bundle);
          return (
            <div
              key={item.key}
              className="glass-panel glass-panel-hover rounded-xl p-5 flex items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#00FFFF] shrink-0" />
                  <h2 className="text-sm font-semibold text-white truncate">{item.title}</h2>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{item.description}</p>
                <div className="text-[11px] font-mono-tabular text-slate-500">
                  {preview.rows.length.toLocaleString()} matching record(s)
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleDownload(item.key, item.title)}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-[#00FFFF]/50 bg-slate-900/70 text-xs font-medium text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#00FFFF]" />
                Download
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
