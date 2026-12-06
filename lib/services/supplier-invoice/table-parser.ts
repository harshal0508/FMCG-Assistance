/**
 * Table-Only Supplier Invoice Parser (PDF Britannia Style, PDF Yellow Diamond Style, Generic XLSX/CSV)
 *
 * Strictly parses ONLY the line-item table (and optional item-group summary table in Yellow Diamond style).
 * Columns are located strictly by header label (normalized, case-insensitive, ignoring punctuation/line breaks),
 * NEVER by fixed positional index unless overridden by a saved SupplierLayoutVersion column map.
 * Everything outside the table (header blocks, GSTIN, party names, addresses, footers) is skipped and never stored/logged.
 */

import crypto from 'crypto';
import ExcelJS from 'exceljs';
import { groupTokensIntoRows, PdfPageTokens, PdfTextToken, PdfTokenRow } from './pdf-extractor';
import {
  extractEmbeddedDescriptionDetails,
  detectDescriptionPrefix,
  maskDescriptionShape,
  normalizeDescriptionForMatch,
} from './description-parser';
import {
  ColumnMappingField,
  ColumnPositionDiagnostic,
  CsvColumnMap,
  DEFAULT_TEMPLATE_PAGE_RULES,
  HeaderCellDiagnostic,
  HeaderDiagnosticInfo,
  IgnoredNonItemRow,
  ItemGroupSummaryEntry,
  JoinedRowDiagnostic,
  PageStructureStat,
  ParsedInvoiceLine,
  ParsedTableResult,
  RequiredFieldMatchDiagnostic,
  SavedLayoutColumnMap,
  SerialAssignmentDiagnostic,
  TemplateKey,
  TemplatePageRules,
  UnattachedValueRowDiagnostic,
  UnjoinedRowDiagnostic,
} from './types';

export class TableNotFoundError extends Error {
  constructor(templateKey: TemplateKey, detail?: string) {
    super(
      `Could not locate a valid line-item table matching layout "${templateKey}".${
        detail ? ` ${detail}` : ''
      }`
    );
    this.name = 'TableNotFoundError';
  }
}

export function normalizeHeaderLabel(label: string): string {
  return label
    .replace(/[\r\n]+/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9%\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseMoneyToPaise(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) : 0;
  }
  if (!raw) return 0;
  const cleaned = String(raw).replace(/[₹,]/g, '').replace(/\/-$/, '').trim();
  if (!cleaned || cleaned === '-') return 0;
  const parts = cleaned.split(/\s+/).filter((t) => /^-?\d+(?:\.\d+)?$/.test(t));
  const target = parts.length > 0 ? parts[parts.length - 1] : cleaned.replace(/\s+/g, '');
  const val = parseFloat(target);
  return Number.isFinite(val) ? Math.round(val * 100) : 0;
}

export function parseNumberSafe(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (!raw) return 0;
  const cleaned = String(raw).replace(/[,%]/g, '').trim();
  const parts = cleaned.split(/\s+/).filter((t) => /^-?\d+(?:\.\d+)?$/.test(t));
  const target = parts.length > 0 ? parts[parts.length - 1] : cleaned.replace(/\s+/g, '');
  const val = parseFloat(target);
  return Number.isFinite(val) ? val : 0;
}

export function computeTableFingerprint(lines: ParsedInvoiceLine[]): string {
  const lineCount = lines.length;
  const totalQuantity = Number(
    lines.reduce((acc, l) => acc + l.quantityUnits, 0).toFixed(3)
  );
  const totalGrossPaise = lines.reduce((acc, l) => acc + l.grossValuePaise, 0);
  const first = lines[0];
  const last = lines[lines.length - 1];
  const firstCodeOrDesc = first
    ? first.supplierItemCode || normalizeDescriptionForMatch(first.descriptionPrinted)
    : '';
  const lastCodeOrDesc = last
    ? last.supplierItemCode || normalizeDescriptionForMatch(last.descriptionPrinted)
    : '';

  const payload = JSON.stringify({
    lineCount,
    totalQuantity,
    totalGrossPaise,
    firstCodeOrDesc,
    lastCodeOrDesc,
  });

  return crypto.createHash('sha256').update(payload).digest('hex');
}

interface ColumnSlot {
  index: number;
  key: string;
  label: string;
  normalizedLabel: string;
  xCenter: number;
  xMin: number;
  xMax: number;
  strictXMin?: number;
  strictXMax?: number;
  headerMaxX?: number;
}

export interface SupplierLayoutVersionCandidate {
  id: string;
  versionNumber: number;
  baseTemplateKey: TemplateKey;
  headerSignature: string[];
  columnMap: SavedLayoutColumnMap;
}

const SINGLETON_CORE_FIELDS = new Set([
  'description',
  'packCode',
  'qty',
  'rate',
  'mrp',
  'packetsPerUnit',
  'baseValue',
  'grossValue',
  'uom',
  'srNo',
]);

// C1: Synonym matcher definitions (matched strictly on normalized header labels)
const LAYOUT_A_HEADER_DEFS: { key: string; synonyms: string[]; patterns: RegExp[] }[] = [
  {
    key: 'srNo',
    synonyms: [
      'sr no',
      'srno',
      's no',
      'sno',
      'sl no',
      'slno',
      'serial no',
      'serial number',
      'line no',
      'ln no',
      'sr',
      'sl',
    ],
    patterns: [/^(?:sr|sl|s)\.?\s*(?:no\.?)?$/i, /^line\s*no/i],
  },
  {
    key: 'packCode',
    synonyms: [
      'pack code cat',
      'pack code',
      'cat code',
      'item code',
      'product code',
      'material code',
      'mat code',
      'sku code',
      'code',
      'sku',
      'cat',
      'material',
    ],
    patterns: [/pack\s*code/i, /item\s*code/i, /mat(?:erial)?\s*code/i, /^(?:code|sku|mat\s*cd)$/i],
  },
  {
    key: 'description',
    synonyms: [
      'var pack desc',
      'var desc',
      'pack desc',
      'item desc',
      'prod desc',
      'product desc',
      'description',
      'item description',
      'product description',
      'material description',
      'sku description',
      'particulars',
      'item name',
      'product name',
      'product',
      'goods description',
      'description of goods',
      'name of item',
      'desc',
    ],
    patterns: [/desc/i, /particulars/i, /item\s*name/i, /^product(?:\s*name)?$/i],
  },
  {
    key: 'hsn',
    synonyms: ['hsn', 'hsn code', 'hsn sac', 'hsn no', 'sac', 'tariff'],
    patterns: [/^hsn/i, /^sac$/i],
  },
  {
    key: 'batch',
    synonyms: ['batch', 'batch no', 'batch number', 'lot no'],
    patterns: [/^batch/i, /^lot\s*no/i],
  },
  {
    key: 'mrp',
    synonyms: ['mrp', 'mrp rs', 'mrp pack', 'mrp per pack', 'unit mrp', 'mrp unit', 'pack mrp'],
    patterns: [/\bmrp\b/i],
  },
  {
    key: 'packetsPerUnit',
    synonyms: [
      'no of pkt unit',
      'no of pkts unit',
      'no of pkt per unit',
      'no of pkts per unit',
      'pkt unit',
      'pkts unit',
      'pkt per unit',
      'pkts per unit',
      'packets per unit',
      'packets per carton',
      'pkt per carton',
      'pkts per carton',
      'pcs per box',
      'pcs per unit',
      'pcs per case',
      'units per case',
      'pack qty',
      'pkts',
    ],
    patterns: [
      /no\.?\s*of\s*pkts?/i,
      /pkts?\s*\/?\s*(?:unit|ctn|carton|case|box)/i,
      /packets?\s*per/i,
      /pcs\s*per\s*(?:box|unit|case)/i,
      /^pkts$/i,
      /pack\s*qty/i,
    ],
  },
  {
    key: 'qty',
    synonyms: [
      'qty in units',
      'qty units',
      'billed qty',
      'bill qty',
      'inv qty',
      'invoice qty',
      'qty',
      'quantity',
      'cartons',
      'cases',
      'qty in cases',
      'no of cases',
    ],
    patterns: [/^qty/i, /\bqty\b/i, /quantity/i, /^billed\s*qty/i, /^no\.?\s*of\s*(?:cases|cartons|boxes)/i],
  },
  {
    key: 'rate',
    synonyms: [
      'rate unit',
      'rate per unit',
      'unit price',
      'unit rate',
      'rate',
      'price',
      'ptr',
      'basic rate',
      'billing rate',
      'bill rate',
      'net rate',
    ],
    patterns: [/^rate/i, /unit\s*(?:price|rate)/i, /basic\s*rate/i, /bill(?:ing)?\s*rate/i, /^ptr$/i],
  },
  {
    key: 'baseValue',
    synonyms: ['base value', 'base val', 'base', 'basic value', 'basic val', 'basic amt', 'basic amount', 'line value'],
    patterns: [/base\s*val/i, /^base$/i, /^basic\s*(?:val|amt|amount)/i, /line\s*val/i],
  },
  {
    key: 'taxableValue',
    synonyms: [
      'taxable to',
      'taxable value',
      'taxable val',
      'taxable amt',
      'taxable amount',
      'taxable',
      'assessable value',
      'net val',
      'net value',
    ],
    patterns: [/taxable/i, /assessable/i, /net\s*val/i],
  },
  {
    key: 'sgstPct',
    synonyms: ['sgst %', 'sgst%', 'sgst rate'],
    patterns: [/sgst.*%/i, /sgst\s*rate/i],
  },
  {
    key: 'sgstAmt',
    synonyms: ['sgst amount', 'sgst amt', 'sgst val', 'sgst rs', 'sgst'],
    patterns: [/^sgst\s*(?:amt|amount|val|rs)?$/i],
  },
  {
    key: 'cgstPct',
    synonyms: ['cgst %', 'cgst%', 'cgst rate'],
    patterns: [/cgst.*%/i, /cgst\s*rate/i],
  },
  {
    key: 'cgstAmt',
    synonyms: ['cgst amount', 'cgst amt', 'cgst val', 'cgst rs', 'cgst'],
    patterns: [/^cgst\s*(?:amt|amount|val|rs)?$/i],
  },
  {
    key: 'igstPct',
    synonyms: ['igst %', 'igst%', 'igst rate'],
    patterns: [/igst.*%/i, /igst\s*rate/i],
  },
  {
    key: 'igstAmt',
    synonyms: ['igst amount', 'igst amt', 'igst val', 'igst rs', 'igst'],
    patterns: [/^igst\s*(?:amt|amount|val|rs)?$/i],
  },
  {
    key: 'grossValue',
    synonyms: [
      'gross value',
      'gross val',
      'gross amt',
      'gross amount',
      'net amt',
      'net amount',
      'nett amt',
      'line total',
      'total value',
      'total amt',
      'total amount',
      'total',
    ],
    patterns: [/gross/i, /nett?\s*(?:amt|amount)/i, /^line\s*total$/i, /^total(?:\s*(?:val|value|amt|amount))?$/i],
  },
  {
    key: 'disc1',
    synonyms: [
      'gst disc',
      'sch disc',
      'sch discnt',
      'scheme disc',
      'scheme discount',
      'sch discount',
      'discnt rs',
      'discnt',
      'disc 1',
      'disc amt',
      'disc',
    ],
    patterns: [/gst\s*disc/i, /sch(?:eme)?\.?\s*disc/i, /discnt/i, /disc\.?\s*1/i, /^disc\.?$/i],
  },
  {
    key: 'disc2',
    synonyms: ['cash disc', 'spl disc', 'trade discount', 'discount', 'disc 2'],
    patterns: [/cash\s*disc/i, /spl\.?\s*disc/i, /trade\s*disc/i, /disc\.?\s*2/i, /^discount/i],
  },
  {
    key: 'uom',
    synonyms: ['unit', 'uom', 'u o m', 'pack unit', 'billing unit', 'sale unit'],
    patterns: [/^unit$/i, /^u\.?\s*o\.?\s*m\.?$/i],
  },
];

const LAYOUT_B_HEADER_DEFS: { key: string; synonyms: string[]; patterns: RegExp[] }[] = [
  {
    key: 'srNo',
    synonyms: ['sr no', 'srno', 's no', 'sno', 'sl no', 'slno', 'serial no'],
    patterns: [/^(?:sr|sl|s)\.?\s*(?:no\.?)?$/i],
  },
  {
    key: 'description',
    synonyms: ['description', 'item description', 'product description', 'particulars', 'item name', 'product name', 'product', 'desc'],
    patterns: [/desc/i, /particulars/i, /item\s*name/i, /^product(?:\s*name)?$/i],
  },
  {
    key: 'hsn',
    synonyms: ['hsn', 'hsn sac', 'hsn code', 'sac'],
    patterns: [/^hsn/i, /^sac$/i],
  },
  {
    key: 'qty',
    synonyms: ['qty', 'quantity', 'qty in units', 'billed qty', 'bill qty'],
    patterns: [/^qty/i, /\bqty\b/i, /quantity/i],
  },
  {
    key: 'uom',
    synonyms: ['uom', 'u o m', 'unit'],
    patterns: [/^u\.?\s*o\.?\s*m\.?$/i, /^unit$/i],
  },
  {
    key: 'rate',
    synonyms: ['unit price', 'rate', 'price', 'rate unit', 'unit rate', 'basic rate'],
    patterns: [/unit\s*(?:price|rate)/i, /^rate/i, /^price$/i],
  },
  {
    key: 'taxText',
    synonyms: ['tax %', 'tax%', 'tax', 'gst %', 'gst%'],
    patterns: [/^tax\s*(?:%|text)?$/i, /gst\s*%/i],
  },
  {
    key: 'netValue',
    synonyms: ['net value', 'net val', 'taxable value', 'taxable', 'base value'],
    patterns: [/net\s*val/i, /taxable/i, /base\s*val/i],
  },
  {
    key: 'cgstAmt',
    synonyms: ['cgst', 'cgst amt', 'cgst amount'],
    patterns: [/^cgst/i],
  },
  {
    key: 'sgstAmt',
    synonyms: ['sgst', 'sgst amt', 'sgst amount'],
    patterns: [/^sgst/i],
  },
  {
    key: 'igstAmt',
    synonyms: ['igst', 'igst amt', 'igst amount'],
    patterns: [/^igst/i],
  },
  {
    key: 'grossValue',
    synonyms: ['total', 'gross value', 'gross', 'line total', 'amount', 'total sales value'],
    patterns: [/^total$/i, /gross/i, /^line\s*total$/i, /^amount$/i],
  },
  {
    key: 'disc1',
    synonyms: ['sch disc', 'scheme discount', 'discnt', 'disc', 'discount'],
    patterns: [/sch(?:eme)?\.?\s*disc/i, /disc/i],
  },
  {
    key: 'packCode',
    synonyms: ['item code', 'pack code', 'sku', 'code'],
    patterns: [/item\s*code/i, /pack\s*code/i, /^sku$/i, /^code$/i],
  },
  {
    key: 'mrp',
    synonyms: ['mrp', 'mrp pack'],
    patterns: [/\bmrp\b/i],
  },
  {
    key: 'packetsPerUnit',
    synonyms: ['packets per unit', 'pkts unit', 'no of pkt unit', 'pkts'],
    patterns: [/packets?\s*per/i, /pkt/i],
  },
];

export function matchColumnKeyWithSynonym(
  tokenText: string,
  templateKey: TemplateKey
): { key: string; synonym: string } | null {
  const defs = templateKey === 'LAYOUT_A_EXPLICIT' ? LAYOUT_A_HEADER_DEFS : LAYOUT_B_HEADER_DEFS;
  const clean = tokenText.trim();
  const norm = normalizeHeaderLabel(clean);
  if (!norm) return null;

  // 1. Exact synonym match on punctuation/linebreak-stripped normalized header label (highest precedence)
  for (const def of defs) {
    if (def.synonyms.includes(norm)) {
      return { key: def.key, synonym: norm };
    }
  }

  // 2. Fallback regex patterns
  for (const def of defs) {
    for (const p of def.patterns) {
      if (p.test(clean) || p.test(norm)) {
        return { key: def.key, synonym: `${def.synonyms[0]} (pattern)` };
      }
    }
  }
  return null;
}

export function matchColumnKey(tokenText: string, templateKey: TemplateKey): string | null {
  return matchColumnKeyWithSynonym(tokenText, templateKey)?.key || null;
}

export function mappingFieldToInternalKey(field: ColumnMappingField): string | null {
  switch (field) {
    case 'description':
      return 'description';
    case 'supplierItemCode':
      return 'packCode';
    case 'quantity':
      return 'qty';
    case 'uom':
      return 'uom';
    case 'rate':
      return 'rate';
    case 'mrp':
      return 'mrp';
    case 'packetsPerUnit':
      return 'packetsPerUnit';
    case 'baseValue':
      return 'baseValue';
    case 'grossValue':
      return 'grossValue';
    case 'ignore':
    default:
      return null;
  }
}

function isHeaderContinuationToken(s: string, templateKey: TemplateKey): boolean {
  const t = s.trim();
  if (!t) return false;
  if (matchColumnKey(t, templateKey) !== null) return true;
  const cleaned = t.replace(/[./()\-:]/g, '').toLowerCase();
  if (!cleaned) return /^[/().\-:%]+$/.test(t);
  if (matchColumnKey(cleaned, templateKey) !== null) return true;
  return /^(?:no|cat|pack|var|desc|description|particulars|item|prod|product|goods|name|disc|discnt|discount|gst|cgst|sgst|igst|utgst|tax|taxable|assessable|basic|base|net|nett|gross|total|pkt|pkts|pcs|pc|box|boxes|case|cases|carton|cartons|unit|units|uom|val|value|amt|amount|rs|%|price|rate|ptr|code|sku|mat|material|to|in|of|per|sr|s|sl|line|ln|batch|lot|hsn|sac|tariff|mrp|scheme|sch|cash|spl|trade|free|cess|qty|quantity|billed|bill|inv|invoice|round|off)$/i.test(
    cleaned
  );
}

