import React from 'react';
import { ArrowRight, CheckCircle2, Circle, AlertTriangle } from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import type { DashboardMetricFilter } from '../types/wedding';

export function DashboardView() {
  const {
    contacts,
    importRows,
    campaigns,
    campaignRecipients,
    mediaAssets,
    senders,
    openFilteredView,
    setActiveTab,
    dataLoading,
  } = useWedding();

  // Compute authentic metrics directly from Firestore records (never hardcoded)
  const uniqueContactsCount = contacts.length;
  const duplicateImportCount = importRows.filter((r) => r.classification === 'duplicate').length;
  const invalidNumbersCount = importRows.filter((r) => r.classification === 'invalid').length;
  const manualReviewImportCount = importRows.filter((r) => r.classification === 'manual_review').length;

  const sentAcceptedCount = campaignRecipients.filter(
    (r) => r.sentAccepted || r.lifecycleStage === 'sent_accepted' || r.lifecycleStage === 'delivered' || r.lifecycleStage === 'read'
  ).length;
  const deliveredCount = campaignRecipients.filter(
    (r) => r.delivered || r.lifecycleStage === 'delivered' || r.lifecycleStage === 'read'
  ).length;
  const readCount = campaignRecipients.filter(
    (r) => r.read || r.lifecycleStage === 'read'
  ).length;
  const failedCount = campaignRecipients.filter((r) => r.lifecycleStage === 'failed').length;
  const pendingCount = campaignRecipients.filter((r) => r.lifecycleStage === 'pending').length;
  const unknownCount = campaignRecipients.filter((r) => r.lifecycleStage === 'unknown').length;
  const manualReviewRecipientCount = campaignRecipients.filter((r) => r.manualReviewRequired).length;
  const manualReviewTotal = manualReviewImportCount + manualReviewRecipientCount;

  // Total contacts represents unique contacts + duplicate records merged, or total unique + flagged
  const totalContactsCount = uniqueContactsCount + duplicateImportCount;

  const stats: Array<{
    key: DashboardMetricFilter;
    label: string;
    value: number;
    subtitle: string;
    accent: 'cyan' | 'purple' | 'emerald' | 'amber' | 'rose' | 'slate';
  }> = [
    {
      key: 'total_contacts',
      label: 'Total Contacts',
      value: totalContactsCount,
      subtitle: 'Unique + merged duplicate imports',
      accent: 'cyan',
    },
    {
      key: 'unique_contacts',
      label: 'Unique Contacts',
      value: uniqueContactsCount,
      subtitle: 'Canonical +91 numbers',
      accent: 'cyan',
    },
    {
      key: 'sent_accepted',
      label: 'Sent / Accepted',
      value: sentAcceptedCount,
      subtitle: 'Stage 1 · Meta API accepted',
      accent: 'purple',
    },
    {
      key: 'delivered',
      label: 'Delivered',
      value: deliveredCount,
      subtitle: 'Stage 2 · Confirmed by webhook',
      accent: 'emerald',
    },
    {
      key: 'read',
      label: 'Read',
      value: readCount,
      subtitle: 'Stage 3 · Opened by guest',
      accent: 'emerald',
    },
    {
      key: 'failed',
      label: 'Failed',
      value: failedCount,
      subtitle: 'Delivery or API rejection',
      accent: 'rose',
    },
    {
      key: 'pending',
      label: 'Pending',
      value: pendingCount,
      subtitle: 'Queued in active campaigns',
      accent: 'amber',
    },
    {
      key: 'invalid_numbers',
      label: 'Invalid Numbers',
      value: invalidNumbersCount,
      subtitle: 'Rejected during import',
      accent: 'rose',
    },
    {
      key: 'duplicate_imports',
      label: 'Duplicate Import Records',
      value: duplicateImportCount,
      subtitle: 'Deduplicated rows tracked',
      accent: 'purple',
    },
    {
      key: 'unknown_status',
      label: 'Unknown Status',
      value: unknownCount,
      subtitle: 'Awaiting Meta webhook',
      accent: 'slate',
    },
    {
      key: 'manual_review',
      label: 'Manual Review',
      value: manualReviewTotal,
      subtitle: 'Ambiguous or paused entries',
      accent: 'amber',
    },
  ];

  const accentText: Record<string, string> = {
    cyan: 'text-[#00FFFF]',
    purple: 'text-[#d98cff]',
    emerald: 'text-emerald-400',
    amber: 'text-amber-400',
    rose: 'text-rose-400',
    slate: 'text-slate-300',
  };

  const hasCard = mediaAssets.some((m) => m.role === 'invitation_card');
  const hasConnectedSender = senders.some((s) => s.connectionStatus === 'connected');
  const hasCampaign = campaigns.length > 0;

  const setupSteps = [
    {
      done: uniqueContactsCount > 0,
      label: 'Import Excel, CSV, or Android VCF contacts',
      action: () => setActiveTab('import'),
      cta: 'Import Contacts',
    },
    {
      done: hasCard,
      label: 'Upload wedding invitation card and up to 2 photos',
      action: () => setActiveTab('studio'),
      cta: 'Open Studio',
    },
    {
      done: hasConnectedSender,
      label: 'Connect official WhatsApp Business Platform sender',
      action: () => setActiveTab('senders'),
      cta: 'Sender Manager',
    },
    {
      done: hasCampaign,
      label: 'Create and launch a controlled campaign',
      action: () => setActiveTab('campaigns'),
      cta: 'Campaigns',
    },
  ];

  return (
    <div className="space-y-8">
      {/* Hero Summary Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-display font-bold text-white tracking-tight">
            Invitation Operations Overview
          </h1>
          <p className="text-sm text-slate-400">
            Click any metric below to inspect the underlying contacts, import audits, or message attempts in Firestore.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className="px-4 py-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-[#00FFFF]/40 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Import Contacts
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className="px-4 py-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-[#B026FF]/40 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Export Excel Reports
          </button>
        </div>
      </div>

      {/* Warning if no sender connected */}
      {!hasConnectedSender && !dataLoading && (
        <div className="glass-panel rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-amber-500/30">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-white">WhatsApp Business Platform sender not connected</p>
              <p className="text-xs text-slate-400">
                Live WhatsApp sending requires an eligible Business Phone Number ID and server-side WHATSAPP_ACCESS_TOKEN secret.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('senders')}
            className="px-3.5 py-2 rounded-lg border border-amber-400/40 bg-amber-500/10 text-amber-200 text-xs font-medium hover:bg-amber-500/20 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Configure Sender
          </button>
        </div>
      )}

      {/* 11 Clickable Real-Time Statistics */}
      <section aria-label="Real-time Firestore metrics">
        {dataLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="glass-panel rounded-xl p-5 h-28 animate-pulse bg-slate-900/50" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {stats.map((stat) => (
              <button
                key={stat.key}
                type="button"
                onClick={() => openFilteredView(stat.key)}
                className="glass-panel glass-panel-hover rounded-xl p-5 text-left flex flex-col justify-between gap-3 cursor-pointer group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-400">{stat.label}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-[#00FFFF] transition-colors" />
                </div>
                <div className={`text-3xl font-mono-tabular font-semibold ${accentText[stat.accent]}`}>
                  {stat.value.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500">{stat.subtitle}</div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Lifecycle Funnel & Setup Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Cumulative Message Lifecycle Stages */}
        <section className="lg:col-span-7 glass-panel rounded-xl p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">Message Delivery Lifecycle</h2>
            <p className="text-xs text-slate-400">
              Sent / Accepted, Delivered, and Read are progressive lifecycle stages—a Read message is also counted in Delivered and Sent / Accepted.
            </p>
          </div>

          <div className="space-y-4">
            {[
              { label: 'Sent / Accepted by Meta API', count: sentAcceptedCount, total: Math.max(1, campaignRecipients.length), color: 'bg-[#B026FF]' },
              { label: 'Delivered to Guest Device', count: deliveredCount, total: Math.max(1, campaignRecipients.length), color: 'bg-[#00FFFF]' },
              { label: 'Read by Guest', count: readCount, total: Math.max(1, campaignRecipients.length), color: 'bg-emerald-400' },
              { label: 'Failed / Undeliverable', count: failedCount, total: Math.max(1, campaignRecipients.length), color: 'bg-rose-500' },
            ].map((stage) => {
              const pct = campaignRecipients.length > 0 ? Math.round((stage.count / stage.total) * 100) : 0;
              return (
                <div key={stage.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">{stage.label}</span>
                    <span className="font-mono-tabular text-slate-200">
                      {stage.count.toLocaleString()} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800/90 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${stage.color} transition-all duration-300`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Operational Readiness Checklist */}
        <section className="lg:col-span-5 glass-panel rounded-xl p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">Campaign Readiness</h2>
            <p className="text-xs text-slate-400">Complete these steps before launching an invitation batch.</p>
          </div>

          <div className="divide-y divide-slate-800/70">
            {setupSteps.map((step) => (
              <div key={step.label} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {step.done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-600 shrink-0" />
                  )}
                  <span className={`text-xs ${step.done ? 'text-slate-200' : 'text-slate-400'}`}>
                    {step.label}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={step.action}
                  className="text-xs font-medium text-[#00FFFF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {step.cta}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
