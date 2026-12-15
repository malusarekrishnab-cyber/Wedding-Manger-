import * as XLSX from 'xlsx';
import { normalizeIndianPhone, PhoneNormalizationResult } from './phoneNormalizer';
import type { ContactRecord, ImportClassification, ImportFileType } from '../types/wedding';

export interface ParsedTabularFile {
  fileName: string;
  fileType: ImportFileType;
  headers: string[];
  rows: Record<string, string>[];
  detectedNameColumn: string | null;
  detectedPhoneColumn: string | null;
  confidence: 'high' | 'medium' | 'low';
}

export interface EvaluatedImportRow {
  rowIndex: number;
  rawName: string;
  rawPhone: string;
  normalization: PhoneNormalizationResult;
  classification: ImportClassification;
  reason: string;
  matchedExistingContactId?: string;
  duplicateOfBatchRowIndex?: number;
}

export interface ImportPreviewSummary {
  totalRows: number;
  validRows: number;
  uniqueContacts: number;
  duplicateRows: number;
  invalidRows: number;
  manualReviewRows: number;
  rows: EvaluatedImportRow[];
}

const PHONE_HEADER_HINTS = [
  'phone',
  'mobile',
  'whatsapp',
  'contact',
  'number',
  'tel',
  'cell',
  'ph',
  'mob',
  'phone_number',
  'mobile_number',
];

const NAME_HEADER_HINTS = [
  'name',
  'guest',
  'full_name',
  'fullname',
  'first_name',
  'contact_name',
  'family',
  'person',
];

export function detectColumns(
  headers: string[],
  sampleRows: Record<string, string>[]
): {
  detectedNameColumn: string | null;
  detectedPhoneColumn: string | null;
  confidence: 'high' | 'medium' | 'low';
} {
  if (headers.length === 0) {
    return { detectedNameColumn: null, detectedPhoneColumn: null, confidence: 'low' };
  }

  let bestPhoneCol: string | null = null;
  let bestPhoneScore = -1;

  for (const header of headers) {
    const lower = header.toLowerCase().trim();
    let score = 0;
    if (PHONE_HEADER_HINTS.some((h) => lower === h)) score += 10;
    else if (PHONE_HEADER_HINTS.some((h) => lower.includes(h))) score += 6;

    // Sample content check
    const sampleValues = sampleRows.slice(0, 15).map((r) => r[header] || '').filter(Boolean);
    const validHits = sampleValues.filter((val) => normalizeIndianPhone(val).isValid).length;
    const digitHits = sampleValues.filter((val) => /\d{7,}/.test(val)).length;
    score += validHits * 3 + digitHits;

    if (score > bestPhoneScore && score > 0) {
      bestPhoneScore = score;
      bestPhoneCol = header;
    }
  }

  let bestNameCol: string | null = null;
  let bestNameScore = -1;

  for (const header of headers) {
    if (header === bestPhoneCol) continue;
    const lower = header.toLowerCase().trim();
    let score = 0;
    if (NAME_HEADER_HINTS.some((h) => lower === h)) score += 10;
    else if (NAME_HEADER_HINTS.some((h) => lower.includes(h))) score += 6;

    const sampleValues = sampleRows.slice(0, 15).map((r) => r[header] || '').filter(Boolean);
    const textHits = sampleValues.filter((val) => /[a-zA-Z]{2,}/.test(val) && !/^\+?\d+$/.test(val)).length;
    score += textHits;

    if (score > bestNameScore && score > 0) {
      bestNameScore = score;
      bestNameCol = header;
    }
  }

  const confidence: 'high' | 'medium' | 'low' =
    bestPhoneCol && bestPhoneScore >= 10 ? 'high' : bestPhoneCol ? 'medium' : 'low';

  return {
    detectedNameColumn: bestNameCol,
    detectedPhoneColumn: bestPhoneCol,
    confidence,
  };
}

/**
 * Unfolds RFC 2425 / vCard line continuations and decodes Quoted-Printable strings if encountered.
 */
function unfoldVcfLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Unfold lines starting with space or tab
  const unfolded = normalized.replace(/\n[ \t]/g, '');
  return unfolded.split('\n');
}

function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => {
      try {
        return decodeURIComponent(`%${hex}`);
      } catch {
        return String.fromCharCode(parseInt(hex, 16));
      }
    });
}

export function parseVcfContent(text: string, fileName = 'contacts.vcf'): ParsedTabularFile {
  const lines = unfoldVcfLines(text);
  const rows: Record<string, string>[] = [];

  let inCard = false;
  let currentFn = '';
  let currentN = '';
  let currentTels: { value: string; type: string }[] = [];

  const flushCard = () => {
    const name = (currentFn || currentN).trim();
    if (currentTels.length === 0 && name) {
      rows.push({
        Name: name,
        Phone: '',
        Type: '',
      });
    } else {
      for (const tel of currentTels) {
        rows.push({
          Name: name,
          Phone: tel.value,
          Type: tel.type,
        });
      }
    }
    currentFn = '';
    currentN = '';
    currentTels = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const upper = line.toUpperCase();

    if (upper === 'BEGIN:VCARD') {
      inCard = true;
      currentFn = '';
      currentN = '';
      currentTels = [];
      continue;
    }

    if (upper === 'END:VCARD') {
      if (inCard) {
        flushCard();
      }
      inCard = false;
      continue;
    }

    if (!inCard) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const keyPart = line.slice(0, colonIdx);
    let valPart = line.slice(colonIdx + 1).trim();

    if (keyPart.toUpperCase().includes('QUOTED-PRINTABLE')) {
      valPart = decodeQuotedPrintable(valPart);
    }

    const [propNameRaw, ...params] = keyPart.split(';');
    // Strip Android item prefixes like item1.TEL
    const propName = propNameRaw.replace(/^item\d+\./i, '').toUpperCase();

    if (propName === 'FN') {
      currentFn = valPart;
    } else if (propName === 'N' && !currentFn) {
      const parts = valPart.split(';').map((s) => s.trim()).filter(Boolean);
      // vCard N is Last;First;Middle;Prefix;Suffix
      if (parts.length >= 2) {
        currentN = `${parts[1]} ${parts[0]}`.trim();
      } else if (parts.length === 1) {
        currentN = parts[0];
      }
    } else if (propName === 'TEL') {
      const cleanTel = valPart.replace(/^tel:/i, '').trim();
      const typeParam = params.find((p) => p.toUpperCase().startsWith('TYPE=')) || params.join(',');
      currentTels.push({
        value: cleanTel,
        type: typeParam.replace(/^TYPE=/i, ''),
      });
    }
  }

  return {
    fileName,
    fileType: 'vcf',
    headers: ['Name', 'Phone', 'Type'],
    rows,
    detectedNameColumn: 'Name',
    detectedPhoneColumn: 'Phone',
    confidence: 'high',
  };
}

export function parseCsvOrExcelBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string
): ParsedTabularFile {
  const ext = fileName.split('.').pop()?.toLowerCase() || 'xlsx';
  const fileType: ImportFileType =
    ext === 'csv' ? 'csv' : ext === 'xls' ? 'xls' : 'xlsx';

  const workbook = XLSX.read(buffer, { type: 'array', raw: false });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return {
      fileName,
      fileType,
      headers: [],
      rows: [],
      detectedNameColumn: null,
      detectedPhoneColumn: null,
      confidence: 'low',
    };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
  });

  if (matrix.length === 0) {
    return {
      fileName,
      fileType,
      headers: [],
      rows: [],
      detectedNameColumn: null,
      detectedPhoneColumn: null,
      confidence: 'low',
    };
  }

  // Check if first row looks like headers or raw phone numbers (headerless file)
  const firstRow = (matrix[0] || []).map((cell) => String(cell ?? '').trim());
  const looksHeaderless = firstRow.some((cell) => normalizeIndianPhone(cell).isValid);

  let headers: string[];
  let dataStartIdx = 1;

  if (looksHeaderless) {
    headers = firstRow.map((_, idx) => `Column ${idx + 1}`);
    dataStartIdx = 0;
  } else {
    headers = firstRow.map((h, idx) => h || `Column ${idx + 1}`);
  }

  const rows: Record<string, string>[] = [];
  for (let i = dataStartIdx; i < matrix.length; i++) {
    const rawRow = matrix[i] || [];
    const obj: Record<string, string> = {};
    let hasAnyValue = false;
    headers.forEach((h, colIdx) => {
      const val = String(rawRow[colIdx] ?? '').trim();
      if (val) hasAnyValue = true;
      obj[h] = val;
    });
    if (hasAnyValue) {
      rows.push(obj);
    }
  }

  const detection = detectColumns(headers, rows);

  return {
    fileName,
    fileType,
    headers,
    rows,
    detectedNameColumn: detection.detectedNameColumn,
    detectedPhoneColumn: detection.detectedPhoneColumn,
    confidence: detection.confidence,
  };
}