function looksLikeHeaderBandRow(row: PdfTokenRow, templateKey: TemplateKey): boolean {
  const firstTok = row.tokens[0]?.str?.trim() || '';
  const startsWithSerial = /^\d{1,4}$/.test(firstTok) && row.tokens.length >= 3;
  const hasDecimalMoney = /\b\d+\.\d{2}\b/.test(row.text);
  const hasHsnCode = /\b\d{6,8}\b/.test(row.text);
  const hasMetadataPunctuation =
    /[:@]/.test(row.text) ||
    /\b(gstin|pan\b|fssai|irn|ack\s*no|invoice\s*(?:no|date)|bill\s*to|ship\s*to|address|phone|mob|email|e-way|ewb|place\s*of\s*supply|transporter|authorised|authorized|page\s*\d+)\b/i.test(
      row.text
    );
  if (startsWithSerial || hasDecimalMoney || hasHsnCode || hasMetadataPunctuation) {
    return false;
  }
  const words = row.tokens
    .flatMap((t) => t.str.split(/[\s/]+/))
    .map((w) => w.replace(/^[().,-]+|[().,-]+$/g, '').trim())
    .filter((w) => w.length > 0 && !/^[/%().,-]+$/.test(w));
  if (words.length === 0) return false;
  const headerMatches = words.filter(
    (w) =>
      isHeaderContinuationToken(w, 'LAYOUT_A_EXPLICIT') ||
      isHeaderContinuationToken(w, 'LAYOUT_B_EMBEDDED') ||
      isHeaderContinuationToken(w, templateKey)
  ).length;
  return headerMatches >= Math.max(1, Math.ceil(words.length * 0.5));
}

function isHeaderRow(row: PdfTokenRow, templateKey: TemplateKey): boolean {
  const matchedKeys = new Set<string>();
  for (const tok of row.tokens) {
    const k =
      matchColumnKey(tok.str, templateKey) ||
      matchColumnKey(tok.str, templateKey === 'LAYOUT_A_EXPLICIT' ? 'LAYOUT_B_EMBEDDED' : 'LAYOUT_A_EXPLICIT');
    if (k) matchedKeys.add(k);
  }
  if (
    matchedKeys.size >= 3 &&
    matchedKeys.has('description') &&
    (matchedKeys.has('qty') || matchedKeys.has('grossValue') || matchedKeys.has('rate'))
  ) {
    return true;
  }
  const lower = normalizeHeaderLabel(row.text);
  return (
    (lower.includes('desc') ||
      lower.includes('particular') ||
      lower.includes('item name') ||
      lower.includes('product')) &&
    (lower.includes('qty') || lower.includes('quantity') || lower.includes('units')) &&
    (lower.includes('rate') ||
      lower.includes('price') ||
      lower.includes('gross') ||
      lower.includes('total'))
  );
}

interface HeaderStack {
  tokens: PdfTextToken[];
  xMin: number;
  xMax: number;
  xCenter: number;
  distinctYLines: Set<number>;
}

function collectMultiLineHeader(
  rows: PdfTokenRow[],
  headerIdx: number,
  templateKey: TemplateKey,
  options: { allowUnrecognizedBand?: boolean } = {}
): { headerRows: PdfTokenRow[]; rowIndexStart: number; bodyStartIdx: number } {
  const canJoinRow = (cand: PdfTokenRow) => {
    if (looksLikeHeaderBandRow(cand, templateKey)) return true;
    if (!options.allowUnrecognizedBand) return false;
    // When building a candidate band with renamed headers, allow short non-numeric label rows inside the band
    const firstTok = cand.tokens[0]?.str?.trim() || '';
    if (/^\d{1,4}$/.test(firstTok) && cand.tokens.length >= 3) return false;
    if (/\b\d+\.\d{2}\b/.test(cand.text) || /\b\d{6,8}\b/.test(cand.text)) return false;
    if (
      /[:@]/.test(cand.text) ||
      /\b(gstin|irn|invoice\s*(?:no|date)|bill\s*to|address|page\s*\d+)\b/i.test(cand.text)
    ) {
      return false;
    }
    return cand.tokens.length >= 2 && cand.text.length <= 140;
  };

  const aboveRows: PdfTokenRow[] = [];
  let topAnchorY = rows[headerIdx].y;
  let upIdx = headerIdx - 1;
  while (upIdx >= 0 && aboveRows.length < 3) {
    const cand = rows[upIdx];
    const stepGap = Math.abs(cand.y - topAnchorY);
    const totalFromAnchor = Math.abs(cand.y - rows[headerIdx].y);
    if (stepGap > 20 || totalFromAnchor > 52) break;
    if (!canJoinRow(cand)) break;
    aboveRows.unshift(cand);
    topAnchorY = cand.y;
    upIdx -= 1;
  }

  const belowRows: PdfTokenRow[] = [];
  let bottomAnchorY = rows[headerIdx].y;
  let bodyStartIdx = headerIdx + 1;
  while (bodyStartIdx < rows.length && aboveRows.length + 1 + belowRows.length < 4) {
    const cand = rows[bodyStartIdx];
    const stepGap = Math.abs(bottomAnchorY - cand.y);
    const totalHeight = Math.abs(topAnchorY - cand.y);
    if (stepGap > 20 || totalHeight > 68) break;
    if (!canJoinRow(cand)) break;
    belowRows.push(cand);
    bottomAnchorY = cand.y;
    bodyStartIdx += 1;
  }

  return {
    headerRows: [...aboveRows, rows[headerIdx], ...belowRows],
    rowIndexStart: headerIdx - aboveRows.length,
    bodyStartIdx,
  };
}

interface AnalyzedHeaderResult {
  slots: ColumnSlot[];
  rawHeaders: string[];
  normalizedHeaders: string[];
  unrecognizedHeaders: string[];
  duplicateFields: string[];
  missingRequired: string[];
  headerCells: HeaderCellDiagnostic[];
  requiredFieldMatches: RequiredFieldMatchDiagnostic[];
  hasMergedSuperHeaders: boolean;
  maxStackLines: number;
}

function splitCompoundHeaderToken(
  tok: PdfTextToken,
  templateKey: TemplateKey
): PdfTextToken[] {
  const raw = tok.str;
  if (!raw || !raw.trim()) return [];

  // 1. Always split multi-space runs inside synthetic or extracted tokens cleanly
  if (/\s{2,}/.test(raw.trim()) && tok.width > 0 && raw.length > 0) {
    const out: PdfTextToken[] = [];
    const re = /\S+(?: \S+)*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) {
      const seg = m[0];
      out.push({
        str: seg,
        x: tok.x + (m.index / raw.length) * tok.width,
        y: tok.y,
        width: (seg.length / raw.length) * tok.width,
        height: tok.height,
      });
    }
    if (out.length > 1) {
      return out.flatMap((t) => splitCompoundHeaderToken(t, templateKey));
    }
  }

  const trimmed = raw.replace(/\s+/g, ' ').trim();
  const words = trimmed.split(' ').filter(Boolean);
  if (words.length < 2) return [{ ...tok, str: trimmed }];

  // If the full token already cleanly matches a single column synonym/pattern (e.g. "No. of PKT / Unit", "Pack Code Cat"), keep intact!
  if (matchColumnKeyWithSynonym(trimmed, templateKey) !== null) {
    // Special guard: phrases like "Unit No. of" or "Discount Taxable TO SGST" might regex-match a single substring pattern!
    // Check if greedy word partitioning reveals >= 2 distinct adjacent column fields inside trimmed.
    const canPartitionIntoDistinct = tryPartitionHeaderWords(words, templateKey);
    if (!canPartitionIntoDistinct) {
      return [{ ...tok, str: trimmed }];
    }
    return buildSubTokensFromPartitions(tok, trimmed, canPartitionIntoDistinct);
  }

  const parts = tryPartitionHeaderWords(words, templateKey);
  if (parts) {
    return buildSubTokensFromPartitions(tok, trimmed, parts);
  }
  return [{ ...tok, str: trimmed }];
}

function tryPartitionHeaderWords(
  words: string[],
  templateKey: TemplateKey
): { text: string; key: string }[] | null {
  // Exact phrase table (longest first at each start word) plus starter chunks like "no of" / "qty in"
  const defs = templateKey === 'LAYOUT_A_EXPLICIT' ? LAYOUT_A_HEADER_DEFS : LAYOUT_B_HEADER_DEFS;
  const exactPhrases = new Map<string, string>();
  for (const d of defs) {
    for (const s of d.synonyms) {
      if (!exactPhrases.has(s)) exactPhrases.set(s, d.key);
    }
  }
  // Partial multi-line column head phrases when neighboring columns concatenate on one row
  exactPhrases.set('no of', 'packetsPerUnit_head');
  exactPhrases.set('no of pkt', 'packetsPerUnit_head');
  exactPhrases.set('pkt', 'packetsPerUnit_head');
  exactPhrases.set('pkt unit', 'packetsPerUnit');
  exactPhrases.set('qty in', 'qty_head');
  exactPhrases.set('taxable to', 'taxableValue');

  const dp: ({ parts: { text: string; key: string }[] } | null)[] = Array.from(
    { length: words.length + 1 },
    () => null
  );
  dp[words.length] = { parts: [] };

  for (let i = words.length - 1; i >= 0; i--) {
    for (let j = Math.min(words.length, i + 4); j > i; j--) {
      if (!dp[j]) continue;
      const chunk = words.slice(i, j).join(' ');
      const norm = normalizeHeaderLabel(chunk);
      if (!norm) continue;
      const key = exactPhrases.get(norm);
      if (key) {
        dp[i] = { parts: [{ text: chunk, key }, ...dp[j]!.parts] };
        break;
      }
    }
  }

  const res = dp[0]?.parts || null;
  if (!res || res.length < 2) return null;
  const distinctFields = new Set(res.map((p) => p.key.replace(/_head$/, '')));
  if (distinctFields.size < 2) return null;
  return res;
}

function buildSubTokensFromPartitions(
  tok: PdfTextToken,
  trimmed: string,
  parts: { text: string; key: string }[]
): PdfTextToken[] {
  const totalChars = trimmed.length || 1;
  const width = tok.width > 0 ? tok.width : totalChars * 4;
  const out: PdfTextToken[] = [];
  let cursor = 0;
  for (const p of parts) {
    const idx = trimmed.indexOf(p.text, cursor);
    const startIdx = idx >= 0 ? idx : cursor;
    out.push({
      str: p.text,
      x: tok.x + (startIdx / totalChars) * width,
      y: tok.y,
      width: (p.text.length / totalChars) * width,
      height: tok.height,
    });
    cursor = startIdx + p.text.length;
  }
  return out;
}

