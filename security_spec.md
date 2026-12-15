# Security Specification — Wedding Manager

## 1. Data Invariants
1. **Private Admin Boundary**: Every collection (`contacts`, `importJobs`, `importRows`, `campaigns`, `campaignRecipients`, `messageAttempts`, `senders`, `templates`, `mediaAssets`, `webhookEvents`, `adminSettings`, `auditLogs`) is strictly private to verified administrators (`email_verified == true` and bootstrapped admin email or `/admins/{uid}` record) whose `uid` matches `ownerUid`.
2. **Canonical Contact Identity**: Every contact document ID must match its canonical `whatsappRecipient` (`91[6-9]XXXXXXXXX`), and `normalizedPhone` must match `^\+91[6-9][0-9]{9}$`.
3. **Zero Duplicate Campaign Recipients**: `campaignRecipients` documents are keyed deterministically by `${campaignId}_${whatsappRecipient}` and require valid `campaignId` + `contactId` parent existence (`exists()`).
4. **Immutable Audit & Attempt History**: `messageAttempts` and `auditLogs` preserve `createdAt` and `ownerUid` immutably; `webhookEvents` are append-only (`allow update: if false`).
5. **Temporal Integrity**: All `createdAt` and `updatedAt` fields must equal `request.time` on creation, and `updatedAt == request.time` on update.
6. **Zero Secret Leakage**: Meta access tokens, app secrets, and webhook verify tokens are never stored in Firestore documents or client code.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Contact Read**: Anonymous/unauthenticated `list` on `/contacts` -> `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: `request.auth.token.email == 'malusarekrishnab@gmail.com'` with `email_verified == false` -> `PERMISSION_DENIED`.
3. **Self-Assigned Admin Escalation**: Non-admin user attempting `create` on `/admins/{otherUid}` with `role: 'admin'` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Contact**: Contact `create` including extra ghost field `isSuperAdmin: true` -> `PERMISSION_DENIED` (`hasOnly` check).
5. **Malformed Indian Phone Poisoning**: Contact `create` with `normalizedPhone: "+911234567890"` (invalid leading digit `1`) -> `PERMISSION_DENIED` (regex check).
6. **1MB String Exhaustion on ID**: Document `create` with 1500-char document ID -> `PERMISSION_DENIED` (`isValidId` check).
7. **Client Timestamp Forgery**: Contact `create` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
8. **Cross-Owner Query Scraping**: `list` query on `/contacts` without `where('ownerUid', '==', request.auth.uid)` -> `PERMISSION_DENIED`.
9. **Orphaned CampaignRecipient**: `create` on `/campaignRecipients` referencing a non-existent `campaignId` -> `PERMISSION_DENIED` (`exists()` check).
10. **Immutable Field Tampering**: Contact `update` attempting to alter `createdAt` or `ownerUid` -> `PERMISSION_DENIED`.
11. **Array Type Poisoning**: Contact `create` with `alternateNames: [12345]` (non-string element) or > 20 items -> `PERMISSION_DENIED`.
12. **Audit Log Erasure / Mutation**: Attempting to `update` or `delete` an `/auditLogs/{logId}` entry -> `PERMISSION_DENIED`.
