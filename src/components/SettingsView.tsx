import React, { useEffect, useState } from 'react';
import {
  Shield,
  Sliders,
  Database,
  History,
  Download,
  LogOut,
  CheckCircle2,
} from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import { saveAdminSettingsDoc, writeAuditLog } from '../lib/firestoreService';
import firebaseConfig from '../../firebase-applet-config.json';

export function SettingsView() {
  const {
    user,
    adminSettings,
    auditLogs,
    contacts,
    campaigns,
    mediaAssets,
    senders,
    templates,
    setActiveTab,
    logoutAdmin,
  } = useWedding();

  const [weddingTitle, setWeddingTitle] = useState(adminSettings?.weddingTitle || 'Wedding Manager');
  const [coupleNames, setCoupleNames] = useState(adminSettings?.coupleNames || '');
  const [eventDate, setEventDate] = useState(adminSettings?.eventDate || '');
  const [venue, setVenue] = useState(adminSettings?.venue || '');
  const [safeSendDelayMs, setSafeSendDelayMs] = useState(adminSettings?.safeSendDelayMs || 3000);
  const [maxPerMinute, setMaxPerMinute] = useState(adminSettings?.maxPerMinute || 20);
  const [autoPause, setAutoPause] = useState(adminSettings?.autoPauseOnAccountError ?? true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (adminSettings) {
      setWeddingTitle(adminSettings.weddingTitle);
      setCoupleNames(adminSettings.coupleNames || '');
      setEventDate(adminSettings.eventDate || '');
      setVenue(adminSettings.venue || '');
      setSafeSendDelayMs(adminSettings.safeSendDelayMs);
      setMaxPerMinute(adminSettings.maxPerMinute);
      setAutoPause(adminSettings.autoPauseOnAccountError);
    }
  }, [adminSettings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setSavedMsg(null);
    try {
      await saveAdminSettingsDoc(user.uid, {
        id: 'default',
        weddingTitle: weddingTitle.trim() || 'Wedding Manager',
        coupleNames: coupleNames.trim(),
        eventDate: eventDate.trim(),
        venue: venue.trim(),
        defaultCountryCode: '+91',
        safeSendDelayMs: Math.max(100, Math.min(60000, Number(safeSendDelayMs))),
        maxPerMinute: Math.max(1, Math.min(1000, Number(maxPerMinute))),
        autoPauseOnAccountError: autoPause,
      });
      await writeAuditLog(user.uid, user.email || 'admin', 'UPDATE_SETTINGS', 'adminSettings', 'default', 'Updated wedding and campaign rate settings');
      setSavedMsg('Administrator settings saved to Firestore.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportJsonBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      projectId: firebaseConfig.projectId,
      contacts,
      campaigns,
      senders,
      templates,
      mediaAssets,
      adminSettings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wedding-manager-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-display font-bold text-white">Administrator Settings & Security</h1>
          <p className="text-sm text-slate-400">
            Manage wedding metadata, safe campaign rate limits, Firebase Storage & backup, and inspect administrator audit logs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void logoutAdmin()}
          className="px-4 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>

      {savedMsg && (
        <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{savedMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Wedding & Campaign Rate Settings */}
        <form onSubmit={(e) => void handleSaveSettings(e)} className="lg:col-span-7 glass-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#00FFFF]" />
            <h2 className="text-base font-semibold text-white">Event & Campaign Safety Settings</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300">Application Title</label>
              <input
                type="text"
                value={weddingTitle}
                onChange={(e) => setWeddingTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300">Couple Names</label>
              <input
                type="text"
                value={coupleNames}
                onChange={(e) => setCoupleNames(e.target.value)}
                placeholder="e.g. Aarav & Diya"
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300">Wedding Date</label>
              <input
                type="text"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                placeholder="e.g. 14 Feb 2027"
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300">Venue</label>
              <input
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="e.g. Udaipur"
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300">Default Max Sends / Minute</label>
              <input
                type="number"
                min={1}
                max={250}
                value={maxPerMinute}
                onChange={(e) => setMaxPerMinute(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm font-mono-tabular text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300">Inter-Message Delay (ms)</label>
              <input
                type="number"
                min={100}
                max={60000}
                value={safeSendDelayMs}
                onChange={(e) => setSafeSendDelayMs(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm font-mono-tabular text-white"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={autoPause}
              onChange={(e) => setAutoPause(e.target.checked)}
              className="accent-[#00FFFF]"
            />
            Automatically pause campaign on Meta account-level, auth, template, or rate-limit errors
          </label>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-lg btn-primary-accent text-xs cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Administrator Settings'}
          </button>
        </form>

        {/* Admin Profile, Storage & Backup */}
        <div className="lg:col-span-5 space-y-5">
          <div className="glass-panel rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#B026FF]" />
              <h2 className="text-base font-semibold text-white">Admin Profile & Storage</h2>
            </div>
            <div className="text-xs space-y-1.5 text-slate-300">
              <div>Authorized Admin: <span className="font-mono-tabular text-[#00FFFF]">{user?.email}</span></div>
              <div>Firebase Project: <span className="font-mono-tabular text-slate-200">{firebaseConfig.projectId}</span></div>
              <div>Storage Bucket: <span className="font-mono-tabular text-slate-200">{firebaseConfig.storageBucket}</span></div>
              <div>Uploaded Assets: <span className="font-mono-tabular text-white">{mediaAssets.length} / 3</span></div>
            </div>
          </div>

          <div className="glass-panel rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#00FFFF]" />
              <h2 className="text-base font-semibold text-white">Data Export & Backup Guidance</h2>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Download a full JSON snapshot of contacts, campaigns, senders, and templates, or export structured Excel spreadsheets from Reports.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportJsonBackup}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-[#00FFFF]/50 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON Backup
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reports')}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-[#B026FF]/50 text-xs text-slate-200 cursor-pointer"
              >
                Open Excel Reports
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="glass-panel rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center gap-2">
          <History className="w-4 h-4 text-[#00FFFF]" />
          <h2 className="text-base font-semibold text-white">Administrator Audit Logs ({auditLogs.length})</h2>
        </div>
        {auditLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">No audit events recorded yet.</div>
        ) : (
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400 bg-slate-900/50">
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Target</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {auditLogs.slice(0, 100).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono-tabular text-[#00FFFF]">{log.action}</td>
                    <td className="py-2.5 px-4 text-slate-300">{log.actorEmail}</td>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-400">
                      {log.targetType ? `${log.targetType}:${log.targetId || ''}` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{log.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