function buildColumnSlots(
  headerRowsInput: PdfTokenRow[] | PdfTextToken[],
  templateKey: TemplateKey,
  savedMap?: SavedLayoutColumnMap | null
): AnalyzedHeaderResult {
  const orderedRows: PdfTokenRow[] =
    headerRowsInput.length > 0 && 'tokens' in headerRowsInput[0]
      ? [...(headerRowsInput as PdfTokenRow[])].sort((a, b) => b.y - a.y)
      : [
          {
            pageNumber: 1,
            y: (headerRowsInput[0] as PdfTextToken | undefined)?.y ?? 0,
            tokens: [...(headerRowsInput as PdfTextToken[])],
            text: '',
          },
        ];

  const stacks: HeaderStack[] = [];
  let hasMergedSuperHeaders = false;

  // Process header rows BOTTOM-TO-TOP so leaf columns (e.g. "%" and "Amt" under "SGST")
  // establish separate stacks first, then upper spanning super-headers replicate onto each child leaf stack.
  const bottomUpRows = [...orderedRows].sort((a, b) => a.y - b.y);
  for (const row of bottomUpRows) {
    const rawRowTokens = [...row.tokens].sort((a, b) => a.x - b.x);
    const rowTokens = rawRowTokens.flatMap((t) => splitCompoundHeaderToken(t, templateKey));
    for (const tok of rowTokens) {
      const cleanedTokStr = tok.str.trim();
      if (!cleanedTokStr) continue;
      // Ignore pure punctuation orphan fragments (e.g. standalone "/", "(", ")", ".")
      const normTok = normalizeHeaderLabel(cleanedTokStr);
      if (!normTok) continue;

      const tWidth = tok.width > 0 ? tok.width : tok.str.length * 4;
      const tMin = tok.x;
      const tMax = tok.x + tWidth;
      const tCenter = (tMin + tMax) / 2;

      const overlappingWithoutSameY: { sIdx: number; overlap: number; centerDist: number }[] = [];
      for (let sIdx = 0; sIdx < stacks.length; sIdx++) {
        const st = stacks[sIdx];
        const hasTokenOnSameY = st.tokens.some((existing) => Math.abs(existing.y - tok.y) <= 3);
        if (hasTokenOnSameY) continue;
        const overlap = Math.min(st.xMax + 1.0, tMax) - Math.max(st.xMin - 1.0, tMin);
        const centerDist = Math.abs(st.xCenter - tCenter);
        if (overlap > 0 || centerDist <= 5.0) {
          overlappingWithoutSameY.push({ sIdx, overlap, centerDist });
        }
      }

      // First check if `tok` is a genuine super-header spanning an adjacent child column pair (e.g. "SGST" over "%" and "Amt")
      const isSubColLabel = (st: HeaderStack) => {
        const lbl = normalizeHeaderLabel(st.tokens.map((t) => t.str).join(' '));
        return /^(?:%|amt|amount|val|value|rs|rate|pct|qty|units?|sch|cash)$/.test(lbl);
      };
      const isSuperHeaderToken = /^(?:sgst|cgst|igst|utgst|gst|tax|disc|discount|sch|scheme|rate|value)$/i.test(
        normTok
      );
      const tokIdxInRow = rowTokens.indexOf(tok);
      const prevRowTok = tokIdxInRow > 0 ? rowTokens[tokIdxInRow - 1] : null;
      const nextRowTok = tokIdxInRow < rowTokens.length - 1 ? rowTokens[tokIdxInRow + 1] : null;
      const prevTokRight = prevRowTok
        ? prevRowTok.x + (prevRowTok.width > 0 ? prevRowTok.width : prevRowTok.str.length * 4)
        : -Infinity;
      const nextTokLeft = nextRowTok ? nextRowTok.x : Infinity;

      const sortedStacksByX = [...stacks].sort((a, b) => a.xCenter - b.xCenter);
      let bridgedPair: [HeaderStack, HeaderStack] | null = null;
      if (isSuperHeaderToken) {
        for (let i = 0; i < sortedStacksByX.length - 1; i++) {
          const sL = sortedStacksByX[i];
          const sR = sortedStacksByX[i + 1];
          const hasYOverlapLeft = sL.tokens.some((e) => Math.abs(e.y - tok.y) <= 3);
          const hasYOverlapRight = sR.tokens.some((e) => Math.abs(e.y - tok.y) <= 3);
          if (hasYOverlapLeft || hasYOverlapRight) continue;
          const shareLowerY = sL.tokens.some((el) =>
            sR.tokens.some((er) => Math.abs(el.y - er.y) <= 3)
          );
          if (!shareLowerY) continue;
          const pairMid = (sL.xCenter + sR.xCenter) / 2;
          const tokInClearGap = sL.xCenter > prevTokRight && sR.xCenter < nextTokLeft;
          const withinSpan =
            Math.abs(pairMid - tCenter) <= 12 &&
            sL.xCenter >= tMin - 24 &&
            sR.xCenter <= tMax + 24;
          if (tokInClearGap && withinSpan && (isSubColLabel(sL) || isSubColLabel(sR))) {
            // Confirm combining tok + sL and tok + sR yields distinct sub-columns (never duplicates the same field!)
            const kL = matchColumnKey(`${cleanedTokStr} ${sL.tokens.map((t) => t.str).join(' ')}`, templateKey);
            const kR = matchColumnKey(`${cleanedTokStr} ${sR.tokens.map((t) => t.str).join(' ')}`, templateKey);
            if (!kL || !kR || kL !== kR) {
              bridgedPair = [sL, sR];
              break;
            }
          }
        }
      }

      if (bridgedPair) {
        hasMergedSuperHeaders = true;
        for (const target of bridgedPair) {
          target.tokens.push(tok);
          target.distinctYLines.add(Math.round(tok.y));
        }
      } else if (overlappingWithoutSameY.length >= 2 && isSuperHeaderToken) {
        // Super-header spanning multiple distinct leaf columns:
        // replicate the super-header token onto each spanned leaf column while keeping leaf X bounds intact!
        hasMergedSuperHeaders = true;
        for (const match of overlappingWithoutSameY) {
          const target = stacks[match.sIdx];
          target.tokens.push(tok);
          target.distinctYLines.add(Math.round(tok.y));
        }
      } else if (overlappingWithoutSameY.length >= 1) {
        const bestMatch = [...overlappingWithoutSameY].sort((a, b) =>
          b.overlap !== a.overlap ? b.overlap - a.overlap : a.centerDist - b.centerDist
        )[0];
        const target = stacks[bestMatch.sIdx];
        target.tokens.push(tok);
        target.xMin = Math.min(target.xMin, tMin);
        target.xMax = Math.max(target.xMax, tMax);
        target.xCenter = (target.xMin + target.xMax) / 2;
        target.distinctYLines.add(Math.round(tok.y));
      } else {
        stacks.push({
          tokens: [tok],
          xMin: tMin,
          xMax: tMax,
          xCenter: tCenter,
          distinctYLines: new Set([Math.round(tok.y)]),
        });
      }
    }
  }

  stacks.sort((a, b) => a.xCenter - b.xCenter);
  const maxStackLines = stacks.reduce((m, s) => Math.max(m, s.distinctYLines.size), 1);

  const matched: {
    index: number;
    key: string;
    matchedSynonym: string | null;
    label: string;
    normalizedLabel: string;
    xCenter: number;
    hMin: number;
    hMax: number;
    lineCount: number;
  }[] = [];
  const usedKeys = new Set<string>();
  const matchedSynonymsByKey = new Map<string, string>();
  const duplicateFields = new Set<string>();
  const unrecognizedHeaders: string[] = [];
  const rawHeaders: string[] = [];
  const normalizedHeaders: string[] = [];
  let discExtraCounter = 0;

  for (let i = 0; i < stacks.length; i++) {
    const st = stacks[i];
    const phrase = [...st.tokens]
      .sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x))
      .map((t) => t.str.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    const normPhrase = normalizeHeaderLabel(phrase);
    rawHeaders.push(phrase);
    normalizedHeaders.push(normPhrase);

    let key: string | null = null;
    let matchedSynonym: string | null = null;
    let explicitlyIgnored = false;

    // 1. Check saved column map override first (by column index or normalized header label)
    if (savedMap) {
      const overrideByIdx = savedMap.indexMap?.[i];
      const overrideByName = savedMap.headerMap?.[normPhrase] || savedMap.headerMap?.[phrase];
      const fieldChoice = overrideByIdx || overrideByName;
      if (fieldChoice) {
        if (fieldChoice === 'ignore') {
          explicitlyIgnored = true;
          key = `__ignore_${i}`;
        } else {
          key = mappingFieldToInternalKey(fieldChoice);
          if (key) matchedSynonym = `saved-map:${normPhrase}`;
        }
      }
    }

    // 2. Otherwise use normalized synonym matcher
    if (!key && !explicitlyIgnored) {
      const synMatch = matchColumnKeyWithSynonym(phrase, templateKey);
      if (!synMatch) {
        unrecognizedHeaders.push(normPhrase || phrase);
        key = `__ignore_${i}`;
      } else {
        key = synMatch.key;
        matchedSynonym = synMatch.synonym;
        if (key.startsWith('disc') && usedKeys.has(key)) {
          key = !usedKeys.has('disc2') ? 'disc2' : `disc_extra_${++discExtraCounter}`;
        } else if (usedKeys.has(key)) {
          if (SINGLETON_CORE_FIELDS.has(key)) {
            duplicateFields.add(key);
          }
          key = `${key}_extra_${i}`;
        }
      }
    } else if (key && !key.startsWith('__ignore_')) {
      if (usedKeys.has(key) && SINGLETON_CORE_FIELDS.has(key)) {
        duplicateFields.add(key);
      }
    }

    if (key && !key.startsWith('__ignore_')) {
      usedKeys.add(key);
      if (matchedSynonym && !matchedSynonymsByKey.has(key)) {
        matchedSynonymsByKey.set(key, matchedSynonym);
      }
    }

    matched.push({
      index: i,
      key: key || `__ignore_${i}`,
      matchedSynonym,
      label: phrase,
      normalizedLabel: normPhrase,
      xCenter: st.xCenter,
      hMin: st.xMin,
      hMax: st.xMax,
      lineCount: st.distinctYLines.size,
    });
  }

  matched.sort((a, b) => a.xCenter - b.xCenter);

  const headerCells: HeaderCellDiagnostic[] = matched.map((col) => ({
    normalizedText: col.normalizedLabel,
    xMin: Math.round(col.hMin * 10) / 10,
    xCenter: Math.round(col.xCenter * 10) / 10,
    xMax: Math.round(col.hMax * 10) / 10,
    lineCount: col.lineCount,
    matchedFieldKey: col.key.startsWith('__ignore_') ? null : col.key,
    matchedSynonym: col.matchedSynonym,
  }));

  const rawSlots: (ColumnSlot & { hMin: number; hMax: number })[] = matched.map((col, idx) => {
    const prev = idx > 0 ? matched[idx - 1] : null;
    const next = idx < matched.length - 1 ? matched[idx + 1] : null;
    const xMin = prev ? (prev.xCenter + col.xCenter) / 2 : -Infinity;
    const xMax = next ? (col.xCenter + next.xCenter) / 2 : Infinity;
    return {
      index: col.index,
      key: col.key,
      label: col.label,
      normalizedLabel: col.normalizedLabel,
      xCenter: col.xCenter,
      xMin,
      xMax,
      hMin: col.hMin,
      hMax: col.hMax,
    };
  });

  // Refine description left/right edges when description header is centered in a wide cell
  const descIdx = rawSlots.findIndex((s) => s.key === 'description');
  if (descIdx > 0) {
    const leftSlot = rawSlots[descIdx - 1];
    const descSlot = rawSlots[descIdx];
    const pad = leftSlot.key === 'srNo' ? 3 : 8;
    const tightRight = leftSlot.hMax + pad;
    if (tightRight < descSlot.xMin && tightRight < descSlot.hMin) {
      leftSlot.xMax = tightRight;
      descSlot.xMin = tightRight;
    }
  }
  if (descIdx >= 0 && descIdx < rawSlots.length - 1) {
    const descSlot = rawSlots[descIdx];
    const rightSlot = rawSlots[descIdx + 1];
    const tightLeft = rightSlot.hMin - 6;
    if (tightLeft > descSlot.xMax && tightLeft > descSlot.hMax) {
      descSlot.xMax = tightLeft;
      rightSlot.xMin = tightLeft;
    }
  }

  // Compute strictXMin / strictXMax on srNo AFTER edge refinements so srNo never invades description
  const srRaw = rawSlots.find((s) => s.key === 'srNo');
  if (srRaw) {
    const srIdx = rawSlots.indexOf(srRaw);
    const nextRaw = srIdx < rawSlots.length - 1 ? rawSlots[srIdx + 1] : null;
    srRaw.strictXMin = Math.max(srRaw.xMin, srRaw.hMin - 6);
    const rightCap = nextRaw
      ? Math.min(srRaw.xMax, srRaw.hMax + 3, nextRaw.hMin - 2)
      : Math.min(srRaw.xMax, srRaw.hMax + 3);
    srRaw.strictXMax = Math.max(srRaw.hMin + 4, Math.min(srRaw.xMax, rightCap));
  }

  const requiredFields = ['description', 'qty', 'rate'];
  const missingRequired: string[] = [];
  const requiredFieldMatches: RequiredFieldMatchDiagnostic[] = [];
  for (const req of requiredFields) {
    if (!usedKeys.has(req)) {
      missingRequired.push(req);
      requiredFieldMatches.push({ field: req, matchedSynonym: null });
    } else {
      requiredFieldMatches.push({
        field: req,
        matchedSynonym: matchedSynonymsByKey.get(req) || 'matched',
      });
    }
  }

  return {
    slots: rawSlots.map(
      ({ index, key, label, normalizedLabel, xCenter, xMin, xMax, strictXMin, strictXMax, hMax }) => ({
        index,
        key,
        label,
        normalizedLabel,
        xCenter,
        xMin,
        xMax,
        strictXMin,
        strictXMax,
        headerMaxX: hMax,
      })
    ),
    rawHeaders,
    normalizedHeaders,
    unrecognizedHeaders,
    duplicateFields: Array.from(duplicateFields),
    missingRequired,
    headerCells,
    requiredFieldMatches,
    hasMergedSuperHeaders,
    maxStackLines,
  };
}

/**
 * Dynamically refines the border between `srNo` and `description` using actual body tokens:
 * keeps all numeric serial tokens inside `srNo`, while pushing left-aligned description
 * body tokens (like wrapped "5", "5 TR", "Pkt Rs 5") strictly into `description`.
 */
function calibrateSerialColumnBoundary(
  slots: ColumnSlot[],
  sampleRows: PdfTokenRow[],
  rules: TemplatePageRules
): ColumnSlot[] {
  const srIdx = slots.findIndex((s) => s.key === 'srNo');
  const descIdx = slots.findIndex((s) => s.key === 'description');
  if (srIdx < 0 || descIdx !== srIdx + 1 || sampleRows.length === 0) {
    return slots;
  }

  const srSlot = slots[srIdx];
  const descSlot = slots[descIdx];
  const searchLeft = srSlot.strictXMin ?? srSlot.xCenter - 15;
  const headerSrRight = srSlot.headerMaxX ?? srSlot.strictXMax ?? srSlot.xMax;

  let descBodyLeftEdge = Infinity;
  for (const row of sampleRows) {
    const tText = row.text.trim();
    if (
      !tText ||
      isFooterOrOutsideRow(tText, rules) ||
      isSubtotalOrCarriedForwardRow(tText) ||
      isHeaderRow(row, 'LAYOUT_A_EXPLICIT') ||
      isHeaderRow(row, 'LAYOUT_B_EMBEDDED') ||
      /^\s*(?:total|grand\s+total|total\s+sales\s+value)\b/i.test(tText)
    ) {
      continue;
    }
    for (const tok of row.tokens) {
      if (tok.x <= srSlot.xCenter + 2) continue;
      if (tok.x > descSlot.xCenter + 20) continue;
      // Only genuine alphabetic text tokens (never numbers in srNo or qty) define description's left margin
      if (/[a-zA-Z]{2,}/.test(tok.str)) {
        if (tok.x < descBodyLeftEdge) {
          descBodyLeftEdge = tok.x;
        }
      }
    }
  }

  if (!Number.isFinite(descBodyLeftEdge)) {
    return slots;
  }

  let observedSerialMaxRight = 0;
  for (const row of sampleRows) {
    const tText = row.text.trim();
    if (!tText || isFooterOrOutsideRow(tText, rules) || isSubtotalOrCarriedForwardRow(tText)) {
      continue;
    }
    for (const tok of row.tokens) {
      if (tok.x < searchLeft) continue;
      if (tok.x >= descBodyLeftEdge - 1) continue;
      if (/^\d{1,4}$/.test(tok.str.trim())) {
        const right = tok.x + (tok.width > 0 ? tok.width : 6);
        if (right > observedSerialMaxRight) {
          observedSerialMaxRight = right;
        }
      }
    }
  }

  const ceilingRight = headerSrRight + 3;
  const candidateBorder =
    observedSerialMaxRight > 0
      ? Math.min(descBodyLeftEdge - 0.8, Math.max(ceilingRight, observedSerialMaxRight + 1.5))
      : Math.min(descBodyLeftEdge - 0.8, ceilingRight);

  if (!Number.isFinite(candidateBorder) || candidateBorder <= searchLeft + 2) {
    return slots;
  }

  return slots.map((slot, idx) => {
    if (idx === srIdx) {
      return {
        ...slot,
        xMax: candidateBorder,
        strictXMax: candidateBorder,
      };
    }
    if (idx === descIdx) {
      return {
        ...slot,
        xMin: candidateBorder,
      };
    }
    return slot;
  });
}

function assignTokensToColumns(
  tokens: PdfTextToken[],
  slots: ColumnSlot[],
  includeIgnoredByIndex = false
): { byKey: Record<string, string[]>; byIndex: string[] } {
  const byKey: Record<string, string[]> = {};
  const byIndex: string[] = slots.map(() => '');
  for (const s of slots) {
    if (!s.key.startsWith('__ignore_')) {
      byKey[s.key] = [];
    }
  }

  const isWithinSlotBand = (slot: ColumnSlot, tok: PdfTextToken, center: number) => {
    if (slot.key === 'srNo') {
      const sMin = slot.strictXMin ?? slot.xMin;
      const sMax = slot.strictXMax ?? slot.xMax;
      return center >= sMin && center < sMax && tok.x < sMax;
    }
    return center >= slot.xMin && center < slot.xMax;
  };

  for (const tok of tokens) {
    const center = tok.x + (tok.width > 0 ? tok.width / 2 : 0);
    let chosen: ColumnSlot | undefined = slots.find((s) => isWithinSlotBand(s, tok, center));
    if (!chosen) {
      // Never allow tokens outside the srNo strict X band to fall back into srNo
      const nonSerialSlots = slots.filter((s) => s.key !== 'srNo');
      if (nonSerialSlots.length > 0) {
        chosen = nonSerialSlots.reduce((best, curr) =>
          Math.abs(curr.xCenter - center) < Math.abs(best.xCenter - center) ? curr : best
        );
      }
    }
    if (chosen) {
      byIndex[chosen.index] = byIndex[chosen.index]
        ? `${byIndex[chosen.index]} ${tok.str}`.replace(/\s+/g, ' ').trim()
        : tok.str.trim();
      if (includeIgnoredByIndex || !chosen.key.startsWith('__ignore_')) {
        if (!byKey[chosen.key]) byKey[chosen.key] = [];
        byKey[chosen.key].push(tok.str);
      }
    }
  }
  return { byKey, byIndex };
}

function isPageNumberMarker(text: string): boolean {
  const lower = text.toLowerCase().trim();
  return /^page\s+\d+(\s*(of|\/)\s*\d+)?$/i.test(lower) || /^\d+\s*\/\s*\d+$/.test(lower);
}

