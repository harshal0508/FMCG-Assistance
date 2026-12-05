/**
 * Redacted In-Memory Invoice Readiness Inspector (Developer Only)
 *
 * Parses PDF, XLSX, or CSV invoice buffers strictly in memory and returns ONLY:
 * - detected layout name
 * - line count
 * - printed table total (or null if not found)
 * - sum of lines (gross / base)
 * - failing check codes & severities
 * - missing field names & line counts (NEVER values, descriptions, rates, codes, or headers)
 *
 * With `--diagnose`, also exposes strictly structural diagnostics per problematic line:
 * - page number, row index, serial number (or 'none')
 * - masked shape of description (letters -> 'a', digits -> '9', punctuation/spaces preserved)
 * - failed check codes
 * - detected column x positions & empty column slots for rows missing fields
 *
 * Refuses execution when NODE_ENV === 'production'.
 */

import path from 'node:path';
import { maskDescriptionShape } from './description-parser';
import { extractPdfPagesFromBuffer } from './pdf-extractor';
import {
  detectAndParsePdfTablePages,
  diagnosePdfStructureOnly,
  parseCsvToGrid,
  parseGenericTabularGrid,
  parseXlsxBufferToGrid,
  TableNotFoundError,
} from './table-parser';
import {
  ColumnPositionDiagnostic,
  DEFAULT_TEMPLATE_PAGE_RULES,
  HeaderDiagnosticInfo,
  IgnoredNonItemRow,
  JoinedRowDiagnostic,
  LAYOUT_DISPLAY_NAMES,
  ParsedTableResult,
  SerialAssignmentDiagnostic,
  UnattachedValueRowDiagnostic,
  UnjoinedRowDiagnostic,
} from './types';

export interface RedactedLineDiagnostic {
  pageNumber: number | null;
  rowIndex: number | null;
  serialNumber: number | 'none';
  failedChecks: string[];
  maskedShape: string;
  missingFields: string[];
  emptyColumnSlots: string[];
}

export interface RedactedInvoiceInspectionResult {
  detectedLayout: string;
  needsColumnMapping: boolean;
  lineCount: number;
  printedTableTotalPaise: number | null;
  printedTotalQuantity: number | null;
  sumOfLineQuantities: number;
  sumOfLinesGrossPaise: number;
  sumOfLinesBasePaise: number;
  missingSerialNumbers: number[];
  duplicateSerialNumbers: number[];
  ignoredEmptyRowsCount: number;
  ignoredNonItemRows: IgnoredNonItemRow[];
  joinedRows: JoinedRowDiagnostic[];
  serialAssignments: SerialAssignmentDiagnostic[];
  unjoinedRows: UnjoinedRowDiagnostic[];
  unattachedValueRows: UnattachedValueRowDiagnostic[];
  columnXPositions: ColumnPositionDiagnostic[];
  headerDiagnostics?: HeaderDiagnosticInfo;
  failingChecks: {
    code: string;
    severity: 'ERROR' | 'WARNING';
    count: number;
  }[];
  missingFields: {
    field: string;
    missingLineCount: number;
  }[];
  diagnosedLines: RedactedLineDiagnostic[];
}

export function assertNonProductionEnvironment(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refused: check:invoice developer utility cannot run in production builds.');
  }
}

