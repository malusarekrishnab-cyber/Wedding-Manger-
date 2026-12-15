import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { normalizeIndianPhone } from '../src/lib/phoneNormalizer';
import {
  evaluateImportRows,
  parseCsvOrExcelBuffer,
  parseVcfContent,
} from '../src/lib/importParser';
import type { ContactRecord } from '../src/types/wedding';

describe('Indian Mobile Number Normalization', () => {
  it('normalizes all canonical prompt formats of 8767612680 to +918767612680 / 918767612680', () => {
    const variants = [
      '8767612680',
      '918767612680',
      '+91 8767612680',
      '+918767612680',
      '08767612680',
      '87676-12680',
      '87676 12680',
      '(0) 87676-12680',
      '+91 (876) 761-2680',
      8767612680,
      '8767612680.0',
    ];

    for (const input of variants) {
      const res = normalizeIndianPhone(input);
      expect(res.isValid).toBe(true);
      expect(res.normalizedE164).toBe('+918767612680');
      expect(res.whatsappRecipient).toBe('918767612680');
      expect(res.nationalNumber).toBe('8767612680');
      expect(res.countryCode).toBe('+91');
      expect(res.originalInput).toBe(String(input));
    }
  });

  it('never strips leading 91 from a valid 10-digit number starting with 91', () => {
    const res10 = normalizeIndianPhone('9123456789');
    expect(res10.isValid).toBe(true);
    expect(res10.normalizedE164).toBe('+919123456789');
    expect(res10.whatsappRecipient).toBe('919123456789');

    const res12 = normalizeIndianPhone('919123456789');
    expect(res12.isValid).toBe(true);
    expect(res12.normalizedE164).toBe('+919123456789');

    const res11 = normalizeIndianPhone('09123456789');
    expect(res11.isValid).toBe(true);
    expect(res11.normalizedE164).toBe('+919123456789');
  });

  it('rejects malformed, incomplete, non-Indian, and invalid leading digit numbers', () => {
    const invalidInputs = [
      '',
      '   ',
      '12345',
      '1234567890', // starts with 1
      '5876761268', // starts with 5
      '01234567890', // leading 0 + starts with 1
      '911234567890', // 91 + starts with 1
      '+91 5123456789',
      '+1 4155551234', // US number
      '+44 7911123456', // UK number
      '8767612680123', // too long
      '87676ABC80', // alpha chars
      '0000000000',
    ];

    for (const input of invalidInputs) {
      const res = normalizeIndianPhone(input);
      expect(res.isValid).toBe(false);
      expect(res.normalizedE164).toBeNull();
      expect(res.whatsappRecipient).toBeNull();
    }
  });

  it('flags multi-number cells for manual review and never merges distinct numbers', () => {
    const multi = normalizeIndianPhone('8767612680 / 9820012345');
    expect(multi.isValid).toBe(false);
    expect(multi.needsManualReview).toBe(true);

    const a = normalizeIndianPhone('9820012345');
    const b = normalizeIndianPhone('9820012346');
    expect(a.isValid && b.isValid).toBe(true);
    expect(a.whatsappRecipient).not.toBe(b.whatsappRecipient);
  });
});

describe('Excel, CSV, VCF Import & Duplicate Detection', () => {
  it('parses Excel (.xlsx) buffers, accepts blank names, and deduplicates formatted numbers', () => {
    const rows = [
      { 'Guest Name': 'Aarav', 'Mobile Number': '8767612680' },
      { 'Guest Name': 'Aarav Alt', 'Mobile Number': '+91 87676-12680' }, // duplicate
      { 'Guest Name': '', 'Mobile Number': '09820012345' }, // valid with blank name
      { 'Guest Name': 'Bad Row', 'Mobile Number': '12345' }, // invalid
    ];
    const sheet = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Guests');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseCsvOrExcelBuffer(buf, 'guests.xlsx');
    expect(parsed.fileType).toBe('xlsx');
    expect(parsed.detectedPhoneColumn).toBe('Mobile Number');
    expect(parsed.detectedNameColumn).toBe('Guest Name');

    const summary = evaluateImportRows(
      parsed.rows,
      parsed.detectedPhoneColumn!,
      parsed.detectedNameColumn,
      new Map()
    );
    expect(summary.totalRows).toBe(4);
    expect(summary.validRows).toBe(3);
    expect(summary.uniqueContacts).toBe(2);
    expect(summary.duplicateRows).toBe(1);
    expect(summary.invalidRows).toBe(1);
  });

  it('parses CSV buffers and detects duplicates against existing Firestore contacts', () => {
    const csv = 'Name,Phone\nPriya,+91 98200 12345\nNew Guest,7000123456\n';
    const buf = new TextEncoder().encode(csv);
    const parsed = parseCsvOrExcelBuffer(buf, 'list.csv');
    expect(parsed.fileType).toBe('csv');

    const existing = new Map<string, ContactRecord>([
      [
        '919820012345',
        {
          id: '919820012345',
          name: 'Priya Existing',
          originalPhone: '9820012345',
          normalizedPhone: '+919820012345',
          whatsappRecipient: '919820012345',
          countryCode: '+91',
          importSource: 'prior.csv',
          consentStatus: 'opted_in',
          status: 'eligible',
          duplicateCount: 0,
          ownerUid: 'u1',
          createdAt: '',
          updatedAt: '',
        },
      ],
    ]);

    const summary = evaluateImportRows(
      parsed.rows,
      parsed.detectedPhoneColumn!,
      parsed.detectedNameColumn,
      existing
    );
    expect(summary.uniqueContacts).toBe(1);
    expect(summary.duplicateRows).toBe(1);
    expect(summary.rows[0].classification).toBe('duplicate');
    expect(summary.rows[0].matchedExistingContactId).toBe('919820012345');
  });

  it('parses Android VCF contact files including item1.TEL and line unfolding', () => {
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Rohan Kulkarni',
      'item1.TEL;TYPE=CELL:+91 87676 12680',
      'TEL;TYPE=HOME:09820011223',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:2.1',
      'N:Patel;Meera;;;',
      'TEL;CELL:7890123456',
      'END:VCARD',
    ].join('\r\n');

    const parsed = parseVcfContent(vcf, 'android_contacts.vcf');
    expect(parsed.fileType).toBe('vcf');
    expect(parsed.rows.length).toBe(3);
    expect(parsed.rows[0].Name).toBe('Rohan Kulkarni');
    expect(parsed.rows[0].Phone).toBe('+91 87676 12680');
    expect(parsed.rows[2].Name).toBe('Meera Patel');
    expect(parsed.rows[2].Phone).toBe('7890123456');
  });
});