function isFooterOrOutsideRow(text: string, rules: TemplatePageRules): boolean {
  const lower = text.toLowerCase().trim();
  if (!lower) return false;
  if (isPageNumberMarker(lower)) return false;
  if (
    /\b(e\.?\s*&\s*o\.?\s*e\.?|authorised\s+signatory|authorized\s+signatory|receiver'?s?\s+signature|bank\s+details|vehicle\s*no|lr\s*no|driver\s*name|transporter|terms\s*&?\s*conditions|irn\s*:|ack\.?\s*no|e-?way\s*bill)\b/i.test(
      lower
    )
  ) {
    return true;
  }
  for (const pat of rules.footerStopPatterns) {
    if (pat && pat.trim().toLowerCase() !== 'page' && lower.startsWith(pat.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function isSubtotalOrCarriedForwardRow(text: string): boolean {
  return /\b(sub\s*-?\s*total|page\s+total|c\s*\/\s*f|b\s*\/\s*f|carried\s+forward|brought\s+forward|total\s+c\s*\/\s*f)\b/i.test(
    text
  );
}

/**
 * Fix A5: Configurable Final-Total row detector so "Total", "Total Sales Value",
 * etc. are NEVER absorbed into an item line or unclassified placeholder.
 */
function isFinalTotalRow(
  text: string,
  row: PdfTokenRow,
  colMap: Record<string, string[]>,
  rules: TemplatePageRules
): boolean {
  if (isSubtotalOrCarriedForwardRow(text)) return false;
  const srCol = (colMap.srNo || []).join(' ').trim();
  if (/^\d{1,4}$/.test(srCol)) return false;

  const labels = (
    rules.finalTotalLabels && rules.finalTotalLabels.length > 0
      ? rules.finalTotalLabels
      : DEFAULT_TEMPLATE_PAGE_RULES.LAYOUT_A_EXPLICIT.finalTotalLabels
  )
    .map((l) => normalizeHeaderLabel(l))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  const normRow = normalizeHeaderLabel(text);
  const descCol = (colMap.description || []).join(' ').trim();
  const normDesc = normalizeHeaderLabel(descCol);

  for (const lbl of labels) {
    if (normDesc === lbl || normDesc.startsWith(`${lbl} `)) return true;
    if (normRow === lbl || normRow.startsWith(`${lbl} `)) return true;
  }

  for (const lbl of labels) {
    if (lbl.includes(' ') && normRow.includes(lbl)) {
      if (!normDesc || normDesc.includes(lbl)) return true;
    }
    const exactToken = row.tokens.some(
      (tok) => normalizeHeaderLabel(tok.str) === lbl
    );
    if (exactToken && (!normDesc || normDesc === lbl)) {
      return true;
    }
  }
  return false;
}

function isGroupSummaryHeaderRow(row: PdfTokenRow): boolean {
  const t = row.text.toLowerCase();
  return (t.includes('group') || t.includes('category')) && (t.includes('qty') || t.includes('quantity') || t.includes('carton'));
}

function finalizeOpenRow(
  openRow: {
    serialNo: number;
    cols: Record<string, string[]>;
    sourcePageNumber?: number;
    sourceRowIndex?: number;
  },
  templateKey: TemplateKey,
  knownPrefixes: string[],
  activeSlots?: ColumnSlot[] | null
): ParsedInvoiceLine {
  const joinCol = (k: string) => (openRow.cols[k] || []).join(' ').replace(/\s+/g, ' ').trim();
  const serialNo = openRow.serialNo;
  const descriptionPrinted = joinCol('description');
  const maskedShape = maskDescriptionShape(descriptionPrinted);
  const hsnCode = joinCol('hsn') || null;
  const batchNumber = joinCol('batch') || null;
  const uom = joinCol('uom') || 'CARTON';
  const quantityUnits = parseNumberSafe(joinCol('qty'));
  const ratePerUnitPaise = parseMoneyToPaise(joinCol('rate'));
  const grossValuePaise = parseMoneyToPaise(joinCol('grossValue'));

  const emptyColumnSlots = (activeSlots || [])
    .filter((s) => !s.key.startsWith('__ignore_'))
    .filter((s) => (openRow.cols[s.key] || []).join('').trim().length === 0)
    .map((s) => s.key);

  if (templateKey === 'LAYOUT_A_EXPLICIT') {
    const supplierItemCode = joinCol('packCode') || null;
    const mrpPaiseRaw = parseMoneyToPaise(joinCol('mrp'));
    const mrpPaise = mrpPaiseRaw > 0 ? mrpPaiseRaw : null;
    const pktsRaw = Math.round(parseNumberSafe(joinCol('packetsPerUnit')));
    const packetsPerUnit = pktsRaw > 0 ? pktsRaw : null;

    const baseValuePaise = parseMoneyToPaise(joinCol('baseValue')) || Math.round(quantityUnits * ratePerUnitPaise);
    const disc1 = parseMoneyToPaise(joinCol('disc1'));
    const disc2 = parseMoneyToPaise(joinCol('disc2'));
    const extraDiscKeys = Object.keys(openRow.cols).filter((k) => k.startsWith('disc') && k !== 'disc1' && k !== 'disc2');
    let extraDisc = 0;
    const discountDetail: Record<string, number> = {};
    if (disc1 > 0) discountDetail.schemeDiscountPaise = disc1;
    if (disc2 > 0) discountDetail.cashDiscountPaise = disc2;
    for (const ek of extraDiscKeys) {
      const v = parseMoneyToPaise(joinCol(ek));
      if (v > 0) {
        discountDetail[ek] = v;
        extraDisc += v;
      }
    }
    const discountPaise = disc1 + disc2 + extraDisc;
    const taxableValuePaise = parseMoneyToPaise(joinCol('taxableValue')) || Math.max(0, baseValuePaise - discountPaise);
    const sgstPercent = parseNumberSafe(joinCol('sgstPct'));
    const sgstPaise = parseMoneyToPaise(joinCol('sgstAmt'));
    const cgstPercent = parseNumberSafe(joinCol('cgstPct'));
    const cgstPaise = parseMoneyToPaise(joinCol('cgstAmt'));
    const igstPercent = parseNumberSafe(joinCol('igstPct'));
    const igstPaise = parseMoneyToPaise(joinCol('igstAmt'));

    const embedded = extractEmbeddedDescriptionDetails(descriptionPrinted, knownPrefixes, {
      requireEmbeddedFields: false,
    });

    const effectivePacketsPerUnit = packetsPerUnit || embedded.packetsPerUnit || null;
    const effectiveMrpPaise = mrpPaise || embedded.mrpPaise || null;

    const flags: string[] = [];
    if (!effectivePacketsPerUnit) flags.push('MISSING_PACKETS_PER_UNIT');
    if (!effectiveMrpPaise) flags.push('MISSING_MRP');
    if (!descriptionPrinted) flags.push('MISSING_DESCRIPTION');

    return {
      serialNo,
      supplierItemCode,
      descriptionPrinted,
      maskedShape,
      packSize: embedded.packSize,
      extraPackInfo: embedded.extraPackInfo,
      packetsPerUnit: effectivePacketsPerUnit,
      mrpPaise: effectiveMrpPaise,
      hsnCode,
      batchNumber,
      uom,
      baseUnit: embedded.inferredBaseUnit,
      quantityUnits,
      ratePerUnitPaise,
      baseValuePaise,
      discountPaise,
      discountDetail,
      taxableValuePaise,
      sgstPercent,
      sgstPaise,
      cgstPercent,
      cgstPaise,
      igstPercent,
      igstPaise,
      taxText: null,
      grossValuePaise: grossValuePaise || taxableValuePaise + sgstPaise + cgstPaise + igstPaise,
      detectedPrefix: embedded.detectedPrefix || detectDescriptionPrefix(supplierItemCode || '', knownPrefixes),
      inferredSubGroup: embedded.inferredSubGroup,
      sourcePageNumber: openRow.sourcePageNumber ?? null,
      sourceRowIndex: openRow.sourceRowIndex ?? null,
      emptyColumnSlots,
      flags,
    };
  }

  // LAYOUT_B_EMBEDDED (Yellow Diamond style)
  const details = extractEmbeddedDescriptionDetails(descriptionPrinted, knownPrefixes, {
    requireEmbeddedFields: true,
  });

  const explicitPktsRaw = Math.round(parseNumberSafe(joinCol('packetsPerUnit')));
  const explicitMrpRaw = parseMoneyToPaise(joinCol('mrp'));
  const packetsPerUnit = explicitPktsRaw > 0 ? explicitPktsRaw : details.packetsPerUnit;
  const mrpPaise = explicitMrpRaw > 0 ? explicitMrpRaw : details.mrpPaise;

  const netValueRaw = parseMoneyToPaise(joinCol('netValue')) || parseMoneyToPaise(joinCol('baseValue'));
  const baseValuePaise = netValueRaw || Math.round(quantityUnits * ratePerUnitPaise);
  const disc1 = parseMoneyToPaise(joinCol('disc1'));
  const cgstPaise = parseMoneyToPaise(joinCol('cgstAmt'));
  const sgstPaise = parseMoneyToPaise(joinCol('sgstAmt'));
  const igstPaise = parseMoneyToPaise(joinCol('igstAmt'));
  const taxText = joinCol('taxText') || null;

  let sgstPercent = 0;
  let cgstPercent = 0;
  let igstPercent = 0;
  if (taxText) {
    const taxParts = taxText.match(/(\d+(?:\.\d+)?)/g);
    if (taxParts && taxParts.length >= 2) {
      cgstPercent = parseFloat(taxParts[0]);
      sgstPercent = parseFloat(taxParts[1]);
    } else if (taxParts && taxParts.length === 1) {
      igstPercent = parseFloat(taxParts[0]);
    }
  }

  const flags = details.flags.filter((f) => {
    if (packetsPerUnit && (f === 'MISSING_PACKETS_PER_UNIT' || f === 'AMBIGUOUS_PACKETS_PER_UNIT')) return false;
    if (mrpPaise && (f === 'MISSING_MRP' || f === 'AMBIGUOUS_MRP')) return false;
    return true;
  });
  if (!packetsPerUnit && !flags.includes('MISSING_PACKETS_PER_UNIT')) flags.push('MISSING_PACKETS_PER_UNIT');
  if (!mrpPaise && !flags.includes('MISSING_MRP')) flags.push('MISSING_MRP');
  if (!descriptionPrinted) flags.push('MISSING_DESCRIPTION');

  return {
    serialNo,
    supplierItemCode: joinCol('packCode') || null,
    descriptionPrinted,
    maskedShape,
    packSize: details.packSize,
    extraPackInfo: details.extraPackInfo,
    packetsPerUnit,
    mrpPaise,
    hsnCode,
    batchNumber,
    uom,
    baseUnit: details.inferredBaseUnit,
    quantityUnits,
    ratePerUnitPaise,
    baseValuePaise,
    discountPaise: disc1,
    discountDetail: disc1 > 0 ? { schemeDiscountPaise: disc1 } : {},
    taxableValuePaise: baseValuePaise,
    sgstPercent,
    sgstPaise,
    cgstPercent,
    cgstPaise,
    igstPercent,
    igstPaise,
    taxText,
    grossValuePaise: grossValuePaise || baseValuePaise + cgstPaise + sgstPaise + igstPaise,
    detectedPrefix: details.detectedPrefix,
    inferredSubGroup: details.inferredSubGroup,
    sourcePageNumber: openRow.sourcePageNumber ?? null,
    sourceRowIndex: openRow.sourceRowIndex ?? null,
    emptyColumnSlots,
    flags,
  };
}

function buildMappingPromptRowsFromPdf(
  pages: PdfPageTokens[],
  analyzed: AnalyzedHeaderResult,
  headerPageIndex: number,
  bodyStartIdx: number
): string[][] {
  const sampleRows: string[][] = [];
  for (let pIdx = headerPageIndex; pIdx < pages.length && sampleRows.length < 10; pIdx++) {
    const page = pages[pIdx];
    if (!page) continue;
    const startRow = pIdx === headerPageIndex ? bodyStartIdx : 0;
    let mergedRow: string[] | null = null;

    for (let rIdx = startRow; rIdx < page.rows.length; rIdx++) {
      const row = page.rows[rIdx];
      const text = row.text.trim();
      if (!text) continue;
      if (isPageNumberMarker(text)) continue;
      if (pIdx > headerPageIndex && isHeaderRow(row, 'LAYOUT_A_EXPLICIT')) {
        const inner = collectMultiLineHeader(page.rows, rIdx, 'LAYOUT_A_EXPLICIT');
        rIdx = inner.bodyStartIdx - 1;
        continue;
      }
      if (isFooterOrOutsideRow(text, DEFAULT_TEMPLATE_PAGE_RULES.LAYOUT_A_EXPLICIT)) break;
      if (isFinalTotalRow(text, row, {}, DEFAULT_TEMPLATE_PAGE_RULES.LAYOUT_A_EXPLICIT)) break;
      if (isSubtotalOrCarriedForwardRow(text)) continue;

      const { byIndex } = assignTokensToColumns(row.tokens, analyzed.slots, true);
      const firstCell = (byIndex[0] || '').trim();
      if (/^\d{1,4}$/.test(firstCell) || !mergedRow) {
        if (mergedRow) {
          sampleRows.push(mergedRow);
          if (sampleRows.length >= 10) break;
        }
        mergedRow = byIndex;
      } else {
        mergedRow = mergedRow.map((cell, idx) =>
          byIndex[idx] ? `${cell} ${byIndex[idx]}`.trim() : cell
        );
      }
    }
    if (mergedRow && sampleRows.length < 10) {
      sampleRows.push(mergedRow);
    }
  }
  return sampleRows.slice(0, 10);
}

interface CandidateHeaderBandMatch {
  pageIndex: number;
  pageNumber: number;
  rowIndexStart: number;
  rowIndexEnd: number;
  bodyStartIdx: number;
  headerRows: PdfTokenRow[];
  analysisA: AnalyzedHeaderResult;
  analysisB: AnalyzedHeaderResult;
  matchedVersion: SupplierLayoutVersionCandidate | null;
  knownMatchedCountA: number;
  knownMatchedCountB: number;
  score: number;
}

function buildPageStructureStats(pages: PdfPageTokens[]): PageStructureStat[] {
  return pages.map((p) => ({
    pageNumber: p.pageNumber,
    tokenCount:
      p.tokens && p.tokens.length > 0
        ? p.tokens.length
        : p.rows.reduce((acc, r) => acc + r.tokens.length, 0),
    rowCount: p.rows.length,
  }));
}

function buildHeaderDiagnosticInfo(params: {
  pages: PdfPageTokens[];
  band: CandidateHeaderBandMatch | null;
  analysis: AnalyzedHeaderResult | null;
}): HeaderDiagnosticInfo {
  const pageStats = buildPageStructureStats(params.pages);
  if (!params.band || !params.analysis) {
    return {
      pageCount: params.pages.length,
      pages: pageStats,
      candidateHeaderBand: null,
      headerCells: [],
      requiredFieldMatches: [
        { field: 'description', matchedSynonym: null },
        { field: 'qty', matchedSynonym: null },
        { field: 'rate', matchedSynonym: null },
      ],
      missingRequiredFields: ['description', 'qty', 'rate'],
      unmatchedHeaderLabels: [],
    };
  }

  const lineSpanCount = params.band.headerRows.length;
  const isSplit = lineSpanCount > 1 || params.analysis.maxStackLines > 1;
  const isMerged = params.analysis.hasMergedSuperHeaders;
  const layoutStructure: NonNullable<HeaderDiagnosticInfo['candidateHeaderBand']>['layoutStructure'] =
    isSplit && isMerged
      ? 'split-and-merged'
      : isMerged
      ? 'merged-superheader'
      : isSplit
      ? 'split-multiline'
      : 'single-line';

  return {
    pageCount: params.pages.length,
    pages: pageStats,
    candidateHeaderBand: {
      pageNumber: params.band.pageNumber,
      rowIndexStart: params.band.rowIndexStart,
      rowIndexEnd: params.band.rowIndexEnd,
      lineSpanCount,
      layoutStructure,
    },
    headerCells: params.analysis.headerCells,
    requiredFieldMatches: params.analysis.requiredFieldMatches,
    missingRequiredFields: params.analysis.missingRequired,
    unmatchedHeaderLabels: params.analysis.unrecognizedHeaders,
  };
}

/**
 * Exports pure structural page & header diagnostics when TableNotFoundError occurs,
 * never leaking body row values or header-block party/GSTIN text.
 */
export function diagnosePdfStructureOnly(
  pages: PdfPageTokens[],
  savedVersions: SupplierLayoutVersionCandidate[] = []
): HeaderDiagnosticInfo {
  const best = locateBestHeaderBand(pages, savedVersions, DEFAULT_TEMPLATE_PAGE_RULES.LAYOUT_A_EXPLICIT);
  if (!best) {
    return buildHeaderDiagnosticInfo({ pages, band: null, analysis: null });
  }
  const chosenAnalysis = pickBestAnalysisForBand(best, best.analysisA.normalizedHeaders);
  return buildHeaderDiagnosticInfo({ pages, band: best, analysis: chosenAnalysis.analysis });
}

function locateHeaderBandOnPage(
  rows: PdfTokenRow[],
  pageIndex: number,
  pageNumber: number,
  savedVersions: SupplierLayoutVersionCandidate[] = [],
  preferredTemplate: TemplateKey = 'LAYOUT_A_EXPLICIT',
  bandOptions: { allowRenamedFallback?: boolean } = {}
): CandidateHeaderBandMatch | null {
  const allowRenamedFallback = bandOptions.allowRenamedFallback !== false;
  const seenBands = new Set<string>();
  const orderedVersions = [...savedVersions].sort((a, b) => b.versionNumber - a.versionNumber);
  let bestKnown: CandidateHeaderBandMatch | null = null;
  let bestRenamedFallback: CandidateHeaderBandMatch | null = null;

  for (let i = 0; i < rows.length; i++) {
    const rowText = rows[i].text.trim();
    if (!rowText || isPageNumberMarker(rowText)) continue;
    if (
      /[:@]/.test(rowText) ||
      /\b(gstin|pan\b|fssai|irn|ack\s*no|invoice\s*(?:no|date)|bill\s*to|ship\s*to|address|phone|mob|email|e-way|ewb)\b/i.test(
        rowText
      )
    ) {
      continue;
    }

    const passesKnownRow = looksLikeHeaderBandRow(rows[i], preferredTemplate);
    if (passesKnownRow) {
      const collected = collectMultiLineHeader(rows, i, preferredTemplate);
      const bandKey = `${collected.rowIndexStart}:${collected.bodyStartIdx - 1}`;
      if (!seenBands.has(bandKey)) {
        seenBands.add(bandKey);
        const analysisA = buildColumnSlots(collected.headerRows, 'LAYOUT_A_EXPLICIT');
        const analysisB = buildColumnSlots(collected.headerRows, 'LAYOUT_B_EMBEDDED');
        const normHeaders = analysisA.normalizedHeaders;

        let matchedVersion: SupplierLayoutVersionCandidate | null = null;
        for (const lv of orderedVersions) {
          const sigNorms = lv.headerSignature.map(normalizeHeaderLabel);
          if (
            sigNorms.length > 0 &&
            sigNorms.length === normHeaders.length &&
            sigNorms.every((h, idx) => h === normHeaders[idx])
          ) {
            const baseTpl = lv.baseTemplateKey || 'LAYOUT_A_EXPLICIT';
            const mappedAnalysis = buildColumnSlots(collected.headerRows, baseTpl, lv.columnMap);
            if (mappedAnalysis.missingRequired.length === 0 && mappedAnalysis.duplicateFields.length === 0) {
              matchedVersion = lv;
              break;
            }
          }
        }

        const knownCountA = new Set(
          analysisA.slots.filter((s) => !s.key.startsWith('__ignore_')).map((s) => s.key.replace(/_extra_\d+$/, ''))
        ).size;
        const knownCountB = new Set(
          analysisB.slots.filter((s) => !s.key.startsWith('__ignore_')).map((s) => s.key.replace(/_extra_\d+$/, ''))
        ).size;
        const reqA = 3 - analysisA.missingRequired.length;
        const reqB = 3 - analysisB.missingRequired.length;
        const maxKnown = Math.max(knownCountA, knownCountB);
        const maxReq = Math.max(reqA, reqB);

        if (matchedVersion || maxKnown >= 3) {
          const score =
            (matchedVersion ? 1000 : 0) +
            maxReq * 25 +
            maxKnown * 4 +
            (collected.headerRows.length > 1 ? 1 : 0);
          const candidate: CandidateHeaderBandMatch = {
            pageIndex,
            pageNumber,
            rowIndexStart: collected.rowIndexStart,
            rowIndexEnd: collected.bodyStartIdx - 1,
            bodyStartIdx: collected.bodyStartIdx,
            headerRows: collected.headerRows,
            analysisA,
            analysisB,
            matchedVersion,
            knownMatchedCountA: knownCountA,
            knownMatchedCountB: knownCountB,
            score,
          };
          if (!bestKnown || candidate.score > bestKnown.score) {
            bestKnown = candidate;
          }
        }
      }
    }

    // Also inspect potential heavily renamed table headers followed directly by numeric item rows
    // (only when locating the primary header; never after valid item activeSlots are already established,
    // and never on a data row containing monetary decimal figures).
    const numericTokCount = rows[i].tokens.filter((t) => /^\d+(?:\.\d+)?%?$/.test(t.str.trim())).length;
    if (
      allowRenamedFallback &&
      !bestKnown &&
      rows[i].tokens.length >= 4 &&
      !/^\d{1,4}$/.test(rows[i].tokens[0]?.str?.trim() || '') &&
      !/\b\d+\.\d{2}\b/.test(rowText) &&
      numericTokCount * 2 < rows[i].tokens.length
    ) {
      const nextRows = rows.slice(i + 1, i + 5);
      const hasNumericItemRowBelow = nextRows.some((nr) => {
        const firstTok = nr.tokens[0]?.str?.trim() || '';
        const hasDecimal = /\b\d+\.\d{2}\b/.test(nr.text);
        return nr.tokens.length >= 4 && (/^\d{1,4}$/.test(firstTok) || hasDecimal);
      });
      if (hasNumericItemRowBelow) {
        const collected = collectMultiLineHeader(rows, i, preferredTemplate, {
          allowUnrecognizedBand: true,
        });
        const analysisA = buildColumnSlots(collected.headerRows, 'LAYOUT_A_EXPLICIT');
        const analysisB = buildColumnSlots(collected.headerRows, 'LAYOUT_B_EMBEDDED');
        if (analysisA.rawHeaders.length >= 4) {
          const normHeaders = analysisA.normalizedHeaders;
          let matchedVersion: SupplierLayoutVersionCandidate | null = null;
          for (const lv of orderedVersions) {
            const sigNorms = lv.headerSignature.map(normalizeHeaderLabel);
            if (
              sigNorms.length > 0 &&
              sigNorms.length === normHeaders.length &&
              sigNorms.every((h, idx) => h === normHeaders[idx])
            ) {
              const baseTpl = lv.baseTemplateKey || 'LAYOUT_A_EXPLICIT';
              const mappedAnalysis = buildColumnSlots(collected.headerRows, baseTpl, lv.columnMap);
              if (mappedAnalysis.missingRequired.length === 0 && mappedAnalysis.duplicateFields.length === 0) {
                matchedVersion = lv;
                break;
              }
            }
          }
          const score = (matchedVersion ? 1000 : 0) + analysisA.rawHeaders.length;
          const fallbackCand: CandidateHeaderBandMatch = {
            pageIndex,
            pageNumber,
            rowIndexStart: collected.rowIndexStart,
            rowIndexEnd: collected.bodyStartIdx - 1,
            bodyStartIdx: collected.bodyStartIdx,
            headerRows: collected.headerRows,
            analysisA,
            analysisB,
            matchedVersion,
            knownMatchedCountA: 0,
            knownMatchedCountB: 0,
            score,
          };
          if (!bestRenamedFallback || fallbackCand.score > bestRenamedFallback.score) {
            bestRenamedFallback = fallbackCand;
          }
        }
      }
    }
  }

  return bestKnown || bestRenamedFallback;
}

function locateBestHeaderBand(
  pages: PdfPageTokens[],
  savedVersions: SupplierLayoutVersionCandidate[] = [],
  _rules?: Partial<TemplatePageRules>
): CandidateHeaderBandMatch | null {
  let bestAcrossPages: CandidateHeaderBandMatch | null = null;
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const candidate = locateHeaderBandOnPage(
      pages[pIdx].rows,
      pIdx,
      pages[pIdx].pageNumber,
      savedVersions
    );
    if (!candidate) continue;
    if (!bestAcrossPages || candidate.score > bestAcrossPages.score) {
      bestAcrossPages = candidate;
    }
  }
  return bestAcrossPages;
}

function pickBestAnalysisForBand(
  band: CandidateHeaderBandMatch,
  normHeaders: string[],
  tieBreakerTemplate?: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED' | null
): { templateKey: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED'; analysis: AnalyzedHeaderResult } {
  const keysA = new Set(band.analysisA.slots.map((s) => s.key));
  const keysB = new Set(band.analysisB.slots.map((s) => s.key));

  let scoreA = 0;
  let scoreB = 0;
  if (keysA.has('packetsPerUnit')) scoreA += 3;
  if (keysA.has('mrp')) scoreA += 3;
  if (keysA.has('baseValue')) scoreA += 2;
  if (keysA.has('packCode')) scoreA += 2;
  if (keysA.has('sgstPct') || keysA.has('cgstPct')) scoreA += 2;

  if (keysB.has('taxText')) scoreB += 3;
  if (keysB.has('netValue')) scoreB += 3;
  if (keysB.has('uom') && !keysA.has('packetsPerUnit') && !keysA.has('mrp')) scoreB += 3;
  if (normHeaders.some((h) => h === 'unit price')) scoreB += 2;
  if (normHeaders.some((h) => h === 'total') && !normHeaders.some((h) => h.includes('gross'))) scoreB += 2;

  // Detection always comes from file column headings; remembered layout may ONLY break exact ties.
  const chosenTemplate: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED' =
    scoreB > scoreA
      ? 'LAYOUT_B_EMBEDDED'
      : scoreA > scoreB
      ? 'LAYOUT_A_EXPLICIT'
      : tieBreakerTemplate === 'LAYOUT_B_EMBEDDED'
      ? 'LAYOUT_B_EMBEDDED'
      : 'LAYOUT_A_EXPLICIT';
  return {
    templateKey: chosenTemplate,
    analysis: chosenTemplate === 'LAYOUT_B_EMBEDDED' ? band.analysisB : band.analysisA,
  };
}

function evaluateRequiredLabelShare(
  analysis: AnalyzedHeaderResult,
  minShare = 1.0
): { shareMet: boolean; reasons: string[] } {
  const requiredFieldsCount = 3; // description, qty, rate
  const matchedRequiredCount = requiredFieldsCount - analysis.missingRequired.length;
  const share = matchedRequiredCount / requiredFieldsCount;
  const reasons: string[] = [];
  if (share < minShare && analysis.missingRequired.length > 0) {
    reasons.push(`Missing required columns: ${analysis.missingRequired.join(', ')}`);
  }
  if (analysis.duplicateFields.length > 0) {
    reasons.push(`Multiple columns matched same field: ${analysis.duplicateFields.join(', ')}`);
  }
  return { shareMet: reasons.length === 0, reasons };
}

/**
 * C4: Detect best matching saved SupplierLayoutVersion (newest first) or built-in layout template
 * purely by header labels. Tolerates multi-line split headers (up to 4 lines), merged superheaders,
 * extra columns, and column order changes; opens mapping screen only when required share fails or
 * duplicate core columns collide.
 */
export function detectPdfLayoutFromPages(
  pages: PdfPageTokens[],
  savedVersions: SupplierLayoutVersionCandidate[] = [],
  pageRules?: Partial<TemplatePageRules>,
  tieBreakerTemplate?: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED' | null
): {
  templateKey: TemplateKey;
  matchedVersion: SupplierLayoutVersionCandidate | null;
  analysisA: AnalyzedHeaderResult | null;
  analysisB: AnalyzedHeaderResult | null;
  rawHeaders: string[];
  rawTableRows: string[][];
  needsColumnMapping: boolean;
  reason?: string;
  headerDiagnostics: HeaderDiagnosticInfo;
  columnXPositions: ColumnPositionDiagnostic[];
} {
  const band = locateBestHeaderBand(pages, savedVersions, pageRules);
  if (!band) {
    throw new TableNotFoundError(
      'LAYOUT_A_EXPLICIT',
      'Could not locate an invoice table header row in uploaded PDF. Please use Manual Entry or the CSV Template fallback.'
    );
  }

  const { analysisA, analysisB } = band;
  const normHeaders = analysisA.normalizedHeaders;

  // 1. Saved supplier layout version exact match
  if (band.matchedVersion) {
    const lv = band.matchedVersion;
    const baseTpl = lv.baseTemplateKey || 'LAYOUT_A_EXPLICIT';
    const mappedAnalysis = buildColumnSlots(band.headerRows, baseTpl, lv.columnMap);
    const headerDiagnostics = buildHeaderDiagnosticInfo({ pages, band, analysis: mappedAnalysis });
    const columnXPositions = mappedAnalysis.slots
      .filter((s) => !s.key.startsWith('__ignore_'))
      .map((s) => ({
        key: s.key,
        xMin: Number.isFinite(s.xMin) ? Math.round(s.xMin * 10) / 10 : 0,
        xCenter: Math.round(s.xCenter * 10) / 10,
        xMax: Number.isFinite(s.xMax) ? Math.round(s.xMax * 10) / 10 : 9999,
      }));
    return {
      templateKey: baseTpl,
      matchedVersion: lv,
      analysisA,
      analysisB,
      rawHeaders: mappedAnalysis.rawHeaders,
      rawTableRows: [],
      needsColumnMapping: false,
      headerDiagnostics,
      columnXPositions,
    };
  }

  // 2. Compare built-in templates A ("Britannia style") vs B ("Yellow Diamond style")
  const { templateKey: chosenTemplate, analysis: chosenAnalysis } = pickBestAnalysisForBand(
    band,
    normHeaders,
    tieBreakerTemplate
  );
  const effectiveMinShare =
    pageRules?.minRequiredHeaderShare ??
    DEFAULT_TEMPLATE_PAGE_RULES[chosenTemplate].minRequiredHeaderShare ??
    1.0;

  const headerDiagnostics = buildHeaderDiagnosticInfo({ pages, band, analysis: chosenAnalysis });
  const columnXPositions: ColumnPositionDiagnostic[] = chosenAnalysis.slots
    .filter((s) => !s.key.startsWith('__ignore_'))
    .map((s) => ({
      key: s.key,
      xMin: Number.isFinite(s.xMin) ? Math.round(s.xMin * 10) / 10 : 0,
      xCenter: Math.round(s.xCenter * 10) / 10,
      xMax: Number.isFinite(s.xMax) ? Math.round(s.xMax * 10) / 10 : 9999,
      ...(s.strictXMin !== undefined
        ? { strictXMin: Number.isFinite(s.strictXMin) ? Math.round(s.strictXMin * 10) / 10 : 0 }
        : {}),
      ...(s.strictXMax !== undefined
        ? { strictXMax: Number.isFinite(s.strictXMax) ? Math.round(s.strictXMax * 10) / 10 : 9999 }
        : {}),
    }));

  // 3. Evaluate configured share of required fields (extra columns are tolerated safely)
  const { shareMet, reasons } = evaluateRequiredLabelShare(chosenAnalysis, effectiveMinShare);
  if (!shareMet) {
    const sampleRows = buildMappingPromptRowsFromPdf(
      pages,
      chosenAnalysis,
      band.pageIndex,
      band.bodyStartIdx
    );
    return {
      templateKey: chosenTemplate,
      matchedVersion: null,
      analysisA,
      analysisB,
      rawHeaders: chosenAnalysis.rawHeaders,
      rawTableRows: sampleRows,
      needsColumnMapping: true,
      reason: `This file's columns have changed (${reasons.join('; ')}).`,
      headerDiagnostics,
      columnXPositions,
    };
  }

  return {
    templateKey: chosenTemplate,
    matchedVersion: null,
    analysisA,
    analysisB,
    rawHeaders: chosenAnalysis.rawHeaders,
    rawTableRows: [],
    needsColumnMapping: false,
    headerDiagnostics,
    columnXPositions,
  };
}

export function parsePdfTablePages(
  pages: PdfPageTokens[],
  templateKey: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED',
  options: {
    knownPrefixes?: string[];
    pageRules?: Partial<TemplatePageRules>;
    savedColumnMap?: SavedLayoutColumnMap | null;
    strictColumnCheck?: boolean;
    layoutVersionId?: string | null;
    layoutVersionNumber?: number | null;
    detectedLayoutKey?: TemplateKey;
  } = {}
): ParsedTableResult {
  const rules: TemplatePageRules = {
    ...DEFAULT_TEMPLATE_PAGE_RULES[templateKey],
    ...(options.pageRules || {}),
  };
  const effectiveYTolerance =
    typeof rules.yRowMergeTolerancePts === 'number' && rules.yRowMergeTolerancePts > 0
      ? rules.yRowMergeTolerancePts
      : 3.5;
  const workingPages = pages.map((page) =>
    page.tokens && page.tokens.length > 0
      ? {
          ...page,
          rows: groupTokensIntoRows(page.pageNumber, page.tokens, effectiveYTolerance),
        }
      : page
  );
  const knownPrefixes = options.knownPrefixes || [];
  let capturedHeaderDiagnostics: HeaderDiagnosticInfo | undefined;

  interface LineSourceRecord {
    serialNo: number;
    cols: Record<string, string[]>;
    sourcePageNumber: number;
    sourceRowIndex: number;
    hasValues: boolean;
  }

  interface CopyBuffer {
    lines: ParsedInvoiceLine[];
    lineSources: LineSourceRecord[];
    printedTableTotalPaise: number | null;
    printedTotalQuantity: number | null;
    groupSummary: ItemGroupSummaryEntry[];
    ignoredNonItemRows: IgnoredNonItemRow[];
    unclassifiedDescriptions: string[];
    joinedRows: JoinedRowDiagnostic[];
    serialAssignments: SerialAssignmentDiagnostic[];
    unjoinedRows: UnjoinedRowDiagnostic[];
    unattachedValueRows: UnattachedValueRowDiagnostic[];
  }

  const createCopyBuffer = (): CopyBuffer => ({
    lines: [],
    lineSources: [],
    printedTableTotalPaise: null,
    printedTotalQuantity: null,
    groupSummary: [],
    ignoredNonItemRows: [],
    unclassifiedDescriptions: [],
    joinedRows: [],
    serialAssignments: [],
    unjoinedRows: [],
    unattachedValueRows: [],
  });

  const copies: CopyBuffer[] = [];
  let activeCopy: CopyBuffer | null = null;
  let activeSlots: ColumnSlot[] | null = null;
  let firstHeaderPageNumber: number | null = null;
  let capturedRawHeaders: string[] = [];
  let openRow: {
    serialNo: number;
    cols: Record<string, string[]>;
    sourcePageNumber: number;
    sourceRowIndex: number;
    joinedContinuations: {
      kind: 'TEXT' | 'VALUES' | 'MIXED';
      continuationPageNumber: number;
      continuationRowIndex: number;
      packExtractedOnConcatenatedText: boolean;
    }[];
  } | null = null;
  let pendingPreSerialFragment: {
    cols: Record<string, string[]>;
    pageNumber: number;
    rowIndex: number;
    maskedShape: string;
    emptyColumnSlots: string[];
    hasContent: boolean;
  } | null = null;
  let inGroupSummary = false;
  let groupSummarySlots: ColumnSlot[] | null = null;
  let afterTotalWaitForNextCopyOrSummary = false;

  const colsHaveValues = (cols: Record<string, string[]>): boolean => {
    const joinCol = (k: string) => (cols[k] || []).join(' ').replace(/\s+/g, ' ').trim();
    const qty = parseNumberSafe(joinCol('qty'));
    const rate = parseMoneyToPaise(joinCol('rate'));
    const baseVal = parseMoneyToPaise(joinCol('baseValue')) || parseMoneyToPaise(joinCol('netValue'));
    const taxable = parseMoneyToPaise(joinCol('taxableValue'));
    const gross = parseMoneyToPaise(joinCol('grossValue'));
    return qty > 0 || rate > 0 || baseVal > 0 || taxable > 0 || gross > 0;
  };

  const colsHaveDescription = (cols: Record<string, string[]>): boolean =>
    (cols.description || []).join(' ').replace(/\s+/g, ' ').trim().length > 0;

  const colsHaveNonValueMetaText = (cols: Record<string, string[]>): boolean =>
    (cols.hsn || []).join('').trim().length > 0 ||
    (cols.uom || []).join('').trim().length > 0 ||
    (cols.taxText || []).join('').trim().length > 0 ||
    (cols.packCode || []).join('').trim().length > 0;

  const cloneCols = (cols: Record<string, string[]>): Record<string, string[]> => {
    const copy: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(cols)) {
      copy[k] = [...v];
    }
    return copy;
  };

  const mergeColsInto = (
    targetCols: Record<string, string[]>,
    sourceCols: Record<string, string[]>,
    slots: ColumnSlot[]
  ) => {
    for (const slot of slots) {
      if (slot.key === 'srNo' || slot.key.startsWith('__ignore_')) continue;
      const additions = sourceCols[slot.key] || [];
      if (additions.length > 0) {
        targetCols[slot.key] = [...(targetCols[slot.key] || []), ...additions];
      }
    }
  };

  /**
   * Reversible join guard (Requirement 3): verify merging sourceCols into targetCols
   * preserves every description token cleanly before committing the merge.
   */
  const trySafeMergeIntoOpenRow = (
    targetOpenRow: NonNullable<typeof openRow>,
    sourceCols: Record<string, string[]>,
    kind: 'TEXT' | 'VALUES' | 'MIXED',
    contPage: number,
    contRow: number
  ): { ok: true } | { ok: false } => {
    const candidateCols = cloneCols(targetOpenRow.cols);
    mergeColsInto(candidateCols, sourceCols, activeSlots!);
    const candidateItem = finalizeOpenRow(
      { ...targetOpenRow, cols: candidateCols },
      templateKey,
      knownPrefixes,
      activeSlots
    );
    const mergedDescNorm = candidateItem.descriptionPrinted.replace(/\s+/g, ' ').trim();
    const expectedSegments = [
      ...(targetOpenRow.cols.description || []),
      ...(sourceCols.description || []),
    ]
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const preserved = expectedSegments.every((seg) => mergedDescNorm.includes(seg));
    if (!preserved) {
      return { ok: false };
    }
    targetOpenRow.cols = candidateCols;
    targetOpenRow.joinedContinuations.push({
      kind,
      continuationPageNumber: contPage,
      continuationRowIndex: contRow,
      packExtractedOnConcatenatedText: true,
    });
    return { ok: true };
  };

  const formatJoinedSummary = (
    kind: 'TEXT' | 'VALUES' | 'MIXED',
    primaryPage: number,
    primaryRow: number,
    contPage: number,
    contRow: number,
    serialNo: number
  ) =>
    primaryPage === contPage
      ? `joined page=${contPage} rows ${primaryRow}+${contRow} into serial=${serialNo} [kind=${kind}, packExtracted=true]`
      : `joined page=${primaryPage} row ${primaryRow} + page=${contPage} row ${contRow} into serial=${serialNo} [kind=${kind}, packExtracted=true]`;

  const isRowContentEmpty = (cols: Record<string, string[]>): boolean => {
    const joinCol = (k: string) => (cols[k] || []).join(' ').replace(/\s+/g, ' ').trim();
    const desc = joinCol('description');
    const hsn = joinCol('hsn');
    const qty = parseNumberSafe(joinCol('qty'));
    const rate = parseMoneyToPaise(joinCol('rate'));
    const baseVal = parseMoneyToPaise(joinCol('baseValue')) || parseMoneyToPaise(joinCol('netValue'));
    const gross = parseMoneyToPaise(joinCol('grossValue'));
    return !desc && !hsn && qty <= 0 && rate <= 0 && baseVal <= 0 && gross <= 0;
  };

  const flushPendingFragment = (reasonOverride?: IgnoredNonItemRow['reason']) => {
    if (!pendingPreSerialFragment || !activeCopy) {
      pendingPreSerialFragment = null;
      return;
    }
    const reason =
      reasonOverride ||
      (pendingPreSerialFragment.hasContent ? 'UNEXPLAINED' : 'SPLIT_ROW_FRAGMENT');
    activeCopy.ignoredNonItemRows.push({
      pageNumber: pendingPreSerialFragment.pageNumber,
      rowIndex: pendingPreSerialFragment.rowIndex,
      serialNo: null,
      reason,
      explained: reason !== 'UNEXPLAINED',
      maskedShape: pendingPreSerialFragment.maskedShape,
      emptyColumnSlots: pendingPreSerialFragment.emptyColumnSlots,
    });
    activeCopy.unjoinedRows.push({
      pageNumber: pendingPreSerialFragment.pageNumber,
      rowIndex: pendingPreSerialFragment.rowIndex,
      serialNo: 'none',
      reason,
      maskedShape: pendingPreSerialFragment.maskedShape,
    });
    activeCopy.serialAssignments.push({
      pageNumber: pendingPreSerialFragment.pageNumber,
      rowIndex: pendingPreSerialFragment.rowIndex,
      assignedSerial: 'none',
      sourceSlotKey: 'none',
      codePath: 'ignored_non_item',
    });
    pendingPreSerialFragment = null;
  };

  const flushOpenRowIntoActive = () => {
    if (!openRow || !activeCopy) {
      openRow = null;
      return;
    }
    const item = finalizeOpenRow(openRow, templateKey, knownPrefixes, activeSlots);
    const emptyLine =
      !item.descriptionPrinted &&
      !item.hsnCode &&
      item.quantityUnits <= 0 &&
      item.ratePerUnitPaise <= 0 &&
      item.baseValuePaise <= 0 &&
      item.grossValuePaise <= 0;

    if (emptyLine) {
      const isPageBreak =
        firstHeaderPageNumber !== null &&
        openRow.sourcePageNumber > firstHeaderPageNumber &&
        openRow.sourceRowIndex <= 2;
      const reason = isPageBreak ? 'PAGE_BREAK_ARTIFACT' : 'EMPTY_ROW';
      activeCopy.ignoredNonItemRows.push({
        pageNumber: openRow.sourcePageNumber,
        rowIndex: openRow.sourceRowIndex,
        serialNo: openRow.serialNo,
        reason,
        explained: true,
        maskedShape: '',
        emptyColumnSlots: item.emptyColumnSlots || [],
      });
      activeCopy.unjoinedRows.push({
        pageNumber: openRow.sourcePageNumber,
        rowIndex: openRow.sourceRowIndex,
        serialNo: openRow.serialNo,
        reason,
        maskedShape: '',
      });
    } else {
      activeCopy.lines.push(item);
      activeCopy.lineSources.push({
        serialNo: openRow.serialNo,
        cols: openRow.cols,
        sourcePageNumber: openRow.sourcePageNumber,
        sourceRowIndex: openRow.sourceRowIndex,
        hasValues: colsHaveValues(openRow.cols),
      });
      for (const jc of openRow.joinedContinuations) {
        activeCopy.joinedRows.push({
          kind: jc.kind,
          serialNo: openRow.serialNo,
          primaryPageNumber: openRow.sourcePageNumber,
          primaryRowIndex: openRow.sourceRowIndex,
          continuationPageNumber: jc.continuationPageNumber,
          continuationRowIndex: jc.continuationRowIndex,
          packExtractedOnConcatenatedText: jc.packExtractedOnConcatenatedText,
          summary: formatJoinedSummary(
            jc.kind,
            openRow.sourcePageNumber,
            openRow.sourceRowIndex,
            jc.continuationPageNumber,
            jc.continuationRowIndex,
            openRow.serialNo
          ),
        });
      }
    }
    openRow = null;
  };

  for (let pIdx = 0; pIdx < workingPages.length; pIdx++) {
    const page = workingPages[pIdx];
    const pageBand = locateHeaderBandOnPage(
      page.rows,
      pIdx,
      page.pageNumber,
      [],
      templateKey,
      { allowRenamedFallback: activeSlots === null }
    );

    let bodyStartIdx = 0;
    let pageLoopEndIdx = page.rows.length;
    let hitsSecondaryNonItemBandOnThisPage = false;

    if (!pageBand) {
      if (!activeSlots || (!activeCopy && !afterTotalWaitForNextCopyOrSummary)) {
        continue;
      }
      bodyStartIdx = 0;
    } else {
      const headerRows = pageBand.headerRows;
      const analyzed = buildColumnSlots(headerRows, templateKey, options.savedColumnMap);
      const effectiveMinShare = rules.minRequiredHeaderShare ?? 1.0;
      const { shareMet, reasons } = evaluateRequiredLabelShare(analyzed, effectiveMinShare);
      const hasCoreItemColumns = analyzed.slots.some(
        (s) => s.key === 'description' || s.key === 'qty' || s.key === 'rate'
      );
      const isSecondaryNonItemBandAfterValidHeader =
        activeSlots !== null &&
        firstHeaderPageNumber !== null &&
        (!shareMet || !hasCoreItemColumns);

      if (isSecondaryNonItemBandAfterValidHeader) {
        // After a valid item header has already been established, a partial header on a
        // later page (typically an HSN/GST tax summary table with Total) must not overwrite
        // activeSlots or trigger COLUMNS_CHANGED_MAPPING_REQUIRED. Keep parsing any item rows
        // above that block with the active slots and stop before the summary block begins.
        if (!activeCopy && !afterTotalWaitForNextCopyOrSummary) {
          continue;
        }
        bodyStartIdx = 0;
        pageLoopEndIdx = pageBand.rowIndexStart;
        hitsSecondaryNonItemBandOnThisPage = true;
      } else {
        bodyStartIdx = pageBand.bodyStartIdx;
        if (!capturedHeaderDiagnostics) {
          capturedHeaderDiagnostics = buildHeaderDiagnosticInfo({
            pages: workingPages,
            band: pageBand,
            analysis: analyzed,
          });
        }

        // C2 check when strictColumnCheck enabled and not overridden by explicit savedColumnMap
        // Extra unrecognized columns are tolerated cleanly unless required share fails or duplicate core fields collide.
        if (options.strictColumnCheck && !options.savedColumnMap && !shareMet) {
          const sampleRows = buildMappingPromptRowsFromPdf(workingPages, analyzed, pIdx, bodyStartIdx);
          return {
            templateKey,
            detectedLayoutKey: options.detectedLayoutKey || templateKey,
            lines: [],
            printedTableTotalPaise: null,
            groupSummary: [],
            tableFingerprint: '',
            duplicateCopiesDetected: false,
            copiesCount: 1,
            missingSerialNumbers: [],
            duplicateSerialNumbers: [],
            ignoredEmptyRowsCount: 0,
            ignoredNonItemRows: [],
            unclassifiedRowsCount: 0,
            unclassifiedDescriptions: [],
            rawHeaders: analyzed.rawHeaders,
            rawTableRows: sampleRows,
            availableHeaders: analyzed.rawHeaders,
            needsColumnMapping: true,
            columnMappingReason: `This file's columns have changed (${reasons.join('; ')}).`,
            headerDiagnostics: capturedHeaderDiagnostics,
            columnXPositions: analyzed.slots
              .filter((s) => !s.key.startsWith('__ignore_'))
              .map((s) => ({
                key: s.key,
                xMin: Number.isFinite(s.xMin) ? Math.round(s.xMin * 10) / 10 : 0,
                xCenter: Math.round(s.xCenter * 10) / 10,
                xMax: Number.isFinite(s.xMax) ? Math.round(s.xMax * 10) / 10 : 9999,
              })),
          };
        }

        if (capturedRawHeaders.length === 0) {
          capturedRawHeaders = analyzed.rawHeaders;
        }
        if (firstHeaderPageNumber === null) {
          firstHeaderPageNumber = page.pageNumber;
        }

        if (!activeCopy) {
          activeCopy = createCopyBuffer();
          copies.push(activeCopy);
          afterTotalWaitForNextCopyOrSummary = false;
          inGroupSummary = false;
          groupSummarySlots = null;
        }

        const calibrationRows = [
          ...page.rows.slice(bodyStartIdx),
          ...(workingPages[pIdx + 1]?.rows || []),
        ];
        activeSlots = calibrateSerialColumnBoundary(analyzed.slots, calibrationRows, rules);
      }
    }

    if (!activeSlots) continue;

    for (let rIdx = bodyStartIdx; rIdx < pageLoopEndIdx; rIdx++) {
      const row = page.rows[rIdx];
      const text = row.text.trim();
      if (!text) continue;
      if (isPageNumberMarker(text)) continue;

      if (isHeaderRow(row, templateKey)) {
        const { headerRows: innerHeaderRows, bodyStartIdx: afterInnerHeader } = collectMultiLineHeader(
          page.rows,
          rIdx,
          templateKey
        );
        const innerAnalyzed = buildColumnSlots(innerHeaderRows, templateKey, options.savedColumnMap);
        const innerHasCoreItemColumns = innerAnalyzed.slots.some(
          (s) => s.key === 'description' || s.key === 'qty' || s.key === 'rate'
        );
        if (!innerHasCoreItemColumns && (activeCopy?.lines.length || openRow)) {
          flushPendingFragment();
          flushOpenRowIntoActive();
          afterTotalWaitForNextCopyOrSummary = true;
          break;
        }
        if (afterTotalWaitForNextCopyOrSummary) {
          flushPendingFragment();
          activeCopy = createCopyBuffer();
          copies.push(activeCopy);
          afterTotalWaitForNextCopyOrSummary = false;
          inGroupSummary = false;
          const innerCalibrationRows = [
            ...page.rows.slice(afterInnerHeader),
            ...(workingPages[pIdx + 1]?.rows || []),
          ];
          activeSlots = calibrateSerialColumnBoundary(
            innerAnalyzed.slots,
            innerCalibrationRows,
            rules
          );
        }
        rIdx = afterInnerHeader - 1;
        continue;
      }

      if (isFooterOrOutsideRow(text, rules)) {
        break;
      }

      if (afterTotalWaitForNextCopyOrSummary) {
        const targetCopy = copies[copies.length - 1];
        if (templateKey === 'LAYOUT_B_EMBEDDED' && isGroupSummaryHeaderRow(row)) {
          inGroupSummary = true;
          const grpTok = row.tokens.find((t) => /group|category/i.test(t.str)) || row.tokens[0];
          const qtyTok = row.tokens.find((t) => /qty|quantity|carton/i.test(t.str)) || row.tokens[row.tokens.length - 1];
          const mid = (grpTok.x + qtyTok.x) / 2;
          groupSummarySlots = [
            { index: 0, key: 'group', label: 'Group', normalizedLabel: 'group', xCenter: grpTok.x, xMin: -Infinity, xMax: mid },
            { index: 1, key: 'qty', label: 'Qty', normalizedLabel: 'qty', xCenter: qtyTok.x, xMin: mid, xMax: Infinity },
          ];
          continue;
        }
        if (inGroupSummary && groupSummarySlots && targetCopy) {
          if (isFinalTotalRow(text, row, {}, rules) || /^total\b/i.test(text)) {
            inGroupSummary = false;
            continue;
          }
          const gMap = assignTokensToColumns(row.tokens, groupSummarySlots).byKey;
          const gName = (gMap.group || []).join(' ').trim();
          const gQty = parseNumberSafe((gMap.qty || []).join(' '));
          if (gName && gQty > 0) {
            targetCopy.groupSummary.push({ groupName: gName, quantityUnits: gQty });
          }
        }
        continue;
      }

      if (rules.ignorePageSubtotalsAndCarriedForward && isSubtotalOrCarriedForwardRow(text)) {
        if (activeCopy) {
          const masked = maskDescriptionShape(text);
          activeCopy.ignoredNonItemRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: null,
            reason: 'SUBTOTAL_OR_CF',
            explained: true,
            maskedShape: masked,
            emptyColumnSlots: [],
          });
          activeCopy.unjoinedRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: 'none',
            reason: 'SUBTOTAL_OR_CF',
            maskedShape: masked,
          });
          activeCopy.serialAssignments.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            assignedSerial: 'none',
            sourceSlotKey: 'none',
            codePath: 'ignored_non_item',
          });
        }
        continue;
      }

      const { byKey: colMap } = assignTokensToColumns(row.tokens, activeSlots);

      if (isFinalTotalRow(text, row, colMap, rules)) {
        flushPendingFragment();
        flushOpenRowIntoActive();
        const grossText = (colMap.grossValue || []).join(' ').trim();
        let totalPaise = parseMoneyToPaise(grossText);
        if (totalPaise === 0) {
          for (let t = row.tokens.length - 1; t >= 0; t--) {
            const cand = parseMoneyToPaise(row.tokens[t].str);
            if (cand > 0) {
              totalPaise = cand;
              break;
            }
          }
        }
        const qtyText = (colMap.qty || []).join(' ').trim();
        const parsedQtyTotal = qtyText ? parseNumberSafe(qtyText) : 0;
        if (activeCopy) {
          activeCopy.printedTableTotalPaise = totalPaise;
          activeCopy.printedTotalQuantity = parsedQtyTotal > 0 ? parsedQtyTotal : null;
        }
        activeCopy = null;
        afterTotalWaitForNextCopyOrSummary = true;
        continue;
      }

      const emptySlotsHere = activeSlots
        .filter((s) => !s.key.startsWith('__ignore_'))
        .filter((s) => (colMap[s.key] || []).join('').trim().length === 0)
        .map((s) => s.key);

      const hasSerialSlot = activeSlots.some((s) => s.key === 'srNo');
      const srText = (colMap.srNo || []).join(' ').trim();
      const strictSerialMatch = /^\d{1,4}$/.test(srText);
      const isNoSerialCustomItemRow =
        !hasSerialSlot &&
        Boolean(options.savedColumnMap) &&
        colsHaveDescription(colMap) &&
        (!openRow || colsHaveValues(openRow.cols) || colsHaveValues(colMap));
      const isSerialStart = strictSerialMatch || isNoSerialCustomItemRow;

      if (isSerialStart) {
        const serialNo: number = strictSerialMatch
          ? parseInt(srText, 10)
          : (activeCopy?.lines.length || 0) + (openRow ? 1 : 0) + 1;
        if (
          serialNo === 1 &&
          activeCopy &&
          activeCopy.lines.length > 0 &&
          rules.deduplicateOrgDupTripCopies
        ) {
          flushPendingFragment();
          flushOpenRowIntoActive();
          activeCopy = createCopyBuffer();
          copies.push(activeCopy);
        } else {
          flushOpenRowIntoActive();
        }

        const initCols: Record<string, string[]> = {};
        for (const slot of activeSlots) {
          if (!slot.key.startsWith('__ignore_')) {
            initCols[slot.key] = [...(colMap[slot.key] || [])];
          }
        }

        // If the previous row held a pre-serial fragment (split values/desc above serial), merge it cleanly!
        if (pendingPreSerialFragment && isRowContentEmpty(initCols)) {
          for (const slot of activeSlots) {
            if (slot.key === 'srNo' || slot.key.startsWith('__ignore_')) continue;
            const prevVals = pendingPreSerialFragment.cols[slot.key] || [];
            if (prevVals.length > 0) {
              initCols[slot.key] = [...prevVals, ...(initCols[slot.key] || [])];
            }
          }
          pendingPreSerialFragment = null;
        } else {
          flushPendingFragment();
        }

        openRow = {
          serialNo,
          cols: initCols,
          sourcePageNumber: page.pageNumber,
          sourceRowIndex: rIdx,
          joinedContinuations: [],
        };
        if (activeCopy) {
          activeCopy.serialAssignments.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            assignedSerial: serialNo,
            sourceSlotKey: strictSerialMatch ? 'srNo' : 'none',
            codePath: strictSerialMatch ? 'srNo_strict_band' : 'mapped_no_sr_column',
          });
        }
      } else {
        const rowHasDesc = colsHaveDescription(colMap);
        const rowHasMetaText = colsHaveNonValueMetaText(colMap);
        const rowHasVals = colsHaveValues(colMap);

        const recordUnattachedValues = (reasonLabel: string) => {
          if (!activeCopy) return;
          flushPendingFragment();
          flushOpenRowIntoActive();
          const masked = maskDescriptionShape(text);
          activeCopy.unattachedValueRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            maskedShape: masked,
            emptyColumnSlots: emptySlotsHere,
          });
          activeCopy.ignoredNonItemRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: null,
            reason: 'UNATTACHED_VALUES',
            explained: false,
            maskedShape: masked,
            emptyColumnSlots: emptySlotsHere,
          });
          activeCopy.unjoinedRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: 'none',
            reason: reasonLabel,
            maskedShape: masked,
          });
          activeCopy.serialAssignments.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            assignedSerial: 'none',
            sourceSlotKey: 'none',
            codePath: 'unattached_values',
          });
        };

        const recordJoinFailure = () => {
          if (!activeCopy) return;
          const masked = maskDescriptionShape(text);
          activeCopy.ignoredNonItemRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: null,
            reason: 'JOIN_TEXT_LOSS',
            explained: false,
            maskedShape: masked,
            emptyColumnSlots: emptySlotsHere,
          });
          activeCopy.unjoinedRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: 'none',
            reason: 'JOIN_TEXT_LOSS_ABORTED',
            maskedShape: masked,
          });
          activeCopy.serialAssignments.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            assignedSerial: 'none',
            sourceSlotKey: 'none',
            codePath: 'ignored_non_item',
          });
        };

        // 1. MIXED continuation (both description text AND qty/rate/amount values, no serial)
        if (rowHasDesc && rowHasVals) {
          if (openRow && !colsHaveValues(openRow.cols)) {
            const mergeRes = trySafeMergeIntoOpenRow(openRow, colMap, 'MIXED', page.pageNumber, rIdx);
            if (!mergeRes.ok) {
              recordJoinFailure();
            } else if (activeCopy) {
              activeCopy.serialAssignments.push({
                pageNumber: page.pageNumber,
                rowIndex: rIdx,
                assignedSerial: openRow.serialNo,
                sourceSlotKey: 'none',
                codePath: 'continuation_merged',
              });
            }
          } else {
            recordUnattachedValues(
              openRow
                ? 'MIXED_ROW_OPEN_ROW_ALREADY_HAS_VALUES'
                : 'MIXED_ROW_NO_PRECEDING_EMPTY_ROW'
            );
          }
        }
        // 2. VALUES continuation (no serial, no description text, has qty/rate/amount)
        // Attach ONLY to the active unclosed openRow whose value slots are empty (never cross a closed serial).
        else if (!rowHasDesc && rowHasVals) {
          if (openRow && !colsHaveValues(openRow.cols)) {
            const mergeRes = trySafeMergeIntoOpenRow(openRow, colMap, 'VALUES', page.pageNumber, rIdx);
            if (!mergeRes.ok) {
              recordJoinFailure();
            } else if (activeCopy) {
              activeCopy.serialAssignments.push({
                pageNumber: page.pageNumber,
                rowIndex: rIdx,
                assignedSerial: openRow.serialNo,
                sourceSlotKey: 'none',
                codePath: 'continuation_merged',
              });
            }
          } else {
            recordUnattachedValues(
              openRow
                ? 'UNATTACHED_VALUES_OPEN_ROW_ALREADY_HAS_VALUES'
                : 'UNATTACHED_VALUES_NO_PRECEDING_EMPTY_ROW'
            );
          }
        }
        // 3. TEXT continuation (no serial, text in description/HSN/unit/tax, NO numeric values)
        else if (rowHasDesc || rowHasMetaText) {
          if (openRow) {
            const mergeRes = trySafeMergeIntoOpenRow(openRow, colMap, 'TEXT', page.pageNumber, rIdx);
            if (!mergeRes.ok) {
              recordJoinFailure();
            } else if (activeCopy) {
              activeCopy.serialAssignments.push({
                pageNumber: page.pageNumber,
                rowIndex: rIdx,
                assignedSerial: openRow.serialNo,
                sourceSlotKey: 'none',
                codePath: 'continuation_merged',
              });
            }
          } else if (activeCopy) {
            flushPendingFragment();
            const fragCols: Record<string, string[]> = {};
            for (const slot of activeSlots) {
              if (!slot.key.startsWith('__ignore_')) {
                fragCols[slot.key] = [...(colMap[slot.key] || [])];
              }
            }
            pendingPreSerialFragment = {
              cols: fragCols,
              pageNumber: page.pageNumber,
              rowIndex: rIdx,
              maskedShape: maskDescriptionShape(text),
              emptyColumnSlots: emptySlotsHere,
              hasContent: true,
            };
          }
        }
        // 4. Empty or non-item artifact row
        else if (activeCopy) {
          flushPendingFragment();
          const isPageBreak =
            firstHeaderPageNumber !== null &&
            page.pageNumber > firstHeaderPageNumber &&
            rIdx <= 2;
          const reason = isPageBreak
            ? 'PAGE_BREAK_ARTIFACT'
            : text
            ? 'SPLIT_ROW_FRAGMENT'
            : 'EMPTY_ROW';
          const masked = maskDescriptionShape(text);
          activeCopy.ignoredNonItemRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: null,
            reason,
            explained: true,
            maskedShape: masked,
            emptyColumnSlots: emptySlotsHere,
          });
          activeCopy.unjoinedRows.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            serialNo: 'none',
            reason,
            maskedShape: masked,
          });
          activeCopy.serialAssignments.push({
            pageNumber: page.pageNumber,
            rowIndex: rIdx,
            assignedSerial: 'none',
            sourceSlotKey: 'none',
            codePath: 'ignored_non_item',
          });
        }
      }
    }

    if (hitsSecondaryNonItemBandOnThisPage) {
      flushPendingFragment();
      flushOpenRowIntoActive();
      afterTotalWaitForNextCopyOrSummary = true;
    }
  }

  flushPendingFragment();
  flushOpenRowIntoActive();

  const validCopies = copies.filter((c) => c.lines.length > 0);
  if (validCopies.length === 0) {
    throw new TableNotFoundError(
      templateKey,
      'Ensure the file has a text layer and matches a supplier invoice table layout.'
    );
  }

  let duplicateCopiesDetected = false;
  const copiesCount = validCopies.length;
  if (validCopies.length > 1 && rules.deduplicateOrgDupTripCopies) {
    duplicateCopiesDetected = true;
  }

  const chosen = validCopies[0];

  const { missingSerialNumbers, duplicateSerialNumbers } = computeSerialDiagnostics(chosen.lines);
  const ignoredEmptyRowsCount = chosen.ignoredNonItemRows.filter(
    (r) => r.reason !== 'SUBTOTAL_OR_CF'
  ).length;
  const columnXPositions: ColumnPositionDiagnostic[] = (activeSlots || [])
    .filter((s) => !s.key.startsWith('__ignore_'))
    .map((s) => ({
      key: s.key,
      xMin: Number.isFinite(s.xMin) ? Math.round(s.xMin * 10) / 10 : 0,
      xCenter: Math.round(s.xCenter * 10) / 10,
      xMax: Number.isFinite(s.xMax) ? Math.round(s.xMax * 10) / 10 : 9999,
      ...(s.strictXMin !== undefined
        ? { strictXMin: Number.isFinite(s.strictXMin) ? Math.round(s.strictXMin * 10) / 10 : 0 }
        : {}),
      ...(s.strictXMax !== undefined
        ? { strictXMax: Number.isFinite(s.strictXMax) ? Math.round(s.strictXMax * 10) / 10 : 9999 }
        : {}),
    }));

  const tableFingerprint = computeTableFingerprint(chosen.lines);
  const reqMatches = capturedHeaderDiagnostics?.requiredFieldMatches || [];
  const totalRequiredColumns = reqMatches.length > 0 ? reqMatches.length : 3;
  const matchedRequiredColumns =
    reqMatches.length > 0
      ? reqMatches.filter((m) => m.matchedSynonym !== null).length
      : totalRequiredColumns;

  return {
    templateKey,
    detectedLayoutKey: options.detectedLayoutKey || templateKey,
    layoutVersionId: options.layoutVersionId ?? null,
    layoutVersionNumber: options.layoutVersionNumber ?? null,
    lines: chosen.lines,
    printedTableTotalPaise: chosen.printedTableTotalPaise,
    printedTotalQuantity: chosen.printedTotalQuantity,
    matchedRequiredColumns,
    totalRequiredColumns,
    groupSummary: chosen.groupSummary,
    tableFingerprint,
    duplicateCopiesDetected,
    copiesCount,
    missingSerialNumbers,
    duplicateSerialNumbers,
    ignoredEmptyRowsCount,
    ignoredNonItemRows: chosen.ignoredNonItemRows,
    joinedRows: chosen.joinedRows,
    serialAssignments: chosen.serialAssignments,
    unjoinedRows: chosen.unjoinedRows,
    unattachedValueRows: chosen.unattachedValueRows,
    columnXPositions,
    headerDiagnostics: capturedHeaderDiagnostics,
    unclassifiedRowsCount: 0,
    unclassifiedDescriptions: [],
    rawHeaders: capturedRawHeaders,
    availableHeaders: capturedRawHeaders,
    needsColumnMapping: false,
  };
}

