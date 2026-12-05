/**
 * Explicit Description Pattern Extractor for Embedded Supplier Invoices
 *
 * Extracts:
 * - Pack size (e.g. "22 Gm", "50g", "1kg", "500ml", "1L")
 * - Packets per carton/unit (e.g. "240 Pkt", "84 Packets", "1x120")
 * - MRP per pack (e.g. "Rs 5", "MRP 10", "₹20", "15/-")
 * - Brand prefix & cleaned description for matching and sub-group pre-fill
 *
 * Rule: Ambiguous or missing patterns MUST be flagged cleanly for owner review — NEVER guessed.
 */

export interface ExtractedDescriptionDetails {
  packSize: string | null;
  extraPackInfo: string | null;
  packetsPerUnit: number | null;
  mrpPaise: number | null;
  detectedPrefix: string | null;
  cleanedDescription: string;
  inferredSubGroup: string | null;
  inferredBaseUnit: string;
  flags: string[];
  isAmbiguous: boolean;
}

export function maskDescriptionShape(text: string): string {
  return String(text || '')
    .replace(/\p{L}/gu, 'a')
    .replace(/\p{N}/gu, '9');
}

// Documented Regex Patterns (exported so tests & docs stay aligned)
export const DESCRIPTION_PATTERNS = {
  // e.g. "22 Gm", "200g", "1.5 Kg", "500 ml", "1 Ltr"
  packSize: /(?<![0-9.])(\d+(?:\.\d+)?)\s*(gm|g|grams?|kg|kgs|ml|ltr|ltrs|l)(?=$|[^a-z])/gi,
  // e.g. "220 pc 20 jar", "22pc 20jar", "22pc20jar", "22pc20jarRs220", "22pc 20jr R10 (TR)" -> N pieces per jar, M jars per carton
  candyJar:
    /(?<![0-9.])(\d{1,4})\s*(?:pc|pcs|pce|pieces?)\s*[/\-x×*]?\s*(\d{1,4})\s*(?:jr|jrs|jar|jars)(?=$|[^a-z]|(?:rs\.?|mrp|₹|r(?=\d)))/gi,
  // e.g. "20 jar", "20jar", "12 jars", "20jr"
  jarCount: /(?<![0-9.])(\d{1,4})\s*(?:jr|jrs|jar|jars)(?=$|[^a-z]|(?:rs\.?|mrp|₹|r(?=\d)))/gi,
  // e.g. "240Pkt", "240 Pkt", "240pkts", "240 PKT", "84 Packets", "120 Pcs", "60pk"
  packetsCount:
    /(?<![0-9.])(\d{1,4})\s*(?:pk|pks|pkt|pkts|packets?|pcs|pieces?|pouches?|units?)(?=$|[^a-z]|(?:rs\.?|mrp|₹|r(?=\d)))/gi,
  cartonMultiply: /\b\d+\s*[x×*]\s*(\d{1,4})\b/gi,
  // e.g. "Rs5", "Rs 5", "Rs.5", "RS. 5", "MRP 5", "MRP5", "Rs5TR", "R5", "R10", "22pc20jarRs220"
  mrpPrefix:
    /(?:(?:^|[\s(,/\-\])]|(?<=(?:pkt|pkts|pk|pks|jar|jars|jr|jrs|pc|pcs|pce|gm|gms|g|kg|kgs|ml|ltr|ltrs|l)))(?:rs\.?|mrp|₹)\s*[:.\-]?\s*|(?:^|[\s(,/\])]|(?<=(?:pkt|pkts|pk|pks|jar|jars|jr|jrs|pc|pcs|pce|gm|gms|g|kg|kgs|ml|ltr|ltrs|l)))r(?:\.\s*[:.\-]?\s*|(?=\d)))(\d+(?:\.\d{1,2})?)(?=$|[^0-9.])/gi,
  mrpSlashDash: /\b(\d+(?:\.\d{1,2})?)\s*\/-/gi,
};

