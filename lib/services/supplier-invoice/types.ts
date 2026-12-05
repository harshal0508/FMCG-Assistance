/**
 * Shared Types & Configurable Template Rules for Inward Supplier Invoice Import
 */

export type TemplateKey = 'LAYOUT_A_EXPLICIT' | 'LAYOUT_B_EMBEDDED' | 'GENERIC_TABULAR';

export type ColumnMappingField =
  | 'description'
  | 'supplierItemCode'
  | 'quantity'
  | 'uom'
  | 'rate'
  | 'mrp'
  | 'packetsPerUnit'
  | 'baseValue'
  | 'grossValue'
  | 'ignore';

export interface SavedLayoutColumnMap {
  baseTemplateKey?: TemplateKey;
  indexMap?: Record<number, ColumnMappingField>;
  headerMap?: Record<string, ColumnMappingField>;
}

export const LAYOUT_DISPLAY_NAMES: Record<
  TemplateKey,
  { en: string; hi: string }
> = {
  LAYOUT_A_EXPLICIT: { en: 'Britannia style', hi: 'ब्रिटानिया शैली' },
  LAYOUT_B_EMBEDDED: { en: 'Yellow Diamond style', hi: 'येलो डायमंड शैली' },
  GENERIC_TABULAR: { en: 'CSV or Excel', hi: 'सीएसवी या एक्सेल' },
};

export interface TemplatePageRules {
  repeatHeaderOnEveryPage: boolean;
  ignorePageSubtotalsAndCarriedForward: boolean;
  deduplicateOrgDupTripCopies: boolean;
  yRowMergeTolerancePts: number;
  rateTolerancePaise: number;
  minRequiredHeaderShare?: number;
  footerStopPatterns: string[];
  finalTotalLabels: string[];
}

const DEFAULT_FINAL_TOTAL_LABELS = [
  'total sales value',
  'sales value total',
  'grand total',
  'net total',
  'invoice total',
  'bill total',
  'total invoice value',
  'total amount',
  'net amount',
  'total value',
  'total',
];

export const DEFAULT_TEMPLATE_PAGE_RULES: Record<TemplateKey, TemplatePageRules> = {
  LAYOUT_A_EXPLICIT: {
    repeatHeaderOnEveryPage: false,
    ignorePageSubtotalsAndCarriedForward: true,
    deduplicateOrgDupTripCopies: true,
    yRowMergeTolerancePts: 3.5,
    rateTolerancePaise: 50,
    footerStopPatterns: [
      'authorised signatory',
      'authorized signatory',
      'e.&o.e',
      'e & o.e',
      'terms & conditions',
      'bank details',
      'receiver signature',
      'page ',
      'declaration',
      'jurisdiction',
    ],
    finalTotalLabels: [...DEFAULT_FINAL_TOTAL_LABELS],
  },
  LAYOUT_B_EMBEDDED: {
    repeatHeaderOnEveryPage: false,
    ignorePageSubtotalsAndCarriedForward: true,
    deduplicateOrgDupTripCopies: true,
    yRowMergeTolerancePts: 4.0,
    rateTolerancePaise: 50,
    footerStopPatterns: [
      'authorised signatory',
      'authorized signatory',
      'e.&o.e',
      'e & o.e',
      'terms & conditions',
      'bank details',
      'receiver signature',
      'page ',
      'declaration',
      'jurisdiction',
    ],
    finalTotalLabels: [...DEFAULT_FINAL_TOTAL_LABELS],
  },
  GENERIC_TABULAR: {
    repeatHeaderOnEveryPage: false,
    ignorePageSubtotalsAndCarriedForward: true,
    deduplicateOrgDupTripCopies: true,
    yRowMergeTolerancePts: 3.5,
    rateTolerancePaise: 50,
    footerStopPatterns: ['total', 'grand total'],
    finalTotalLabels: [...DEFAULT_FINAL_TOTAL_LABELS],
  },
};