function computeSerialDiagnostics(lines: ParsedInvoiceLine[]): {
  missingSerialNumbers: number[];
  duplicateSerialNumbers: number[];
} {
  const counts = new Map<number, number>();
  for (const line of lines) {
    counts.set(line.serialNo, (counts.get(line.serialNo) || 0) + 1);
  }

  const duplicateSerialNumbers = Array.from(counts.entries())
    .filter(([, cnt]) => cnt > 1)
    .map(([sr]) => sr)
    .sort((a, b) => a - b);

  const maxSerial = lines.reduce((acc, l) => Math.max(acc, l.serialNo), 0);
  const missingSerialNumbers: number[] = [];
  for (let s = 1; s <= maxSerial; s++) {
    if (!counts.has(s)) {
      missingSerialNumbers.push(s);
    }
  }

  let expectedSerial = 1;
  for (const line of lines) {
    if (line.serialNo > expectedSerial) {
      if (!line.flags.some((f) => f.startsWith('SERIAL_GAP_BEFORE_'))) {
        line.flags.push(`SERIAL_GAP_BEFORE_${line.serialNo}`);
      }
    }
    if (duplicateSerialNumbers.includes(line.serialNo)) {
      if (!line.flags.includes(`DUPLICATE_SERIAL_${line.serialNo}`)) {
        line.flags.push(`DUPLICATE_SERIAL_${line.serialNo}`);
      }
    }
    expectedSerial = line.serialNo + 1;
  }

  return { missingSerialNumbers, duplicateSerialNumbers };
}

