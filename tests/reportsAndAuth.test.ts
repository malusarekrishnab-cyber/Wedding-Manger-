import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import express from 'express';
import { generateExcelWorkbookBuffer, type ReportKey } from '../src/lib/excelReports';
import { classifyFirebaseAuthError } from '../src/lib/firebase';
import { requireAdminAuth } from '../server/authMiddleware';
import type { ContactRecord } from '../src/types/wedding';

describe('10 Downloadable Excel Reports Generation', () => {
  const sampleContact: ContactRecord = {
    id: '918767612680',
    name: 'Aarav Sharma',
    originalPhone: '+91 87676-12680',
    normalizedPhone: '+918767612680',
    whatsappRecipient: '918767612680',
    countryCode: '+91',
    importSource: 'family.xlsx',
    consentStatus: 'opted_in',
    status: 'delivered',
    duplicateCount: 1,
    ownerUid: 'admin1',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:05:00Z',
  };

  const bundle = {
    contacts: [sampleContact],
    campaigns: [
      {
        id: 'camp1',
        name: 'Family Invite',
        status: 'completed' as const,
        sendRatePerMinute: 20,
        totalTargeted: 1,
        sentAcceptedCount: 1,
        deliveredCount: 1,
        readCount: 1,
        failedCount: 0,
        pendingCount: 0,
        unknownCount: 0,
        manuallySentCount: 0,
        senderId: 'snd1',
        templateName: 'wedding_card',
        ownerUid: 'admin1',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-01T10:05:00Z',
      },
    ],
    recipients: [
      {
        id: 'camp1_918767612680',
        campaignId: 'camp1',
        contactId: '918767612680',
        contactName: 'Aarav Sharma',
        originalPhone: '+91 87676-12680',
        normalizedPhone: '+918767612680',
        whatsappRecipient: '918767612680',
        lifecycleStage: 'read' as const,
        sentAccepted: true,
        delivered: true,
        read: true,
        attemptCount: 1,
        lastMessageId: 'wamid.abc',
        failureCategory: 'none' as const,
        manualReviewRequired: false,
        ownerUid: 'admin1',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-01T10:05:00Z',
      },
    ],
    attempts: [],
    importRows: [
      {
        id: 'imp1_r1',
        importJobId: 'imp1',
        rowIndex: 2,
        rawName: 'Bad',
        rawPhone: '123',
        classification: 'invalid' as const,
        reason: 'Incomplete',
        merged: false,
        ownerUid: 'admin1',
        createdAt: '2026-12-01T09:00:00Z',
      },
      {
        id: 'imp1_r2',
        importJobId: 'imp1',
        rowIndex: 3,
        rawName: 'Aarav Dup',
        rawPhone: '08767612680',
        normalizedPhone: '+918767612680',
        classification: 'duplicate' as const,
        reason: 'Duplicate',
        matchedContactId: '918767612680',
        merged: true,
        ownerUid: 'admin1',
        createdAt: '2026-12-01T09:00:00Z',
      },
    ],
    senders: [
      {
        id: 'snd1',
        displayName: 'Primary Desk',
        phoneNumberId: '998877',
        connectionStatus: 'connected' as const,
        ownerUid: 'admin1',
        createdAt: '2026-12-01T08:00:00Z',
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ],
  };

  const keys: ReportKey[] = [
    'all_contacts',
    'sent_accepted',
    'delivered',
    'read',
    'failed',
    'invalid_numbers',
    'pending',
    'duplicate_imports',
    'campaign_summary',
    'sender_usage',
  ];

  it('generates valid readable .xlsx workbooks for all 10 required reports', () => {
    for (const key of keys) {
      const result = generateExcelWorkbookBuffer(key, bundle);
      expect(result.fileName.endsWith('.xlsx')).toBe(true);
      const wb = XLSX.read(result.buffer, { type: 'array' });
      expect(wb.SheetNames.length).toBe(1);
      const parsed = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
      expect(parsed.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('Administrator Server-Side Authorization Middleware', () => {
  it('rejects requests without Bearer token with HTTP 401', async () => {
    const req = { headers: {} } as express.Request;
    let statusCode = 0;
    let body: unknown = null;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload;
        return this;
      },
    } as unknown as express.Response;

    let calledNext = false;
    await requireAdminAuth(req, res, () => {
      calledNext = true;
    });

    expect(calledNext).toBe(false);
    expect(statusCode).toBe(401);
    expect((body as { error: string }).error).toContain('Authentication required');
  });
});

describe('Firebase Auth Popup-Blocked & Domain Error Classification', () => {
  it('classifies auth/popup-blocked and triggers fallback recovery guidance', () => {
    const res = classifyFirebaseAuthError({
      code: 'auth/popup-blocked',
      message: 'Firebase: Error (auth/popup-blocked).',
    });
    expect(res.code).toBe('auth/popup-blocked');
    expect(res.isPopupBlocked).toBe(true);
    expect(res.isUnauthorizedDomain).toBe(false);
    expect(res.userMessage).toContain('Redirect Sign-In');
  });

  it('classifies auth/unauthorized-domain cleanly', () => {
    const res = classifyFirebaseAuthError({
      code: 'auth/unauthorized-domain',
      message: 'Firebase: Error (auth/unauthorized-domain).',
    });
    expect(res.isPopupBlocked).toBe(false);
    expect(res.isUnauthorizedDomain).toBe(true);
  });

  it('handles popup-closed-by-user without flagging popup-blocked', () => {
    const res = classifyFirebaseAuthError({
      code: 'auth/popup-closed-by-user',
      message: 'Firebase: Error (auth/popup-closed-by-user).',
    });
    expect(res.isPopupBlocked).toBe(false);
    expect(res.userMessage).toContain('cancelled');
  });
});
