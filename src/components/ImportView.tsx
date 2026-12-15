import React, { useMemo, useState } from 'react';
import {
  FileUp,
  CheckCircle2,
  AlertTriangle,
  Copy,
  XCircle,
  ArrowRight,
  GitMerge,
} from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import {
  evaluateImportRows,
  parseImportFile,
  type ParsedTabularFile,
} from '../lib/importParser';
import { commitImportBatchToFirestore } from '../lib/firestoreService';
import type { ImportClassification, ImportJobRecord } from '../types/wedding';

export function ImportView() {
  const { user, contacts, importJobs, importRows, setActiveTab } = useWedding();
  const [parsed, setParsed] = useState<ParsedTabularFile | null>(null);
  const [phoneColumn, setPhoneColumn] = useState<string>('');
  const [nameColumn, setNameColumn] = useState<string>('');
  const [previewTab, setPreviewTab] = useState<'all' | ImportClassification>('all');
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [completedJob, setCompletedJob] = useState<ImportJobRecord | null>(null);

  const existingContactsMap = useMemo(
    () => new Map(contacts.map((c) => [c.whatsappRecipient, c])),
    [contacts]
  );

  const previewSummary = useMemo(() => {
    if (!parsed || !phoneColumn) return null;
    return evaluateImportRows(
      parsed.rows,
      phoneColumn,
      nameColumn || null,
      existingContactsMap
    );
  }, [parsed, phoneColumn, nameColumn, existingContactsMap]);

  const handleFileSelect = async (file: File | undefined) => {
    if (!file) return;
    setParseError(null);
    setCompletedJob(null);

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['xlsx', 'xls', 'csv', 'vcf'].includes(ext)) {
      setParseError('Unsupported file format. Upload .xlsx, .xls, .csv, or Android .vcf contact files.');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setParseError('File exceeds 15 MB upload limit.');
      return;
    }

    try {
      const result = await parseImportFile(file);
      if (result.rows.length === 0) {
        setParseError('No contact rows detected inside the uploaded file.');
        return;
      }
      setParsed(result);
      setPhoneColumn(result.detectedPhoneColumn || result.headers[0] || '');
      setNameColumn(result.detectedNameColumn || '');
      setPreviewTab('all');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to parse uploaded file.');
    }
  };

  const handleConfirmImport = async () => {
    if (!user || !parsed || !previewSummary) return;
    setImporting(true);
    setProgress({ pct: 2, label: 'Preparing batch import...' });
    try {
      const job = await commitImportBatchToFirestore({
        uid: user.uid,
        actorEmail: user.email || 'admin',
        fileName: parsed.fileName,
        fileType: parsed.fileType,
        evaluatedRows: previewSummary.rows,
        existingContactsMap,
        onProgress: (pct, label) => setProgress({ pct, label }),
      });
      setCompletedJob(job);
      setParsed(null);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Import failed while saving to Firestore.');
    } finally {
      setImporting(false);
    }
  };

  const filteredPreviewRows = useMemo(() => {
    if (!previewSummary) return [];
    if (previewTab === 'all') return previewSummary.rows.slice(0, 200);
    return previewSummary.rows.filter((r) => r.classification === previewTab).slice(0, 200);
  }, [previewSummary, previewTab]);

  const recentDuplicates = useMemo(
    () => importRows.filter((r) => r.classification === 'duplicate').slice(0, 25),
    [importRows]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-display font-bold text-white">Contact Import & Normalization</h1>
          <p className="text-sm text-slate-400">
            Import Excel (.xlsx, .xls), CSV, or Android VCF files. Phone numbers are normalized to canonical +91XXXXXXXXXX and deduplicated automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('contacts')}
          className="px-4 py-2 rounded-lg border border-slate-700 bg-slate-900/70 text-xs font-medium text-slate-200 hover:border-[#00FFFF]/40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          View Contacts ({contacts.length.toLocaleString()})
        </button>
      </div>

      {/* Upload Dropzone */}
      <div className="glass-panel rounded-xl p-6 space-y-4">
        <label className="flex flex-col items-center justify-center border border-dashed border-slate-700 hover:border-[#00FFFF]/60 rounded-xl p-8 cursor-pointer transition-colors bg-[#050814]/50">
          <FileUp className="w-8 h-8 text-[#00FFFF] mb-3" />
          <span className="text-sm font-medium text-white">
            Click to choose Excel, CSV, or Android VCF file
          </span>
          <span className="text-xs text-slate-400 mt-1">
            Supports .xlsx · .xls · .csv · .vcf (names optional — valid numbers accepted without a name)
          </span>
          <input
            type="file"
            accept=".xlsx,.xls,.csv,.vcf"
            className="hidden"
            onChange={(e) => void handleFileSelect(e.target.files?.[0])}
          />
        </label>

        {parseError && (
          <div className="p-3.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200 flex items-center gap-2">
            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{parseError}</span>
          </div>
        )}

        {completedJob && (
          <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-emerald-300 text-sm font-medium">
                <CheckCircle2 className="w-4 h-4" />
                <span>Import Completed: {completedJob.fileName}</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('contacts')}
                className="text-xs text-[#00FFFF] hover:underline flex items-center gap-1 cursor-pointer"
              >
                Open Contacts <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs pt-1">
              <div><span className="text-slate-400">Total Rows:</span> <span className="font-mono-tabular text-white">{completedJob.totalRows}</span></div>
              <div><span className="text-slate-400">Valid:</span> <span className="font-mono-tabular text-emerald-300">{completedJob.validRows}</span></div>
              <div><span className="text-slate-400">Unique Added:</span> <span className="font-mono-tabular text-[#00FFFF]">{completedJob.uniqueContacts}</span></div>
              <div><span className="text-slate-400">Duplicates:</span> <span className="font-mono-tabular text-[#d98cff]">{completedJob.duplicateRows}</span></div>
              <div><span className="text-slate-400">Invalid:</span> <span className="font-mono-tabular text-rose-300">{completedJob.invalidRows}</span></div>
              <div><span className="text-slate-400">Manual Review:</span> <span className="font-mono-tabular text-amber-300">{completedJob.manualReviewRows}</span></div>
            </div>
          </div>
        )}

        {importing && progress && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>{progress.label}</span>
              <span className="font-mono-tabular text-[#00FFFF]">{progress.pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#00FFFF] to-[#B026FF] transition-all duration-200"
                style={{ width: `${progress.pct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Column Mapping & Import Preview */}
      {parsed && previewSummary && (
        <div className="glass-panel rounded-xl p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-white">
                Import Preview · {parsed.fileName}
              </h2>
              <p className="text-xs text-slate-400">
                Column detection confidence: <span className="text-slate-200 font-medium">{parsed.confidence}</span>. Adjust column mapping below if needed.
              </p>
            </div>
            <button
              type="button"
              disabled={importing || (previewSummary.uniqueContacts === 0 && previewSummary.duplicateRows === 0 && previewSummary.invalidRows === 0)}
              onClick={() => void handleConfirmImport()}
              className="px-5 py-2.5 rounded-lg btn-primary-accent text-xs whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {importing ? 'Importing Batches...' : `Confirm Import (${previewSummary.uniqueContacts} New Unique Contacts)`}
            </button>
          </div>

          {/* Column Mappers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Phone Number Column *</label>
              <select
                value={phoneColumn}
                onChange={(e) => setPhoneColumn(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#00FFFF]/60"
              >
                {parsed.headers.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Guest Name Column (Optional)</label>
              <select
                value={nameColumn}
                onChange={(e) => setNameColumn(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#00FFFF]/60"
              >
                <option value="">None (Import numbers without names)</option>
                {parsed.headers.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Total Rows', val: previewSummary.totalRows, tab: 'all' as const, cls: 'text-white' },
              { label: 'Valid Rows', val: previewSummary.validRows, tab: 'all' as const, cls: 'text-emerald-400' },
              { label: 'Unique Contacts', val: previewSummary.uniqueContacts, tab: 'unique' as const, cls: 'text-[#00FFFF]' },
              { label: 'Duplicate Rows', val: previewSummary.duplicateRows, tab: 'duplicate' as const, cls: 'text-[#d98cff]' },
              { label: 'Invalid Rows', val: previewSummary.invalidRows, tab: 'invalid' as const, cls: 'text-rose-400' },
              { label: 'Manual Review', val: previewSummary.manualReviewRows, tab: 'manual_review' as const, cls: 'text-amber-400' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => setPreviewTab(item.tab)}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  previewTab === item.tab
                    ? 'border-[#00FFFF]/50 bg-[#00FFFF]/5'
                    : 'border-slate-800 bg-[#050814]/60 hover:border-slate-700'
                }`}
              >
                <div className="text-[11px] text-slate-400">{item.label}</div>
                <div className={`text-xl font-mono-tabular font-semibold mt-1 ${item.cls}`}>
                  {item.val.toLocaleString()}
                </div>
              </button>
            ))}
          </div>

          {/* Preview Rows Table */}
          <div className="overflow-x-auto border border-slate-800/80 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/60">
                  <th className="py-2.5 px-3">Row</th>
                  <th className="py-2.5 px-3">Guest Name</th>
                  <th className="py-2.5 px-3">Original Input</th>
                  <th className="py-2.5 px-3">Normalized (+91)</th>
                  <th className="py-2.5 px-3">Classification</th>
                  <th className="py-2.5 px-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {filteredPreviewRows.map((row) => (
                  <tr key={row.rowIndex} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{row.rowIndex}</td>
                    <td className="py-2.5 px-3 text-slate-200">
                      {row.rawName || <span className="text-slate-500 italic">Blank</span>}
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular text-slate-300">{row.rawPhone || '—'}</td>
                    <td className="py-2.5 px-3 font-mono-tabular text-[#00FFFF]">
                      {row.normalization.normalizedE164 || '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={
                          row.classification === 'unique'
                            ? 'text-emerald-400 font-medium'
                            : row.classification === 'duplicate'
                              ? 'text-[#d98cff] font-medium'
                              : row.classification === 'manual_review'
                                ? 'text-amber-400 font-medium'
                                : 'text-rose-400 font-medium'
                        }
                      >
                        {row.classification.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-400">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Import History & Duplicate Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Copy className="w-4 h-4 text-[#d98cff]" />
            <h2 className="text-base font-semibold text-white">Recent Import Jobs</h2>
          </div>
          {importJobs.length === 0 ? (
            <p className="text-xs text-slate-400">No files have been imported yet.</p>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {importJobs.slice(0, 8).map((job) => (
                <div key={job.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-200 truncate">{job.fileName}</div>
                    <div className="text-[11px] text-slate-500">
                      {job.fileType.toUpperCase()} · {job.uniqueContacts} unique · {job.duplicateRows} duplicates · {job.invalidRows} invalid
                    </div>
                  </div>
                  <span className="font-mono-tabular text-emerald-400 shrink-0">{job.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="glass-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <GitMerge className="w-4 h-4 text-[#00FFFF]" />
            <h2 className="text-base font-semibold text-white">Duplicate Import Audit Trail</h2>
          </div>
          {recentDuplicates.length === 0 ? (
            <p className="text-xs text-slate-400">No duplicate import rows recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-800/70 max-h-72 overflow-y-auto">
              {recentDuplicates.map((dup) => (
                <div key={dup.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono-tabular text-slate-200">
                      {dup.rawPhone} → {dup.normalizedPhone}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {dup.rawName || 'Unnamed'} · {dup.fileName} (row {dup.rowIndex})
                    </div>
                  </div>
                  <span className="text-[#d98cff] text-[11px] shrink-0">Merged</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