const SUBGROUP_KEYWORDS: { pattern: RegExp; subGroup: string; baseUnit: string }[] = [
  { pattern: /\b(chip|chips|wafer|wafers|crisp|crisps)\b/i, subGroup: 'Chips & Crisps', baseUnit: 'packet' },
  { pattern: /\b(namkeen|sev|bhujia|mixture|farsan|peanuts|moong\s*dal)\b/i, subGroup: 'Namkeen', baseUnit: 'packet' },
  { pattern: /\b(biscuit|biscuits|cookie|cookies|rusk|cake|cream)\b/i, subGroup: 'Biscuits', baseUnit: 'packet' },
  { pattern: /\b(noodle|noodles|pasta|hakka|vermicelli|macaroni)\b/i, subGroup: 'Instant Foods', baseUnit: 'packet' },
  { pattern: /\b(atta|flour|maida|besan|sooji|poha|dal|rice|sugar|wheat)\b/i, subGroup: 'Flour & Staples', baseUnit: 'pouch' },
  { pattern: /\b(oil|ghee|mustard|soyabean|sunflower|groundnut)\b/i, subGroup: 'Cooking Oils', baseUnit: 'pouch' },
  { pattern: /\b(tea|chai|coffee|juice|drink|water|soda)\b/i, subGroup: 'Beverages', baseUnit: 'piece' },
  { pattern: /\b(soap|shampoo|toothpaste|brush|cream|lotion|wash)\b/i, subGroup: 'Personal Care', baseUnit: 'piece' },
  { pattern: /\b(detergent|cleaner|dishwash|phenyl|mosquito)\b/i, subGroup: 'Home Care', baseUnit: 'piece' },
  { pattern: /\b(tablet|tab|syrup|capsule|cap|bandage|cotton|glove|ointment|pharma|ors)\b/i, subGroup: 'Pharma & Healthcare', baseUnit: 'piece' },
  { pattern: /\b(plate|spoon|cup|bowl|fork|foil|napkin|tissue|straw|disposable|pattal|dona)\b/i, subGroup: 'Disposables & Packaging', baseUnit: 'packet' },
];

export function normalizeDescriptionForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PrefixRuleCandidate {
  id: string;
  prefix: string;
  normalizedPrefix: string;
  subgroupId: string | null;
  subgroupName: string | null;
  brandOverrideId: string | null;
  needsReview: boolean;
}

/**
 * Case-insensitive, whole-word prefix matching where collapsed whitespace is normalized
 * and longest matching prefix wins ("GD" matches "GD BUTTER", never "GDX CREAM";
 * "GD CASHEW" beats "GD").
 */
export function matchSupplierPrefixRule(
  description: string,
  rules: PrefixRuleCandidate[]
): { matchedRule: PrefixRuleCandidate | null; detectedPrefix: string | null } {
  const collapsed = description.trim().replace(/\s+/g, ' ');
  if (!collapsed) {
    return { matchedRule: null, detectedPrefix: null };
  }

  const lowerCollapsed = collapsed.toLowerCase();

  const sortedRules = [...rules]
    .map((r) => ({
      ...r,
      normalizedPrefix: (r.normalizedPrefix || r.prefix).trim().replace(/\s+/g, ' ').toLowerCase(),
    }))
    .filter((r) => r.normalizedPrefix.length > 0)
    .sort((a, b) => b.normalizedPrefix.length - a.normalizedPrefix.length);

  for (const rule of sortedRules) {
    const escaped = rule.normalizedPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Whole-word check: rule must match from start of description and end on a non-alphanumeric boundary or EOL
    const re = new RegExp(`^${escaped}(?:$|[^a-z0-9])`, 'i');
    if (re.test(lowerCollapsed)) {
      return {
        matchedRule: rule,
        detectedPrefix: rule.prefix.trim().replace(/\s+/g, ' ').toUpperCase(),
      };
    }
  }

  // Fallback leading uppercase token (or first word) as candidate prefix hint for UI suggestion
  const firstToken = collapsed.split(/[\s\-_:]+/)[0] || '';
  if (/^[A-Za-z0-9]{2,12}$/.test(firstToken)) {
    return { matchedRule: null, detectedPrefix: firstToken.toUpperCase() };
  }

  return { matchedRule: null, detectedPrefix: null };
}