export async function parseImportFile(file: File): Promise<ParsedTabularFile> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'vcf') {
    const text = await file.text();
    return parseVcfContent(text, file.name);
  }
  const buffer = await file.arrayBuffer();
  return parseCsvOrExcelBuffer(buffer, file.name);
}

/**
 * Evaluates all rows against existing Firestore contacts and intra-file duplicates.
 * Accepts valid numbers even when name is blank.
 */
export function evaluateImportRows(
  rows: Record<string, string>[],
  phoneColumn: string,
  nameColumn: string | null,
  existingContactsMap: Map<string, ContactRecord>
): ImportPreviewSummary {
  const seenInBatch = new Map<string, number>(); // whatsappRecipient -> first rowIndex
  const evaluated: EvaluatedImportRow[] = [];

  let validRows = 0;
  let uniqueContacts = 0;
  let duplicateRows = 0;
  let invalidRows = 0;
  let manualReviewRows = 0;

  rows.forEach((row, idx) => {
    const rawPhone = (row[phoneColumn] ?? '').trim();
    const rawName = nameColumn ? (row[nameColumn] ?? '').trim() : '';
    const norm = normalizeIndianPhone(rawPhone);

    if (!norm.isValid) {
      if (norm.needsManualReview) {
        manualReviewRows++;
        evaluated.push({
          rowIndex: idx + 1,
          rawName,
          rawPhone,
          normalization: norm,
          classification: 'manual_review',
          reason: norm.reason,
        });
      } else {
        invalidRows++;
        evaluated.push({
          rowIndex: idx + 1,
          rawName,
          rawPhone,
          normalization: norm,
          classification: 'invalid',
          reason: norm.reason,
        });
      }
      return;
    }

    validRows++;
    const recipient = norm.whatsappRecipient!;
    const existingContact = existingContactsMap.get(recipient);
    const batchFirstRow = seenInBatch.get(recipient);

    if (existingContact) {
      duplicateRows++;
      evaluated.push({
        rowIndex: idx + 1,
        rawName,
        rawPhone,
        normalization: norm,
        classification: 'duplicate',
        reason: `Matches existing contact (${existingContact.normalizedPhone})`,
        matchedExistingContactId: existingContact.id,
      });
    } else if (batchFirstRow !== undefined) {
      duplicateRows++;
      evaluated.push({
        rowIndex: idx + 1,
        rawName,
        rawPhone,
        normalization: norm,
        classification: 'duplicate',
        reason: `Duplicate within import file (first seen at row ${batchFirstRow})`,
        duplicateOfBatchRowIndex: batchFirstRow,
      });
    } else {
      seenInBatch.set(recipient, idx + 1);
      uniqueContacts++;
      evaluated.push({
        rowIndex: idx + 1,
        rawName,
        rawPhone,
        normalization: norm,
        classification: 'unique',
        reason: 'Valid unique Indian mobile number',
      });
    }
  });

  return {
    totalRows: rows.length,
    validRows,
    uniqueContacts,
    duplicateRows,
    invalidRows,
    manualReviewRows,
    rows: evaluated,
  };
}