/**
 * Orchestrates C4 (try supplier's saved layout versions newest-first -> built-in templates)
 * + C2 (refuse and open mapping screen when columns are missing/unrecognized/ambiguous).
 */
export function detectAndParsePdfTablePages(
  pages: PdfPageTokens[],
  options: {
    templateOverride?: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED' | null;
    tieBreakerTemplate?: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED' | null;
    savedVersions?: SupplierLayoutVersionCandidate[];
    savedColumnMapOverride?: SavedLayoutColumnMap | null;
    knownPrefixes?: string[];
    pageRules?: Partial<TemplatePageRules>;
  } = {}
): ParsedTableResult {
  const customYTol = options.pageRules?.yRowMergeTolerancePts;
  const effectivePages = pages.map((p) => {
    const hasTokens = p.tokens && p.tokens.length > 0;
    const needsGrouping =
      hasTokens &&
      (!p.rows || p.rows.length === 0 || (typeof customYTol === 'number' && customYTol > 0));
    return needsGrouping
      ? { ...p, rows: groupTokensIntoRows(p.pageNumber, p.tokens, customYTol || 3.5) }
      : p;
  });

  // If user submitted an explicit column mapping right now (from C3 Mapping Screen)
  if (options.savedColumnMapOverride) {
    const baseTpl =
      options.savedColumnMapOverride.baseTemplateKey === 'LAYOUT_B_EMBEDDED'
        ? 'LAYOUT_B_EMBEDDED'
        : options.templateOverride || 'LAYOUT_A_EXPLICIT';
    return parsePdfTablePages(effectivePages, baseTpl, {
      knownPrefixes: options.knownPrefixes,
      pageRules: options.pageRules,
      savedColumnMap: options.savedColumnMapOverride,
      strictColumnCheck: false,
      detectedLayoutKey: baseTpl,
    });
  }

  const detection = detectPdfLayoutFromPages(
    effectivePages,
    options.savedVersions || [],
    options.pageRules,
    options.tieBreakerTemplate
  );

  // If caller explicitly chose an override layout (and no saved version matched)
  const targetTemplate: 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED' =
    options.templateOverride ||
    (detection.templateKey === 'LAYOUT_B_EMBEDDED' ? 'LAYOUT_B_EMBEDDED' : 'LAYOUT_A_EXPLICIT');

  if (!options.templateOverride && detection.matchedVersion) {
    return parsePdfTablePages(effectivePages, targetTemplate, {
      knownPrefixes: options.knownPrefixes,
      pageRules: options.pageRules,
      savedColumnMap: detection.matchedVersion.columnMap,
      strictColumnCheck: false,
      layoutVersionId: detection.matchedVersion.id,
      layoutVersionNumber: detection.matchedVersion.versionNumber,
      detectedLayoutKey: detection.templateKey,
    });
  }

  if (!options.templateOverride && detection.needsColumnMapping) {
    return {
      templateKey: detection.templateKey,
      detectedLayoutKey: detection.templateKey,
      lines: [],
      printedTableTotalPaise: null,
      groupSummary: [],
      tableFingerprint: '',
      duplicateCopiesDetected: false,
      copiesCount: 1,
      missingSerialNumbers: [],
      unclassifiedRowsCount: 0,
      unclassifiedDescriptions: [],
      rawHeaders: detection.rawHeaders,
      rawTableRows: detection.rawTableRows,
      availableHeaders: detection.rawHeaders,
      needsColumnMapping: true,
      columnMappingReason: detection.reason,
      headerDiagnostics: detection.headerDiagnostics,
      columnXPositions: detection.columnXPositions,
    };
  }

  // If explicit override chosen, still validate columns cleanly unless user chose override from red banner
  return parsePdfTablePages(effectivePages, targetTemplate, {
    knownPrefixes: options.knownPrefixes,
    pageRules: options.pageRules,
    strictColumnCheck: !options.templateOverride,
    detectedLayoutKey: detection.templateKey,
  });
}

