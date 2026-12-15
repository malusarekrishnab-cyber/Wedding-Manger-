import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  writeBatch,
  increment,
} from 'firebase/firestore';
import {
  ref,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject,
} from 'firebase/storage';
import {
  db,
  storage,
  serverTimestamp,
  OperationType,
  handleFirestoreError,
} from './firebase';
import type {
  AdminSettingsRecord,
  AuditLogRecord,
  CampaignRecipientRecord,
  CampaignRecord,
  ConsentStatus,
  ContactRecord,
  ContactStatus,
  ImportJobRecord,
  ImportRowRecord,
  MediaAssetRecord,
  MediaRole,
  MessageAttemptRecord,
  SenderRecord,
  TemplateRecord,
  WebhookEventRecord,
} from '../types/wedding';
import type { EvaluatedImportRow } from './importParser';
import type { PersistedCampaignJob, QueuedAttempt, QueuedRecipient } from '../../server/campaignQueue';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '_');
}

export async function ensureAdminProfile(uid: string, email: string, displayName?: string) {
  const path = `admins/${uid}`;
  try {
    await setDoc(
      doc(db, 'admins', uid),
      {
        uid,
        email,
        displayName: displayName || 'Wedding Administrator',
        role: 'admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    // Ignore if already created and createdAt rule differs; try updating displayName only
    try {
      await updateDoc(doc(db, 'admins', uid), {
        displayName: displayName || 'Wedding Administrator',
        updatedAt: serverTimestamp(),
      });
    } catch {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
}

export async function writeAuditLog(
  uid: string,
  actorEmail: string,
  action: string,
  targetType?: string,
  targetId?: string,
  details?: string
) {
  const id = makeSafeId('audit');
  const path = `auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      action: action.slice(0, 120),
      actorEmail: actorEmail.slice(0, 254),
      actorUid: uid,
      targetType: targetType?.slice(0, 64),
      targetId: targetId?.slice(0, 128),
      details: details?.slice(0, 1000),
      ownerUid: uid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function upsertContact(
  uid: string,
  payload: {
    name?: string;
    originalPhone: string;
    normalizedPhone: string;
    whatsappRecipient: string;
    importSource: string;
    notes?: string;
    consentStatus: ConsentStatus;
    status?: ContactStatus;
    previousContactId?: string;
  }
): Promise<void> {
  const canonicalId = payload.whatsappRecipient;
  const path = `contacts/${canonicalId}`;

  try {
    // If phone changed during edit, atomically re-key from previousContactId to canonicalId
    if (payload.previousContactId && payload.previousContactId !== canonicalId) {
      const batch = writeBatch(db);
      batch.set(doc(db, 'contacts', canonicalId), {
        id: canonicalId,
        name: (payload.name || '').slice(0, 120),
        originalPhone: payload.originalPhone.slice(0, 60),
        normalizedPhone: payload.normalizedPhone,
        whatsappRecipient: payload.whatsappRecipient,
        countryCode: '+91',
        importSource: payload.importSource.slice(0, 120),
        importDate: new Date().toISOString(),
        alternateNames: [],
        notes: (payload.notes || '').slice(0, 1000),
        consentStatus: payload.consentStatus,
        status: payload.status || 'eligible',
        duplicateCount: 0,
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.delete(doc(db, 'contacts', payload.previousContactId));
      await batch.commit();
      return;
    }

    if (payload.previousContactId === canonicalId) {
      await updateDoc(doc(db, 'contacts', canonicalId), {
        name: (payload.name || '').slice(0, 120),
        originalPhone: payload.originalPhone.slice(0, 60),
        notes: (payload.notes || '').slice(0, 1000),
        consentStatus: payload.consentStatus,
        status: payload.status || 'eligible',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'contacts', canonicalId), {
        id: canonicalId,
        name: (payload.name || '').slice(0, 120),
        originalPhone: payload.originalPhone.slice(0, 60),
        normalizedPhone: payload.normalizedPhone,
        whatsappRecipient: payload.whatsappRecipient,
        countryCode: '+91',
        importSource: payload.importSource.slice(0, 120),
        importDate: new Date().toISOString(),
        alternateNames: [],
        notes: (payload.notes || '').slice(0, 1000),
        consentStatus: payload.consentStatus,
        status: payload.status || 'eligible',
        duplicateCount: 0,
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteContactDoc(contactId: string): Promise<void> {
  const path = `contacts/${contactId}`;
  try {
    await deleteDoc(doc(db, 'contacts', contactId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function commitImportBatchToFirestore(params: {
  uid: string;
  actorEmail: string;
  fileName: string;
  fileType: 'xlsx' | 'xls' | 'csv' | 'vcf';
  evaluatedRows: EvaluatedImportRow[];
  existingContactsMap: Map<string, ContactRecord>;
  onProgress?: (percent: number, label: string) => void;
}): Promise<ImportJobRecord> {
  const { uid, actorEmail, fileName, fileType, evaluatedRows, existingContactsMap, onProgress } = params;
  const jobId = makeSafeId('imp');
  const nowIso = new Date().toISOString();

  const totalRows = evaluatedRows.length;
  let validRows = 0;
  let uniqueContacts = 0;
  let duplicateRows = 0;
  let invalidRows = 0;
  let manualReviewRows = 0;

  for (const r of evaluatedRows) {
    if (r.classification === 'unique') {
      validRows++;
      uniqueContacts++;
    } else if (r.classification === 'duplicate') {
      validRows++;
      duplicateRows++;
    } else if (r.classification === 'manual_review') {
      manualReviewRows++;
    } else {
      invalidRows++;
    }
  }

  try {
    onProgress?.(5, 'Creating import job record...');
    await setDoc(doc(db, 'importJobs', jobId), {
      id: jobId,
      fileName: fileName.slice(0, 200),
      fileType,
      status: 'processing',
      totalRows,
      validRows,
      uniqueContacts,
      duplicateRows,
      invalidRows,
      manualReviewRows,
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Track batch contacts to merge alternateNames cleanly
    const batchUniqueMap = new Map<
      string,
      {
        rawName: string;
        rawPhone: string;
        normalizedPhone: string;
        whatsappRecipient: string;
        alternateNames: string[];
        duplicateCount: number;
      }
    >();

    const existingDuplicateUpdates = new Map<
      string,
      { addAltNames: string[]; incrementBy: number }
    >();

    for (const row of evaluatedRows) {
      if (row.classification === 'unique' && row.normalization.whatsappRecipient) {
        const key = row.normalization.whatsappRecipient;
        batchUniqueMap.set(key, {
          rawName: row.rawName,
          rawPhone: row.rawPhone,
          normalizedPhone: row.normalization.normalizedE164!,
          whatsappRecipient: key,
          alternateNames: [],
          duplicateCount: 0,
        });
      } else if (row.classification === 'duplicate' && row.normalization.whatsappRecipient) {
        const key = row.normalization.whatsappRecipient;
        const inBatch = batchUniqueMap.get(key);
        if (inBatch) {
          inBatch.duplicateCount += 1;
          if (
            row.rawName &&
            row.rawName !== inBatch.rawName &&
            !inBatch.alternateNames.includes(row.rawName) &&
            inBatch.alternateNames.length < 20
          ) {
            inBatch.alternateNames.push(row.rawName);
          }
        } else {
          const existing = existingContactsMap.get(key);
          if (existing) {
            const cur = existingDuplicateUpdates.get(key) || { addAltNames: [], incrementBy: 0 };
            cur.incrementBy += 1;
            if (
              row.rawName &&
              row.rawName !== existing.name &&
              !(existing.alternateNames || []).includes(row.rawName) &&
              !cur.addAltNames.includes(row.rawName)
            ) {
              cur.addAltNames.push(row.rawName);
            }
            existingDuplicateUpdates.set(key, cur);
          }
        }
      }
    }

    // Build chunked operations (max 350 per batch to stay well under 500 Firestore limit)
    type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
    const ops: BatchOp[] = [];

    for (const contact of batchUniqueMap.values()) {
      ops.push((batch) => {
        batch.set(doc(db, 'contacts', contact.whatsappRecipient), {
          id: contact.whatsappRecipient,
          name: contact.rawName.slice(0, 120),
          originalPhone: contact.rawPhone.slice(0, 60),
          normalizedPhone: contact.normalizedPhone,
          whatsappRecipient: contact.whatsappRecipient,
          countryCode: '+91',
          importSource: fileName.slice(0, 120),
          importJobId: jobId,
          importDate: nowIso,
          alternateNames: contact.alternateNames.slice(0, 20),
          notes: '',
          consentStatus: 'opted_in',
          status: 'eligible',
          duplicateCount: contact.duplicateCount,
          ownerUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }

    for (const [contactId, upd] of existingDuplicateUpdates.entries()) {
      const existing = existingContactsMap.get(contactId)!;
      const mergedAltNames = Array.from(
        new Set([...(existing.alternateNames || []), ...upd.addAltNames])
      ).slice(0, 20);
      ops.push((batch) => {
        batch.update(doc(db, 'contacts', contactId), {
          duplicateCount: increment(upd.incrementBy),
          alternateNames: mergedAltNames,
          updatedAt: serverTimestamp(),
        });
      });
    }

    for (const row of evaluatedRows) {
      const rowId = `${jobId}_r${row.rowIndex}`;
      ops.push((batch) => {
        batch.set(doc(db, 'importRows', rowId), {
          id: rowId,
          importJobId: jobId,
          rowIndex: row.rowIndex,
          rawName: row.rawName.slice(0, 120),
          rawPhone: row.rawPhone.slice(0, 80),
          normalizedPhone: row.normalization.normalizedE164 || '',
          whatsappRecipient: row.normalization.whatsappRecipient || '',
          classification: row.classification,
          reason: row.reason.slice(0, 240),
          matchedContactId: row.matchedExistingContactId || row.normalization.whatsappRecipient || '',
          merged: row.classification === 'duplicate',
          fileName: fileName.slice(0, 200),
          ownerUid: uid,
          createdAt: serverTimestamp(),
        });
      });
    }

    const chunkSize = 350;
    const totalChunks = Math.max(1, Math.ceil(ops.length / chunkSize));
    for (let i = 0; i < ops.length; i += chunkSize) {
      const batch = writeBatch(db);
      const slice = ops.slice(i, i + chunkSize);
      for (const fn of slice) {
        fn(batch);
      }
      await batch.commit();
      const chunkIdx = Math.floor(i / chunkSize) + 1;
      const pct = Math.min(95, 10 + Math.round((chunkIdx / totalChunks) * 85));
      onProgress?.(pct, `Saving batch ${chunkIdx} of ${totalChunks}...`);
    }

    await updateDoc(doc(db, 'importJobs', jobId), {
      status: 'completed',
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog(
      uid,
      actorEmail,
      'IMPORT_CONTACTS',
      'importJob',
      jobId,
      `Imported ${fileName}: ${uniqueContacts} unique, ${duplicateRows} duplicates, ${invalidRows} invalid, ${manualReviewRows} manual review`
    );

    onProgress?.(100, 'Import completed.');

    return {
      id: jobId,
      fileName,
      fileType,
      status: 'completed',
      totalRows,
      validRows,
      uniqueContacts,
      duplicateRows,
      invalidRows,
      manualReviewRows,
      ownerUid: uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `importJobs/${jobId}`);
  }
}

export async function uploadInvitationMedia(params: {
  uid: string;
  actorEmail: string;
  role: MediaRole;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<MediaAssetRecord> {
  const { uid, actorEmail, role, file, onProgress } = params;
  const safeFileName = file.name.replace(/[^a-zA-Z0-9._\-]/g, '_').slice(0, 120);
  const storagePath = `wedding-media/${uid}/${role}_${Date.now()}_${safeFileName}`;
  const storageRef = ref(storage, storagePath);

  const downloadUrl = await new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, {
      contentType: file.type,
    });
    task.on(
      'state_changed',
      (snap) => {
        if (snap.totalBytes > 0) {
          onProgress?.(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (error) => reject(error),
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve(url);
        } catch (e) {
          reject(e);
        }
      }
    );
  });

  const assetId = `media_${role}`;
  const path = `mediaAssets/${assetId}`;
  try {
    await setDoc(doc(db, 'mediaAssets', assetId), {
      id: assetId,
      role,
      fileName: file.name.slice(0, 200),
      mimeType: (file.type || 'image/jpeg').slice(0, 100),
      sizeBytes: file.size,
      storagePath,
      downloadUrl,
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(uid, actorEmail, 'UPLOAD_MEDIA', 'mediaAsset', assetId, `Uploaded ${file.name} as ${role}`);
    return {
      id: assetId,
      role,
      fileName: file.name,
      mimeType: file.type || 'image/jpeg',
      sizeBytes: file.size,
      storagePath,
      downloadUrl,
      ownerUid: uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteInvitationMedia(
  uid: string,
  actorEmail: string,
  asset: MediaAssetRecord
): Promise<void> {
  try {
    if (asset.storagePath) {
      try {
        await deleteObject(ref(storage, asset.storagePath));
      } catch {
        // Storage object may already be removed
      }
    }
    await deleteDoc(doc(db, 'mediaAssets', asset.id));
    await writeAuditLog(uid, actorEmail, 'DELETE_MEDIA', 'mediaAsset', asset.id, `Removed ${asset.fileName}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `mediaAssets/${asset.id}`);
  }
}

export async function saveTemplateDoc(uid: string, tpl: Omit<TemplateRecord, 'ownerUid' | 'createdAt' | 'updatedAt'>) {
  const path = `templates/${tpl.id}`;
  try {
    await setDoc(doc(db, 'templates', tpl.id), {
      ...tpl,
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveSenderDoc(uid: string, sender: Omit<SenderRecord, 'ownerUid' | 'createdAt' | 'updatedAt'>) {
  const path = `senders/${sender.id}`;
  try {
    await setDoc(doc(db, 'senders', sender.id), {
      ...sender,
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteSenderDoc(senderId: string) {
  const path = `senders/${senderId}`;
  try {
    await deleteDoc(doc(db, 'senders', senderId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveAdminSettingsDoc(
  uid: string,
  settings: Omit<AdminSettingsRecord, 'ownerUid' | 'updatedAt'>
) {
  const path = `adminSettings/${settings.id}`;
  try {
    await setDoc(doc(db, 'adminSettings', settings.id), {
      ...settings,
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createCampaignWithRecipients(params: {
  uid: string;
  actorEmail: string;
  name: string;
  description?: string;
  senderId: string;
  templateName: string;
  templateLanguage: string;
  messageBody: string;
  mediaAssetIds: string[];
  sendRatePerMinute: number;
  contacts: ContactRecord[];
}): Promise<CampaignRecord> {
  const { uid, actorEmail, contacts, ...rest } = params;
  const campaignId = makeSafeId('camp');

  // Strictly deduplicate by canonical whatsappRecipient
  const uniqueMap = new Map<string, ContactRecord>();
  for (const c of contacts) {
    if (c.consentStatus !== 'opted_out' && /^91[6-9]\d{9}$/.test(c.whatsappRecipient)) {
      if (!uniqueMap.has(c.whatsappRecipient)) {
        uniqueMap.set(c.whatsappRecipient, c);
      }
    }
  }
  const uniqueContacts = Array.from(uniqueMap.values());

  try {
    await setDoc(doc(db, 'campaigns', campaignId), {
      id: campaignId,
      name: rest.name.slice(0, 140),
      description: (rest.description || '').slice(0, 500),
      status: 'draft',
      pauseReason: '',
      senderId: rest.senderId,
      templateName: rest.templateName,
      templateLanguage: rest.templateLanguage,
      messageBody: rest.messageBody.slice(0, 2000),
      mediaAssetIds: rest.mediaAssetIds.slice(0, 3),
      sendRatePerMinute: Math.max(1, Math.min(1000, rest.sendRatePerMinute)),
      totalTargeted: uniqueContacts.length,
      sentAcceptedCount: 0,
      deliveredCount: 0,
      readCount: 0,
      failedCount: 0,
      pendingCount: uniqueContacts.length,
      unknownCount: 0,
      manuallySentCount: 0,
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const chunkSize = 350;
    for (let i = 0; i < uniqueContacts.length; i += chunkSize) {
      const batch = writeBatch(db);
      const slice = uniqueContacts.slice(i, i + chunkSize);
      for (const c of slice) {
        const recId = `${campaignId}_${c.whatsappRecipient}`;
        batch.set(doc(db, 'campaignRecipients', recId), {
          id: recId,
          campaignId,
          contactId: c.id,
          contactName: (c.name || '').slice(0, 120),
          originalPhone: c.originalPhone.slice(0, 60),
          normalizedPhone: c.normalizedPhone,
          whatsappRecipient: c.whatsappRecipient,
          lifecycleStage: 'pending',
          sentAccepted: false,
          delivered: false,
          read: false,
          attemptCount: 0,
          failureCategory: 'none',
          manualReviewRequired: false,
          ownerUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await writeAuditLog(
      uid,
      actorEmail,
      'CREATE_CAMPAIGN',
      'campaign',
      campaignId,
      `Created campaign "${rest.name}" targeting ${uniqueContacts.length} unique recipients`
    );

    return {
      id: campaignId,
      name: rest.name,
      description: rest.description,
      status: 'draft',
      senderId: rest.senderId,
      templateName: rest.templateName,
      templateLanguage: rest.templateLanguage,
      messageBody: rest.messageBody,
      mediaAssetIds: rest.mediaAssetIds,
      sendRatePerMinute: rest.sendRatePerMinute,
      totalTargeted: uniqueContacts.length,
      sentAcceptedCount: 0,
      deliveredCount: 0,
      readCount: 0,
      failedCount: 0,
      pendingCount: uniqueContacts.length,
      unknownCount: 0,
      manuallySentCount: 0,
      ownerUid: uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `campaigns/${campaignId}`);
  }
}

/**
 * Reconciles persisted backend queue job state back into Firestore records.
 */
export async function syncQueueJobToFirestore(uid: string, job: PersistedCampaignJob): Promise<void> {
  try {
    let sentAcceptedCount = 0;
    let deliveredCount = 0;
    let readCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    let unknownCount = 0;
    let manuallySentCount = 0;

    for (const r of job.recipients) {
      if (r.sentAccepted) sentAcceptedCount++;
      if (r.delivered) deliveredCount++;
      if (r.read) readCount++;
      if (r.lifecycleStage === 'failed') failedCount++;
      else if (r.lifecycleStage === 'pending') pendingCount++;
      else if (r.lifecycleStage === 'unknown') unknownCount++;
      else if (r.lifecycleStage === 'manually_sent') manuallySentCount++;
    }

    await updateDoc(doc(db, 'campaigns', job.campaignId), {
      status: job.status,
      pauseReason: (job.pauseReason || '').slice(0, 400),
      sentAcceptedCount,
      deliveredCount,
      readCount,
      failedCount,
      pendingCount,
      unknownCount,
      manuallySentCount,
      ...(job.startedAtIso ? { startedAt: job.startedAtIso } : {}),
      ...(job.completedAtIso ? { completedAt: job.completedAtIso } : {}),
      updatedAt: serverTimestamp(),
    });

    // Update recipient docs and attempt docs in batches
    type Op = (batch: ReturnType<typeof writeBatch>) => void;
    const ops: Op[] = [];

    for (const r of job.recipients) {
      ops.push((batch) => {
        batch.update(doc(db, 'campaignRecipients', r.recipientId), {
          lifecycleStage: r.lifecycleStage,
          sentAccepted: r.sentAccepted,
          delivered: r.delivered,
          read: r.read,
          attemptCount: r.attemptCount,
          lastMessageId: (r.lastMessageId || '').slice(0, 160),
          lastErrorCode: (r.lastErrorCode || '').slice(0, 64),
          lastErrorMessage: (r.lastErrorMessage || '').slice(0, 500),
          failureCategory: r.failureCategory,
          manualReviewRequired: r.manualReviewRequired,
          ...(r.manuallySentAt ? { manuallySentAt: r.manuallySentAt } : {}),
          ...(r.manuallySentBy ? { manuallySentBy: r.manuallySentBy } : {}),
          updatedAt: serverTimestamp(),
        });
      });

      // Mirror lifecycle status to contact doc
      if (r.lifecycleStage !== 'pending') {
        ops.push((batch) => {
          batch.update(doc(db, 'contacts', r.contactId), {
            status: r.lifecycleStage,
            updatedAt: serverTimestamp(),
          });
        });
      }
    }

    for (const a of job.attempts) {
      ops.push((batch) => {
        batch.set(doc(db, 'messageAttempts', a.id), {
          id: a.id,
          idempotencyKey: a.idempotencyKey.slice(0, 160),
          campaignId: a.campaignId,
          recipientId: a.recipientId,
          contactId: a.contactId,
          whatsappRecipient: a.whatsappRecipient,
          attemptNumber: a.attemptNumber,
          status: a.status,
          whatsappMessageId: (a.whatsappMessageId || '').slice(0, 160),
          apiResponseSummary: (a.apiResponseSummary || '').slice(0, 1000),
          errorCode: (a.errorCode || '').slice(0, 64),
          errorDescription: (a.errorDescription || '').slice(0, 500),
          errorCategory: (a.errorCategory || '').slice(0, 64),
          isMock: Boolean(a.isMock),
          ...(a.deliveredAt ? { deliveredAt: a.deliveredAt } : {}),
          ...(a.readAt ? { readAt: a.readAt } : {}),
          ownerUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }

    const chunkSize = 300;
    for (let i = 0; i < ops.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const fn of ops.slice(i, i + chunkSize)) {
        fn(batch);
      }
      await batch.commit();
    }
  } catch (err) {
    console.error('Queue sync to Firestore error:', err);
  }
}

export async function loadCollectionScoped<T>(
  collectionName: string,
  uid: string,
  maxDocs = 2000
): Promise<T[]> {
  try {
    const q = query(
      collection(db, collectionName),
      where('ownerUid', '==', uid),
      limit(maxDocs)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collectionName);
  }
}

export type {
  AdminSettingsRecord,
  AuditLogRecord,
  CampaignRecipientRecord,
  CampaignRecord,
  ContactRecord,
  ImportJobRecord,
  ImportRowRecord,
  MediaAssetRecord,
  MessageAttemptRecord,
  SenderRecord,
  TemplateRecord,
  WebhookEventRecord,
  QueuedRecipient,
  QueuedAttempt,
};
