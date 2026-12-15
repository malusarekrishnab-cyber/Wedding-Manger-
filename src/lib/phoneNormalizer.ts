export interface PhoneNormalizationResult {
  isValid: boolean;
  needsManualReview: boolean;
  originalInput: string;
  cleanedDigits: string;
  nationalNumber: string | null; // 10-digit Indian mobile: [6-9]XXXXXXXXX
  normalizedE164: string | null; // +91XXXXXXXXXX
  whatsappRecipient: string | null; // 91XXXXXXXXXX
  countryCode: '+91' | null;
  reason: string;
}

const VALID_INDIAN_MOBILE_10_REGEX = /^[6-9][0-9]{9}$/;

/**
 * Normalizes Indian mobile numbers according to strict canonical rules:
 * 1. Preserves original input for audit purposes.
 * 2. Strips spaces, hyphens, brackets, dots, and formatting chars.
 * 3. Handles optional +91 prefix.
 * 4. Handles leading 91 only when total length is 12 and remaining 10 digits form a valid Indian mobile.
 * 5. Handles leading 0 only when total length is 11 and remaining 10 digits form a valid Indian mobile.
 * 6. Validates final 10 digits begin with 6, 7, 8, or 9.
 * 7. Returns canonical E.164 (+91XXXXXXXXXX) and WhatsApp recipient (91XXXXXXXXXX).
 * 8. Never truncates a valid 10-digit number starting with 91 (e.g. 9123456789).
 */
export function normalizeIndianPhone(rawInput: string | number | null | undefined): PhoneNormalizationResult {
  const originalInput = rawInput === null || rawInput === undefined ? '' : String(rawInput);

  if (!originalInput.trim()) {
    return {
      isValid: false,
      needsManualReview: false,
      originalInput,
      cleanedDigits: '',
      nationalNumber: null,
      normalizedE164: null,
      whatsappRecipient: null,
      countryCode: null,
      reason: 'Empty phone number',
    };
  }

  // Handle numeric Excel cells ending with ".0"
  let working = originalInput.trim();
  if (/^\d+\.0+$/.test(working)) {
    working = working.replace(/\.0+$/, '');
  }

  // Detect multiple numbers or delimiters indicating manual review
  if (/[\/,;|\n]/.test(working)) {
    const candidateDigits = working.replace(/\D/g, '');
    return {
      isValid: false,
      needsManualReview: candidateDigits.length >= 10,
      originalInput,
      cleanedDigits: candidateDigits,
      nationalNumber: null,
      normalizedE164: null,
      whatsappRecipient: null,
      countryCode: null,
      reason: 'Multiple numbers or delimiter detected — requires manual review',
    };
  }

  // Remove spaces, hyphens, parentheses, dots, non-breaking spaces, zero-width chars
  const stripped = working.replace(/[\s\-().\u00A0\u200B-\u200D\uFEFF]+/g, '');

  // Reject any unexpected alphabetic or special symbols (besides a single leading '+')
  if (!/^\+?[0-9]+$/.test(stripped)) {
    const digitsOnly = stripped.replace(/\D/g, '');
    return {
      isValid: false,
      needsManualReview: digitsOnly.length >= 10,
      originalInput,
      cleanedDigits: digitsOnly,
      nationalNumber: null,
      normalizedE164: null,
      whatsappRecipient: null,
      countryCode: null,
      reason: 'Contains invalid non-numeric characters',
    };
  }

  let national10: string | null = null;

  if (stripped.startsWith('+')) {
    if (!stripped.startsWith('+91')) {
      return {
        isValid: false,
        needsManualReview: false,
        originalInput,
        cleanedDigits: stripped.slice(1),
        nationalNumber: null,
        normalizedE164: null,
        whatsappRecipient: null,
        countryCode: null,
        reason: 'Unsupported country prefix (only +91 Indian mobile numbers supported)',
      };
    }
    const afterPrefix = stripped.slice(3);
    // Reject if +91 followed by anything other than 10 valid digits (e.g. +9108767612680 or incomplete)
    if (afterPrefix.length === 11 && afterPrefix.startsWith('0') && VALID_INDIAN_MOBILE_10_REGEX.test(afterPrefix.slice(1))) {
      return {
        isValid: false,
        needsManualReview: true,
        originalInput,
        cleanedDigits: stripped.slice(1),
        nationalNumber: null,
        normalizedE164: null,
        whatsappRecipient: null,
        countryCode: null,
        reason: 'Ambiguous trunk 0 after +91 prefix — requires manual review',
      };
    }
    if (VALID_INDIAN_MOBILE_10_REGEX.test(afterPrefix)) {
      national10 = afterPrefix;
    } else {
      return {
        isValid: false,
        needsManualReview: false,
        originalInput,
        cleanedDigits: stripped.slice(1),
        nationalNumber: null,
        normalizedE164: null,
        whatsappRecipient: null,
        countryCode: null,
        reason: 'Invalid 10-digit Indian mobile number after +91',
      };
    }
  } else {
    // Digits only (no '+')
    if (stripped.length === 10) {
      if (VALID_INDIAN_MOBILE_10_REGEX.test(stripped)) {
        national10 = stripped;
      } else {
        return {
          isValid: false,
          needsManualReview: false,
          originalInput,
          cleanedDigits: stripped,
          nationalNumber: null,
          normalizedE164: null,
          whatsappRecipient: null,
          countryCode: null,
          reason: 'Indian mobile number must begin with 6, 7, 8, or 9',
        };
      }
    } else if (stripped.length === 11 && stripped.startsWith('0')) {
      const candidate = stripped.slice(1);
      if (VALID_INDIAN_MOBILE_10_REGEX.test(candidate)) {
        national10 = candidate;
      } else {
        return {
          isValid: false,
          needsManualReview: false,
          originalInput,
          cleanedDigits: stripped,
          nationalNumber: null,
          normalizedE164: null,
          whatsappRecipient: null,
          countryCode: null,
          reason: 'Number after leading 0 is not a valid 10-digit Indian mobile number',
        };
      }
    } else if (stripped.length === 12 && stripped.startsWith('91')) {
      const candidate = stripped.slice(2);
      if (VALID_INDIAN_MOBILE_10_REGEX.test(candidate)) {
        national10 = candidate;
      } else {
        return {
          isValid: false,
          needsManualReview: false,
          originalInput,
          cleanedDigits: stripped,
          nationalNumber: null,
          normalizedE164: null,
          whatsappRecipient: null,
          countryCode: null,
          reason: 'Number after leading 91 is not a valid 10-digit Indian mobile number',
        };
      }
    } else {
      return {
        isValid: false,
        needsManualReview: stripped.length === 13 && stripped.startsWith('910') && VALID_INDIAN_MOBILE_10_REGEX.test(stripped.slice(3)),
        originalInput,
        cleanedDigits: stripped,
        nationalNumber: null,
        normalizedE164: null,
        whatsappRecipient: null,
        countryCode: null,
        reason:
          stripped.length < 10
            ? `Incomplete phone number (${stripped.length} digits)`
            : `Invalid phone length (${stripped.length} digits) for Indian mobile number`,
      };
    }
  }

  return {
    isValid: true,
    needsManualReview: false,
    originalInput,
    cleanedDigits: `91${national10}`,
    nationalNumber: national10,
    normalizedE164: `+91${national10}`,
    whatsappRecipient: `91${national10}`,
    countryCode: '+91',
    reason: 'Valid Indian mobile number',
  };
}
