import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Trash2,
  Edit3,
  Download,
  ChevronLeft,
  ChevronRight,
  X,
  Check,
  AlertCircle,
} from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import { normalizeIndianPhone } from '../lib/phoneNormalizer';
import { deleteContactDoc, upsertContact, writeAuditLog } from '../lib/firestoreService';
import { downloadExcelReport } from '../lib/excelReports';
import type { ConsentStatus, ContactRecord, ContactStatus } from '../types/wedding';

export function ContactsView() {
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
    setActiveTab,
    dataLoading,
  } = useWedding();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'name' | 'phone' | 'status' | 'duplicates'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<ContactRecord | null>(null);
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formConsent, setFormConsent] = useState<ConsentStatus>('opted_in');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Delete confirmation modal state
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  const liveNorm = useMemo(() => normalizeIndianPhone(formPhone), [formPhone]);

  const filteredContacts = useMemo(() => {
    let list = [...contacts];

    if (dashboardFilter === 'duplicate_imports') {
      list = list.filter((c) => (c.duplicateCount || 0) > 0);
    }

    if (statusFilter !== 'all') {
      if (statusFilter === 'opted_out') {
        list = list.filter((c) => c.consentStatus === 'opted_out');
      } else {
        list = list.filter((c) => c.status === statusFilter);
      }
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.alternateNames || []).some((a) => a.toLowerCase().includes(q)) ||
          c.originalPhone.toLowerCase().includes(q) ||
          c.normalizedPhone.toLowerCase().includes(q) ||
          c.whatsappRecipient.includes(q)
      );
    }

    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') {
        cmp = (a.name || '').localeCompare(b.name || '');
      } else if (sortBy === 'phone') {
        cmp = a.normalizedPhone.localeCompare(b.normalizedPhone);
      } else if (sortBy === 'status') {
        cmp = a.status.localeCompare(b.status);
      } else {
        cmp = (a.duplicateCount || 0) - (b.duplicateCount || 0);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [contacts, statusFilter, search, sortBy, sortDir, dashboardFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredContacts.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredContacts.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSelectAllPage = () => {
    const next = new Set(selectedIds);
    const allSelected = pageRows.length > 0 && pageRows.every((r) => next.has(r.id));
    if (allSelected) {
      pageRows.forEach((r) => next.delete(r.id));
    } else {
      pageRows.forEach((r) => next.add(r.id));
    }
    setSelectedIds(next);
  };

  const toggleRow = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const openAddModal = () => {
    setEditingContact(null);
    setFormName('');
    setFormPhone('');
    setFormNotes('');
    setFormConsent('opted_in');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (c: ContactRecord) => {
    setEditingContact(c);
    setFormName(c.name || '');
    setFormPhone(c.originalPhone || c.normalizedPhone);
    setFormNotes(c.notes || '');
    setFormConsent(c.consentStatus);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!liveNorm.isValid || !liveNorm.normalizedE164 || !liveNorm.whatsappRecipient) {
      setFormError(liveNorm.reason || 'Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await upsertContact(user.uid, {
        name: formName.trim(), // optional: blank name accepted
        originalPhone: formPhone.trim(),
        normalizedPhone: liveNorm.normalizedE164,
        whatsappRecipient: liveNorm.whatsappRecipient,
        importSource: editingContact?.importSource || 'manual_entry',
        notes: formNotes.trim(),
        consentStatus: formConsent,
        status: (editingContact?.status || 'eligible') as ContactStatus,
        previousContactId: editingContact?.id,
      });
      await writeAuditLog(
        user.uid,
        user.email || 'admin',
        editingContact ? 'EDIT_CONTACT' : 'ADD_CONTACT',
        'contact',
        liveNorm.whatsappRecipient,
        `Saved contact ${liveNorm.normalizedE164}`
      );
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save contact.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!user || !confirmDeleteIds) return;
    setDeleting(true);
    try {
      for (const id of confirmDeleteIds) {
        await deleteContactDoc(id);
      }
      await writeAuditLog(
        user.uid,
        user.email || 'admin',
        'DELETE_CONTACTS',
        'contact',
        confirmDeleteIds[0] || '',
        `Deleted ${confirmDeleteIds.length} contact(s)`
      );
      const next = new Set(selectedIds);
      confirmDeleteIds.forEach((id) => next.delete(id));
      setSelectedIds(next);
      setConfirmDeleteIds(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleExportExcel = () => {
    const targetContacts =
      selectedIds.size > 0
        ? contacts.filter((c) => selectedIds.has(c.id))
        : filteredContacts;
    downloadExcelReport('all_contacts', {
      contacts: targetContacts,
      campaigns,
      recipients: campaignRecipients,
      attempts: messageAttempts,
      importRows,
      senders,
    });
  };

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-display font-bold text-white">Guest Contacts</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-mono-tabular">{contacts.length.toLocaleString()} unique contacts</span>
            <span aria-hidden="true">·</span>
            <span>Canonical Indian E.164 (+91XXXXXXXXXX)</span>
            {dashboardFilter && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={clearDashboardFilter}
                  className="text-[#00FFFF] hover:underline cursor-pointer"
                >
                  Clear filter ({dashboardFilter.replace(/_/g, ' ')})
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className="px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-[#00FFFF]/40 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Import Excel / CSV / VCF
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-[#B026FF]/40 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel {selectedIds.size > 0 ? `(${selectedIds.size})` : ''}
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="px-4 py-2 rounded-lg btn-primary-accent text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Contact
          </button>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="glass-panel rounded-xl p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by guest name, alternate name, original or +91 number..."
            className="w-full pl-9 pr-4 py-2 rounded-lg bg-[#050814]/80 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#00FFFF]/60"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter contacts by status"
            className="px-3 py-2 rounded-lg bg-[#050814]/80 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-[#00FFFF]/60"
          >
            <option value="all">All Statuses</option>
            <option value="eligible">Eligible</option>
            <option value="sent_accepted">Sent / Accepted</option>
            <option value="delivered">Delivered</option>
            <option value="read">Read</option>
            <option value="failed">Failed</option>
            <option value="pending">Pending</option>
            <option value="manually_sent">Manually Sent</option>
            <option value="opted_out">Opted Out</option>
          </select>

          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            aria-label="Rows per page"
            className="px-3 py-2 rounded-lg bg-[#050814]/80 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-[#00FFFF]/60"
          >
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
          </select>

          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => setConfirmDeleteIds(Array.from(selectedIds))}
              className="px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete ({selectedIds.size})
            </button>
          )}
        </div>
      </div>

      {/* Contacts Table */}
      <div className="glass-panel rounded-xl overflow-hidden">
        {dataLoading ? (
          <div className="p-8 text-center text-sm text-slate-400">Loading contacts from Firestore...</div>
        ) : filteredContacts.length === 0 ? (
          <div className="p-12 text-center space-y-4">
            <p className="text-sm text-slate-300">
              {contacts.length === 0
                ? 'No wedding contacts imported yet.'
                : 'No contacts match the active search or status filter.'}
            </p>
            {contacts.length === 0 && (
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('import')}
                  className="px-4 py-2 rounded-lg btn-primary-accent text-xs cursor-pointer"
                >
                  Import Excel / CSV / VCF
                </button>
                <button
                  type="button"
                  onClick={openAddModal}
                  className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  Add First Contact
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/40">
                    <th className="py-3 px-4 w-10">
                      <input
                        type="checkbox"
                        checked={pageRows.length > 0 && pageRows.every((r) => selectedIds.has(r.id))}
                        onChange={toggleSelectAllPage}
                        aria-label="Select all contacts on page"
                        className="accent-[#00FFFF] cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-4">
                      <button type="button" onClick={() => toggleSort('name')} className="hover:text-white cursor-pointer">
                        Name {sortBy === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="py-3 px-4">
                      <button type="button" onClick={() => toggleSort('phone')} className="hover:text-white cursor-pointer">
                        Normalized Phone {sortBy === 'phone' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="py-3 px-4">Original Input</th>
                    <th className="py-3 px-4">Source</th>
                    <th className="py-3 px-4">
                      <button type="button" onClick={() => toggleSort('status')} className="hover:text-white cursor-pointer">
                        Status {sortBy === 'status' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right">
                      <button type="button" onClick={() => toggleSort('duplicates')} className="hover:text-white cursor-pointer">
                        Duplicates {sortBy === 'duplicates' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {pageRows.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(c.id)}
                          onChange={() => toggleRow(c.id)}
                          aria-label={`Select ${c.name || c.normalizedPhone}`}
                          className="accent-[#00FFFF] cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-100">
                          {c.name ? c.name : <span className="text-slate-500 italic">Unnamed Guest</span>}
                        </div>
                        {c.alternateNames && c.alternateNames.length > 0 && (
                          <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                            Also: {c.alternateNames.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-[#00FFFF]">{c.normalizedPhone}</td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-400">{c.originalPhone}</td>
                      <td className="py-3 px-4 text-slate-400 max-w-[160px] truncate">{c.importSource}</td>
                      <td className="py-3 px-4">
                        <span
                          className={
                            c.status === 'read' || c.status === 'delivered'
                              ? 'text-emerald-400 font-medium'
                              : c.status === 'failed'
                                ? 'text-rose-400 font-medium'
                                : c.status === 'sent_accepted'
                                  ? 'text-[#d98cff] font-medium'
                                  : 'text-slate-300'
                          }
                        >
                          {c.status.replace(/_/g, ' ')}
                        </span>
                        {c.consentStatus === 'opted_out' && (
                          <span className="ml-2 text-rose-400">· opted out</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-slate-300">
                        {c.duplicateCount || 0}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            aria-label={`Edit ${c.normalizedPhone}`}
                            className="p-1.5 rounded text-slate-400 hover:text-[#00FFFF] hover:bg-slate-800/60 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteIds([c.id])}
                            aria-label={`Delete ${c.normalizedPhone}`}
                            className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800/60 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="px-4 py-3 border-t border-slate-800/70 flex items-center justify-between text-xs text-slate-400">
              <span className="font-mono-tabular">
                Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredContacts.length)} of{' '}
                {filteredContacts.length.toLocaleString()}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded border border-slate-800 hover:border-slate-600 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono-tabular text-slate-200">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded border border-slate-800 hover:border-slate-600 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Contact Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="glass-panel max-w-md w-full rounded-2xl p-6 space-y-5 border border-slate-700">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">
                {editingContact ? 'Edit Guest Contact' : 'Add Guest Contact'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveContact(e)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Guest Name (optional)
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  maxLength={120}
                  placeholder="e.g. Aarav & Priya Sharma (leave blank if unknown)"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#00FFFF]/60"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Indian Mobile Number *
                </label>
                <input
                  type="text"
                  required
                  value={formPhone}
                  onChange={(e) => setFormPhone(e.target.value)}
                  maxLength={60}
                  placeholder="e.g. 8767612680, +91 87676 12680, 08767612680"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-[#00FFFF]/60"
                />
                {formPhone.trim() && (
                  <div className={`text-xs flex items-center gap-1.5 ${liveNorm.isValid ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {liveNorm.isValid ? <Check className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    <span className="font-mono-tabular">
                      {liveNorm.isValid
                        ? `Normalized: ${liveNorm.normalizedE164} · API: ${liveNorm.whatsappRecipient}`
                        : liveNorm.reason}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Consent / Opt-in Status
                </label>
                <select
                  value={formConsent}
                  onChange={(e) => setFormConsent(e.target.value as ConsentStatus)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#00FFFF]/60"
                >
                  <option value="opted_in">Opted In (Eligible for invitations)</option>
                  <option value="pending">Pending Consent</option>
                  <option value="opted_out">Opted Out (Excluded from campaigns)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Notes</label>
                <textarea
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder="Family side, RSVP notes, seating..."
                  className="w-full px-3.5 py-2 rounded-lg bg-[#050814] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#00FFFF]/60"
                />
              </div>

              {formError && (
                <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !liveNorm.isValid}
                  className="px-4 py-2 rounded-lg btn-primary-accent text-xs disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingContact ? 'Save Changes' : 'Create Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteIds && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="glass-panel max-w-sm w-full rounded-2xl p-6 space-y-4 border border-rose-500/30">
            <h2 className="text-base font-semibold text-white">Confirm Contact Deletion</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Are you sure you want to permanently delete {confirmDeleteIds.length} selected contact
              {confirmDeleteIds.length === 1 ? '' : 's'}? This action is recorded in the audit log.
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteIds(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
