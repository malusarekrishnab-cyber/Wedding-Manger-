import React, { useMemo, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  Plus,
  Download,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import {
  createCampaignWithRecipients,
  syncQueueJobToFirestore,
  writeAuditLog,
} from '../lib/firestoreService';
import { downloadExcelReport } from '../lib/excelReports';
import type { CampaignRecord } from '../types/wedding';
import type { PersistedCampaignJob } from '../../server/campaignQueue';

export function CampaignsView() {
  const {
    user,
    contacts,
    campaigns,
    campaignRecipients,
    messageAttempts,
    importRows,
    senders,
    templates,
    mediaAssets,
    adminSettings,
    dashboardFilter,
    clearDashboardFilter,
    getIdToken,
  } = useWedding();

  const [createOpen, setCreateOpen] = useState(false);
  const [campName, setCampName] = useState('');
  const [campDesc, setCampDesc] = useState('');
  const [campSenderId, setCampSenderId] = useState(senders[0]?.id || '');
  const [campTemplateId, setCampTemplateId] = useState(templates[0]?.id || '');
  const [campRate, setCampRate] = useState(adminSettings?.maxPerMinute || 20);
  const [creating, setCreating] = useState(false);

  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [recipientStageFilter, setRecipientStageFilter] = useState<string>('all');
  const [selectedRecipientIds, setSelectedRecipientIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const activeCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) || campaigns[0] || null,
    [campaigns, selectedCampaignId]
  );

  const eligibleContacts = useMemo(
    () =>
      contacts.filter(
        (c) =>
          c.consentStatus !== 'opted_out' &&
          /^91[6-9]\d{9}$/.test(c.whatsappRecipient)
      ),
    [contacts]
  );

  const activeRecipients = useMemo(() => {
    let list = activeCampaign
      ? campaignRecipients.filter((r) => r.campaignId === activeCampaign.id)
      : campaignRecipients;

    const effectiveFilter =
      dashboardFilter === 'sent_accepted' ||
      dashboardFilter === 'delivered' ||
      dashboardFilter === 'read' ||
      dashboardFilter === 'pending'
        ? dashboardFilter
        : recipientStageFilter;

    if (effectiveFilter === 'sent_accepted') {
      list = list.filter((r) => r.sentAccepted || r.lifecycleStage === 'sent_accepted' || r.lifecycleStage === 'delivered' || r.lifecycleStage === 'read');
    } else if (effectiveFilter === 'delivered') {
      list = list.filter((r) => r.delivered || r.lifecycleStage === 'delivered' || r.lifecycleStage === 'read');
    } else if (effectiveFilter === 'read') {
      list = list.filter((r) => r.read || r.lifecycleStage === 'read');
    } else if (effectiveFilter !== 'all') {
      list = list.filter((r) => r.lifecycleStage === effectiveFilter);
    }

    return list;
  }, [activeCampaign, campaignRecipients, recipientStageFilter, dashboardFilter]);

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !campName.trim()) return;
    if (eligibleContacts.length === 0) {
      setActionError('No eligible opted-in contacts available. Import contacts first.');
      return;
    }

    const tpl = templates.find((t) => t.id === campTemplateId) || templates[0];
    setCreating(true);
    setActionError(null);
    try {
      const created = await createCampaignWithRecipients({
        uid: user.uid,
        actorEmail: user.email || 'admin',
        name: campName.trim(),
        description: campDesc.trim(),
        senderId: campSenderId || senders[0]?.id || '',
        templateName: tpl?.name || 'wedding_invitation_card',
        templateLanguage: tpl?.language || 'en',
        messageBody: tpl?.bodyText || 'Wedding Invitation',
        mediaAssetIds: mediaAssets.map((m) => m.id),
        sendRatePerMinute: campRate,
        contacts: eligibleContacts,
      });
      setSelectedCampaignId(created.id);
      setCreateOpen(false);
      setCampName('');
      setCampDesc('');
      setActionSuccess(`Created campaign "${created.name}" with ${created.totalTargeted} unique recipients. Click Start when ready.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create campaign.');
    } finally {
      setCreating(false);
    }
  };

  const callQueueApi = async (
    camp: CampaignRecord,
    endpoint: 'start' | 'pause' | 'stop' | 'ready' | 'resume' | 'retry',
    extraBody?: Record<string, unknown>
  ) => {
    if (!user) return;
    setActionError(null);
    setActionSuccess(null);
    setBusyAction(true);
    try {
      const token = await getIdToken();
      let body: Record<string, unknown> = extraBody || {};

      if (endpoint === 'start') {
        const sender = senders.find((s) => s.id === camp.senderId) || senders[0];
        if (!sender?.phoneNumberId) {
          throw new Error('No WhatsApp Business sender Phone Number ID configured. Configure a sender in Sender Manager first.');
        }
        const tpl = templates.find((t) => t.name === camp.templateName);
        const cardAsset = mediaAssets.find((m) => m.role === 'invitation_card');
        const campRecs = campaignRecipients
          .filter((r) => r.campaignId === camp.id)
          .map((r) => ({
            recipientId: r.id,
            contactId: r.contactId,
            contactName: r.contactName || '',
            originalPhone: r.originalPhone || r.normalizedPhone,
            normalizedPhone: r.normalizedPhone,
            whatsappRecipient: r.whatsappRecipient,
            lifecycleStage: r.lifecycleStage,
            sentAccepted: r.sentAccepted,
            delivered: r.delivered,
            read: r.read,
            attemptCount: r.attemptCount,
            lastMessageId: r.lastMessageId,
            lastErrorCode: r.lastErrorCode,
            lastErrorMessage: r.lastErrorMessage,
            failureCategory: r.failureCategory,
            manualReviewRequired: r.manualReviewRequired,
          }));

        body = {
          name: camp.name,
          senderId: sender.id,
          phoneNumberId: sender.phoneNumberId,
          templateName: camp.templateName || 'wedding_invitation_card',
          templateLanguage: camp.templateLanguage || 'en',
          headerType: tpl?.headerType || (cardAsset ? 'IMAGE' : 'TEXT'),
          headerMediaUrl: cardAsset?.downloadUrl,
          carouselMediaUrls: mediaAssets.map((m) => m.downloadUrl),
          messageBody: camp.messageBody || '',
          sendRatePerMinute: camp.sendRatePerMinute,
          recipients: campRecs,
        };
      }

      const res = await fetch(`/api/campaigns/${encodeURIComponent(camp.id)}/${endpoint}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { job?: PersistedCampaignJob; error?: string; queuedCount?: number; skippedUncertain?: number };
      if (!res.ok) {
        throw new Error(data.error || `Campaign ${endpoint} failed`);
      }
      if (data.job) {
        await syncQueueJobToFirestore(user.uid, data.job);
      }
      await writeAuditLog(user.uid, user.email || 'admin', `CAMPAIGN_${endpoint.toUpperCase()}`, 'campaign', camp.id);

      if (endpoint === 'retry') {
        setActionSuccess(
          `Queued ${data.queuedCount || 0} failed recipient(s) for retry.${
            data.skippedUncertain ? ` Skipped ${data.skippedUncertain} uncertain outcome(s) pending webhook check.` : ''
          }`
        );
      } else {
        setActionSuccess(`Campaign "${camp.name}" updated (${endpoint}).`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to ${endpoint} campaign.`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleExportCampaign = () => {
    downloadExcelReport('campaign_summary', {
      contacts,
      campaigns,
      recipients: campaignRecipients,
      attempts: messageAttempts,
      importRows,
      senders,
    });
  };

  const progressPct = activeCampaign && activeCampaign.totalTargeted > 0
    ? Math.min(
        100,
        Math.round(
          ((activeCampaign.sentAcceptedCount +
            activeCampaign.failedCount +
            activeCampaign.manuallySentCount) /
            activeCampaign.totalTargeted) *
            100
        )
      )
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-display font-bold text-white">Campaign Controller</h1>
          <p className="text-sm text-slate-400">
            Explicit administrator-controlled persistent queue. One unique recipient per message; paused campaigns always wait for manual Resume.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCampaign}
            className="px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900/70 text-xs font-medium text-slate-200 hover:border-[#B026FF]/40 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Summary
          </button>
          <button
            type="button"
            onClick={() => {
              setCampSenderId(senders[0]?.id || '');
              setCampTemplateId(templates[0]?.id || '');
              setCreateOpen(true);
            }}
            className="px-4 py-2 rounded-lg btn-primary-accent text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Campaign
          </button>
        </div>
      </div>

      {actionError && (
        <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {campaigns.length === 0 ? (
        <div className="glass-panel rounded-xl p-12 text-center space-y-4">
          <p className="text-sm text-slate-300">No invitation campaigns created yet.</p>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="px-4 py-2 rounded-lg btn-primary-accent text-xs cursor-pointer"
          >
            Create First Campaign ({eligibleContacts.length} Eligible Contacts)
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Campaign List */}
          <div className="lg:col-span-4 glass-panel rounded-xl p-4 space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 px-2 pb-1">
              Campaign History ({campaigns.length})
            </h2>
            {campaigns.map((c) => {
              const selected = activeCampaign?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCampaignId(c.id)}
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                    selected
                      ? 'cyan-purple-gradient border-[#00FFFF]/40'
                      : 'border-slate-800/80 bg-[#050814]/50 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white truncate">{c.name}</span>
                    <span className="text-[11px] font-mono-tabular text-[#00FFFF] shrink-0">
                      {c.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                    {c.totalTargeted} targeted · {c.sentAcceptedCount} accepted · {c.failedCount} failed
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Campaign Controller */}
          {activeCampaign && (
            <div className="lg:col-span-8 space-y-5">
              <div className="glass-panel rounded-xl p-6 space-y-5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-xl font-display font-bold text-white">{activeCampaign.name}</h2>
                    <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                      <span>Status: <strong className="text-[#00FFFF]">{activeCampaign.status.replace(/_/g, ' ')}</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>Template: {activeCampaign.templateName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{activeCampaign.sendRatePerMinute} msg/min</span>
                    </div>
                  </div>

                  {/* Explicit Admin Controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    {(activeCampaign.status === 'draft' || activeCampaign.status === 'stopped') && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void callQueueApi(activeCampaign, 'start')}
                        className="px-4 py-2 rounded-lg btn-primary-accent text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Start
                      </button>
                    )}

                    {(activeCampaign.status === 'paused' || activeCampaign.status === 'ready_to_resume') && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void callQueueApi(activeCampaign, 'resume')}
                        className="px-4 py-2 rounded-lg btn-primary-accent text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Resume
                      </button>
                    )}

                    {activeCampaign.status === 'running' && (
                      <>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void callQueueApi(activeCampaign, 'pause')}
                          className="px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 text-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          Pause
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void callQueueApi(activeCampaign, 'stop')}
                          className="px-3.5 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" />
                          Stop
                        </button>
                      </>
                    )}

                    {activeCampaign.status === 'paused' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void callQueueApi(activeCampaign, 'ready')}
                        className="px-3.5 py-2 rounded-lg border border-[#00FFFF]/40 text-[#00FFFF] text-xs cursor-pointer"
                      >
                        Mark Ready to Resume
                      </button>
                    )}

                    {activeCampaign.failedCount > 0 && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void callQueueApi(activeCampaign, 'retry')}
                        className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-[#00FFFF]/40 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Retry Failed
                      </button>
                    )}
                  </div>
                </div>

                {activeCampaign.pauseReason && (
                  <div className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200">
                    {activeCampaign.pauseReason}
                  </div>
                )}

                {/* Progress Bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Queue Progress</span>
                    <span className="font-mono-tabular text-white">{progressPct}%</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#00FFFF] to-[#B026FF] transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Lifecycle Counts */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 pt-1">
                  {[
                    { label: 'Targeted', val: activeCampaign.totalTargeted, cls: 'text-white' },
                    { label: 'Sent / Accepted', val: activeCampaign.sentAcceptedCount, cls: 'text-[#d98cff]' },
                    { label: 'Delivered', val: activeCampaign.deliveredCount, cls: 'text-[#00FFFF]' },
                    { label: 'Read', val: activeCampaign.readCount, cls: 'text-emerald-400' },
                    { label: 'Failed', val: activeCampaign.failedCount, cls: 'text-rose-400' },
                    { label: 'Pending', val: activeCampaign.pendingCount, cls: 'text-amber-400' },
                    { label: 'Unknown', val: activeCampaign.unknownCount, cls: 'text-slate-300' },
                  ].map((m) => (
                    <div key={m.label} className="p-2.5 rounded-lg bg-[#050814]/60 border border-slate-800">
                      <div className="text-[10px] text-slate-400">{m.label}</div>
                      <div className={`text-lg font-mono-tabular font-semibold ${m.cls}`}>{m.val}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Recipient Lifecycle Table */}
              <div className="glass-panel rounded-xl overflow-hidden">
                <div className="p-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {['all', 'pending', 'sent_accepted', 'delivered', 'read', 'failed', 'unknown', 'manually_sent'].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          clearDashboardFilter();
                          setRecipientStageFilter(st);
                        }}
                        className={`px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                          (dashboardFilter || recipientStageFilter) === st
                            ? 'bg-[#00FFFF]/15 text-[#00FFFF] border border-[#00FFFF]/30'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {st.replace(/_/g, ' ')}
                      </button>
                    ))}
                  </div>
                  {selectedRecipientIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void callQueueApi(activeCampaign, 'retry', {
                          recipientIds: Array.from(selectedRecipientIds),
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-[#00FFFF]/40 text-[#00FFFF] text-xs cursor-pointer"
                    >
                      Retry Selected ({selectedRecipientIds.size})
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#070b1a] border-b border-slate-800 text-[11px] uppercase text-slate-400">
                      <tr>
                        <th className="py-2.5 px-3 w-8"></th>
                        <th className="py-2.5 px-3">Recipient</th>
                        <th className="py-2.5 px-3">Phone</th>
                        <th className="py-2.5 px-3">Stage</th>
                        <th className="py-2.5 px-3">Attempts</th>
                        <th className="py-2.5 px-3">Message ID / Error</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {activeRecipients.slice(0, 150).map((r) => (
                        <tr key={r.id} className="hover:bg-slate-800/30">
                          <td className="py-2.5 px-3">
                            {(r.lifecycleStage === 'failed' || r.lifecycleStage === 'unknown') && (
                              <input
                                type="checkbox"
                                checked={selectedRecipientIds.has(r.id)}
                                onChange={() => {
                                  const next = new Set(selectedRecipientIds);
                                  if (next.has(r.id)) next.delete(r.id);
                                  else next.add(r.id);
                                  setSelectedRecipientIds(next);
                                }}
                                className="accent-[#00FFFF] cursor-pointer"
                              />
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-200">
                            {r.contactName || <span className="text-slate-500 italic">Unnamed</span>}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-[#00FFFF]">{r.normalizedPhone}</td>
                          <td className="py-2.5 px-3 font-medium text-slate-200">
                            {r.lifecycleStage.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-slate-300">{r.attemptCount}</td>
                          <td className="py-2.5 px-3 font-mono-tabular text-slate-400 max-w-[260px] truncate">
                            {r.lastErrorMessage || r.lastMessageId || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create Campaign Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="glass-panel max-w-lg w-full rounded-2xl p-6 space-y-5 border border-slate-700">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">Create Invitation Campaign</h2>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateCampaign(e)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Campaign Name *</label>
                <input
                  type="text"
                  required
                  value={campName}
                  onChange={(e) => setCampName(e.target.value)}
                  placeholder="e.g. Phase 1 Family & Close Friends"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">WhatsApp Sender</label>
                  <select
                    value={campSenderId}
                    onChange={(e) => setCampSenderId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs text-white"
                  >
                    {senders.length === 0 && <option value="">No sender registered</option>}
                    {senders.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.displayName} ({s.connectionStatus})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">Template</label>
                  <select
                    value={campTemplateId}
                    onChange={(e) => setCampTemplateId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs text-white"
                  >
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.headerType})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Safe Sending Rate (messages per minute)
                </label>
                <input
                  type="number"
                  min={1}
                  max={250}
                  value={campRate}
                  onChange={(e) => setCampRate(Number(e.target.value))}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm font-mono-tabular text-white"
                />
              </div>

              <div className="p-3 rounded-lg bg-[#050814]/80 border border-slate-800 text-xs text-slate-300">
                Targeting <span className="font-mono-tabular text-[#00FFFF] font-semibold">{eligibleContacts.length}</span> unique eligible Indian mobile contacts (duplicates and opted-out contacts automatically excluded).
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg btn-primary-accent text-xs cursor-pointer disabled:opacity-50"
                >
                  {creating ? 'Creating...' : 'Create Draft Campaign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
