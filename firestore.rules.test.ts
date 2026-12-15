import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Firestore Security Rules Static & Policy Verification', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  const requiredCollections = [
    'admins',
    'contacts',
    'importJobs',
    'importRows',
    'campaigns',
    'campaignRecipients',
    'messageAttempts',
    'senders',
    'templates',
    'mediaAssets',
    'webhookEvents',
    'adminSettings',
    'auditLogs',
  ];

  it('uses rules_version 2 and global default-deny safety net', () => {
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('match /{document=**} {\n      allow read, write: if false;\n    }');
  });

  it('covers every collection defined in firebase-blueprint.json', () => {
    for (const col of requiredCollections) {
      expect(rules).toContain(`match /${col}/`);
    }
  });

  it('enforces verified email on admin and signed-in checks', () => {
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain('malusarekrishnab@gmail.com');
  });

  it('enforces ownerUid on every allow list block (no blanket list reads)', () => {
    const listLines = rules.split('\n').filter((line) => line.includes('allow list:'));
    expect(listLines.length).toBeGreaterThanOrEqual(requiredCollections.length);
    for (const line of listLines) {
      expect(line).toMatch(/resource\.data\.(ownerUid|uid) == request\.auth\.uid/);
    }
  });

  it('enforces strict Indian E.164 and WhatsApp recipient formats in rules', () => {
    expect(rules).toContain('^\\\\+91[6-9][0-9]{9}$');
    expect(rules).toContain('^91[6-9][0-9]{9}$');
  });

  it('forbids auditLog and webhookEvent mutation or deletion', () => {
    expect(rules).toMatch(/match \/auditLogs\/\{logId\}[\s\S]*allow update: if false;\s*allow delete: if false;/);
    expect(rules).toMatch(/match \/webhookEvents\/\{eventId\}[\s\S]*allow update: if false;\s*allow delete: if false;/);
  });
});
