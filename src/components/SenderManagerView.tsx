import React, { useEffect, useState } from 'react';
import {
  Radio,
  Plus,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Trash2,
  Power,
  Webhook,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import {
  deleteSenderDoc,
  makeSafeId,
  saveSenderDoc,
  writeAuditLog,
} from '../lib/firestoreService';
import type { SenderRecord } from '../types/wedding';

interface HealthCheckResponse {
  configured: boolean;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasWebhookVerifyToken: boolean;
  graphVersion: string;
  senderCheck?: {
    ok: boolean;
    verifiedName?: string;
    displayPhoneNumber?: string;
    qualityRating?: string;
    messagingLimitTier?: string;
    error?: string;
  };
}

export function SenderManagerView() {
  const { user, senders, webhookEvents, getIdToken } = useWedding();

  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [saving, setSaving] = useState(false);

  const [health, setHealth] = useState<HealthCheckResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  const runHealthCheck = async (targetPhoneNumberId?: string) => {
    setCheckingHealth(true);
    setHealthError(null);
    try {
      const token = await getIdToken();
      const qs = targetPhoneNumberId
        ? `?phoneNumberId=${encodeURIComponent(targetPhoneNumberId)}`
        : '';
      const res = await fetch(`/api/whatsapp/health${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error(`Health check failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as HealthCheckResponse;
      setHealth(data);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Unable to check WhatsApp API health.');
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    if (user) {
      const firstId = senders[0]?.phoneNumberId;
      void runHealthCheck(firstId);
    }
  }, [user, senders.length]);

  const handleAddSender = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !displayName.trim() || !phoneNumberId.trim()) return;
    setSaving(true);
    try {
      const id = makeSafeId('snd');
      const token = await getIdToken();
      const res = await fetch(`/api/whatsapp/health?phoneNumberId=${encodeURIComponent(phoneNumberId.trim())}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const check = (await res.json()) as HealthCheckResponse;

      let connectionStatus: SenderRecord['connectionStatus'] = 'configured_pending_token';
      let lastError = '';
      if (!check.hasAccessToken) {
        connectionStatus = 'configured_pending_token';
        lastError = 'Server secret WHATSAPP_ACCESS_TOKEN is not configured.';
      } else if (check.senderCheck?.ok) {
        connectionStatus = 'connected';
      } else {
        connectionStatus = 'error';
        lastError = check.senderCheck?.error || 'Unable to verify sender with Meta Graph API.';
      }

      await saveSenderDoc(user.uid, {
        id,
        displayName: displayName.trim(),
        phoneNumber: check.senderCheck?.displayPhoneNumber || phoneNumber.trim(),
        phoneNumberId: phoneNumberId.trim(),
        wabaId: wabaId.trim(),
        businessId: businessId.trim(),
        connectionStatus,
        qualityRating: check.senderCheck?.qualityRating || '',
        messagingLimitTier: check.senderCheck?.messagingLimitTier || '',
        apiHealth: check.senderCheck?.ok ? 'Healthy' : 'Not Connected',
        lastError,
        lastCheckedAt: new Date().toISOString(),
      });

      await writeAuditLog(
        user.uid,
        user.email || 'admin',
        'ADD_SENDER',
        'sender',
        id,
        `Added sender ${displayName.trim()} (Phone ID: ${phoneNumberId.trim()})`
      );

      setDisplayName('');
      setPhoneNumber('');
      setPhoneNumberId('');
      setWabaId('');
      setBusinessId('');
      setHealth(check);
    } finally {
      setSaving(false);
    }
  };

  const handleVerifySender = async (sender: SenderRecord) => {
    if (!user) return;
    setCheckingHealth(true);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/whatsapp/health?phoneNumberId=${encodeURIComponent(sender.phoneNumberId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const check = (await res.json()) as HealthCheckResponse;
      setHealth(check);

      const nextStatus: SenderRecord['connectionStatus'] = !check.hasAccessToken
        ? 'configured_pending_token'
        : check.senderCheck?.ok
          ? 'connected'
          : 'error';

      await saveSenderDoc(user.uid, {
        id: sender.id,
        displayName: sender.displayName,
        phoneNumber: check.senderCheck?.displayPhoneNumber || sender.phoneNumber || '',
        phoneNumberId: sender.phoneNumberId,
        wabaId: sender.wabaId || '',
        businessId: sender.businessId || '',
        connectionStatus: nextStatus,
        qualityRating: check.senderCheck?.qualityRating || '',
        messagingLimitTier: check.senderCheck?.messagingLimitTier || '',
        apiHealth: check.senderCheck?.ok ? 'Healthy' : 'Verification Failed',
        lastError: !check.hasAccessToken
          ? 'WHATSAPP_ACCESS_TOKEN missing in server environment.'
          : check.senderCheck?.ok
            ? ''
            : check.senderCheck?.error || 'Meta API verification failed.',
        lastCheckedAt: new Date().toISOString(),
      });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleToggleDisconnect = async (sender: SenderRecord) => {
    if (!user) return;
    if (sender.connectionStatus === 'disconnected') {
      await handleVerifySender(sender);
    } else {
      await saveSenderDoc(user.uid, {
        ...sender,
        connectionStatus: 'disconnected',
        apiHealth: 'Disconnected by Admin',
        lastCheckedAt: new Date().toISOString(),
      });
      await writeAuditLog(user.uid, user.email || 'admin', 'DISCONNECT_SENDER', 'sender', sender.id);
    }
  };

  const webhookCallbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/webhooks/whatsapp` : '/api/webhooks/whatsapp';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-display font-bold text-white">WhatsApp Sender Manager</h1>
          <p className="text-sm text-slate-400">
            Official Meta WhatsApp Business Platform Cloud API integration only. Access tokens remain strictly in server-side secrets.
          </p>
        </div>
        <button
          type="button"
          disabled={checkingHealth}
          onClick={() => void runHealthCheck(senders[0]?.phoneNumberId)}
          className="px-4 py-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-[#00FFFF]/40 text-xs font-medium text-slate-200 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
          Verify API & Secrets
        </button>
      </div>

      {/* Platform Compliance Notice */}
      <div className="glass-panel rounded-xl p-5 border border-[#B026FF]/30 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="w-4 h-4 text-[#00FFFF]" />
          Official WhatsApp Business Platform Policies
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          Wedding Manager exclusively uses Meta&apos;s official Cloud API. It never asks for personal WhatsApp QR logins, OTPs, PINs, or unofficial browser sessions. Adding multiple sender phone numbers does not bypass or increase a shared Meta Business Portfolio messaging limit.
        </p>
      </div>

      {/* Server-Side Secret Readiness */}
      <div className="glass-panel rounded-xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">Server-Side Cloud API Credentials Status</h2>
        {healthError && (
          <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200">
            {healthError}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            { label: 'WHATSAPP_ACCESS_TOKEN', ok: Boolean(health?.hasAccessToken), desc: 'Meta System User permanent token' },
            { label: 'WHATSAPP_APP_SECRET', ok: Boolean(health?.hasAppSecret), desc: 'HMAC-SHA256 webhook verification' },
            { label: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN', ok: Boolean(health?.hasWebhookVerifyToken), desc: 'Meta callback subscription token' },
          ].map((item) => (
            <div key={item.label} className="p-4 rounded-lg bg-[#050814]/70 border border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular text-xs text-slate-200 truncate">{item.label}</span>
                {item.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
              </div>
              <div className="text-[11px] text-slate-400">
                {item.ok ? 'Configured on server' : 'Missing in environment secrets'} · {item.desc}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Connect Official Sender Form + Registered Senders List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={(e) => void handleAddSender(e)} className="lg:col-span-5 glass-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-[#00FFFF]" />
            <h2 className="text-base font-semibold text-white">Register Cloud API Sender</h2>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Display Label *</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Sharma Family Wedding Desk"
              className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#00FFFF]/60"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Meta Phone Number ID *</label>
            <input
              type="text"
              required
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              placeholder="e.g. 394810293847102"
              className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-[#00FFFF]/60"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">WhatsApp Business Account ID (WABA ID)</label>
            <input
              type="text"
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
              placeholder="e.g. 102938475610293"
              className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-[#00FFFF]/60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Business Portfolio ID</label>
              <input
                type="text"
                value={businessId}
                onChange={(e) => setBusinessId(e.target.value)}
                placeholder="Optional"
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs font-mono-tabular text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Sender Phone Number</label>
              <input
                type="text"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+91 ..."
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs font-mono-tabular text-white"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 px-4 rounded-lg btn-primary-accent text-xs cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Verifying & Saving...' : 'Connect & Verify Sender'}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-5">
          <div className="glass-panel rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-[#B026FF]" />
              <h2 className="text-base font-semibold text-white">Configured Senders ({senders.length})</h2>
            </div>

            {senders.length === 0 ? (
              <p className="text-xs text-slate-400">
                No WhatsApp Business senders configured yet. Add your Meta Phone Number ID on the left.
              </p>
            ) : (
              <div className="space-y-3">
                {senders.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 rounded-xl bg-[#050814]/70 border border-slate-800 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">{s.displayName}</div>
                        <div className="text-xs font-mono-tabular text-slate-400">
                          Phone ID: {s.phoneNumberId} {s.phoneNumber ? `· ${s.phoneNumber}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs font-medium ${
                            s.connectionStatus === 'connected'
                              ? 'text-emerald-400'
                              : s.connectionStatus === 'error'
                                ? 'text-rose-400'
                                : 'text-amber-400'
                          }`}
                        >
                          {s.connectionStatus.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-slate-400">
                      <div>
                        API Health: <span className="text-slate-200">{s.apiHealth || 'Unchecked'}</span>
                      </div>
                      <div>
                        Quality Rating:{' '}
                        <span className="text-slate-200">
                          {s.qualityRating || 'Provided by Meta when connected'}
                        </span>
                      </div>
                      <div>
                        Messaging Limit:{' '}
                        <span className="text-slate-200">
                          {s.messagingLimitTier || 'Provided by Meta when connected'}
                        </span>
                      </div>
                    </div>

                    {s.lastError && (
                      <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>{s.lastError}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleVerifySender(s)}
                        className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-[#00FFFF]/50 text-xs text-slate-200 cursor-pointer"
                      >
                        Check Health
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleDisconnect(s)}
                        className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-amber-400/50 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                      >
                        <Power className="w-3 h-3" />
                        {s.connectionStatus === 'disconnected' ? 'Reconnect' : 'Disconnect'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteSenderDoc(s.id)}
                        className="p-1.5 rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        aria-label="Remove sender"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Webhook Endpoint Panel */}
          <div className="glass-panel rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-[#00FFFF]" />
              <h2 className="text-base font-semibold text-white">Meta Webhook Configuration</h2>
            </div>
            <p className="text-xs text-slate-400">
              Configure this callback URL in Meta App Dashboard under WhatsApp → Configuration to receive real-time Sent, Delivered, Read, and Failed events:
            </p>
            <div className="p-3 rounded-lg bg-[#050814] border border-slate-800 font-mono-tabular text-xs text-[#00FFFF] break-all">
              {webhookCallbackUrl}
            </div>
            <div className="text-[11px] text-slate-400">
              Recent webhook events persisted: <span className="font-mono-tabular text-white">{webhookEvents.length}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
