/**
 * Shared localized display helpers for inward invoice check codes, line statuses, and flags.
 * Raw enum/code values are kept only in tooltips (`title`) or server/audit logs.
 */

export function getCheckCodeLabel(code: string, isHi: boolean): string {
  const map: Record<string, { en: string; hi: string }> = {
    LINE_MATH_MISMATCH: {
      en: 'Line math mismatch',
      hi: 'पंक्ति गणना अंतर',
    },
    TOTAL_MISMATCH: {
      en: 'Invoice total mismatch',
      hi: 'बिल कुल योग अंतर',
    },
    QUANTITY_TOTAL_MISMATCH: {
      en: 'Quantity total mismatch',
      hi: 'मात्रा कुल योग अंतर',
    },
    TOTAL_NOT_FOUND: {
      en: 'Table total missing',
      hi: 'तालिका योग अनुपस्थित',
    },
    GROUP_SUMMARY_MISMATCH: {
      en: 'Group summary mismatch',
      hi: 'समूह सारांश अंतर',
    },
    DUPLICATE_REFERENCE: {
      en: 'Duplicate reference number',
      hi: 'डुप्लिकेट संदर्भ संख्या',
    },
    DUPLICATE_FINGERPRINT: {
      en: 'Possible duplicate file',
      hi: 'संभावित डुप्लिकेट फाइल',
    },
    PACKETS_PER_CARTON_MISMATCH: {
      en: 'Pack count changed',
      hi: 'पैकेट संख्या बदली',
    },
    WRONG_LAYOUT_SUSPECTED: {
      en: 'Possible wrong layout',
      hi: 'गलत लेआउट की आशंका',
    },
    LAYOUT_MISMATCH: {
      en: 'Layout differs from usual',
      hi: 'लेआउट सामान्य से अलग है',
    },
    BRAND_NEEDS_REVIEW: {
      en: 'Brand review needed',
      hi: 'ब्रांड समीक्षा आवश्यक',
    },
    CARTON_PACKETS_ONE: {
      en: 'Single-packet carton check',
      hi: 'प्रति कार्टन 1 पैकेट जांच',
    },
    SUBGROUP_NEEDS_REVIEW: {
      en: 'Product group review needed',
      hi: 'उत्पाद समूह समीक्षा आवश्यक',
    },
    MISSING_PACK_FORMAT: {
      en: 'Pack format missing',
      hi: 'पैक प्रारूप अनुपस्थित',
    },
    UNRECOGNISED_PACK_FORMAT: {
      en: 'Unrecognised pack format',
      hi: 'अज्ञात पैक प्रारूप',
    },
    UNEXPLAINED_EMPTY_ROW: {
      en: 'Unexplained empty row',
      hi: 'अस्पष्ट खाली पंक्ति',
    },
    UNATTACHED_VALUES: {
      en: 'Unattached value row',
      hi: 'असंबद्ध मूल्य पंक्ति',
    },
    JOIN_TEXT_LOSS: {
      en: 'Row join text mismatch',
      hi: 'पंक्ति जोड़ पाठ त्रुटि',
    },
    LEGACY_BRAND_MODEL_WARNING: {
      en: 'Brand rules changed',
      hi: 'ब्रांड नियम बदले',
    },
    SERIAL_GAP: {
      en: 'Missing serial number',
      hi: 'छूटी क्रम संख्या',
    },
  };

  const entry = map[code];
  if (entry) return isHi ? entry.hi : entry.en;
  return isHi ? 'सत्यापन जांच' : 'Verification check';
}

export function getLineStatusLabel(status: string, isHi: boolean): string {
  const map: Record<string, { en: string; hi: string }> = {
    MATCHED: { en: 'Matched', hi: 'मिलान पूर्ण' },
    NEW_ITEM: { en: 'New item', hi: 'नया आइटम' },
    NEEDS_REVIEW: { en: 'Needs review', hi: 'समीक्षा आवश्यक' },
    SKIPPED: { en: 'Skipped', hi: 'छोड़ा गया' },
  };
  const entry = map[status];
  if (entry) return isHi ? entry.hi : entry.en;
  return isHi ? 'समीक्षा लंबित' : 'Pending review';
}