export function detectDescriptionPrefix(
  description: string,
  knownPrefixes: string[] = []
): string | null {
  const collapsed = description.trim().replace(/\s+/g, ' ');
  if (!collapsed) return null;

  // Check longest known supplier prefix first with strict whole-word boundary
  const sortedKnown = [...knownPrefixes]
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const prefix of sortedKnown) {
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escaped}(?:$|[^a-z0-9])`, 'i');
    if (re.test(collapsed)) {
      return prefix.toUpperCase();
    }
  }

  // Detect leading all-caps short prefix token (e.g. "YD Masala Chips..." or "GD BUTTER...")
  const firstToken = collapsed.split(/[\s\-_:]+/)[0] || '';
  if (/^[A-Z0-9]{2,12}$/.test(firstToken)) {
    return firstToken;
  }

  return null;
}

export function extractEmbeddedDescriptionDetails(
  description: string,
  knownPrefixes: string[] = [],
  options: { requireEmbeddedFields?: boolean } = { requireEmbeddedFields: true }
): ExtractedDescriptionDetails {
  const flags: string[] = [];
  let isAmbiguous = false;

  // 1. Pack size extraction
  const packMatches = Array.from(description.matchAll(DESCRIPTION_PATTERNS.packSize)).map((m) =>
    `${m[1]} ${m[2]}`.replace(/\s+/g, ' ').trim()
  );
  const uniquePackSizes = Array.from(new Set(packMatches.map((s) => s.toLowerCase())));
  let packSize: string | null = null;
  if (uniquePackSizes.length === 1) {
    packSize = packMatches[0];
  } else if (uniquePackSizes.length > 1) {
    isAmbiguous = true;
    flags.push('AMBIGUOUS_PACK_SIZE');
  }

  // 2. Packets / Jars per carton extraction
  // Check candy-jar composite pattern "N pc M jar" first so N pc is recorded as extraPackInfo and M is jars per carton
  let extraPackInfo: string | null = null;
  let candyJarMatched = false;
  let jarBaseUnitHint = false;
  const candyJarMatches = Array.from(description.matchAll(DESCRIPTION_PATTERNS.candyJar));
  let descWithoutCandyJar = description;
  let jarCountsFromCandy: number[] = [];
  if (candyJarMatches.length === 1) {
    candyJarMatched = true;
    jarBaseUnitHint = true;
    const piecesPerJar = parseInt(candyJarMatches[0][1], 10);
    const jarsPerCarton = parseInt(candyJarMatches[0][2], 10);
    if (piecesPerJar > 0) {
      extraPackInfo = `${piecesPerJar} pc per jar`;
    }
    if (jarsPerCarton > 0) {
      jarCountsFromCandy = [jarsPerCarton];
    }
    descWithoutCandyJar = description.replace(candyJarMatches[0][0], ' ');
  } else if (candyJarMatches.length > 1) {
    candyJarMatched = true;
    jarBaseUnitHint = true;
    isAmbiguous = true;
    flags.push('AMBIGUOUS_PACKETS_PER_UNIT');
  }

  const standaloneJars = candyJarMatched
    ? []
    : Array.from(descWithoutCandyJar.matchAll(DESCRIPTION_PATTERNS.jarCount)).map((m) =>
        parseInt(m[1], 10)
      );
  if (standaloneJars.length > 0) {
    jarBaseUnitHint = true;
  }

  const pktMatches1 = candyJarMatched
    ? []
    : Array.from(descWithoutCandyJar.matchAll(DESCRIPTION_PATTERNS.packetsCount)).map((m) =>
        parseInt(m[1], 10)
      );
  const pktMatches2 = candyJarMatched
    ? []
    : Array.from(descWithoutCandyJar.matchAll(DESCRIPTION_PATTERNS.cartonMultiply)).map((m) =>
        parseInt(m[1], 10)
      );
  const allPktCounts = Array.from(
    new Set(
      [...jarCountsFromCandy, ...standaloneJars, ...pktMatches1, ...pktMatches2].filter(
        (n) => Number.isFinite(n) && n > 0
      )
    )
  );

  let packetsPerUnit: number | null = null;
  if (allPktCounts.length === 1) {
    packetsPerUnit = allPktCounts[0];
  } else if (allPktCounts.length > 1) {
    isAmbiguous = true;
    flags.push('AMBIGUOUS_PACKETS_PER_UNIT');
  } else if (options.requireEmbeddedFields !== false) {
    isAmbiguous = true;
    flags.push('MISSING_PACKETS_PER_UNIT');
  }

  // 3. MRP extraction
  const mrpMatches1 = Array.from(description.matchAll(DESCRIPTION_PATTERNS.mrpPrefix)).map((m) =>
    Math.round(parseFloat(m[1]) * 100)
  );
  const mrpMatches2 = Array.from(description.matchAll(DESCRIPTION_PATTERNS.mrpSlashDash)).map((m) =>
    Math.round(parseFloat(m[1]) * 100)
  );
  const allMrps = Array.from(
    new Set([...mrpMatches1, ...mrpMatches2].filter((n) => Number.isFinite(n) && n > 0))
  );

  let mrpPaise: number | null = null;
  if (allMrps.length === 1) {
    mrpPaise = allMrps[0];
  } else if (allMrps.length > 1) {
    isAmbiguous = true;
    flags.push('AMBIGUOUS_MRP');
  } else if (options.requireEmbeddedFields !== false) {
    isAmbiguous = true;
    flags.push('MISSING_MRP');
  }

  // 4. Detect Brand Prefix
  const detectedPrefix = detectDescriptionPrefix(description, knownPrefixes);

  // 5. Infer Subgroup & Base Unit
  let inferredSubGroup: string | null = null;
  let inferredBaseUnit = jarBaseUnitHint ? 'jar' : 'packet';
  for (const rule of SUBGROUP_KEYWORDS) {
    if (rule.pattern.test(description)) {
      inferredSubGroup = rule.subGroup;
      if (!jarBaseUnitHint) {
        inferredBaseUnit = rule.baseUnit;
      }
      break;
    }
  }
  if (!inferredSubGroup && /\b(candy|candies|toffee|lollipop|mint|chew)\b/i.test(description)) {
    inferredSubGroup = 'Candies & Confectionery';
    if (!jarBaseUnitHint) inferredBaseUnit = 'jar';
  }

  // 6. Clean description (preserve core product words)
  const cleanedDescription = normalizeDescriptionForMatch(description);

  return {
    packSize,
    extraPackInfo,
    packetsPerUnit,
    mrpPaise,
    detectedPrefix,
    cleanedDescription,
    inferredSubGroup,
    inferredBaseUnit,
    flags,
    isAmbiguous,
  };
}

/**
 * Builds a clean, retailer-facing product name (`display_name`) from a printed
 * invoice description:
 * 1. Drops pack-count suffixes matching `packetsPerUnit` (e.g. "60PK", "84 PKTS")
 *    and trailing lone noise tokens (such as trailing "1").
 * 2. Expands supplier-defined whole-word abbreviations (longest key first).
 * 3. Title-cases words while preserving size tokens (e.g. "50g", "1kg", "500ml", "1L").
 */
export function buildDefaultDisplayName(
  descriptionPrinted: string,
  abbreviations: Record<string, string> = {},
  packetsPerUnit?: number | null
): string {
  let working = String(descriptionPrinted || '').trim().replace(/\s+/g, ' ');
  if (!working) return '';

  // 1. Remove pack-count suffixes when packetsPerUnit already holds that count
  if (packetsPerUnit && packetsPerUnit > 0) {
    const pktCountRe = new RegExp(
      `(?<![0-9.])${packetsPerUnit}\\s*(?:pk|pks|pkt|pkts|packets?|pcs|pieces?|jr|jrs|jar|jars)(?=$|[^a-z])`,
      'gi'
    );
    working = working.replace(pktCountRe, ' ').replace(/\s+/g, ' ').trim();
  }

  // 2. Iteratively drop trailing lone noise tokens (e.g. lone "1" or isolated punctuation)
  let prev = '';
  while (working !== prev) {
    prev = working;
    working = working
      .replace(/\s+[-–—.,/|]+$/g, '')
      .replace(/(?:\s+|^)1$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (!working) return descriptionPrinted.trim().replace(/\s+/g, ' ');

  // 3. Expand supplier-defined abbreviations whole-word (longest first), tracking expanded segments
  const sortedAbbrs = Object.entries(abbreviations || {})
    .map(([k, v]) => [k.trim().replace(/\s+/g, ' '), v.trim().replace(/\s+/g, ' ')] as const)
    .filter(([k, v]) => k.length > 0 && v.length > 0)
    .sort((a, b) => b[0].length - a[0].length);

  const tokens = working.split(' ');
  const preservedFlags: boolean[] = tokens.map(() => false);

  // Match multi-word and single-word abbreviations across token spans
  let replacedTokens: string[] = [];
  let replacedPreserved: boolean[] = [];
  let i = 0;
  while (i < tokens.length) {
    let matched = false;
    for (const [abbr, expansion] of sortedAbbrs) {
      const abbrParts = abbr.split(' ');
      if (i + abbrParts.length <= tokens.length) {
        const candidateSlice = tokens.slice(i, i + abbrParts.length).join(' ');
        if (candidateSlice.toLowerCase() === abbr.toLowerCase()) {
          const expParts = expansion.split(' ');
          for (const ep of expParts) {
            replacedTokens.push(ep);
            replacedPreserved.push(true);
          }
          i += abbrParts.length;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      replacedTokens.push(tokens[i]);
      replacedPreserved.push(preservedFlags[i]);
      i += 1;
    }
  }

  // 4. Title-case non-expanded tokens & keep clean size formatting (e.g. 50g, 1.5kg, 500ml, 1L)
  const formatted = replacedTokens.map((tok, idx) => {
    const sizeMatch = tok.match(/^(\d+(?:\.\d+)?)(gm|gms|g|kg|kgs|ml|ltr|ltrs|l)$/i);
    if (sizeMatch) {
      const unitRaw = sizeMatch[2].toLowerCase();
      const normalizedUnit = unitRaw === 'l' || unitRaw === 'ltr' || unitRaw === 'ltrs'
        ? unitRaw === 'l' ? 'L' : unitRaw
        : unitRaw;
      return `${sizeMatch[1]}${normalizedUnit}`;
    }
    if (replacedPreserved[idx]) {
      return tok;
    }
    if (/^[A-Za-z0-9&()+.\-/'%]+$/.test(tok)) {
      const m = tok.match(/^([^a-zA-Z]*)([a-zA-Z])(.*)$/);
      if (m) {
        return `${m[1]}${m[2].toUpperCase()}${m[3].toLowerCase()}`;
      }
    }
    return tok;
  });

  return formatted.join(' ').replace(/\s+/g, ' ').trim();
}