export interface CsvColumnMap {
  headerRowIndex?: number;
  serialNo?: string;
  supplierItemCode?: string;
  description: string;
  brandPrefix?: string;
  packSize?: string;
  packetsPerUnit?: string;
  mrp?: string;
  hsn?: string;
  batch?: string;
  uom?: string;
  quantity: string;
  rate: string;
  baseValue?: string;
  discount?: string;
  taxableValue?: string;
  sgstPercent?: string;
  sgstAmount?: string;
  cgstPercent?: string;
  cgstAmount?: string;
  igstPercent?: string;
  igstAmount?: string;
  grossValue?: string;
}

export interface ParsedInvoiceLine {
  serialNo: number;
  supplierItemCode: string | null;
  descriptionPrinted: string;
  maskedShape?: string;
  packSize: string | null;
  extraPackInfo?: string | null;
  packetsPerUnit: number | null;
  mrpPaise: number | null;
  hsnCode: string | null;
  batchNumber: string | null;
  uom: string;
  baseUnit: string;
  quantityUnits: number;
  ratePerUnitPaise: number;
  baseValuePaise: number;
  discountPaise: number;
  discountDetail: Record<string, number>;
  taxableValuePaise: number;
  sgstPercent: number;
  sgstPaise: number;
  cgstPercent: number;
  cgstPaise: number;
  igstPercent: number;
  igstPaise: number;
  taxText: string | null;
  grossValuePaise: number;
  detectedPrefix: string | null;
  inferredSubGroup: string | null;
  sourcePageNumber?: number | null;
  sourceRowIndex?: number | null;
  emptyColumnSlots?: string[];
  flags: string[];
  rawRowIssue?: boolean;
}

export interface IgnoredNonItemRow {
  pageNumber: number;
  rowIndex: number;
  serialNo: number | null;
  reason:
    | 'EMPTY_ROW'
    | 'SPLIT_ROW_FRAGMENT'
    | 'PAGE_BREAK_ARTIFACT'
    | 'SUBTOTAL_OR_CF'
    | 'UNEXPLAINED'
    | 'UNATTACHED_VALUES'
    | 'JOIN_TEXT_LOSS';
  explained: boolean;
  maskedShape: string;
  emptyColumnSlots: string[];
}

export interface JoinedRowDiagnostic {
  kind: 'TEXT' | 'VALUES' | 'MIXED';
  serialNo: number;
  primaryPageNumber: number;
  primaryRowIndex: number;
  continuationPageNumber: number;
  continuationRowIndex: number;
  packExtractedOnConcatenatedText: boolean;
  summary: string;
}

export interface SerialAssignmentDiagnostic {
  pageNumber: number;
  rowIndex: number;
  assignedSerial: number | 'none';
  sourceSlotKey: string | 'none';
  codePath:
    | 'srNo_strict_band'
    | 'mapped_no_sr_column'
    | 'continuation_merged'
    | 'unattached_values'
    | 'ignored_non_item';
}

export interface UnjoinedRowDiagnostic {
  pageNumber: number;
  rowIndex: number;
  serialNo: number | 'none';
  reason: string;
  maskedShape: string;
}

export interface UnattachedValueRowDiagnostic {
  pageNumber: number;
  rowIndex: number;
  maskedShape: string;
  emptyColumnSlots: string[];
}

export interface ColumnPositionDiagnostic {
  key: string;
  xMin: number;
  xCenter: number;
  xMax: number;
  strictXMin?: number;
  strictXMax?: number;
}

export interface PageStructureStat {
  pageNumber: number;
  tokenCount: number;
  rowCount: number;
}

export interface HeaderCellDiagnostic {
  normalizedText: string;
  xMin: number;
  xCenter: number;
  xMax: number;
  lineCount: number;
  matchedFieldKey: string | null;
  matchedSynonym: string | null;
}