export function getLineFlagLabel(flag: string, isHi: boolean): string {
  if (flag.startsWith('BRAND_PREFIX_UNMAPPED:')) {
    const pref = flag.slice('BRAND_PREFIX_UNMAPPED:'.length);
    return isHi ? `अज्ञात उपसर्ग: ${pref}` : `Unmapped prefix: ${pref}`;
  }
  if (flag.startsWith('SERIAL_GAP_BEFORE_')) {
    const sr = flag.slice('SERIAL_GAP_BEFORE_'.length);
    return isHi ? `क्रम #${sr} से पहले पंक्ति छूटी` : `Serial gap before #${sr}`;
  }
  if (flag.startsWith('DUPLICATE_SERIAL_')) {
    const sr = flag.slice('DUPLICATE_SERIAL_'.length);
    return isHi ? `दोहराई गई क्रम संख्या #${sr}` : `Duplicate serial #${sr}`;
  }
  const map: Record<string, { en: string; hi: string }> = {
    UNRECOGNISED_PACK_FORMAT: {
      en: 'Unrecognised pack format',
      hi: 'अज्ञात पैक प्रारूप',
    },
    SUBGROUP_NEEDS_REVIEW: {
      en: 'Subgroup needs review',
      hi: 'उत्पाद समूह समीक्षा आवश्यक',
    },
    BRAND_NEEDS_REVIEW: {
      en: 'Brand needs review',
      hi: 'ब्रांड की समीक्षा आवश्यक',
    },
    CARTON_PACKETS_ONE: {
      en: 'Confirm 1 pkt/carton',
      hi: 'प्रति कार्टन 1 पैकेट की पुष्टि करें',
    },
    UNKNOWN_BRAND_PREFIX: {
      en: 'Unknown prefix',
      hi: 'अज्ञात उपसर्ग',
    },
    UNKNOWN_PREFIX: {
      en: 'Unknown prefix',
      hi: 'अज्ञात उपसर्ग',
    },
    MISSING_PACKETS_PER_UNIT: {
      en: 'Packets per unit missing',
      hi: 'प्रति यूनिट पैकेट अज्ञात',
    },
    AMBIGUOUS_PACKETS_PER_UNIT: {
      en: 'Ambiguous packet count',
      hi: 'अस्पष्ट पैकेट संख्या',
    },
    MISSING_PACK_SIZE: {
      en: 'Pack size unclear',
      hi: 'पैक आकार स्पष्ट नहीं',
    },
    AMBIGUOUS_PACK_SIZE: {
      en: 'Ambiguous pack size',
      hi: 'अस्पष्ट पैक आकार',
    },
    MISSING_MRP: {
      en: 'MRP missing',
      hi: 'अधिकतम मूल्य अनुपस्थित',
    },
    AMBIGUOUS_MRP: {
      en: 'Ambiguous MRP',
      hi: 'अस्पष्ट अधिकतम मूल्य',
    },
    LINE_MATH_MISMATCH: {
      en: 'Qty × Rate ≠ Base value',
      hi: 'मात्रा × दर मूल्य से अलग है',
    },
    PACKETS_PER_CARTON_MISMATCH: {
      en: 'Packets/unit differs from saved',
      hi: 'पैकेट संख्या उत्पाद से अलग है',
    },
    UNCLASSIFIED_ROW: {
      en: 'Needs manual check',
      hi: 'मैन्युअल जांच आवश्यक',
    },
  };
  const entry = map[flag];
  if (entry) return isHi ? entry.hi : entry.en;
  return isHi ? 'समीक्षा आवश्यक' : 'Needs review';
}
