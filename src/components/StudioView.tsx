import React, { useMemo, useState } from 'react';
import {
  Image as ImageIcon,
  Upload,
  Trash2,
  RefreshCw,
  Send,
  AlertTriangle,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import {
  deleteInvitationMedia,
  saveTemplateDoc,
  uploadInvitationMedia,
  writeAuditLog,
} from '../lib/firestoreService';
import { normalizeIndianPhone } from '../lib/phoneNormalizer';
import type { MediaAssetRecord, MediaRole, TemplateRecord } from '../types/wedding';

const MEDIA_SLOTS: Array<{ role: MediaRole; title: string; subtitle: string }> = [
  {
    role: 'invitation_card',
    title: 'Primary Invitation Card (1 Required)',
    subtitle: 'Official wedding card artwork (JPG/PNG/WEBP, max 5 MB recommended for WhatsApp)',
  },
  {
    role: 'photo_1',
    title: 'Additional Photo 1 (Optional)',
    subtitle: 'Pre-wedding or couple portrait slot 1 of 2',
  },
  {
    role: 'photo_2',
    title: 'Additional Photo 2 (Optional)',
    subtitle: 'Venue or couple portrait slot 2 of 2',
  },
];

export function StudioView() {
  const { user, mediaAssets, templates, senders, adminSettings, getIdToken } = useWedding();

  const [uploadingRole, setUploadingRole] = useState<MediaRole | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    templates[0]?.id || 'tpl_wedding_card_image'
  );
  const [messageText, setMessageText] = useState<string>(
    'Namaste {{1}}, we warmly invite you and your family to celebrate our wedding! Please find our invitation card and details attached.'
  );
  const [customTplName, setCustomTplName] = useState('');
  const [customTplHeader, setCustomTplHeader] = useState<TemplateRecord['headerType']>('IMAGE');
  const [customTplStatus, setCustomTplStatus] = useState<TemplateRecord['status']>('LOCAL_DRAFT');

  // Template Test state
  const [testPhone, setTestPhone] = useState('');
  const [testSending, setTestSending] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncingMeta, setSyncingMeta] = useState(false);
  const [metaSyncNotice, setMetaSyncNotice] = useState<string | null>(null);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0],
    [templates, selectedTemplateId]
  );

  const uploadedCount = mediaAssets.length;
  const activeSender = senders.find((s) => s.connectionStatus === 'connected') || senders[0];

  // Check WhatsApp Cloud API media-template compatibility strictly
  const compatibilityIssue = useMemo(() => {
    if (!selectedTemplate) return null;
    if (uploadedCount > selectedTemplate.maxMediaCount) {
      return `Selected template "${selectedTemplate.name}" (${selectedTemplate.headerType}) supports at most ${selectedTemplate.maxMediaCount} media item(s) per message, but you currently have ${uploadedCount} uploaded media assets. Choose a 3-card Carousel template approved in Meta Business Manager, or attach only the Invitation Card to this single-image template and send additional photos separately.`;
    }
    if (selectedTemplate.headerType === 'IMAGE' && !mediaAssets.some((m) => m.role === 'invitation_card')) {
      return 'This template requires 1 Invitation Card image in the header. Upload your Invitation Card first.';
    }
    return null;
  }, [selectedTemplate, uploadedCount, mediaAssets]);

  const handleUpload = async (role: MediaRole, file: File | undefined) => {
    if (!file || !user) return;
    setMediaError(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setMediaError('WhatsApp Cloud API image headers support JPG, PNG, or WEBP images only.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setMediaError('Image exceeds WhatsApp Cloud API 5 MB limit.');
      return;
    }

    setUploadingRole(role);
    setUploadPct(0);
    try {
      await uploadInvitationMedia({
        uid: user.uid,
        actorEmail: user.email || 'admin',
        role,
        file,
        onProgress: setUploadPct,
      });
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Failed to upload media to Firebase Storage.');
    } finally {
      setUploadingRole(null);
    }
  };

  const handleDeleteAsset = async (asset: MediaAssetRecord) => {
    if (!user) return;
    setMediaError(null);
    try {
      await deleteInvitationMedia(user.uid, user.email || 'admin', asset);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Failed to delete media asset.');
    }
  };

  const handleSaveCustomTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !customTplName.trim()) return;
    const maxMedia =
      customTplHeader === 'CAROUSEL' ? 3 : customTplHeader === 'IMAGE' || customTplHeader === 'DOCUMENT' ? 1 : 0;

    const id = `tpl_${customTplName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
    await saveTemplateDoc(user.uid, {
      id,
      name: customTplName.trim().toLowerCase(),
      language: 'en',
      category: 'MARKETING',
      status: customTplStatus,
      headerType: customTplHeader,
      bodyText: messageText,
      footerText: adminSettings?.coupleNames || 'With warm regards',
      maxMediaCount: maxMedia,
      compatibilityNote:
        customTplHeader === 'CAROUSEL'
          ? 'Supports up to 3 media cards (1 Invitation Card + 2 Photos).'
          : customTplHeader === 'IMAGE'
            ? 'Supports 1 primary Invitation Card image.'
            : 'Text-only template (0 media attachments).',
    });
    await writeAuditLog(user.uid, user.email || 'admin', 'SAVE_TEMPLATE', 'template', id, `Saved template ${customTplName}`);
    setSelectedTemplateId(id);
    setCustomTplName('');
  };

  const handleSyncMetaTemplates = async () => {
    if (!activeSender?.wabaId) {
      setMetaSyncNotice('Configure a WhatsApp Business Account ID (WABA ID) in Sender Manager first.');
      return;
    }
    setSyncingMeta(true);
    setMetaSyncNotice(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/whatsapp/templates?wabaId=${encodeURIComponent(activeSender.wabaId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { ok?: boolean; templates?: Array<{ name: string; language: string; category: string; status: string }>; error?: string };
      if (!res.ok || !data.ok) {
        setMetaSyncNotice(data.error || 'Could not fetch templates from Meta.');
        return;
      }
      const list = data.templates || [];
      if (user) {
        for (const t of list.slice(0, 20)) {
          const id = `meta_${t.name}_${t.language}`.replace(/[^a-zA-Z0-9_\-]/g, '_');
          await saveTemplateDoc(user.uid, {
            id,
            name: t.name,
            language: t.language || 'en',
            category: t.category === 'UTILITY' ? 'UTILITY' : 'MARKETING',
            status: (t.status as TemplateRecord['status']) || 'PENDING',
            headerType: 'IMAGE',
            bodyText: messageText,
            maxMediaCount: 1,
            compatibilityNote: 'Synced from Meta WhatsApp Business Account.',
          });
        }
      }
      setMetaSyncNotice(`Synced ${list.length} template(s) from Meta WABA ${activeSender.wabaId}.`);
    } catch (err) {
      setMetaSyncNotice(err instanceof Error ? err.message : 'Failed to sync Meta templates.');
    } finally {
      setSyncingMeta(false);
    }
  };

  const handleTestTemplate = async () => {
    const norm = normalizeIndianPhone(testPhone);
    if (!norm.isValid || !norm.whatsappRecipient) {
      setTestResult({ ok: false, text: norm.reason || 'Enter a valid Indian mobile number.' });
      return;
    }
    if (!activeSender?.phoneNumberId) {
      setTestResult({ ok: false, text: 'No WhatsApp sender Phone Number ID configured in Sender Manager.' });
      return;
    }
    if (!selectedTemplate) {
      setTestResult({ ok: false, text: 'Select a WhatsApp template first.' });
      return;
    }

    setTestSending(true);
    setTestResult(null);
    try {
      const token = await getIdToken();
      const cardAsset = mediaAssets.find((m) => m.role === 'invitation_card');
      const res = await fetch('/api/whatsapp/test-send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phoneNumberId: activeSender.phoneNumberId,
          recipientWhatsappNumber: norm.whatsappRecipient,
          templateName: selectedTemplate.name,
          templateLanguage: selectedTemplate.language,
          headerType: selectedTemplate.headerType,
          headerMediaUrl: cardAsset?.downloadUrl,
          bodyVariables: ['Test Guest'],
        }),
      });
      const data = (await res.json()) as { ok?: boolean; messageId?: string; errorMessage?: string; error?: string };
      if (res.ok && data.ok) {
        setTestResult({ ok: true, text: `Accepted by Meta Cloud API! Message ID: ${data.messageId}` });
      } else {
        setTestResult({ ok: false, text: data.errorMessage || data.error || 'Meta API rejected test send.' });
      }
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : 'Network error sending test message.' });
    } finally {
      setTestSending(false);
    }
  };

  const cardAsset = mediaAssets.find((m) => m.role === 'invitation_card');
  const photo1Asset = mediaAssets.find((m) => m.role === 'photo_1');
  const photo2Asset = mediaAssets.find((m) => m.role === 'photo_2');

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-display font-bold text-white">Invitation Studio</h1>
        <p className="text-sm text-slate-400">
          Upload 1 primary wedding invitation card and up to 2 additional photos to Firebase Storage, then configure a Meta-compliant WhatsApp template.
        </p>
      </div>

      {mediaError && (
        <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{mediaError}</span>
        </div>
      )}

      {/* 3 Strict Media Slots: 1 Invitation Card + 2 Additional Photos */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {MEDIA_SLOTS.map((slot) => {
          const asset = mediaAssets.find((m) => m.role === slot.role);
          const isUploading = uploadingRole === slot.role;

          return (
            <div key={slot.role} className="glass-panel rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-white">{slot.title}</h2>
                <p className="text-xs text-slate-400">{slot.subtitle}</p>
              </div>

              {asset ? (
                <div className="space-y-3">
                  <div className="relative aspect-[4/3] rounded-lg overflow-hidden bg-slate-900 border border-slate-800">
                    <img
                      src={asset.downloadUrl}
                      alt={slot.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-300 truncate">{asset.fileName}</span>
                    <span className="font-mono-tabular text-slate-500 shrink-0">
                      {Math.round(asset.sizeBytes / 1024)} KB
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex-1 py-2 px-3 rounded-lg border border-slate-700 hover:border-[#00FFFF]/50 text-xs text-center text-slate-200 cursor-pointer">
                      Replace
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => void handleUpload(slot.role, e.target.files?.[0])}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAsset(asset)}
                      className="py-2 px-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs hover:bg-rose-500/20 cursor-pointer"
                      aria-label={`Delete ${slot.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <label className="aspect-[4/3] rounded-lg border border-dashed border-slate-700 hover:border-[#00FFFF]/50 bg-[#050814]/60 flex flex-col items-center justify-center p-4 text-center cursor-pointer transition-colors">
                  {isUploading ? (
                    <div className="space-y-2 w-full max-w-[160px]">
                      <div className="text-xs text-[#00FFFF] font-mono-tabular">Uploading {uploadPct}%</div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div className="h-full bg-[#00FFFF]" style={{ width: `${uploadPct}%` }} />
                      </div>
                    </div>
                  ) : (
                    <>
                      <Upload className="w-6 h-6 text-slate-400 mb-2" />
                      <span className="text-xs font-medium text-slate-200">Upload Image</span>
                      <span className="text-[11px] text-slate-500 mt-0.5">JPG, PNG, WEBP · Max 5 MB</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void handleUpload(slot.role, e.target.files?.[0])}
                  />
                </label>
              )}
            </div>
          );
        })}
      </div>

      {/* Template Configuration & Live WhatsApp Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 glass-panel rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#00FFFF]" />
              <h2 className="text-base font-semibold text-white">WhatsApp Template & Invitation Copy</h2>
            </div>
            <button
              type="button"
              disabled={syncingMeta}
              onClick={() => void handleSyncMetaTemplates()}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-200 hover:border-[#00FFFF]/40 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingMeta ? 'animate-spin' : ''}`} />
              Sync Meta Templates
            </button>
          </div>

          {metaSyncNotice && (
            <div className="p-3 rounded-lg border border-slate-700 bg-slate-900/70 text-xs text-slate-300">
              {metaSyncNotice}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Select Template</label>
            <select
              value={selectedTemplate?.id || ''}
              onChange={(e) => {
                setSelectedTemplateId(e.target.value);
                const found = templates.find((t) => t.id === e.target.value);
                if (found) setMessageText(found.bodyText);
              }}
              className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#00FFFF]/60"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.language}) — {t.headerType} · {t.status}
                </option>
              ))}
            </select>
            {selectedTemplate?.compatibilityNote && (
              <p className="text-[11px] text-slate-400">{selectedTemplate.compatibilityNote}</p>
            )}
          </div>

          {compatibilityIssue && (
            <div className="p-3.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-medium text-amber-100">Meta Template Media Structure Notice</div>
                <p className="leading-relaxed">{compatibilityIssue}</p>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Invitation Message Text</label>
            <textarea
              rows={4}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              maxLength={1024}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#050814] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-[#00FFFF]/60"
            />
            <p className="text-[11px] text-slate-500">
              Use {'{{1}}'} for guest name variable (defaults to &ldquo;Guest&rdquo; when guest name is blank).
            </p>
          </div>

          {/* Register Approved Meta Template Form */}
          <form onSubmit={(e) => void handleSaveCustomTemplate(e)} className="pt-4 border-t border-slate-800/80 space-y-3">
            <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
              Add / Register Approved Meta Template Name
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={customTplName}
                onChange={(e) => setCustomTplName(e.target.value)}
                placeholder="template_name_in_meta"
                className="px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs text-white focus:outline-none focus:border-[#00FFFF]/60"
              />
              <select
                value={customTplHeader}
                onChange={(e) => setCustomTplHeader(e.target.value as TemplateRecord['headerType'])}
                className="px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs text-white"
              >
                <option value="IMAGE">IMAGE Header (1 Image)</option>
                <option value="CAROUSEL">CAROUSEL Header (Up to 3 Images)</option>
                <option value="DOCUMENT">DOCUMENT Header (1 PDF)</option>
                <option value="TEXT">TEXT Only (0 Images)</option>
              </select>
              <select
                value={customTplStatus}
                onChange={(e) => setCustomTplStatus(e.target.value as TemplateRecord['status'])}
                className="px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs text-white"
              >
                <option value="APPROVED">APPROVED in Meta</option>
                <option value="PENDING">PENDING Approval</option>
                <option value="LOCAL_DRAFT">LOCAL DRAFT</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={!customTplName.trim()}
              className="px-4 py-2 rounded-lg border border-slate-700 hover:border-[#00FFFF]/50 text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-40"
            >
              Save Template Configuration
            </button>
          </form>
        </div>

        {/* Complete Message Preview & Test Send */}
        <div className="lg:col-span-5 space-y-5">
          <div className="glass-panel rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-white">Guest WhatsApp Preview</h2>

            <div className="rounded-xl bg-[#0b141a] border border-slate-800 p-4 space-y-3">
              {cardAsset ? (
                <img
                  src={cardAsset.downloadUrl}
                  alt="Invitation Card Preview"
                  referrerPolicy="no-referrer"
                  className="w-full aspect-[4/3] object-cover rounded-lg"
                />
              ) : (
                <div className="w-full aspect-[4/3] rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-xs text-slate-500">
                  <ImageIcon className="w-5 h-5 mr-2" />
                  No Invitation Card Uploaded
                </div>
              )}

              {(photo1Asset || photo2Asset) && (
                <div className="grid grid-cols-2 gap-2">
                  {photo1Asset && (
                    <img
                      src={photo1Asset.downloadUrl}
                      alt="Photo 1 Preview"
                      referrerPolicy="no-referrer"
                      className="w-full aspect-square object-cover rounded-md"
                    />
                  )}
                  {photo2Asset && (
                    <img
                      src={photo2Asset.downloadUrl}
                      alt="Photo 2 Preview"
                      referrerPolicy="no-referrer"
                      className="w-full aspect-square object-cover rounded-md"
                    />
                  )}
                </div>
              )}

              <p className="text-xs text-slate-100 leading-relaxed whitespace-pre-wrap">
                {messageText.replace('{{1}}', 'Aarav Sharma')}
              </p>
              <div className="text-[10px] text-slate-400">
                {selectedTemplate?.footerText || adminSettings?.coupleNames || 'Wedding Manager'}
              </div>
            </div>

            {/* Test Template Send */}
            <div className="pt-3 border-t border-slate-800/80 space-y-3">
              <h3 className="text-xs font-semibold text-slate-300">Test Template Before Launch</h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="+91 9876543210"
                  className="flex-1 px-3 py-2 rounded-lg bg-[#050814] border border-slate-800 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#00FFFF]/60"
                />
                <button
                  type="button"
                  disabled={testSending}
                  onClick={() => void handleTestTemplate()}
                  className="px-4 py-2 rounded-lg btn-primary-accent text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {testSending ? 'Sending...' : 'Send Test'}
                </button>
              </div>
              {testResult && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                    testResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <span>{testResult.text}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