/**
 * Pure RFC-4180 CSV parser operating strictly in-memory.
 */
export function parseCsvToGrid(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentCell.trim());
        currentCell = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentCell.trim());
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentCell.trim());
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

export async function parseXlsxBufferToGrid(buffer: Buffer | Uint8Array): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  await workbook.xlsx.load(ab);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  const grid: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const vals: string[] = [];
    for (let c = 1; c <= row.cellCount; c++) {
      const cell = row.getCell(c);
      let str = '';
      if (cell.value !== null && cell.value !== undefined) {
        if (typeof cell.value === 'object' && 'result' in cell.value && cell.value.result !== undefined) {
          str = String(cell.value.result);
        } else if (typeof cell.value === 'object' && 'text' in cell.value && cell.value.text !== undefined) {
          str = String(cell.value.text);
        } else {
          str = String(cell.value);
        }
      }
      vals.push(str.trim());
    }
    if (vals.some((v) => v.length > 0)) {
      grid.push(vals);
    }
  });
  return grid;
}

export function detectTabularHeaderRow(grid: string[][]): number {
  for (let i = 0; i < Math.min(grid.length, 25); i++) {
    const nonEmptyCount = grid[i].filter((c) => c.trim().length > 0).length;
    const joined = normalizeHeaderLabel(grid[i].join(' '));
    const hasTableHint =
      joined.includes('desc') ||
      joined.includes('item') ||
      joined.includes('qty') ||
      joined.includes('quantity') ||
      joined.includes('rate') ||
      joined.includes('mrp') ||
      joined.includes('particulars') ||
      joined.includes('product');
    if (nonEmptyCount >= 3 && hasTableHint) {
      return i;
    }
  }
  return 0;
}

export function convertSavedColumnMapToCsvMap(
  rawHeaders: string[],
  savedMap: SavedLayoutColumnMap
): CsvColumnMap {
  const map: Partial<CsvColumnMap> = {};
  rawHeaders.forEach((h, idx) => {
    const norm = normalizeHeaderLabel(h);
    const field =
      savedMap.indexMap?.[idx] ?? savedMap.headerMap?.[norm] ?? savedMap.headerMap?.[h];
    if (!field || field === 'ignore') return;
    if (field === 'description') map.description = h;
    else if (field === 'supplierItemCode') map.supplierItemCode = h;
    else if (field === 'quantity') map.quantity = h;
    else if (field === 'uom') map.uom = h;
    else if (field === 'rate') map.rate = h;
    else if (field === 'mrp') map.mrp = h;
    else if (field === 'packetsPerUnit') map.packetsPerUnit = h;
    else if (field === 'baseValue') map.baseValue = h;
    else if (field === 'grossValue') map.grossValue = h;
  });
  return map as CsvColumnMap;
}