export interface RequiredFieldMatchDiagnostic {
  field: string;
  matchedSynonym: string | null;
}

export interface HeaderDiagnosticInfo {
  pageCount: number;
  pages: PageStructureStat[];
  candidateHeaderBand: {
    pageNumber: number;
    rowIndexStart: number;
    rowIndexEnd: number;
    lineSpanCount: number;
    layoutStructure:
      | 'single-line'
      | 'split-multiline'
      | 'merged-superheader'
      | 'split-and-merged'
      | 'not-found';
  } | null;
  headerCells: HeaderCellDiagnostic[];
  requiredFieldMatches: RequiredFieldMatchDiagnostic[];
  missingRequiredFields: string[];
  unmatchedHeaderLabels: string[];
}

export interface ItemGroupSummaryEntry {
  groupName: string;
  quantityUnits: number;
}

export interface ParsedTableResult {
  templateKey: TemplateKey;
  detectedLayoutKey?: TemplateKey;
  layoutVersionId?: string | null;
  layoutVersionNumber?: number | null;
  lines: ParsedInvoiceLine[];
  printedTableTotalPaise: number | null;
  printedTotalQuantity?: number | null;
  printedTotalTaxablePaise?: number | null;
  matchedRequiredColumns?: number;
  totalRequiredColumns?: number;
  groupSummary: ItemGroupSummaryEntry[];
  tableFingerprint: string;
  duplicateCopiesDetected: boolean;
  copiesCount: number;
  missingSerialNumbers: number[];
  duplicateSerialNumbers?: number[];
  ignoredEmptyRowsCount?: number;
  ignoredNonItemRows?: IgnoredNonItemRow[];
  joinedRows?: JoinedRowDiagnostic[];
  serialAssignments?: SerialAssignmentDiagnostic[];
  unjoinedRows?: UnjoinedRowDiagnostic[];
  unattachedValueRows?: UnattachedValueRowDiagnostic[];
  columnXPositions?: ColumnPositionDiagnostic[];
  headerDiagnostics?: HeaderDiagnosticInfo;
  unclassifiedRowsCount: number;
  unclassifiedDescriptions: string[];
  availableHeaders?: string[];
  rawHeaders?: string[];
  rawTableRows?: string[][];
  previewRows?: Record<string, string>[];
  needsColumnMapping?: boolean;
  columnMappingReason?: string;
}

export interface InvoiceCheckItem {
  code:
    | 'LINE_MATH_MISMATCH'
    | 'TOTAL_MISMATCH'
    | 'QUANTITY_TOTAL_MISMATCH'
    | 'TOTAL_NOT_FOUND'
    | 'GROUP_SUMMARY_MISMATCH'
    | 'DUPLICATE_REFERENCE'
    | 'DUPLICATE_FINGERPRINT'
    | 'PACKETS_PER_CARTON_MISMATCH'
    | 'WRONG_LAYOUT_SUSPECTED'
    | 'LAYOUT_MISMATCH'
    | 'BRAND_NEEDS_REVIEW'
    | 'CARTON_PACKETS_ONE'
    | 'SUBGROUP_NEEDS_REVIEW'
    | 'MISSING_PACK_FORMAT'
    | 'UNRECOGNISED_PACK_FORMAT'
    | 'UNEXPLAINED_EMPTY_ROW'
    | 'UNATTACHED_VALUES'
    | 'JOIN_TEXT_LOSS'
    | 'LEGACY_BRAND_MODEL_WARNING'
    | 'SERIAL_GAP';
  severity: 'ERROR' | 'WARNING';
  blocking: boolean;
  lineSerialNo?: number;
  messageEn: string;
  messageHi: string;
  acknowledged?: boolean;
}

export interface InvoiceChecksSummary {
  items: InvoiceCheckItem[];
  hasBlockingErrors: boolean;
  allErrorsAcknowledged: boolean;
}