export async function inspectInvoiceBufferRedacted(params: {
  buffer: Buffer | Uint8Array;
  fileName: string;
}): Promise<RedactedInvoiceInspectionResult> {
  assertNonProductionEnvironment();

  const lowerName = params.fileName.toLowerCase().trim();
  const ext = path.extname(lowerName);
  const bytes = Buffer.isBuffer(params.buffer)
    ? params.buffer
    : Buffer.from(params.buffer);

  if (bytes.length === 0) {
    throw new Error('Uploaded file buffer is empty.');
  }

  let parsed: ParsedTableResult;
  if (ext === '.pdf') {
    const pages = await extractPdfPagesFromBuffer(bytes);
    try {
      parsed = detectAndParsePdfTablePages(pages);
    } catch (err) {
      if (err instanceof TableNotFoundError) {
        const hdrDiag = diagnosePdfStructureOnly(pages);
        return {
          detectedLayout: 'Not detected (no table header found)',
          needsColumnMapping: false,
          lineCount: 0,
          printedTableTotalPaise: null,
          printedTotalQuantity: null,
          sumOfLineQuantities: 0,
          sumOfLinesGrossPaise: 0,
          sumOfLinesBasePaise: 0,
          missingSerialNumbers: [],
          duplicateSerialNumbers: [],
          ignoredEmptyRowsCount: 0,
          ignoredNonItemRows: [],
          joinedRows: [],
          serialAssignments: [],
          unjoinedRows: [],
          unattachedValueRows: [],
          columnXPositions: [],
          headerDiagnostics: hdrDiag,
          failingChecks: [{ code: 'TABLE_NOT_FOUND', severity: 'ERROR', count: 1 }],
          missingFields: [],
          diagnosedLines: [],
        };
      }
      throw err;
    }
  } else if (ext === '.xlsx') {
    const grid = await parseXlsxBufferToGrid(bytes);
    parsed = parseGenericTabularGrid(grid, null);
  } else if (ext === '.csv') {
    const grid = parseCsvToGrid(bytes.toString('utf8'));
    parsed = parseGenericTabularGrid(grid, null);
  } else {
    throw new Error('Unsupported file type. Use .pdf, .xlsx, or .csv.');
  }

  const layoutKey = parsed.detectedLayoutKey || parsed.templateKey;
  const friendlyLayout = LAYOUT_DISPLAY_NAMES[layoutKey]?.en || layoutKey;

  if (parsed.needsColumnMapping) {
    return {
      detectedLayout: `${friendlyLayout} (columns changed - mapping required)`,
      needsColumnMapping: true,
      lineCount: 0,
      printedTableTotalPaise: null,
      printedTotalQuantity: null,
      sumOfLineQuantities: 0,
      sumOfLinesGrossPaise: 0,
      sumOfLinesBasePaise: 0,
      missingSerialNumbers: [],
      duplicateSerialNumbers: [],
      ignoredEmptyRowsCount: 0,
      ignoredNonItemRows: [],
      joinedRows: [],
      serialAssignments: [],
      unjoinedRows: [],
      unattachedValueRows: [],
      columnXPositions: parsed.columnXPositions || [],
      headerDiagnostics: parsed.headerDiagnostics,
      failingChecks: [
        { code: 'COLUMNS_CHANGED_MAPPING_REQUIRED', severity: 'ERROR', count: 1 },
      ],
      missingFields: [],
      diagnosedLines: [],
    };
  }

  const lines = parsed.lines;
  const sumOfLinesGrossPaise = lines.reduce((acc, l) => acc + l.grossValuePaise, 0);
  const sumOfLinesBasePaise = lines.reduce((acc, l) => acc + l.baseValuePaise, 0);
  const sumOfLineQuantities = lines.reduce((acc, l) => acc + l.quantityUnits, 0);
  const printedTotalQuantity = parsed.printedTotalQuantity ?? null;
  const tolerance = DEFAULT_TEMPLATE_PAGE_RULES[parsed.templateKey].rateTolerancePaise;

  const checkMap = new Map<string, { severity: 'ERROR' | 'WARNING'; count: number }>();
  const addCheck = (code: string, severity: 'ERROR' | 'WARNING') => {
    const existing = checkMap.get(code);
    if (existing) {
      existing.count += 1;
      if (severity === 'ERROR') existing.severity = 'ERROR';
    } else {
      checkMap.set(code, { severity, count: 1 });
    }
  };

  let linesWithIssuesOrMathFailure = 0;
  const diagnosedLines: RedactedLineDiagnostic[] = [];

  for (const line of lines) {
    let failedThisLine = Boolean(line.rawRowIssue);
    const lineFailedChecks: string[] = [];
    const lineMissingFields: string[] = [];

    const expectedBase = Math.round(line.quantityUnits * line.ratePerUnitPaise);
    if (
      line.baseValuePaise > 0 &&
      line.ratePerUnitPaise > 0 &&
      Math.abs(expectedBase - line.baseValuePaise) > Math.max(tolerance, 50)
    ) {
      addCheck('LINE_MATH_MISMATCH', 'ERROR');
      lineFailedChecks.push('LINE_MATH_MISMATCH');
      failedThisLine = true;
    }

    if (!line.packetsPerUnit || !line.mrpPaise) {
      addCheck('MISSING_PACK_FORMAT', 'WARNING');
      lineFailedChecks.push('MISSING_PACK_FORMAT');
      failedThisLine = true;
    }

    if (
      /\b(carton|box|cbb|case|bundle|bag)\b/i.test(line.uom) &&
      (line.packetsPerUnit ?? 1) === 1
    ) {
      addCheck('CARTON_PACKETS_ONE', 'WARNING');
      lineFailedChecks.push('CARTON_PACKETS_ONE');
    }

    if (line.flags.includes('UNCLASSIFIED_ROW')) {
      addCheck('UNCLASSIFIED_ROW', 'ERROR');
      lineFailedChecks.push('UNCLASSIFIED_ROW');
      failedThisLine = true;
    }

    if (!line.supplierItemCode) lineMissingFields.push('supplierItemCode');
    if (!line.descriptionPrinted) lineMissingFields.push('descriptionPrinted');
    if (!line.uom) lineMissingFields.push('uom');
    if (!line.packetsPerUnit || line.packetsPerUnit <= 0) lineMissingFields.push('packetsPerUnit');
    if (!line.mrpPaise || line.mrpPaise <= 0) lineMissingFields.push('mrpPaise');
    if (!line.hsnCode) lineMissingFields.push('hsnCode');
    if (!line.quantityUnits || line.quantityUnits <= 0) lineMissingFields.push('quantityUnits');
    if (!line.ratePerUnitPaise || line.ratePerUnitPaise <= 0) lineMissingFields.push('ratePerUnitPaise');
    if (!line.baseValuePaise || line.baseValuePaise <= 0) lineMissingFields.push('baseValuePaise');
    if (!line.grossValuePaise || line.grossValuePaise <= 0) lineMissingFields.push('grossValuePaise');

    if (lineFailedChecks.length > 0 || lineMissingFields.length > 0) {
      diagnosedLines.push({
        pageNumber: line.sourcePageNumber ?? null,
        rowIndex: line.sourceRowIndex ?? null,
        serialNumber: Number.isFinite(line.serialNo) ? line.serialNo : 'none',
        failedChecks: Array.from(new Set(lineFailedChecks)),
        maskedShape: line.maskedShape ?? maskDescriptionShape(line.descriptionPrinted),
        missingFields: lineMissingFields,
        emptyColumnSlots: line.emptyColumnSlots || [],
      });
    }

    if (failedThisLine) linesWithIssuesOrMathFailure += 1;
  }

  const missingSerialNumbers = parsed.missingSerialNumbers || [];
  const duplicateSerialNumbers = parsed.duplicateSerialNumbers || [];
  if (missingSerialNumbers.length > 0 || duplicateSerialNumbers.length > 0) {
    addCheck('SERIAL_GAP', 'WARNING');
  }

  const ignoredNonItemRows = parsed.ignoredNonItemRows || [];
  const unattachedValueRows = parsed.unattachedValueRows || [];
  for (let i = 0; i < unattachedValueRows.length; i++) {
    addCheck('UNATTACHED_VALUES', 'ERROR');
  }
  const joinLossCount = ignoredNonItemRows.filter(
    (r) => r.reason === 'JOIN_TEXT_LOSS' && !r.explained
  ).length;
  for (let i = 0; i < joinLossCount; i++) {
    addCheck('JOIN_TEXT_LOSS', 'ERROR');
  }
  if (
    ignoredNonItemRows.some(
      (r) => !r.explained && r.reason !== 'UNATTACHED_VALUES' && r.reason !== 'JOIN_TEXT_LOSS'
    )
  ) {
    addCheck('UNEXPLAINED_EMPTY_ROW', 'ERROR');
  }

  if (parsed.duplicateCopiesDetected) {
    addCheck('DUPLICATE_COPIES_DEDUPLICATED', 'WARNING');
  }

  let totalMismatch = false;
  if (parsed.printedTableTotalPaise === null) {
    addCheck('TOTAL_NOT_FOUND', 'WARNING');
  } else if (
    lines.length > 0 &&
    Math.abs(sumOfLinesGrossPaise - parsed.printedTableTotalPaise) >
      Math.max(500, lines.length * 100)
  ) {
    totalMismatch = true;
    addCheck('TOTAL_MISMATCH', 'ERROR');
  }

  if (
    printedTotalQuantity !== null &&
    printedTotalQuantity > 0 &&
    Math.abs(sumOfLineQuantities - printedTotalQuantity) > 0.01
  ) {
    addCheck('QUANTITY_TOTAL_MISMATCH', 'ERROR');
  }

  if (parsed.groupSummary.length > 0) {
    const summarySum = parsed.groupSummary.reduce((a, g) => a + g.quantityUnits, 0);
    const linesQtySum = lines.reduce((a, l) => a + l.quantityUnits, 0);
    if (Math.abs(summarySum - linesQtySum) > 0.01) {
      addCheck('GROUP_SUMMARY_MISMATCH', 'WARNING');
    }
  }

  const failureRatio = lines.length > 0 ? linesWithIssuesOrMathFailure / lines.length : 1;
  if (lines.length === 0 || failureRatio > 0.3 || totalMismatch) {
    addCheck('WRONG_LAYOUT_SUSPECTED', 'ERROR');
  }

  // Track missing field names only (NEVER any values)
  const missingCounts: Record<string, number> = {
    supplierItemCode: 0,
    descriptionPrinted: 0,
    uom: 0,
    packetsPerUnit: 0,
    mrpPaise: 0,
    hsnCode: 0,
    quantityUnits: 0,
    ratePerUnitPaise: 0,
    baseValuePaise: 0,
    grossValuePaise: 0,
  };

  for (const line of lines) {
    if (!line.supplierItemCode) missingCounts.supplierItemCode += 1;
    if (!line.descriptionPrinted) missingCounts.descriptionPrinted += 1;
    if (!line.uom) missingCounts.uom += 1;
    if (!line.packetsPerUnit || line.packetsPerUnit <= 0) missingCounts.packetsPerUnit += 1;
    if (!line.mrpPaise || line.mrpPaise <= 0) missingCounts.mrpPaise += 1;
    if (!line.hsnCode) missingCounts.hsnCode += 1;
    if (!line.quantityUnits || line.quantityUnits <= 0) missingCounts.quantityUnits += 1;
    if (!line.ratePerUnitPaise || line.ratePerUnitPaise <= 0) missingCounts.ratePerUnitPaise += 1;
    if (!line.baseValuePaise || line.baseValuePaise <= 0) missingCounts.baseValuePaise += 1;
    if (!line.grossValuePaise || line.grossValuePaise <= 0) missingCounts.grossValuePaise += 1;
  }

  const missingFields = Object.entries(missingCounts)
    .filter(([, cnt]) => cnt > 0)
    .map(([field, missingLineCount]) => ({ field, missingLineCount }));

  const failingChecks = Array.from(checkMap.entries()).map(([code, meta]) => ({
    code,
    severity: meta.severity,
    count: meta.count,
  }));

  return {
    detectedLayout: friendlyLayout,
    needsColumnMapping: false,
    lineCount: lines.length,
    printedTableTotalPaise: parsed.printedTableTotalPaise,
    printedTotalQuantity,
    sumOfLineQuantities,
    sumOfLinesGrossPaise,
    sumOfLinesBasePaise,
    missingSerialNumbers,
    duplicateSerialNumbers,
    ignoredEmptyRowsCount: parsed.ignoredEmptyRowsCount ?? 0,
    ignoredNonItemRows,
    joinedRows: parsed.joinedRows || [],
    serialAssignments: parsed.serialAssignments || [],
    unjoinedRows: parsed.unjoinedRows || [],
    unattachedValueRows,
    columnXPositions: parsed.columnXPositions || [],
    headerDiagnostics: parsed.headerDiagnostics,
    failingChecks,
    missingFields,
    diagnosedLines,
  };
}