export function autoDetectTabularCsvMap(
  rawHeaders: string[],
  savedVersions: SupplierLayoutVersionCandidate[] = []
): {
  columnMap: CsvColumnMap | null;
  layoutVersionId: string | null;
  layoutVersionNumber: number | null;
  needsColumnMapping: boolean;
  reason?: string;
} {
  const normHeaders = rawHeaders.map(normalizeHeaderLabel);

  // 1. Check saved SupplierLayoutVersion newest-first (C4)
  const ordered = [...savedVersions].sort((a, b) => b.versionNumber - a.versionNumber);
  for (const lv of ordered) {
    const sigNorms = lv.headerSignature.map(normalizeHeaderLabel);
    if (
      sigNorms.length === normHeaders.length &&
      sigNorms.every((h, idx) => h === normHeaders[idx])
    ) {
      const converted = convertSavedColumnMapToCsvMap(rawHeaders, lv.columnMap);
      if (converted.description && converted.quantity && converted.rate) {
        return {
          columnMap: converted,
          layoutVersionId: lv.id,
          layoutVersionNumber: lv.versionNumber,
          needsColumnMapping: false,
        };
      }
    }
  }

  // 2. Match headers cleanly by synonym dictionary (C1)
  const mapped: Partial<CsvColumnMap> = {};
  const usedInternal = new Set<string>();
  const duplicateFields = new Set<string>();
  const unrecognizedHeaders: string[] = [];

  for (const h of rawHeaders) {
    const key = matchColumnKey(h, 'LAYOUT_A_EXPLICIT') || matchColumnKey(h, 'LAYOUT_B_EMBEDDED');
    if (!key) {
      unrecognizedHeaders.push(h);
      continue;
    }
    if (usedInternal.has(key) && SINGLETON_CORE_FIELDS.has(key)) {
      duplicateFields.add(key);
      continue;
    }
    usedInternal.add(key);
    if (key === 'srNo') mapped.serialNo = h;
    else if (key === 'packCode') mapped.supplierItemCode = h;
    else if (key === 'description') mapped.description = h;
    else if (key === 'mrp') mapped.mrp = h;
    else if (key === 'packetsPerUnit') mapped.packetsPerUnit = h;
    else if (key === 'hsn') mapped.hsn = h;
    else if (key === 'batch') mapped.batch = h;
    else if (key === 'uom') mapped.uom = h;
    else if (key === 'qty') mapped.quantity = h;
    else if (key === 'rate') mapped.rate = h;
    else if (key === 'baseValue') mapped.baseValue = h;
    else if (key === 'disc1' || key === 'disc2') mapped.discount = h;
    else if (key === 'taxableValue') mapped.taxableValue = h;
    else if (key === 'sgstPct') mapped.sgstPercent = h;
    else if (key === 'sgstAmt') mapped.sgstAmount = h;
    else if (key === 'cgstPct') mapped.cgstPercent = h;
    else if (key === 'cgstAmt') mapped.cgstAmount = h;
    else if (key === 'igstPct') mapped.igstPercent = h;
    else if (key === 'igstAmt') mapped.igstAmount = h;
    else if (key === 'grossValue' || key === 'netValue') mapped.grossValue = h;
  }

  const missing: string[] = [];
  if (!mapped.description) missing.push('description');
  if (!mapped.quantity) missing.push('quantity');
  if (!mapped.rate) missing.push('rate');

  const reasons: string[] = [];
  if (missing.length > 0) reasons.push(`Missing required columns: ${missing.join(', ')}`);
  if (unrecognizedHeaders.length > 0) reasons.push(`Unrecognised headers: ${unrecognizedHeaders.join(', ')}`);
  if (duplicateFields.size > 0) reasons.push(`Duplicate column matches: ${Array.from(duplicateFields).join(', ')}`);

  if (reasons.length > 0) {
    return {
      columnMap: null,
      layoutVersionId: null,
      layoutVersionNumber: null,
      needsColumnMapping: true,
      reason: `This file's columns have changed (${reasons.join('; ')}).`,
    };
  }

  return {
    columnMap: mapped as CsvColumnMap,
    layoutVersionId: null,
    layoutVersionNumber: null,
    needsColumnMapping: false,
  };
}

export function parseGenericTabularGrid(
  grid: string[][],
  columnMap: CsvColumnMap | null | undefined,
  options: {
    knownPrefixes?: string[];
    savedVersions?: SupplierLayoutVersionCandidate[];
    savedLayoutColumnMap?: SavedLayoutColumnMap | null;
  } = {}
): ParsedTableResult {
  if (grid.length === 0) {
    throw new TableNotFoundError('GENERIC_TABULAR', 'Uploaded spreadsheet has no rows.');
  }

  const headerIdx =
    typeof columnMap?.headerRowIndex === 'number' && columnMap.headerRowIndex >= 0
      ? columnMap.headerRowIndex
      : detectTabularHeaderRow(grid);

  const rawHeaders = (grid[headerIdx] || []).map((h, i) => h.trim() || `Column ${i + 1}`);
  const dataRows = grid.slice(headerIdx + 1).filter((r) => r.some((c) => c.trim().length > 0));

  let resolvedMap = columnMap || null;
  let layoutVersionId: string | null = null;
  let layoutVersionNumber: number | null = null;
  let mappingReason: string | undefined;

  if (options.savedLayoutColumnMap) {
    resolvedMap = convertSavedColumnMapToCsvMap(rawHeaders, options.savedLayoutColumnMap);
  } else if (!resolvedMap || !resolvedMap.description || !resolvedMap.quantity || !resolvedMap.rate) {
    const auto = autoDetectTabularCsvMap(rawHeaders, options.savedVersions || []);
    if (auto.needsColumnMapping || !auto.columnMap) {
      mappingReason = auto.reason;
      resolvedMap = null;
    } else {
      resolvedMap = auto.columnMap;
      layoutVersionId = auto.layoutVersionId;
      layoutVersionNumber = auto.layoutVersionNumber;
    }
  }

  if (!resolvedMap || !resolvedMap.description || !resolvedMap.quantity || !resolvedMap.rate) {
    const sampleDataRows = dataRows.slice(0, 10).map((r) => rawHeaders.map((_, idx) => r[idx] || ''));
    const previewRows = sampleDataRows.slice(0, 3).map((r) => {
      const obj: Record<string, string> = {};
      rawHeaders.forEach((h, idx) => {
        obj[h] = r[idx] || '';
      });
      return obj;
    });
    return {
      templateKey: 'GENERIC_TABULAR',
      detectedLayoutKey: 'GENERIC_TABULAR',
      lines: [],
      printedTableTotalPaise: null,
      groupSummary: [],
      tableFingerprint: '',
      duplicateCopiesDetected: false,
      copiesCount: 1,
      missingSerialNumbers: [],
      unclassifiedRowsCount: 0,
      unclassifiedDescriptions: [],
      availableHeaders: rawHeaders,
      rawHeaders,
      rawTableRows: sampleDataRows,
      previewRows,
      needsColumnMapping: true,
      columnMappingReason: mappingReason || "This file's columns have changed.",
    };
  }

  const colIndex = (colName?: string) =>
    colName
      ? rawHeaders.findIndex((h) => normalizeHeaderLabel(h) === normalizeHeaderLabel(colName))
      : -1;

  const idxSr = colIndex(resolvedMap.serialNo);
  const idxCode = colIndex(resolvedMap.supplierItemCode);
  const idxDesc = colIndex(resolvedMap.description);
  const idxPrefix = colIndex(resolvedMap.brandPrefix);
  const idxPack = colIndex(resolvedMap.packSize);
  const idxPkts = colIndex(resolvedMap.packetsPerUnit);
  const idxMrp = colIndex(resolvedMap.mrp);
  const idxHsn = colIndex(resolvedMap.hsn);
  const idxBatch = colIndex(resolvedMap.batch);
  const idxUom = colIndex(resolvedMap.uom);
  const idxQty = colIndex(resolvedMap.quantity);
  const idxRate = colIndex(resolvedMap.rate);
  const idxBase = colIndex(resolvedMap.baseValue);
  const idxDisc = colIndex(resolvedMap.discount);
  const idxTaxable = colIndex(resolvedMap.taxableValue);
  const idxSgstPct = colIndex(resolvedMap.sgstPercent);
  const idxSgstAmt = colIndex(resolvedMap.sgstAmount);
  const idxCgstPct = colIndex(resolvedMap.cgstPercent);
  const idxCgstAmt = colIndex(resolvedMap.cgstAmount);
  const idxIgstPct = colIndex(resolvedMap.igstPercent);
  const idxIgstAmt = colIndex(resolvedMap.igstAmount);
  const idxGross = colIndex(resolvedMap.grossValue);

  if (idxDesc < 0 || idxQty < 0 || idxRate < 0) {
    const sampleDataRows = dataRows.slice(0, 10).map((r) => rawHeaders.map((_, idx) => r[idx] || ''));
    return {
      templateKey: 'GENERIC_TABULAR',
      detectedLayoutKey: 'GENERIC_TABULAR',
      lines: [],
      printedTableTotalPaise: null,
      groupSummary: [],
      tableFingerprint: '',
      duplicateCopiesDetected: false,
      copiesCount: 1,
      missingSerialNumbers: [],
      unclassifiedRowsCount: 0,
      unclassifiedDescriptions: [],
      availableHeaders: rawHeaders,
      rawHeaders,
      rawTableRows: sampleDataRows,
      needsColumnMapping: true,
      columnMappingReason: "This file's columns have changed (mapped required columns missing).",
    };
  }

  const knownPrefixes = options.knownPrefixes || [];
  const lines: ParsedInvoiceLine[] = [];
  const ignoredNonItemRows: IgnoredNonItemRow[] = [];
  const unattachedValueRows: UnattachedValueRowDiagnostic[] = [];
  const totalLabels = DEFAULT_TEMPLATE_PAGE_RULES.GENERIC_TABULAR.finalTotalLabels
    .map((l) => normalizeHeaderLabel(l))
    .filter(Boolean);
  let printedTableTotalPaise: number | null = null;
  let printedTotalQuantity: number | null = null;
  let seq = 1;

  for (let rowOffset = 0; rowOffset < dataRows.length; rowOffset++) {
    const r = dataRows[rowOffset];
    const joined = r.join(' ').trim();
    if (!joined) {
      ignoredNonItemRows.push({
        pageNumber: 1,
        rowIndex: headerIdx + 1 + rowOffset,
        serialNo: null,
        reason: 'EMPTY_ROW',
        explained: true,
        maskedShape: '',
        emptyColumnSlots: [],
      });
      continue;
    }

    const firstCell = (r[0] || '').trim();
    const rawDescCell = (r[idxDesc] || '').trim();
    const descCell = /^[\s\-–—_.,/\\|]*$/.test(rawDescCell) ? '' : rawDescCell;
    const normFirst = normalizeHeaderLabel(firstCell);
    const normDesc = normalizeHeaderLabel(descCell);
    const matchesTotalLabel = totalLabels.some(
      (lbl) =>
        normFirst === lbl ||
        normFirst.startsWith(`${lbl} `) ||
        normDesc === lbl ||
        normDesc.startsWith(`${lbl} `)
    );
    if (matchesTotalLabel) {
      if (idxGross >= 0) printedTableTotalPaise = parseMoneyToPaise(r[idxGross]);
      else if (idxTaxable >= 0) printedTableTotalPaise = parseMoneyToPaise(r[idxTaxable]);
      else if (idxBase >= 0) printedTableTotalPaise = parseMoneyToPaise(r[idxBase]);
      else printedTableTotalPaise = parseMoneyToPaise(r[r.length - 1]);
      if (idxQty >= 0 && r[idxQty] && r[idxQty].trim()) {
        const qt = parseNumberSafe(r[idxQty]);
        if (qt > 0) printedTotalQuantity = qt;
      }
      break;
    }

    const qty = parseNumberSafe(r[idxQty]);
    const rate = parseMoneyToPaise(r[idxRate]);
    const baseVal = idxBase >= 0 ? parseMoneyToPaise(r[idxBase]) : Math.round(qty * rate);
    const disc = idxDisc >= 0 ? parseMoneyToPaise(r[idxDisc]) : 0;
    const taxable = idxTaxable >= 0 ? parseMoneyToPaise(r[idxTaxable]) : Math.max(0, baseVal - disc);
    const sgstPct = idxSgstPct >= 0 ? parseNumberSafe(r[idxSgstPct]) : 0;
    const sgstAmt = idxSgstAmt >= 0 ? parseMoneyToPaise(r[idxSgstAmt]) : 0;
    const cgstPct = idxCgstPct >= 0 ? parseNumberSafe(r[idxCgstPct]) : 0;
    const cgstAmt = idxCgstAmt >= 0 ? parseMoneyToPaise(r[idxCgstAmt]) : 0;
    const igstPct = idxIgstPct >= 0 ? parseNumberSafe(r[idxIgstPct]) : 0;
    const igstAmt = idxIgstAmt >= 0 ? parseMoneyToPaise(r[idxIgstAmt]) : 0;
    const gross = idxGross >= 0 ? parseMoneyToPaise(r[idxGross]) : taxable + sgstAmt + cgstAmt + igstAmt;

    if (!descCell && qty <= 0 && rate <= 0 && baseVal <= 0 && gross <= 0) {
      ignoredNonItemRows.push({
        pageNumber: 1,
        rowIndex: headerIdx + 1 + rowOffset,
        serialNo: null,
        reason: 'EMPTY_ROW',
        explained: true,
        maskedShape: '',
        emptyColumnSlots: ['description', 'quantity', 'rate', 'grossValue'],
      });
      continue;
    }

    if (!descCell) {
      const masked = maskDescriptionShape(joined);
      unattachedValueRows.push({
        pageNumber: 1,
        rowIndex: headerIdx + 1 + rowOffset,
        maskedShape: masked,
        emptyColumnSlots: ['description'],
      });
      ignoredNonItemRows.push({
        pageNumber: 1,
        rowIndex: headerIdx + 1 + rowOffset,
        serialNo: null,
        reason: 'UNATTACHED_VALUES',
        explained: false,
        maskedShape: masked,
        emptyColumnSlots: ['description'],
      });
      continue;
    }

    const serialNo =
      idxSr >= 0 && /^\d+$/.test((r[idxSr] || '').trim())
        ? parseInt(r[idxSr].trim(), 10)
        : seq;
    seq = serialNo + 1;

    const embedded = extractEmbeddedDescriptionDetails(descCell, knownPrefixes, {
      requireEmbeddedFields: false,
    });
    const explicitPack = idxPack >= 0 ? r[idxPack]?.trim() || null : null;
    const explicitPkts = idxPkts >= 0 ? Math.round(parseNumberSafe(r[idxPkts])) : 0;
    const explicitMrp = idxMrp >= 0 ? parseMoneyToPaise(r[idxMrp]) : 0;
    const explicitPrefix = idxPrefix >= 0 ? r[idxPrefix]?.trim().toUpperCase() || null : null;

    const packetsPerUnit = explicitPkts > 0 ? explicitPkts : embedded.packetsPerUnit;
    const mrpPaise = explicitMrp > 0 ? explicitMrp : embedded.mrpPaise;
    const flags: string[] = [];
    if (!packetsPerUnit) flags.push('MISSING_PACKETS_PER_UNIT');
    if (!mrpPaise) flags.push('MISSING_MRP');

    lines.push({
      serialNo,
      supplierItemCode: idxCode >= 0 ? r[idxCode]?.trim() || null : null,
      descriptionPrinted: descCell,
      maskedShape: maskDescriptionShape(descCell),
      packSize: explicitPack || embedded.packSize,
      extraPackInfo: embedded.extraPackInfo,
      packetsPerUnit,
      mrpPaise,
      hsnCode: idxHsn >= 0 ? r[idxHsn]?.trim() || null : null,
      batchNumber: idxBatch >= 0 ? r[idxBatch]?.trim() || null : null,
      uom: (idxUom >= 0 && r[idxUom]?.trim()) || 'CARTON',
      baseUnit: embedded.inferredBaseUnit,
      quantityUnits: qty,
      ratePerUnitPaise: rate,
      baseValuePaise: baseVal,
      discountPaise: disc,
      discountDetail: disc > 0 ? { discountPaise: disc } : {},
      taxableValuePaise: taxable,
      sgstPercent: sgstPct,
      sgstPaise: sgstAmt,
      cgstPercent: cgstPct,
      cgstPaise: cgstAmt,
      igstPercent: igstPct,
      igstPaise: igstAmt,
      taxText: null,
      grossValuePaise: gross,
      detectedPrefix: explicitPrefix || embedded.detectedPrefix,
      inferredSubGroup: embedded.inferredSubGroup,
      sourcePageNumber: 1,
      sourceRowIndex: headerIdx + 1 + rowOffset,
      emptyColumnSlots: [],
      flags,
    });
  }

  const { missingSerialNumbers, duplicateSerialNumbers } = computeSerialDiagnostics(lines);

  return {
    templateKey: 'GENERIC_TABULAR',
    detectedLayoutKey: 'GENERIC_TABULAR',
    layoutVersionId,
    layoutVersionNumber,
    lines,
    printedTableTotalPaise,
    printedTotalQuantity,
    matchedRequiredColumns: 3,
    totalRequiredColumns: 3,
    groupSummary: [],
    tableFingerprint: computeTableFingerprint(lines),
    duplicateCopiesDetected: false,
    copiesCount: 1,
    missingSerialNumbers,
    duplicateSerialNumbers,
    ignoredEmptyRowsCount: ignoredNonItemRows.filter((r) => r.reason !== 'SUBTOTAL_OR_CF').length,
    ignoredNonItemRows,
    joinedRows: [],
    serialAssignments: [],
    unjoinedRows: [],
    unattachedValueRows,
    unclassifiedRowsCount: 0,
    unclassifiedDescriptions: [],
    availableHeaders: rawHeaders,
    rawHeaders,
    needsColumnMapping: false,
  };
}

/**
 * C7: Generates a clean synthetic CSV fallback template header + example row.
 */
export function generateCsvFallbackTemplate(): string {
  const headers = [
    'Sr. No.',
    'Item code',
    'Description',
    'Quantity',
    'Unit',
    'Packets per unit',
    'MRP',
    'Rate',
    'Base value',
    'Total',
  ];
  const sampleRow = [
    '1',
    'SMPL-101',
    'SAMPLE BUTTER COOKIES 60G',
    '5',
    'Carton',
    '48',
    '10.00',
    '400.00',
    '2000.00',
    '2100.00',
  ];
  const totalRow = ['Total', '', '', '5', '', '', '', '', '2000.00', '2100.00'];
  return [headers.join(','), sampleRow.join(','), totalRow.join(',')].join('\n');
}
