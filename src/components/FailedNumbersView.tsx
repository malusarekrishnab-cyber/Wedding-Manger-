import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  Edit3,
  RotateCcw,
  CheckCircle,
  Download,
  X,
  Check,
  AlertCircle,
} from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import { normalizeIndianPhone } from '../lib/phoneNormalizer';
import {
  syncQueueJobToFirestore,
  upsertContact,
  writeAuditLog,
} from '../lib/firestoreService';
import { downloadExcelReport } from '../lib/excelReports';
import type { CampaignRecipientRecord, ImportRowRecord } from '../types/wedding';
import type { PersistedCampaignJob } from '../../server/campaignQueue';

type CategoryTab =
  | 'all'
  | 'invalid_format'
  | 'recipient_failure'
  | 'account_error'
  | 'unknown_outcome'
  | 'manual_review';

export function FailedNumbersView() {
  const {
    user,
    contacts,
    campaigns,
    campaignRecipients,
    messageAttempts,
    importRows,
    senders,
    dashboardFilter,
    clearDashboardFilter,
    getIdToken,
  } = useWedding();

  const initialTab: CategoryTab =
    dashboardFilter === 'invalid_numbers'
      ? 'invalid_format'
      : dashboardFilter === 'unknown_status'
        ? 'unknown_outcome'
        : dashboardFilter === 'manual_review'
          ? 'manual_review'
          : 'all';

  const [tab, setTab] = useState<CategoryTab>(initialTab);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingRec, setEditingRec] = useState<{
    type: 'recipient' | 'import';
    id: string;
    name: string;
    phone: string;
    contactId?: string;
    importSource?: string;
  } | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const liveNorm = useMemo(() => normalizeIndianPhone(newPhone), [newPhone]);
  const campaignMap = useMemo(() => new Map(campaigns.map((c) => [c.id, c.name])), [campaigns]);

  const failedRecipients = useMemo(
    () =>
      campaignRecipients.filter(
        (r) =>
          r.lifecycleStage === 'failed' ||
          r.lifecycleStage === 'unknown' ||
          r.manualReviewRequired
      ),
    [campaignRecipients]
  );

  const invalidImportRows = useMemo(
    () =>
      importRows.filter(
        (ir) => ir.classification === 'invalid' || ir.classification === 'manual_review'
      ),
    [importRows]
  );

  const visibleRecipients = useMemo(() => {
    if (tab === 'invalid_format') return [];
    if (tab === 'all') return failedRecipients;
    if (tab === 'unknown_outcome') {
      return failedRecipients.filter((r) => r.lifecycleStage === 'unknown' || r.failureCategory === 'unknown_outcome');
    }
    if (tab === 'manual_review') {
      return failedRecipients.filter((r) => r.manualReviewRequired || r.failureCategory === 'manual_review');
    }
    return failedRecipients.filter((r) => r.failureCategory === tab);
  }, [failedRecipients, tab]);

  const visibleImports = useMemo(() => {
    if (tab === 'recipient_failure' || tab === 'account_error' || tab === 'unknown_outcome') {
      return [];
    }
    if (tab === 'invalid_format') {
      return invalidImportRows.filter((ir) => ir.classification === 'invalid');
    }
    if (tab === 'manual_review') {
      return invalidImportRows.filter((ir) => ir.classification === 'manual_review');
    }
    return invalidImportRows;
  }, [invalidImportRows, tab]);

  const handleMarkManuallySent = async (rec: CampaignRecipientRecord) => {
    if (!user) return;
    setActionNotice(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/campaigns/${encodeURIComponent(rec.campaignId)}/manual-sent`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ recipientId: rec.id }),
      });
      const data = (await res.json()) as { job?: PersistedCampaignJob };
      if (res.ok && data.job) {
        await syncQueueJobToFirestore(user.uid, data.job);
      }
      await writeAuditLog(
        user.uid,
        user.email || 'admin',
        'MARK_MANUALLY_SENT',
        'campaignRecipient',
        rec.id,
        `Marked ${rec.normalizedPhone} as manually sent`
      );
      setActionNotice(`Marked ${rec.normalizedPhone} as manually sent.`);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Failed to mark manually sent.');
    }
  };

  const handleRetryRecipients = async (recList: CampaignRecipientRecord[]) => {
    if (!user || recList.length === 0) return;
    setActionNotice(null);
    const byCampaign = new Map<string, string[]>();
    for (const r of recList) {
      const arr = byCampaign.get(r.campaignId) || [];
      arr.push(r.id);
      byCampaign.set(r.campaignId, arr);
    }

    try {
      const token = await getIdToken();
      for (const [campId, ids] of byCampaign.entries()) {
        const res = await fetch(`/api/campaigns/${encodeURIComponent(campId)}/retry`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ recipientIds: ids }),
        });
        const data = (await res.json()) as { job?: PersistedCampaignJob };
        if (res.ok && data.job) {
          await syncQueueJobToFirestore(user.uid, data.job);
        }
      }
      setActionNotice(`Queued ${recList.length} recipient(s) for safe retry.`);
      setSelectedIds(new Set());
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Retry failed.');
    }
  };

  const handleSaveFixedNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editingRec || !liveNorm.isValid || !liveNorm.normalizedE164 || !liveNorm.whatsappRecipient) {
      return;
    }
    setSavingEdit(true);
    try {
      await upsertContact(user.uid, {
        name: newName.trim(),
        originalPhone: newPhone.trim(),
        normalizedPhone: liveNorm.normalizedE164,
        whatsappRecipient: liveNorm.whatsappRecipient,
        importSource: editingRec.importSource || 'manual_fix',
        consentStatus: 'opted_in',
        status: 'eligible',
        previousContactId: editingRec.contactId,
      });
      await writeAuditLog(
        user.uid,
        user.email || 'admin',
        'FIX_FAILED_NUMBER',
        'contact',
        liveNorm.whatsappRecipient,
        `Fixed number to ${liveNorm.normalizedE164}`
      );
      setEditingRec(null);
      setActionNotice(`Saved corrected number ${liveNorm.normalizedE164} to Contacts.`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExport = () => {
    downloadExcelReport('failed', {
      contacts,
      campaigns,
      recipients: campaignRecipients,
      attempts: messageAttempts,
      importRows,
      senders,
    });
  };

  const tabs: Array<{ id: CategoryTab; label: string }> = [
    { id: 'all', label: 'All Issues' },
    { id: 'invalid_format', label: 'Invalid Format' },
    { id: 'recipient_failure', label: 'Recipient Failure' },
    { id: 'account_error', label: 'Account / API Error' },
    { id: 'unknown_outcome', label: 'Unknown Outcome' },
    { id: 'manual_review', label: 'Manual Review' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-display font-bold text-white">Failed & Review Numbers Manager</h1>
          <p className="text-sm text-slate-400">
            Inspect invalid import formats, delivery failures, account errors, and uncertain outcomes with safe retry and manual completion controls.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() =>
                void handleRetryRecipients(failedRecipients.filter((r) => selectedIds.has(r.id)))
              }
              className="px-3.5 py-2 rounded-lg border border-[#00FFFF]/40 text-[#00FFFF] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry Selected ({selectedIds.size})
            </button>
          )}
          <button
            type="button"
            onClick={handleExport}
            className="px-4 py-2 rounded-lg border border-slate-700 bg-slate-900/70 text-xs font-medium text-slate-200 hover:border-[#B026FF]/40 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3 rounded-lg border border-[#00FFFF]/30 bg-[#00FFFF]/10 text-xs text-slate-100">
          {actionNotice}
        </div>
      )}

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 glass-panel rounded-xl">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              clearDashboardFilter();
              setTab(t.id);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === t.id
                ? 'cyan-purple-gradient text-white border border-[#00FFFF]/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Campaign Delivery / Account / Unknown Failures */}
      {visibleRecipients.length > 0 && (
        <div className="glass-panel rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Campaign Delivery Failures & Uncertain Outcomes ({visibleRecipients.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400 bg-slate-900/50">
                  <th className="py-2.5 px-3 w-8"></th>
                  <th className="py-2.5 px-3">Guest</th>
                  <th className="py-2.5 px-3">Normalized / Original</th>
                  <th className="py-2.5 px-3">Campaign</th>
                  <th className="py-2.5 px-3">Category & Code</th>
                  <th className="py-2.5 px-3">Failure Reason</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {visibleRecipients.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(r.id)}
                        onChange={() => {
                          const next = new Set(selectedIds);
                          if (next.has(r.id)) next.delete(r.id);
                          else next.add(r.id);
                          setSelectedIds(next);
                        }}
                        className="accent-[#00FFFF] cursor-pointer"
                      />
                    </td>
                    <td className="py-2.5 px-3 text-slate-200">
                      {r.contactName || <span className="text-slate-500 italic">Unnamed</span>}
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular">
                      <div className="text-[#00FFFF]">{r.normalizedPhone}</div>
                      <div className="text-[11px] text-slate-500">{r.originalPhone}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {campaignMap.get(r.campaignId) || r.campaignId}
                      <div className="text-[11px] text-slate-500 font-mono-tabular">
                        Attempts: {r.attemptCount}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="text-rose-300 font-medium">{r.failureCategory.replace(/_/g, ' ')}</div>
                      {r.lastErrorCode && (
                        <div className="text-[11px] font-mono-tabular text-slate-500">Code: {r.lastErrorCode}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300 max-w-[260px]">
                      {r.lastErrorMessage || 'Unknown status — awaiting Meta confirmation'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          title="Edit number"
                          onClick={() => {
                            setEditingRec({
                              type: 'recipient',
                              id: r.id,
                              name: r.contactName || '',
                              phone: r.originalPhone || r.normalizedPhone,
                              contactId: r.contactId,
                            });
                            setNewName(r.contactName || '');
                            setNewPhone(r.originalPhone || r.normalizedPhone);
                          }}
                          className="p-1.5 rounded border border-slate-700 text-slate-300 hover:text-[#00FFFF] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Retry"
                          onClick={() => void handleRetryRecipients([r])}
                          className="p-1.5 rounded border border-slate-700 text-slate-300 hover:text-[#00FFFF] cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Mark as Manually Sent"
                          onClick={() => void handleMarkManuallySent(r)}
                          className="px-2 py-1 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 text-[11px] cursor-pointer"
                        >
                          <CheckCircle className="w-3 h-3 inline mr-1" />
                          Manual Sent
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Invalid & Manual Review Import Rows */}
      {visibleImports.length > 0 && (
        <div className="glass-panel rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Invalid & Manual Review Import Rows ({visibleImports.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400 bg-slate-900/50">
                  <th className="py-2.5 px-3">Guest Name</th>
                  <th className="py-2.5 px-3">Original Phone</th>
                  <th className="py-2.5 px-3">Import File</th>
                  <th className="py-2.5 px-3">Classification</th>
                  <th className="py-2.5 px-3">Rejection Reason</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {visibleImports.slice(0, 150).map((ir: ImportRowRecord) => (
                  <tr key={ir.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 text-slate-200">{ir.rawName || '—'}</td>
                    <td className="py-2.5 px-3 font-mono-tabular text-rose-300">{ir.rawPhone || '—'}</td>
                    <td className="py-2.5 px-3 text-slate-400">{ir.fileName || ir.importJobId} (row {ir.rowIndex})</td>
                    <td className="py-2.5 px-3 text-amber-300 font-medium">{ir.classification.replace('_', ' ')}</td>
                    <td className="py-2.5 px-3 text-slate-300">{ir.reason}</td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRec({
                            type: 'import',
                            id: ir.id,
                            name: ir.rawName || '',
                            phone: ir.rawPhone,
                            importSource: ir.fileName || 'manual_fix',
                          });
                          setNewName(ir.rawName || '');
                          setNewPhone(ir.rawPhone);
                        }}
                        className="px-2.5 py-1 rounded border border-slate-700 hover:border-[#00FFFF]/50 text-xs text-slate-200 cursor-pointer"
                      >
                        Fix & Save Contact
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {visibleRecipients.length === 0 && visibleImports.length === 0 && (
        <div className="glass-panel rounded-xl p-12 text-center space-y-2">
          <AlertOctagon className="w-7 h-7 text-slate-500 mx-auto" />
          <p className="text-sm text-slate-300">No failed, invalid, or manual-review numbers in this category.</p>
        </div>
      )}

      {/* Edit / Fix Phone Modal */}
      {editingRec && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="glass-panel max-w-md w-full rounded-2xl p-6 space-y-4 border border-slate-700">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Correct Indian Mobile Number</h2>
              <button type="button" onClick={() => setEditingRec(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveFixedNumber(e)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-300">Guest Name (optional)</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-300">Corrected Mobile Number *</label>
                <input
                  type="text"
                  required
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm font-mono-tabular text-white"
                />
                <div className={`text-xs flex items-center gap-1.5 ${liveNorm.isValid ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {liveNorm.isValid ? <Check className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                  <span className="font-mono-tabular">
                    {liveNorm.isValid ? `Valid: ${liveNorm.normalizedE164}` : liveNorm.reason}
                  </span>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingRec(null)} className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || !liveNorm.isValid}
                  className="px-4 py-2 rounded-lg btn-primary-accent text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingEdit ? 'Saving...' : 'Save Corrected Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