export function formatRedactedInspectionOutput(
  res: RedactedInvoiceInspectionResult,
  options: { diagnose?: boolean } = {}
): string {
  const fmtPaise = (paise: number | null) =>
    paise === null ? 'Total not found (null)' : `₹${(paise / 100).toFixed(2)}`;

  const serialSummaryParts: string[] = [];
  if (res.missingSerialNumbers.length > 0) {
    serialSummaryParts.push(`missing=[${res.missingSerialNumbers.join(', ')}]`);
  }
  if (res.duplicateSerialNumbers.length > 0) {
    serialSummaryParts.push(`duplicate=[${res.duplicateSerialNumbers.join(', ')}]`);
  }

  const outLines = [
    `Detected Layout:       ${res.detectedLayout}`,
    `Number of Lines:       ${res.lineCount}`,
    `Printed Table Total:   ${fmtPaise(res.printedTableTotalPaise)}`,
    `Sum of Lines (Gross):  ${fmtPaise(res.sumOfLinesGrossPaise)}`,
    `Sum of Lines (Base):   ${fmtPaise(res.sumOfLinesBasePaise)}`,
    `Ignored Empty Rows:    ${res.ignoredEmptyRowsCount}`,
    ...(serialSummaryParts.length > 0
      ? [`Serial Sequence:       ${serialSummaryParts.join(' ')}`]
      : []),
    `Failing Checks:        ${
      res.failingChecks.length === 0
        ? 'None'
        : res.failingChecks.map((c) => `${c.code} [${c.severity} x${c.count}]`).join(', ')
    }`,
    `Missing Fields:        ${
      res.missingFields.length === 0
        ? 'None'
        : res.missingFields.map((m) => `${m.field} (${m.missingLineCount} lines)`).join(', ')
    }`,
  ];

  if (options.diagnose) {
    outLines.push('');
    outLines.push('--- STRUCTURAL DIAGNOSIS (NO VALUES/DESCRIPTIONS/CODES/HEADERS) ---');
    outLines.push(
      `Quantity Total Check:  printedTotalQty=${res.printedTotalQuantity ?? 'none'}, sumOfLineQtys=${res.sumOfLineQuantities}, match=${
        res.printedTotalQuantity === null || res.printedTotalQuantity <= 0
          ? 'not-printed'
          : Math.abs(res.sumOfLineQuantities - res.printedTotalQuantity) <= 0.01
          ? 'yes'
          : 'MISMATCH'
      }`
    );
    if (res.headerDiagnostics) {
      const hd = res.headerDiagnostics;
      outLines.push(
        `Page Structure: pageCount=${hd.pageCount}, pages=[${hd.pages
          .map((p) => `p${p.pageNumber}: tokens=${p.tokenCount} rows=${p.rowCount}`)
          .join(', ')}]`
      );
      if (hd.candidateHeaderBand) {
        const hb = hd.candidateHeaderBand;
        outLines.push(
          `Candidate Header Band: page=${hb.pageNumber}, rows=${hb.rowIndexStart}..${hb.rowIndexEnd} (${hb.lineSpanCount} lines), structure=${hb.layoutStructure}`
        );
      } else {
        outLines.push('Candidate Header Band: not found');
      }
      if (hd.headerCells.length > 0) {
        outLines.push(`Header Cells (${hd.headerCells.length}):`);
        for (const hc of hd.headerCells) {
          outLines.push(
            `  - "${hc.normalizedText}" (x=${hc.xMin}..${hc.xMax}, center=${hc.xCenter}, lines=${hc.lineCount}, field=${hc.matchedFieldKey ?? 'unmatched'}, synonym=${hc.matchedSynonym ?? 'none'})`
          );
        }
      }
      outLines.push('Required Field Matches:');
      for (const rf of hd.requiredFieldMatches) {
        outLines.push(`  - ${rf.field}: ${rf.matchedSynonym ?? 'not found'}`);
      }
      outLines.push(
        `Missing Required Fields: ${
          hd.missingRequiredFields.length > 0 ? hd.missingRequiredFields.join(', ') : 'None'
        }`
      );
      outLines.push(
        `Unmatched Header Labels: ${
          hd.unmatchedHeaderLabels.length > 0
            ? hd.unmatchedHeaderLabels.map((l) => `"${l}"`).join(', ')
            : 'None'
        }`
      );
    }
    outLines.push('Detected Column X Positions:');
    if (res.columnXPositions.length === 0) {
      outLines.push('  None');
    } else {
      for (const col of res.columnXPositions) {
        const strictStr =
          col.strictXMin !== undefined && col.strictXMax !== undefined
            ? `, strictBand=[${col.strictXMin}..${col.strictXMax}]`
            : '';
        outLines.push(
          `  - ${col.key}: xMin=${col.xMin}, xCenter=${col.xCenter}, xMax=${col.xMax}${strictStr}`
        );
      }
    }

    if (res.joinedRows.length > 0) {
      const distinctJoinedItems = new Set(res.joinedRows.map((j) => j.serialNo)).size;
      outLines.push(
        `Joined Split Rows: ${res.joinedRows.length} continuation rows joined into ${distinctJoinedItems} items`
      );
      const valueSplitJoins = res.joinedRows.filter(
        (j) => j.kind === 'VALUES' || j.kind === 'MIXED'
      );
      for (const j of valueSplitJoins) {
        outLines.push(
          `  - ${j.summary} (rows=(p${j.primaryPageNumber}:${j.primaryRowIndex}, p${j.continuationPageNumber}:${j.continuationRowIndex}), packExtractedOnConcatenatedText=${j.packExtractedOnConcatenatedText})`
        );
      }
    }

    if (res.serialAssignments.length > 0) {
      const countsByPath = new Map<string, number>();
      const unusualRows: SerialAssignmentDiagnostic[] = [];
      for (const s of res.serialAssignments) {
        countsByPath.set(s.codePath, (countsByPath.get(s.codePath) || 0) + 1);
        const isNormalSource =
          (s.codePath === 'srNo_strict_band' && s.sourceSlotKey === 'srNo') ||
          (s.codePath === 'continuation_merged' && s.sourceSlotKey === 'none') ||
          (s.codePath === 'ignored_non_item' && s.sourceSlotKey === 'none');
        if (!isNormalSource) {
          unusualRows.push(s);
        }
      }
      const summaryParts = Array.from(countsByPath.entries()).map(
        ([pathKey, cnt]) => `${pathKey}: ${cnt}`
      );
      outLines.push(`Serial Assignment Sources: ${summaryParts.join(', ')}`);
      for (const s of unusualRows) {
        outLines.push(
          `  - page=${s.pageNumber} row=${s.rowIndex} serial=${s.assignedSerial} sourceSlot=${s.sourceSlotKey} codePath=${s.codePath}`
        );
      }
    }

    if (res.unjoinedRows.length > 0) {
      outLines.push(`Unjoined Rows (${res.unjoinedRows.length}):`);
      for (const u of res.unjoinedRows) {
        outLines.push(
          `  - page=${u.pageNumber} row=${u.rowIndex} serial=${u.serialNo} reason=${u.reason} shape="${u.maskedShape}"`
        );
      }
    }

    if (res.unattachedValueRows.length > 0) {
      outLines.push(`Unattached Value Rows (${res.unattachedValueRows.length}):`);
      for (const u of res.unattachedValueRows) {
        outLines.push(
          `  - page=${u.pageNumber} row=${u.rowIndex} serial=none emptySlots=[${u.emptyColumnSlots.join(', ')}] shape="${u.maskedShape}"`
        );
      }
    }

    const nonSubtotalIgnored = res.ignoredNonItemRows.filter((r) => r.reason !== 'SUBTOTAL_OR_CF');
    if (nonSubtotalIgnored.length > 0) {
      outLines.push('Ignored Non-Item Rows:');
      for (const ig of nonSubtotalIgnored) {
        outLines.push(
          `  - page=${ig.pageNumber} row=${ig.rowIndex} serial=${ig.serialNo ?? 'none'} reason=${ig.reason} explained=${ig.explained} shape="${ig.maskedShape}" emptySlots=[${ig.emptyColumnSlots.join(', ')}]`
        );
      }
    }

    outLines.push(`Line Issues & Missing Fields (${res.diagnosedLines.length}):`);
    for (const d of res.diagnosedLines) {
      outLines.push(
        `  - page=${d.pageNumber ?? 'none'} row=${d.rowIndex ?? 'none'} serial=${d.serialNumber} checks=[${d.failedChecks.join(', ')}] missingFields=[${d.missingFields.join(', ')}] emptySlots=[${d.emptyColumnSlots.join(', ')}] shape="${d.maskedShape}"`
      );
    }
  }

  return outLines.join('\n');
}
