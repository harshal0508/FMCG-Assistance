import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import ExcelJS from 'exceljs';
import {
  extractPdfPagesFromBuffer,
  NoTextLayerPdfError,
} from '@/lib/services/supplier-invoice/pdf-extractor';
import {
  detectAndParsePdfTablePages,
  generateCsvFallbackTemplate,
  parseCsvToGrid,
  parseGenericTabularGrid,
  parsePdfTablePages,
  parseXlsxBufferToGrid,
  TableNotFoundError,
} from '@/lib/services/supplier-invoice/table-parser';
import {
  buildDefaultDisplayName,
  extractEmbeddedDescriptionDetails,
  maskDescriptionShape,
  matchSupplierPrefixRule,
} from '@/lib/services/supplier-invoice/description-parser';
import { suggestExistingBrandSubgroup } from '@/lib/services/supplier-invoice/subgroup-utils';
import { formatUnambiguousDate } from '@/lib/format-date';
import {
  formatRedactedInspectionOutput,
  inspectInvoiceBufferRedacted,
} from '@/lib/services/supplier-invoice/invoice-check-cli';

async function drawTableRow(
  page: any,
  font: any,
  y: number,
  cells: { x: number; text: string }[],
  size = 8
) {
  for (const c of cells) {
    if (!c.text) continue;
    page.drawText(c.text, { x: c.x, y, size, font });
  }
}

describe('Part 2: Supplier Invoice Table-Only Parser (Unit & Synthetic PDF/XLSX/CSV Fixtures)', () => {
  it('parses multi-page Layout A PDF, ignores headers/footers/subtotals/C-F, handles wrapped & split-page rows, detects serial gaps, and deduplicates Org/Dup copies', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    // Column X coordinates for Layout A
    const colsA = {
      srNo: 24,
      packCode: 52,
      description: 105,
      hsn: 225,
      batch: 262,
      mrp: 300,
      uom: 332,
      packetsPerUnit: 364,
      qty: 400,
      rate: 432,
      baseValue: 472,
      disc1: 520,
      taxableValue: 556,
      sgstPct: 602,
      sgstAmt: 632,
      cgstPct: 670,
      cgstAmt: 700,
      grossValue: 745,
    };

    const headerCells = [
      { x: colsA.srNo, text: 'Sr No' },
      { x: colsA.packCode, text: 'Pack Code' },
      { x: colsA.description, text: 'Description' },
      { x: colsA.hsn, text: 'HSN' },
      { x: colsA.batch, text: 'Batch' },
      { x: colsA.mrp, text: 'MRP' },
      { x: colsA.uom, text: 'Unit' },
      { x: colsA.packetsPerUnit, text: 'Pkts/Unit' },
      { x: colsA.qty, text: 'Qty' },
      { x: colsA.rate, text: 'Rate' },
      { x: colsA.baseValue, text: 'Base Val' },
      { x: colsA.disc1, text: 'Disc' },
      { x: colsA.taxableValue, text: 'Taxable' },
      { x: colsA.sgstPct, text: 'SGST%' },
      { x: colsA.sgstAmt, text: 'SGST' },
      { x: colsA.cgstPct, text: 'CGST%' },
      { x: colsA.cgstAmt, text: 'CGST' },
      { x: colsA.grossValue, text: 'Gross' },
    ];

    // PAGE 1 (Copy 1 - ORIGINAL): Tall top header block that MUST be completely ignored
    const p1 = doc.addPage([820, 580]);
    p1.drawText('SYNTHETIC SUPPLIER: FICTIONAL SNACKS PVT LTD', { x: 30, y: 550, size: 11, font });
    p1.drawText('SECRET_GSTIN: 00SYNTH9999A1Z0 | IRN: irn_hash_ignore_me | E-Way Bill: 998877665544', {
      x: 30,
      y: 530,
      size: 9,
      font,
    });
    p1.drawText('Bill To: Synthetic Buyer Store | Driver: Suresh | Truck: MP00AA1111 | ORIGINAL COPY', {
      x: 30,
      y: 510,
      size: 9,
      font,
    });

    await drawTableRow(p1, font, 460, headerCells);
    // Serial 1 (wrapped description across 2 lines)
    await drawTableRow(p1, font, 435, [
      { x: colsA.srNo, text: '1' },
      { x: colsA.packCode, text: 'YD-101' },
      { x: colsA.description, text: 'YD Classic Masala Chips' },
      { x: colsA.hsn, text: '2106' },
      { x: colsA.batch, text: 'B101' },
      { x: colsA.mrp, text: '5.00' },
      { x: colsA.uom, text: 'CTN' },
      { x: colsA.packetsPerUnit, text: '84' },
      { x: colsA.qty, text: '10' },
      { x: colsA.rate, text: '350.00' },
      { x: colsA.baseValue, text: '3500.00' },
      { x: colsA.disc1, text: '100.00' },
      { x: colsA.taxableValue, text: '3400.00' },
      { x: colsA.sgstPct, text: '6' },
      { x: colsA.sgstAmt, text: '204.00' },
      { x: colsA.cgstPct, text: '6' },
      { x: colsA.cgstAmt, text: '204.00' },
      { x: colsA.grossValue, text: '3808.00' },
    ]);
    await drawTableRow(p1, font, 422, [{ x: colsA.description, text: 'Family Pouch 25g' }]);
    // Serial 2 starts on Page 1 and wraps remaining description onto Page 2 (split across page break!)
    await drawTableRow(p1, font, 395, [
      { x: colsA.srNo, text: '2' },
      { x: colsA.packCode, text: 'AVDH-202' },
      { x: colsA.description, text: 'AVDH Crispy Sev' },
      { x: colsA.hsn, text: '2106' },
      { x: colsA.batch, text: 'B202' },
      { x: colsA.mrp, text: '10.00' },
      { x: colsA.uom, text: 'CTN' },
      { x: colsA.packetsPerUnit, text: '60' },
      { x: colsA.qty, text: '5' },
      { x: colsA.rate, text: '480.00' },
      { x: colsA.baseValue, text: '2400.00' },
      { x: colsA.disc1, text: '0.00' },
      { x: colsA.taxableValue, text: '2400.00' },
      { x: colsA.sgstPct, text: '6' },
      { x: colsA.sgstAmt, text: '144.00' },
      { x: colsA.cgstPct, text: '6' },
      { x: colsA.cgstAmt, text: '144.00' },
      { x: colsA.grossValue, text: '2688.00' },
    ]);
    // Per-page Carried Forward & Footer (MUST be skipped)
    await drawTableRow(p1, font, 360, [
      { x: colsA.description, text: 'Sub-Total Carried Forward C/F' },
      { x: colsA.grossValue, text: '6496.00' },
    ]);
    p1.drawText('Page 1 of 3 | Terms & Conditions Apply', { x: 30, y: 40, size: 8, font });

    // PAGE 2 (Copy 1 continued): repeated column header, split row continuation, and serial gap (jumps from 2 to 4!)
    const p2 = doc.addPage([820, 580]);
    p2.drawText('SECRET_PAN: SYNTH1234F | Continuation Header', { x: 30, y: 550, size: 9, font });
    await drawTableRow(p2, font, 490, headerCells);
    // Split continuation of serial 2 right after repeated header before serial 4 starts
    await drawTableRow(p2, font, 465, [{ x: colsA.description, text: 'Special Masala 45g' }]);
    // Brought forward row ignored
    await drawTableRow(p2, font, 445, [
      { x: colsA.description, text: 'Brought Forward B/F' },
      { x: colsA.grossValue, text: '6496.00' },
    ]);
    // Serial 4 (Serial 3 intentionally missing -> missingSerialNumbers must contain 3!)
    await drawTableRow(p2, font, 420, [
      { x: colsA.srNo, text: '4' },
      { x: colsA.packCode, text: 'YD-303' },
      { x: colsA.description, text: 'YD Tangy Tomato Rings 20g' },
      { x: colsA.hsn, text: '1905' },
      { x: colsA.batch, text: 'B303' },
      { x: colsA.mrp, text: '5.00' },
      { x: colsA.uom, text: 'CTN' },
      { x: colsA.packetsPerUnit, text: '100' },
      { x: colsA.qty, text: '2' },
      { x: colsA.rate, text: '400.00' },
      { x: colsA.baseValue, text: '800.00' },
      { x: colsA.disc1, text: '0.00' },
      { x: colsA.taxableValue, text: '800.00' },
      { x: colsA.sgstPct, text: '6' },
      { x: colsA.sgstAmt, text: '48.00' },
      { x: colsA.cgstPct, text: '6' },
      { x: colsA.cgstAmt, text: '48.00' },
      { x: colsA.grossValue, text: '896.00' },
    ]);
    // Total row ending Copy 1 (3808 + 2688 + 896 = 7392)
    await drawTableRow(p2, font, 385, [
      { x: colsA.description, text: 'Grand Total' },
      { x: colsA.grossValue, text: '7392.00' },
    ]);
    p2.drawText('Authorised Signatory | Page 2 of 3', { x: 30, y: 40, size: 8, font });

    // PAGE 3: DUPLICATE COPY of the same invoice (Org/Dup/Trip test -> must NOT double quantities!)
    const p3 = doc.addPage([820, 580]);
    p3.drawText('DUPLICATE COPY FOR TRANSPORTER | E-Way Bill: 998877665544', { x: 30, y: 540, size: 9, font });
    await drawTableRow(p3, font, 490, headerCells);
    await drawTableRow(p3, font, 465, [
      { x: colsA.srNo, text: '1' },
      { x: colsA.packCode, text: 'YD-101' },
      { x: colsA.description, text: 'YD Classic Masala Chips Family Pouch 25g' },
      { x: colsA.hsn, text: '2106' },
      { x: colsA.batch, text: 'B101' },
      { x: colsA.mrp, text: '5.00' },
      { x: colsA.uom, text: 'CTN' },
      { x: colsA.packetsPerUnit, text: '84' },
      { x: colsA.qty, text: '10' },
      { x: colsA.rate, text: '350.00' },
      { x: colsA.baseValue, text: '3500.00' },
      { x: colsA.disc1, text: '100.00' },
      { x: colsA.taxableValue, text: '3400.00' },
      { x: colsA.sgstPct, text: '6' },
      { x: colsA.sgstAmt, text: '204.00' },
      { x: colsA.cgstPct, text: '6' },
      { x: colsA.cgstAmt, text: '204.00' },
      { x: colsA.grossValue, text: '3808.00' },
    ]);
    await drawTableRow(p3, font, 435, [
      { x: colsA.srNo, text: '2' },
      { x: colsA.packCode, text: 'AVDH-202' },
      { x: colsA.description, text: 'AVDH Crispy Sev Special Masala 45g' },
      { x: colsA.hsn, text: '2106' },
      { x: colsA.batch, text: 'B202' },
      { x: colsA.mrp, text: '10.00' },
      { x: colsA.uom, text: 'CTN' },
      { x: colsA.packetsPerUnit, text: '60' },
      { x: colsA.qty, text: '5' },
      { x: colsA.rate, text: '480.00' },
      { x: colsA.baseValue, text: '2400.00' },
      { x: colsA.disc1, text: '0.00' },
      { x: colsA.taxableValue, text: '2400.00' },
      { x: colsA.sgstPct, text: '6' },
      { x: colsA.sgstAmt, text: '144.00' },
      { x: colsA.cgstPct, text: '6' },
      { x: colsA.cgstAmt, text: '144.00' },
      { x: colsA.grossValue, text: '2688.00' },
    ]);
    await drawTableRow(p3, font, 405, [
      { x: colsA.srNo, text: '4' },
      { x: colsA.packCode, text: 'YD-303' },
      { x: colsA.description, text: 'YD Tangy Tomato Rings 20g' },
      { x: colsA.hsn, text: '1905' },
      { x: colsA.batch, text: 'B303' },
      { x: colsA.mrp, text: '5.00' },
      { x: colsA.uom, text: 'CTN' },
      { x: colsA.packetsPerUnit, text: '100' },
      { x: colsA.qty, text: '2' },
      { x: colsA.rate, text: '400.00' },
      { x: colsA.baseValue, text: '800.00' },
      { x: colsA.disc1, text: '0.00' },
      { x: colsA.taxableValue, text: '800.00' },
      { x: colsA.sgstPct, text: '6' },
      { x: colsA.sgstAmt, text: '48.00' },
      { x: colsA.cgstPct, text: '6' },
      { x: colsA.cgstAmt, text: '48.00' },
      { x: colsA.grossValue, text: '896.00' },
    ]);
    await drawTableRow(p3, font, 375, [
      { x: colsA.description, text: 'Grand Total' },
      { x: colsA.grossValue, text: '7392.00' },
    ]);

    const pdfBytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(pdfBytes));
    const parsed = parsePdfTablePages(pages, 'LAYOUT_A_EXPLICIT', { knownPrefixes: ['YD', 'AVDH'] });

    // Strict verification: duplicate copy deduplicated -> 3 lines imported once, not 6!
    expect(parsed.duplicateCopiesDetected).toBe(true);
    expect(parsed.copiesCount).toBe(2);
    expect(parsed.lines.length).toBe(3);

    // Wrapped description & cross-page continuation preserved accurately
    expect(parsed.lines[0].descriptionPrinted).toBe('YD Classic Masala Chips Family Pouch 25g');
    expect(parsed.lines[0].detectedPrefix).toBe('YD');
    expect(parsed.lines[0].quantityUnits).toBe(10);
    expect(parsed.lines[1].descriptionPrinted).toBe('AVDH Crispy Sev Special Masala 45g');
    expect(parsed.lines[1].detectedPrefix).toBe('AVDH');

    // Serial gap (3 missing between 2 and 4) flagged
    expect(parsed.missingSerialNumbers).toEqual([3]);

    // Total matches single copy (7392.00 INR = 739200 paise)
    expect(parsed.printedTableTotalPaise).toBe(739200);

    // Table-only parsing guarantee: zero header/footer/GSTIN/IRN/driver strings leaked anywhere in result
    const dump = JSON.stringify(parsed);
    expect(dump).not.toContain('FICTIONAL SNACKS');
    expect(dump).not.toContain('00SYNTH9999A1Z0');
    expect(dump).not.toContain('irn_hash_ignore_me');
    expect(dump).not.toContain('998877665544');
    expect(dump).not.toContain('Suresh');
    expect(dump).not.toContain('Authorised Signatory');
  });

  it('parses Layout B (Embedded Description + Item-Group Summary) and flags ambiguous descriptions safely', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const colsB = {
      srNo: 24,
      description: 55,
      hsn: 265,
      qty: 315,
      uom: 350,
      rate: 390,
      taxText: 445,
      netValue: 495,
      cgstAmt: 548,
      sgstAmt: 595,
      igstAmt: 642,
      grossValue: 690,
    };

    const page = doc.addPage([780, 560]);
    page.drawText('SAMPLE BISCUIT COMPANY | GSTIN: 00IGNORE1111B1Z2', { x: 30, y: 530, size: 10, font });

    await drawTableRow(page, font, 480, [
      { x: colsB.srNo, text: 'Sr No' },
      { x: colsB.description, text: 'Description' },
      { x: colsB.hsn, text: 'HSN' },
      { x: colsB.qty, text: 'Qty' },
      { x: colsB.uom, text: 'UOM' },
      { x: colsB.rate, text: 'Unit Price' },
      { x: colsB.taxText, text: 'Tax' },
      { x: colsB.netValue, text: 'Net Value' },
      { x: colsB.cgstAmt, text: 'CGST' },
      { x: colsB.sgstAmt, text: 'SGST' },
      { x: colsB.igstAmt, text: 'IGST' },
      { x: colsB.grossValue, text: 'Total' },
    ]);

    await drawTableRow(page, font, 455, [
      { x: colsB.srNo, text: '1' },
      { x: colsB.description, text: 'CREAM-Z Elaichi Biscuit 22 Gm 240 Pkt Rs 5' },
      { x: colsB.hsn, text: '1905' },
      { x: colsB.qty, text: '8' },
      { x: colsB.uom, text: 'Case' },
      { x: colsB.rate, text: '1000.00' },
      { x: colsB.taxText, text: '2.5 + 2.5' },
      { x: colsB.netValue, text: '8000.00' },
      { x: colsB.cgstAmt, text: '200.00' },
      { x: colsB.sgstAmt, text: '200.00' },
      { x: colsB.igstAmt, text: '0.00' },
      { x: colsB.grossValue, text: '8400.00' },
    ]);

    await drawTableRow(page, font, 430, [
      { x: colsB.srNo, text: '2' },
      { x: colsB.description, text: 'CREAM-Z Unclear Assorted Gift Pack' },
      { x: colsB.hsn, text: '1905' },
      { x: colsB.qty, text: '2' },
      { x: colsB.uom, text: 'Case' },
      { x: colsB.rate, text: '500.00' },
      { x: colsB.taxText, text: '2.5 + 2.5' },
      { x: colsB.netValue, text: '1000.00' },
      { x: colsB.cgstAmt, text: '25.00' },
      { x: colsB.sgstAmt, text: '25.00' },
      { x: colsB.igstAmt, text: '0.00' },
      { x: colsB.grossValue, text: '1050.00' },
    ]);

    await drawTableRow(page, font, 405, [
      { x: colsB.description, text: 'Total' },
      { x: colsB.grossValue, text: '9450.00' },
    ]);

    // Item-Group Summary table after Total
    page.drawText('Item Group Summary', { x: 55, y: 365, size: 9, font });
    page.drawText('Group', { x: 55, y: 345, size: 8, font });
    page.drawText('Qty', { x: 240, y: 345, size: 8, font });
    page.drawText('Biscuits', { x: 55, y: 328, size: 8, font });
    page.drawText('10', { x: 240, y: 328, size: 8, font });

    const pdfBytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(pdfBytes));
    const parsed = parsePdfTablePages(pages, 'LAYOUT_B_EMBEDDED', { knownPrefixes: ['CREAM-Z'] });

    expect(parsed.lines.length).toBe(2);
    // Line 1 embedded extraction
    expect(parsed.lines[0].packSize).toBe('22 Gm');
    expect(parsed.lines[0].packetsPerUnit).toBe(240);
    expect(parsed.lines[0].mrpPaise).toBe(500);
    expect(parsed.lines[0].cgstPercent).toBe(2.5);
    expect(parsed.lines[0].sgstPercent).toBe(2.5);
    expect(parsed.lines[0].flags).toEqual([]);

    // Line 2 ambiguous/missing metadata is flagged, NEVER guessed
    expect(parsed.lines[1].packetsPerUnit).toBeNull();
    expect(parsed.lines[1].flags).toContain('MISSING_PACKETS_PER_UNIT');
    expect(parsed.lines[1].flags).toContain('MISSING_MRP');

    // Item-group summary captured cleanly
    expect(parsed.groupSummary).toEqual([{ groupName: 'Biscuits', quantityUnits: 10 }]);
    expect(parsed.printedTableTotalPaise).toBe(945000);

    // Direct ambiguity check on description parser
    const ambig = extractEmbeddedDescriptionDetails('Sample 10g 20g 100 Pkt 200 Pkt Rs 5 Rs 10');
    expect(ambig.flags).toContain('AMBIGUOUS_PACK_SIZE');
    expect(ambig.flags).toContain('AMBIGUOUS_PACKETS_PER_UNIT');
    expect(ambig.flags).toContain('AMBIGUOUS_MRP');
  });

  it('refuses PDFs with no text layer (scanned/image PDF) and non-matching layouts cleanly', async () => {
    const emptyDoc = await PDFDocument.create();
    emptyDoc.addPage([400, 400]); // blank / raster-only page with 0 text items
    const blankBytes = await emptyDoc.save();
    await expect(extractPdfPagesFromBuffer(Buffer.from(blankBytes))).rejects.toThrow(
      NoTextLayerPdfError
    );

    // PDF with text but wrong table structure -> TableNotFoundError
    const wrongDoc = await PDFDocument.create();
    const font = await wrongDoc.embedFont(StandardFonts.Helvetica);
    const wp = wrongDoc.addPage([400, 400]);
    wp.drawText('Just a random letter without any invoice table columns', { x: 30, y: 350, size: 10, font });
    const wrongBytes = await wrongDoc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(wrongBytes));
    expect(() => parsePdfTablePages(pages, 'LAYOUT_A_EXPLICIT')).toThrow(TableNotFoundError);
  });

  it('parses Generic CSV & Excel (.xlsx) templates and returns column-mapping preview when unmapped headers appear', async () => {
    const csvWithCustomCol = [
      'Supplier Report Header Ignored',
      'Sr,Item Code,Item Description,Mystery Metric,Qty,Rate,Pkts,MRP,Total',
      '1,YD-9,YD Crunchy Mint 25g,X1,4,500,80,5,2000',
      'Total,,,,,,,,2000',
    ].join('\n');

    const csvUnmappedGrid = parseCsvToGrid(csvWithCustomCol);
    const unmapped = parseGenericTabularGrid(csvUnmappedGrid, null);
    expect(unmapped.needsColumnMapping).toBe(true);
    expect(unmapped.availableHeaders).toContain('Mystery Metric');

    const csv = [
      'Supplier Report Header Ignored',
      'Sr,Item Code,Item Description,Qty,Rate,Pkts,MRP,Total',
      '1,YD-9,YD Crunchy Mint 25g,4,500,80,5,2000',
      '2,AVDH-8,AVDH Salted Sev 50g,3,600,60,10,1800',
      'Total,,,,,,,3800',
    ].join('\n');

    const csvGrid = parseCsvToGrid(csv);

    const mapped = parseGenericTabularGrid(
      csvGrid,
      {
        serialNo: 'Sr',
        supplierItemCode: 'Item Code',
        description: 'Item Description',
        quantity: 'Qty',
        rate: 'Rate',
        packetsPerUnit: 'Pkts',
        mrp: 'MRP',
        grossValue: 'Total',
      },
      { knownPrefixes: ['YD', 'AVDH'] }
    );
    expect(mapped.needsColumnMapping).toBe(false);
    expect(mapped.lines.length).toBe(2);
    expect(mapped.lines[0].packetsPerUnit).toBe(80);
    expect(mapped.printedTableTotalPaise).toBe(380000);

    // Also test real ExcelJS .xlsx buffer parsing
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Invoice');
    ws.addRow(['Item Description', 'Qty', 'Rate', 'Total']);
    ws.addRow(['YD Puff Corn 20g', 6, 300, 1800]);
    ws.addRow(['Total', '', '', 1800]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const xlsxGrid = await parseXlsxBufferToGrid(xlsxBuf);
    const parsedXlsx = parseGenericTabularGrid(
      xlsxGrid,
      {
        description: 'Item Description',
        quantity: 'Qty',
        rate: 'Rate',
        grossValue: 'Total',
      },
      { knownPrefixes: ['YD'] }
    );
    expect(parsedXlsx.lines.length).toBe(1);
    expect(parsedXlsx.lines[0].grossValuePaise).toBe(180000);
  });

  it('parses 20-column Britannia-style PDF with 3-line wrapped headers (No. of PKT / Unit, GST Disc, Base Value, Discnt Rs, Taxable TO) using altered synthetic values', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([1020, 520]);

    // 3-line wrapped header band mimicking 20-column distributor table layout
    await drawTableRow(p, font, 460, [
      { x: 18, text: 'Sr.' },
      { x: 42, text: 'Pack Code' },
      { x: 155, text: 'Var / Pack Desc.' },
      { x: 292, text: 'HSN Code' },
      { x: 348, text: 'Batch No.' },
      { x: 412, text: 'MRP /' },
      { x: 452, text: 'GST' },
      { x: 488, text: 'Unit' },
      { x: 522, text: 'No. of' },
      { x: 560, text: 'Qty in' },
      { x: 598, text: 'Rate /' },
      { x: 642, text: 'Base' },
      { x: 688, text: 'Discnt' },
      { x: 726, text: 'Discount' },
      { x: 768, text: 'Taxable TO' },
      { x: 822, text: 'SGST' },
      { x: 858, text: 'SGST' },
      { x: 898, text: 'CGST' },
      { x: 932, text: 'CGST' },
      { x: 968, text: 'Gross Value' },
    ], 7);
    await drawTableRow(p, font, 450, [
      { x: 18, text: 'No.' },
      { x: 45, text: '/ (CAT)' },
      { x: 412, text: 'Pack' },
      { x: 452, text: 'Disc' },
      { x: 522, text: 'PKT /' },
      { x: 560, text: 'Units' },
      { x: 598, text: 'Unit' },
      { x: 642, text: 'Value' },
      { x: 692, text: 'Rs' },
      { x: 826, text: '%' },
      { x: 856, text: 'Amount' },
      { x: 902, text: '%' },
      { x: 930, text: 'Amount' },
    ], 7);
    await drawTableRow(p, font, 440, [{ x: 524, text: 'Unit' }], 7);

    // Row 1: purely synthetic item code, batch, rate & total (A9)
    await drawTableRow(p, font, 415, [
      { x: 22, text: '1' },
      { x: 42, text: 'SYNT101(' },
      { x: 102, text: 'GD' },
      { x: 118, text: 'SAMPLE BISCUIT CRISP 55G' },
      { x: 294, text: '19053100' },
      { x: 348, text: 'LOT01SYN' },
      { x: 414, text: '10.00' },
      { x: 454, text: '0.00' },
      { x: 488, text: 'CBB' },
      { x: 528, text: '84' },
      { x: 566, text: '20' },
      { x: 598, text: '420.00' },
      { x: 638, text: '8,400.00' },
      { x: 690, text: '0.00' },
      { x: 734, text: '0.00' },
      { x: 774, text: '8,400.00' },
      { x: 822, text: '2.50' },
      { x: 858, text: '210.00' },
      { x: 898, text: '2.50' },
      { x: 934, text: '210.00' },
      { x: 970, text: '8,820.00' },
    ], 7);
    await drawTableRow(p, font, 405, [{ x: 42, text: 'A)' }], 7);

    // Total row placed under Batch No. column
    await drawTableRow(p, font, 380, [
      { x: 356, text: 'Total' },
      { x: 566, text: '20' },
      { x: 638, text: '8,400.00' },
      { x: 734, text: '0.00' },
      { x: 774, text: '8,400.00' },
      { x: 858, text: '210.00' },
      { x: 934, text: '210.00' },
      { x: 970, text: '8,820.00' },
    ], 7);

    const bytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(bytes));
    const parsed = detectAndParsePdfTablePages(pages, { knownPrefixes: ['GD'] });

    expect(parsed.detectedLayoutKey).toBe('LAYOUT_A_EXPLICIT');
    expect(parsed.lines.length).toBe(1);
    const l = parsed.lines[0];
    expect(l.supplierItemCode).toBe('SYNT101( A)');
    expect(l.descriptionPrinted).toBe('GD SAMPLE BISCUIT CRISP 55G');
    expect(l.detectedPrefix).toBe('GD');
    expect(l.hsnCode).toBe('19053100');
    expect(l.batchNumber).toBe('LOT01SYN');
    expect(l.mrpPaise).toBe(1000);
    expect(l.uom).toBe('CBB');
    expect(l.packetsPerUnit).toBe(84);
    expect(l.quantityUnits).toBe(20);
    expect(l.ratePerUnitPaise).toBe(42000);
    expect(l.baseValuePaise).toBe(840000);
    expect(l.taxableValuePaise).toBe(840000);
    expect(l.sgstPercent).toBe(2.5);
    expect(l.sgstPaise).toBe(21000);
    expect(l.cgstPercent).toBe(2.5);
    expect(l.cgstPaise).toBe(21000);
    expect(l.grossValuePaise).toBe(882000);
    expect(l.flags).toEqual([]);
    expect(parsed.printedTableTotalPaise).toBe(882000);
  });

  it('parses vertically-centered mixed-height headers and produces strictly 6 lines for a 6-line Britannia-style PDF (never 7)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([1020, 620]);

    // Different header wrapping / vertical alignment
    await drawTableRow(p, font, 562, [
      { x: 18, text: 'Sr.' },
      { x: 42, text: 'Pack Code' },
      { x: 412, text: 'MRP /' },
      { x: 452, text: 'GST' },
      { x: 522, text: 'No. of' },
      { x: 560, text: 'Qty in' },
      { x: 598, text: 'Rate /' },
      { x: 642, text: 'Base' },
      { x: 688, text: 'Discnt' },
      { x: 822, text: 'SGST' },
      { x: 858, text: 'SGST' },
      { x: 898, text: 'CGST' },
      { x: 932, text: 'CGST' },
    ], 7);
    await drawTableRow(p, font, 552, [
      { x: 18, text: 'No.' },
      { x: 45, text: '/ (CAT)' },
      { x: 155, text: 'Var / Pack Desc.' },
      { x: 292, text: 'HSN Code' },
      { x: 348, text: 'Batch No.' },
      { x: 412, text: 'Pack' },
      { x: 452, text: 'Disc' },
      { x: 488, text: 'Unit' },
      { x: 522, text: 'PKT /' },
      { x: 560, text: 'Units' },
      { x: 598, text: 'Unit' },
      { x: 642, text: 'Value' },
      { x: 692, text: 'Rs' },
      { x: 726, text: 'Discount' },
      { x: 768, text: 'Taxable TO' },
      { x: 826, text: '%' },
      { x: 856, text: 'Amount' },
      { x: 902, text: '%' },
      { x: 930, text: 'Amount' },
      { x: 968, text: 'Gross Value' },
    ], 7);
    await drawTableRow(p, font, 542, [{ x: 524, text: 'Unit' }], 7);

    // 6 synthetic lines
    for (let i = 1; i <= 6; i++) {
      const y = 520 - (i - 1) * 26;
      await drawTableRow(p, font, y, [
        { x: 22, text: String(i) },
        { x: 42, text: `SYNT20${i}` },
        { x: 102, text: `GD SYNTHETIC COOKIE ${i}` },
        { x: 294, text: '19053100' },
        { x: 348, text: `LOT0${i}` },
        { x: 414, text: '10.00' },
        { x: 454, text: '0.00' },
        { x: 488, text: 'CBB' },
        { x: 528, text: '60' },
        { x: 566, text: '5' },
        { x: 598, text: '300.00' },
        { x: 638, text: '1,500.00' },
        { x: 690, text: '0.00' },
        { x: 734, text: '0.00' },
        { x: 774, text: '1,500.00' },
        { x: 822, text: '2.50' },
        { x: 858, text: '37.50' },
        { x: 898, text: '2.50' },
        { x: 934, text: '37.50' },
        { x: 970, text: '1,575.00' },
      ], 7);
    }

    // Total row centered across HSN/Batch without serial -> MUST NOT become a 7th line!
    await drawTableRow(p, font, 345, [
      { x: 348, text: 'Total' },
      { x: 566, text: '30' },
      { x: 638, text: '9,000.00' },
      { x: 970, text: '9,450.00' },
    ], 7);

    const bytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(bytes));
    const parsed = detectAndParsePdfTablePages(pages, { knownPrefixes: ['GD'] });

    expect(parsed.lines.length).toBe(6);
    expect(parsed.unclassifiedRowsCount).toBe(0);
    expect(parsed.printedTableTotalPaise).toBe(945000);
  });

  it('auto-detects Yellow Diamond style PDF and parses "22 Gm 240 Pkt Rs 5 TR" with 2 cartons = 480 base units, cost ~3.63, MRP 5 (Part A3)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([840, 560]);

    await drawTableRow(p, font, 490, [
      { x: 18, text: 'SR.' },
      { x: 120, text: 'Description' },
      { x: 255, text: 'HSN' },
      { x: 312, text: 'Qty' },
      { x: 350, text: 'UOM' },
      { x: 396, text: 'Unit' },
      { x: 446, text: 'Tax %' },
      { x: 498, text: 'Net Value' },
      { x: 562, text: 'CGST' },
      { x: 615, text: 'SGST' },
      { x: 668, text: 'IGST' },
      { x: 722, text: 'Total' },
    ], 8);
    await drawTableRow(p, font, 480, [
      { x: 18, text: 'No' },
      { x: 255, text: '/SAC' },
      { x: 396, text: 'Price' },
    ], 8);

    // Part A3 exact synthetic test pattern: 2 cartons at 870.90 of "22 Gm 240 Pkt Rs 5 TR"
    await drawTableRow(p, font, 455, [
      { x: 20, text: '1' },
      { x: 46, text: 'YD Synthetic Rings 22 Gm 240 Pkt Rs' },
      { x: 254, text: '19053100' },
      { x: 318, text: '2' },
      { x: 348, text: 'Carton' },
      { x: 396, text: '870.90' },
      { x: 446, text: '2.5 +' },
      { x: 502, text: '1741.80' },
      { x: 562, text: '43.55' },
      { x: 615, text: '43.55' },
      { x: 668, text: '0.00' },
      { x: 720, text: '1828.90' },
    ], 8);
    await drawTableRow(p, font, 444, [
      { x: 46, text: '5 TR' },
      { x: 448, text: '2.5' },
    ], 8);

    // Row 2: Changed pack description format without "Pkt / Rs" -> safely flagged
    await drawTableRow(p, font, 420, [
      { x: 20, text: '2' },
      { x: 46, text: 'SNK Synthetic Special Jar Bulk Pack' },
      { x: 254, text: '21069099' },
      { x: 318, text: '1' },
      { x: 348, text: 'Carton' },
      { x: 396, text: '1000.00' },
      { x: 446, text: '2.5 +' },
      { x: 502, text: '1000.00' },
      { x: 562, text: '25.00' },
      { x: 615, text: '25.00' },
      { x: 668, text: '0.00' },
      { x: 720, text: '1050.00' },
    ], 8);
    await drawTableRow(p, font, 409, [{ x: 448, text: '2.5' }], 8);

    // Intentionally omit Total row to verify printedTableTotalPaise === null (Part A5)
    const bytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(bytes));
    const parsed = detectAndParsePdfTablePages(pages, { knownPrefixes: ['YD', 'SNK'] });

    expect(parsed.detectedLayoutKey).toBe('LAYOUT_B_EMBEDDED');
    expect(parsed.printedTableTotalPaise).toBeNull();
    expect(parsed.lines.length).toBe(2);

    const line1 = parsed.lines[0];
    expect(line1.packetsPerUnit).toBe(240);
    expect(line1.mrpPaise).toBe(500);
    expect(line1.quantityUnits).toBe(2);
    expect(line1.quantityUnits * (line1.packetsPerUnit || 1)).toBe(480);
    expect(Math.round(line1.ratePerUnitPaise / (line1.packetsPerUnit || 1))).toBe(363); // ₹3.63!
    expect(line1.flags).toEqual([]);

    const line2 = parsed.lines[1];
    expect(line2.packetsPerUnit).toBeNull();
    expect(line2.flags).toContain('MISSING_PACKETS_PER_UNIT');
    expect(line2.flags).toContain('MISSING_MRP');
  });

  it('handles reordered columns, removed Batch column, inserted Scheme Discount, and refuses unrecognized columns with Column Mapping screen (Part C & D)', async () => {
    // 1. Reordered columns + Removed Batch + Inserted Scheme Discount -> parses cleanly with exact values
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([900, 480]);

    await drawTableRow(p, font, 430, [
      { x: 20, text: 'Sr No' },
      { x: 60, text: 'Item Description' }, // Renamed header synonym
      { x: 220, text: 'Rate' },           // Reordered before Qty!
      { x: 280, text: 'Scheme Discount' }, // Inserted column
      { x: 380, text: 'Billed Qty' },     // Renamed Qty synonym
      { x: 460, text: 'Unit' },
      { x: 510, text: 'Pkts/Unit' },
      { x: 580, text: 'MRP' },
      { x: 640, text: 'Gross Value' },
    ], 8);
    // Batch column completely removed!
    await drawTableRow(p, font, 405, [
      { x: 20, text: '1' },
      { x: 60, text: 'GD SYNTHETIC WAFERS 50G' },
      { x: 220, text: '500.00' },
      { x: 280, text: '50.00' },
      { x: 380, text: '4' },
      { x: 460, text: 'CBB' },
      { x: 510, text: '100' },
      { x: 580, text: '10.00' },
      { x: 640, text: '1950.00' },
    ], 8);
    await drawTableRow(p, font, 375, [
      { x: 60, text: 'Total' },
      { x: 640, text: '1950.00' },
    ], 8);

    const bytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(bytes));
    const parsed = detectAndParsePdfTablePages(pages, { knownPrefixes: ['GD'] });

    expect(parsed.needsColumnMapping).toBe(false);
    expect(parsed.lines.length).toBe(1);
    expect(parsed.lines[0].batchNumber).toBeNull();
    expect(parsed.lines[0].quantityUnits).toBe(4);
    expect(parsed.lines[0].ratePerUnitPaise).toBe(50000);
    expect(parsed.lines[0].discountPaise).toBe(5000);
    expect(parsed.lines[0].packetsPerUnit).toBe(100);
    expect(parsed.lines[0].grossValuePaise).toBe(195000);

    // 2. Inserted unknown header ("Mystery Col") -> MUST refuse and open column mapping screen!
    const docBad = await PDFDocument.create();
    const fontBad = await docBad.embedFont(StandardFonts.Helvetica);
    const pBad = docBad.addPage([760, 420]);
    // Header-block text above table that must NEVER leak into mapping rows
    await drawTableRow(pBad, fontBad, 405, [{ x: 20, text: 'CONFIDENTIAL HEADER PARTY GSTIN: 23ZZZZZ9999Z1Z5' }], 8);
    await drawTableRow(pBad, fontBad, 380, [
      { x: 20, text: 'Sr No' },
      { x: 70, text: 'Description' },
      { x: 240, text: 'Mystery Qty Col' },
      { x: 330, text: 'Mystery Cost Col' },
      { x: 450, text: 'Gross Value' },
    ], 8);
    await drawTableRow(pBad, fontBad, 355, [
      { x: 20, text: '1' },
      { x: 70, text: 'SMPL BISCUIT' },
      { x: 240, text: '2' },
      { x: 330, text: '100.00' },
      { x: 450, text: '200.00' },
    ], 8);

    const bytesBad = await docBad.save();
    const pagesBad = await extractPdfPagesFromBuffer(Buffer.from(bytesBad));
    const resBad = detectAndParsePdfTablePages(pagesBad);
    expect(resBad.needsColumnMapping).toBe(true);
    expect(resBad.rawHeaders).toContain('Mystery Qty Col');
    expect(resBad.rawHeaders).toContain('Mystery Cost Col');
    expect(resBad.rawTableRows?.length).toBe(1);
    expect(JSON.stringify(resBad.rawTableRows)).not.toContain('CONFIDENTIAL HEADER PARTY');
    expect(JSON.stringify(resBad.rawTableRows)).not.toContain('23ZZZZZ9999Z1Z5');

    // 3. CSV fallback template generator sanity (C7)
    const csvTpl = generateCsvFallbackTemplate();
    expect(csvTpl).toContain('Description,Quantity,Unit,Packets per unit,MRP,Rate');
  });

  it('enforces whole-word, case-insensitive, whitespace-normalized, longest-prefix-wins matching (Part B2/D)', () => {
    const rules = [
      {
        id: 'r1',
        prefix: 'GD',
        normalizedPrefix: 'gd',
        subgroupId: 'sg_gd',
        subgroupName: 'Good Day',
        brandOverrideId: null,
        needsReview: false,
      },
      {
        id: 'r2',
        prefix: 'GD CASHEW',
        normalizedPrefix: 'gd cashew',
        subgroupId: 'sg_gdc',
        subgroupName: 'Good Day Cashew',
        brandOverrideId: null,
        needsReview: false,
      },
      {
        id: 'r3',
        prefix: 'MARIE GOLD',
        normalizedPrefix: 'marie gold',
        subgroupId: 'sg_mg',
        subgroupName: 'Marie Gold',
        brandOverrideId: null,
        needsReview: false,
      },
    ];

    // Case & spacing variants match cleanly
    expect(matchSupplierPrefixRule('  gd   butter cookies ', rules).matchedRule?.id).toBe('r1');
    expect(matchSupplierPrefixRule('marie   gold crisp 75g', rules).matchedRule?.id).toBe('r3');

    // Longest prefix wins ("GD CASHEW" beats "GD")
    expect(matchSupplierPrefixRule('GD Cashew Special', rules).matchedRule?.id).toBe('r2');

    // Whole-word boundary ("GD" does NOT match "GDX")
    const gdx = matchSupplierPrefixRule('GDX Extra Crunch 50g', rules);
    expect(gdx.matchedRule).toBeNull();
    expect(gdx.detectedPrefix).toBe('GDX');
  });

  it('parses 4-page synthetic PDF with headers only on page 1, subtotal/carried-forward ignored, wrapped 2-line item merged, and Total row only on page 4 (Follow-up 5)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const drawHeaders = (page: any, y: number) =>
      drawTableRow(
        page,
        font,
        y,
        [
          { x: 20, text: 'Sr. No.' },
          { x: 55, text: 'Pack Code' },
          { x: 115, text: 'Description' },
          { x: 255, text: 'Unit' },
          { x: 290, text: 'MRP' },
          { x: 330, text: 'No. of PKT' },
          { x: 380, text: 'Qty' },
          { x: 415, text: 'Rate' },
          { x: 465, text: 'Base Value' },
          { x: 525, text: 'Gross Value' },
        ],
        7.5
      );

    // Page 1: Headers + Rows #1 and #2 + Subtotal Carried Forward
    const p1 = doc.addPage([612, 792]);
    await drawHeaders(p1, 740);
    await drawTableRow(p1, font, 720, [
      { x: 20, text: '1' },
      { x: 55, text: 'SYN-4P-01' },
      { x: 115, text: 'GD Synthetic Crisp 50g' },
      { x: 255, text: 'CBB' },
      { x: 290, text: '10.00' },
      { x: 330, text: '48' },
      { x: 380, text: '2' },
      { x: 415, text: '300.00' },
      { x: 465, text: '600.00' },
      { x: 525, text: '630.00' },
    ]);
    await drawTableRow(p1, font, 700, [
      { x: 20, text: '2' },
      { x: 55, text: 'SYN-4P-02' },
      { x: 115, text: 'MG Synthetic Marie 75g' },
      { x: 255, text: 'CBB' },
      { x: 290, text: '20.00' },
      { x: 330, text: '24' },
      { x: 380, text: '1' },
      { x: 415, text: '400.00' },
      { x: 465, text: '400.00' },
      { x: 525, text: '420.00' },
    ]);
    await drawTableRow(p1, font, 675, [
      { x: 115, text: 'Carried Forward Sub-total' },
      { x: 380, text: '3' },
      { x: 465, text: '1000.00' },
      { x: 525, text: '1050.00' },
    ]);

    // Page 2: NO repeated header, wrapped 2-line row #3 + row #4
    const p2 = doc.addPage([612, 792]);
    await drawTableRow(p2, font, 750, [{ x: 260, text: 'Page 2 of 4' }]);
    await drawTableRow(p2, font, 725, [
      { x: 20, text: '3' },
      { x: 55, text: 'SYN-4P-03' },
      { x: 115, text: 'LH Synthetic Heart Family' },
      { x: 255, text: 'CBB' },
      { x: 290, text: '10.00' },
      { x: 330, text: '60' },
      { x: 380, text: '4' },
      { x: 415, text: '250.00' },
      { x: 465, text: '1000.00' },
      { x: 525, text: '1050.00' },
    ]);
    await drawTableRow(p2, font, 712, [
      { x: 115, text: 'Edition Special Pack' },
    ]);
    await drawTableRow(p2, font, 690, [
      { x: 20, text: '4' },
      { x: 55, text: 'SYN-4P-04' },
      { x: 115, text: 'GD Synthetic Cream 60g' },
      { x: 255, text: 'CBB' },
      { x: 290, text: '15.00' },
      { x: 330, text: '40' },
      { x: 380, text: '2' },
      { x: 415, text: '500.00' },
      { x: 465, text: '1000.00' },
      { x: 525, text: '1050.00' },
    ]);

    // Page 3: NO repeated header, row #5 + B/F notice skipped
    const p3 = doc.addPage([612, 792]);
    await drawTableRow(p3, font, 740, [
      { x: 115, text: 'Brought Forward' },
      { x: 525, text: '3150.00' },
    ]);
    await drawTableRow(p3, font, 715, [
      { x: 20, text: '5' },
      { x: 55, text: 'SYN-4P-05' },
      { x: 115, text: 'MG Synthetic Oats 80g' },
      { x: 255, text: 'CBB' },
      { x: 290, text: '30.00' },
      { x: 330, text: '20' },
      { x: 380, text: '1' },
      { x: 415, text: '450.00' },
      { x: 465, text: '450.00' },
      { x: 525, text: '472.50' },
    ]);

    // Page 4: NO repeated header, row #6 + Total ONLY on Page 4
    const p4 = doc.addPage([612, 792]);
    await drawTableRow(p4, font, 730, [
      { x: 20, text: '6' },
      { x: 55, text: 'SYN-4P-06' },
      { x: 115, text: 'LH Synthetic Honey 40g' },
      { x: 255, text: 'CBB' },
      { x: 290, text: '10.00' },
      { x: 330, text: '100' },
      { x: 380, text: '3' },
      { x: 415, text: '200.00' },
      { x: 465, text: '600.00' },
      { x: 525, text: '630.00' },
    ]);
    await drawTableRow(p4, font, 700, [
      { x: 115, text: 'Total' },
      { x: 380, text: '13' },
      { x: 465, text: '4050.00' },
      { x: 525, text: '4252.50' },
    ]);

    const pdfBytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(pdfBytes));
    const parsed = detectAndParsePdfTablePages(pages);

    expect(parsed.lines).toHaveLength(6);
    expect(parsed.lines[2].descriptionPrinted).toBe('LH Synthetic Heart Family Edition Special Pack');
    expect(parsed.printedTableTotalPaise).toBe(425250);
    expect(parsed.missingSerialNumbers).toHaveLength(0);
    const grossSum = parsed.lines.reduce((acc, l) => acc + l.grossValuePaise, 0);
    expect(grossSum).toBe(425250);
  });

  it('uses configurable baseline tolerance per template so slightly off-baseline tokens merge cleanly onto one row (Follow-up 6)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([612, 792]);

    await drawTableRow(
      p,
      font,
      740,
      [
        { x: 20, text: 'Sr' },
        { x: 60, text: 'Description' },
        { x: 260, text: 'UOM' },
        { x: 310, text: 'Qty' },
        { x: 360, text: 'Rate' },
        { x: 420, text: 'Net Value' },
        { x: 495, text: 'Total' },
      ],
      8
    );

    // Draw line 1 with rate & gross tokens shifted 5.5pt off baseline (`y = 710` vs `y = 715.5`)
    await drawTableRow(
      p,
      font,
      710,
      [
        { x: 20, text: '1' },
        { x: 60, text: 'YD Synthetic OffBase 20 Gm 120 Pkt Rs 5' },
        { x: 260, text: 'Carton' },
        { x: 310, text: '2' },
      ],
      8
    );
    await drawTableRow(
      p,
      font,
      715.5,
      [
        { x: 360, text: '250.00' },
        { x: 420, text: '500.00' },
        { x: 495, text: '525.00' },
      ],
      8
    );

    await drawTableRow(p, font, 680, [{ x: 60, text: 'Total' }, { x: 495, text: '525.00' }], 8);

    const bytes = await doc.save();
    const pagesStrict = await extractPdfPagesFromBuffer(Buffer.from(bytes), 2.0);
    const resStrict = detectAndParsePdfTablePages(pagesStrict, {
      pageRules: { yRowMergeTolerancePts: 2.0 },
    });
    // Strict tolerance fails to attach shifted rate onto line 1
    expect(resStrict.lines[0].ratePerUnitPaise).toBe(0);

    // Configurable larger template baseline tolerance (6.5pt) cleanly merges the shifted tokens into row 1
    const resConfigured = detectAndParsePdfTablePages(pagesStrict, {
      pageRules: { yRowMergeTolerancePts: 6.5 },
    });
    expect(resConfigured.lines).toHaveLength(1);
    expect(resConfigured.lines[0].ratePerUnitPaise).toBe(25000);
    expect(resConfigured.lines[0].grossValuePaise).toBe(52500);
    expect(resConfigured.lines[0].packetsPerUnit).toBe(120);
  });

  it('redacted invoice check helper omits descriptions, rates, codes, headers and refuses production env (Follow-up 4)', async () => {
    const csv = [
      'SECRET HEADER PARTY: Fictional Co GSTIN 99SYNTH00',
      'Sr,Code,Description,UOM,Qty,Rate,Base,Gross',
      '1,SECRET-CODE-99,GD SECRET BISCUIT DESCRIPTION 50G,Carton,2,333.33,666.66,700.00',
      'Total,,,,,,,700.00',
    ].join('\n');

    const res = await inspectInvoiceBufferRedacted({
      buffer: Buffer.from(csv, 'utf8'),
      fileName: 'sample.csv',
    });

    expect(res.lineCount).toBe(1);
    expect(res.printedTableTotalPaise).toBe(70000);
    expect(res.sumOfLinesGrossPaise).toBe(70000);
    expect(res.missingFields.map((m) => m.field)).toContain('packetsPerUnit');
    expect(res.missingFields.map((m) => m.field)).toContain('mrpPaise');

    const printed = formatRedactedInspectionOutput(res);
    expect(printed).not.toContain('SECRET HEADER PARTY');
    expect(printed).not.toContain('99SYNTH00');
    expect(printed).not.toContain('SECRET-CODE-99');
    expect(printed).not.toContain('GD SECRET BISCUIT DESCRIPTION');
    expect(printed).not.toContain('333.33');

    // Production environment check
    const origEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    try {
      await expect(
        inspectInvoiceBufferRedacted({
          buffer: Buffer.from(csv, 'utf8'),
          fileName: 'sample.csv',
        })
      ).rejects.toThrow(/production/i);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = origEnv;
    }
  });

  it('diagnoses failing lines with masked shapes, page/row/serial metadata, column X positions, and empty column slots without leaking values or headers (Part A2)', async () => {
    expect(maskDescriptionShape('Candy Treat 220 pc 20 jar Rs 220 (TR)')).toBe(
      'aaaaa aaaaa 999 aa 99 aaa aa 999 (aa)'
    );

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);

    await drawTableRow(page, font, 765, [{ x: 20, text: 'HEADER SECRET CO GSTIN 99SYNTH99' }], 8);
    await drawTableRow(
      page,
      font,
      740,
      [
        { x: 20, text: 'SR. No' },
        { x: 60, text: 'Description' },
        { x: 260, text: 'HSN' },
        { x: 315, text: 'Qty' },
        { x: 350, text: 'UOM' },
        { x: 400, text: 'Unit Price' },
        { x: 465, text: 'Net Value' },
        { x: 530, text: 'Total' },
      ],
      8
    );
    await drawTableRow(
      page,
      font,
      715,
      [
        { x: 20, text: '1' },
        { x: 60, text: 'SYN Missing Pack Biscuit 99G' },
        { x: 315, text: '3' },
        { x: 350, text: 'Carton' },
        { x: 400, text: '412.50' },
        { x: 465, text: '1237.50' },
        { x: 530, text: '1299.38' },
      ],
      8
    );
    await drawTableRow(page, font, 690, [{ x: 60, text: 'Total Sales Value' }, { x: 530, text: '1299.38' }], 8);

    const pdfBytes = await doc.save();
    const res = await inspectInvoiceBufferRedacted({
      buffer: Buffer.from(pdfBytes),
      fileName: 'diag-synth.pdf',
    });

    expect(res.columnXPositions.length).toBeGreaterThanOrEqual(6);
    expect(res.diagnosedLines).toHaveLength(1);
    const d = res.diagnosedLines[0];
    expect(d.pageNumber).toBe(1);
    expect(d.serialNumber).toBe(1);
    expect(d.maskedShape).toBe('aaa aaaaaaa aaaa aaaaaaa 99a');
    expect(d.emptyColumnSlots).toContain('hsn');
    expect(d.missingFields).toContain('hsnCode');
    expect(d.failedChecks).toContain('MISSING_PACK_FORMAT');

    const diagOutput = formatRedactedInspectionOutput(res, { diagnose: true });
    expect(diagOutput).toContain('Detected Column X Positions:');
    expect(diagOutput).toContain('emptySlots=[hsn');
    expect(diagOutput).toContain('shape="aaa aaaaaaa aaaa aaaaaaa 99a"');
    expect(diagOutput).not.toContain('HEADER SECRET CO');
    expect(diagOutput).not.toContain('99SYNTH99');
    expect(diagOutput).not.toContain('SYN Missing Pack Biscuit');
    expect(diagOutput).not.toContain('412.50');
  });

  it('drops empty and page-break artifact rows into ignoredNonItemRows while joining a split row whose serial and values span pages/rows (Part A3 & A4)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const p1 = doc.addPage([612, 792]);
    await drawTableRow(
      p1,
      font,
      740,
      [
        { x: 20, text: 'SR. No' },
        { x: 60, text: 'Description' },
        { x: 265, text: 'HSN' },
        { x: 315, text: 'Qty' },
        { x: 350, text: 'UOM' },
        { x: 400, text: 'Unit Price' },
        { x: 465, text: 'Net Value' },
        { x: 530, text: 'Total' },
      ],
      8
    );
    await drawTableRow(p1, font, 715, [
      { x: 20, text: '1' },
      { x: 60, text: 'SYN Chips Masala 20 Gm 100 Pkt Rs 5' },
      { x: 265, text: '19059900' },
      { x: 315, text: '2' },
      { x: 350, text: 'Carton' },
      { x: 400, text: '450.00' },
      { x: 465, text: '900.00' },
      { x: 530, text: '945.00' },
    ]);
    // Phantom page-break artifact: stray number sitting in srNo column with NO description, NO qty, NO values
    await drawTableRow(p1, font, 695, [{ x: 20, text: '99' }]);
    // Row #2 split across page break: serial #2 at bottom of Page 1, values & description at top of Page 2
    await drawTableRow(p1, font, 675, [{ x: 20, text: '2' }]);

    const p2 = doc.addPage([612, 792]);
    await drawTableRow(p2, font, 740, [
      { x: 60, text: 'SYN Sev Crunchy 25 Gm 120 Pkt Rs 5' },
      { x: 265, text: '21069099' },
      { x: 315, text: '3' },
      { x: 350, text: 'Carton' },
      { x: 400, text: '520.00' },
      { x: 465, text: '1560.00' },
      { x: 530, text: '1638.00' },
    ]);
    await drawTableRow(p2, font, 715, [
      { x: 180, text: 'Total Sales Value' },
      { x: 530, text: '2583.00' },
    ]);

    const pdfBytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(pdfBytes));
    const parsed = detectAndParsePdfTablePages(pages);

    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0].serialNo).toBe(1);
    expect(parsed.lines[1].serialNo).toBe(2);
    expect(parsed.lines[1].descriptionPrinted).toBe('SYN Sev Crunchy 25 Gm 120 Pkt Rs 5');
    expect(parsed.lines[1].quantityUnits).toBe(3);
    expect(parsed.ignoredEmptyRowsCount).toBe(1);
    expect(parsed.ignoredNonItemRows?.[0]?.reason).toBe('EMPTY_ROW');
    expect(parsed.missingSerialNumbers).toEqual([]);
    expect(parsed.duplicateSerialNumbers).toEqual([]);
    expect(parsed.printedTableTotalPaise).toBe(258300);
  });

  it('reports both missing and duplicate serial numbers cleanly and handles configurable finalTotalLabels including Total Sales Value (Part A4 & A5)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([612, 792]);

    await drawTableRow(
      p,
      font,
      740,
      [
        { x: 20, text: 'SR. No' },
        { x: 60, text: 'Description' },
        { x: 315, text: 'Qty' },
        { x: 350, text: 'UOM' },
        { x: 400, text: 'Unit Price' },
        { x: 465, text: 'Net Value' },
        { x: 530, text: 'Total' },
      ],
      8
    );
    // Serials: 1, 2, 2 (duplicate 2), 4 (missing 3)
    const rows = [
      { sr: '1', desc: 'SYN Item One 20 Gm 100 Pkt Rs 5', y: 715 },
      { sr: '2', desc: 'SYN Item Two 20 Gm 100 Pkt Rs 5', y: 695 },
      { sr: '2', desc: 'SYN Item Dup Two 20 Gm 100 Pkt Rs 5', y: 675 },
      { sr: '4', desc: 'SYN Item Four 20 Gm 100 Pkt Rs 5', y: 655 },
    ];
    for (const r of rows) {
      await drawTableRow(p, font, r.y, [
        { x: 20, text: r.sr },
        { x: 60, text: r.desc },
        { x: 315, text: '1' },
        { x: 350, text: 'Carton' },
        { x: 400, text: '400.00' },
        { x: 465, text: '400.00' },
        { x: 530, text: '420.00' },
      ]);
    }
    await drawTableRow(p, font, 630, [
      { x: 180, text: 'Custom Closing Grand Receipt' },
      { x: 530, text: '1680.00' },
    ]);

    const pdfBytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(pdfBytes));
    const parsed = detectAndParsePdfTablePages(pages, {
      pageRules: { finalTotalLabels: ['Custom Closing Grand Receipt'] },
    });

    expect(parsed.lines).toHaveLength(4);
    expect(parsed.missingSerialNumbers).toEqual([3]);
    expect(parsed.duplicateSerialNumbers).toEqual([2]);
    expect(parsed.printedTableTotalPaise).toBe(168000);
  });

  it('parses candy jar patterns ("N pc M jar Rs X" variants) with M jars/carton, extraPackInfo, baseUnit="jar", and computes 20 base units at 139.57 cost for rate 2791.37 (Part A6 & A7)', async () => {
    const extUpper = extractEmbeddedDescriptionDetails('SYN Sweet Candy 180 PCS 12 JARS Rs. 150 (TR)', []);
    expect(extUpper.packetsPerUnit).toBe(12);
    expect(extUpper.mrpPaise).toBe(15000);
    expect(extUpper.inferredBaseUnit).toBe('jar');
    expect(extUpper.extraPackInfo).toBe('180 pc per jar');

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([612, 792]);

    await drawTableRow(
      p,
      font,
      740,
      [
        { x: 20, text: 'SR. No' },
        { x: 60, text: 'Description' },
        { x: 265, text: 'HSN' },
        { x: 315, text: 'Qty' },
        { x: 350, text: 'UOM' },
        { x: 400, text: 'Unit Price' },
        { x: 465, text: 'Net Value' },
        { x: 530, text: 'Total' },
      ],
      8
    );
    await drawTableRow(p, font, 715, [
      { x: 20, text: '1' },
      { x: 60, text: 'SYN Citrus Candy 220 pc 20 jar Rs 220 (TR)' },
      { x: 265, text: '30049011' },
      { x: 315, text: '1' },
      { x: 350, text: 'Carton' },
      { x: 400, text: '2791.37' },
      { x: 465, text: '2791.37' },
      { x: 530, text: '2930.94' },
    ]);
    await drawTableRow(p, font, 695, [
      { x: 20, text: '2' },
      { x: 60, text: 'SYN Berry Bites Box 500gm' },
      { x: 265, text: '19059010' },
      { x: 315, text: '1' },
      { x: 350, text: 'Carton' },
      { x: 400, text: '420.00' },
      { x: 465, text: '420.00' },
      { x: 530, text: '441.00' },
    ]);
    await drawTableRow(p, font, 670, [{ x: 60, text: 'Total Sales Value' }, { x: 530, text: '3371.94' }], 8);

    const bytes = await doc.save();
    const pages = await extractPdfPagesFromBuffer(Buffer.from(bytes));
    const parsed = detectAndParsePdfTablePages(pages);

    expect(parsed.lines).toHaveLength(2);
    const candyLine = parsed.lines[0];
    expect(candyLine.packetsPerUnit).toBe(20);
    expect(candyLine.mrpPaise).toBe(22000);
    expect(candyLine.baseUnit).toBe('jar');
    expect(candyLine.extraPackInfo).toBe('220 pc per jar');
    const qtyBase = candyLine.quantityUnits * candyLine.packetsPerUnit!;
    const costPerBasePaise = Math.round(candyLine.ratePerUnitPaise / candyLine.packetsPerUnit!);
    expect(qtyBase).toBe(20);
    expect(costPerBasePaise).toBe(13957); // ₹139.57

    // Line 2 has no packet pattern -> flagged MISSING_PACKETS_PER_UNIT and masked shape matches diagnostic shape
    const cartonLine = parsed.lines[1];
    expect(cartonLine.flags).toContain('MISSING_PACKETS_PER_UNIT');
    expect(cartonLine.maskedShape).toBe('aaa aaaaa aaaaa aaa 999aa');
  });

  it('Fix 1, 3, 4 & 6: reads srNo strictly inside narrow srNo X band, joins tall wrapped serial 22 + qty=5 values-only row (and across page breaks) without duplicate serial 5 or gaps, and reports joined row in --diagnose', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const drawYdHeader = async (page: any, y: number) => {
      await drawTableRow(page, font, y, [
        { x: 20, text: 'SR. No' },
        { x: 60, text: 'Description' },
        { x: 245, text: 'HSN' },
        { x: 295, text: 'Qty' },
        { x: 335, text: 'UOM' },
        { x: 390, text: 'Unit Price' },
        { x: 455, text: 'Net Value' },
        { x: 525, text: 'Total' },
      ]);
    };

    // Page 1: serials 1..5, then serial 22 with description+HSN+UOM on row A and values-only (qty=5) 28pt lower (> yRowMergeTolerancePts!), followed by serial 23
    const p1 = doc.addPage([612, 792]);
    await drawYdHeader(p1, 740);
    for (let s = 1; s <= 5; s++) {
      await drawTableRow(p1, font, 720 - s * 18, [
        { x: 22, text: String(s) },
        { x: 60, text: `SYN Wafer Pack ${s} 20 Gm 100 Pkt Rs 5` },
        { x: 245, text: '19053100' },
        { x: 298, text: '1' },
        { x: 335, text: 'Carton' },
        { x: 390, text: '400.00' },
        { x: 455, text: '400.00' },
        { x: 525, text: '420.00' },
      ]);
    }
    // Wait: make a contiguous sequence 1..23 on Page 1 + Page 2 so serial gap checks stay 0!
    for (let s = 6; s <= 21; s++) {
      await drawTableRow(p1, font, 620 - (s - 5) * 16, [
        { x: 22, text: String(s) },
        { x: 60, text: `SYN Biscuit ${s} 25 Gm 120 Pkt Rs 5` },
        { x: 245, text: '19053100' },
        { x: 298, text: '1' },
        { x: 335, text: 'Carton' },
        { x: 390, text: '500.00' },
        { x: 455, text: '500.00' },
        { x: 525, text: '525.00' },
      ]);
    }

    // Serial 22 split vertically inside a tall wrapped cell on Page 1:
    // Row 1 (y=340): srNo=22, description, HSN, UOM only — qty/rate/net/total are empty!
    await drawTableRow(p1, font, 340, [
      { x: 22, text: '22' },
      { x: 60, text: 'SYN Tall Wrapped Spicy Bites 20 Gm 240Pkt Rs5' },
      { x: 245, text: '21069099' },
      { x: 335, text: 'Carton' },
    ]);
    // Wrapped description continuation 12pt lower (y=328), still no values
    await drawTableRow(p1, font, 328, [{ x: 60, text: 'Multi Line Promo Pack' }]);
    // Values row 28pt below row 1 (y=312, strictly larger than default yRowMergeTolerancePts=6!):
    // Has qty=5 (must NEVER become serial=5!), unitPrice=800.00, net=4000.00, total=4200.00
    await drawTableRow(p1, font, 312, [
      { x: 298, text: '5' },
      { x: 390, text: '800.00' },
      { x: 455, text: '4000.00' },
      { x: 525, text: '4200.00' },
    ]);

    // Serial 23 on Page 1 followed by cross-page serial 24 split across Page 1 -> Page 2
    await drawTableRow(p1, font, 280, [
      { x: 22, text: '23' },
      { x: 60, text: 'SYN Puff Ring 30 Gm 144 Pkt Rs 10' },
      { x: 245, text: '21069099' },
      { x: 298, text: '2' },
      { x: 335, text: 'Carton' },
      { x: 390, text: '850.00' },
      { x: 455, text: '1700.00' },
      { x: 525, text: '1785.00' },
    ]);

    // Serial 24 at bottom of Page 1 with description+HSN+UOM only (empty values)
    await drawTableRow(p1, font, 120, [
      { x: 22, text: '24' },
      { x: 60, text: 'SYN Cross Page Tangy Candy 22pc 20jar Rs220' },
      { x: 245, text: '30049011' },
      { x: 335, text: 'Carton' },
    ]);

    // Page 2 (no repeated header): values row for serial 24 (qty=5) sits at top of Page 2, then serial 25, then Total Sales Value
    const p2 = doc.addPage([612, 792]);
    await drawTableRow(p2, font, 730, [
      { x: 298, text: '5' },
      { x: 390, text: '2000.00' },
      { x: 455, text: '10000.00' },
      { x: 525, text: '10500.00' },
    ]);
    await drawTableRow(p2, font, 700, [
      { x: 22, text: '25' },
      { x: 60, text: 'SYN Salted Chips 40 Gm 60Pkt Rs 10' },
      { x: 245, text: '21069099' },
      { x: 298, text: '1' },
      { x: 335, text: 'Carton' },
      { x: 390, text: '480.00' },
      { x: 455, text: '480.00' },
      { x: 525, text: '504.00' },
    ]);
    // Sum of gross = 5*420 (2100) + 16*525 (8400) + 4200 + 1785 + 10500 + 504 = 27489.00
    await drawTableRow(p2, font, 665, [
      { x: 60, text: 'Total Sales Value' },
      { x: 525, text: '27489.00' },
    ]);

    const pdfBytes = Buffer.from(await doc.save());
    const pages = await extractPdfPagesFromBuffer(pdfBytes);
    const parsed = detectAndParsePdfTablePages(pages, {
      pageRules: { yRowMergeTolerancePts: 4 },
    });

    expect(parsed.lines).toHaveLength(25);
    expect(parsed.duplicateSerialNumbers).toEqual([]);
    expect(parsed.missingSerialNumbers).toEqual([]);
    expect(parsed.unattachedValueRows || []).toEqual([]);

    const line22 = parsed.lines.find((l) => l.serialNo === 22)!;
    expect(line22.descriptionPrinted).toContain('SYN Tall Wrapped Spicy Bites');
    expect(line22.descriptionPrinted).toContain('Multi Line Promo Pack');
    expect(line22.hsnCode).toBe('21069099');
    expect(line22.uom).toBe('Carton');
    expect(line22.quantityUnits).toBe(5);
    expect(line22.ratePerUnitPaise).toBe(80000);
    expect(line22.grossValuePaise).toBe(420000);
    expect(line22.packetsPerUnit).toBe(240);
    expect(line22.mrpPaise).toBe(500);

    const line24 = parsed.lines.find((l) => l.serialNo === 24)!;
    expect(line24.descriptionPrinted).toContain('SYN Cross Page Tangy Candy');
    expect(line24.hsnCode).toBe('30049011');
    expect(line24.quantityUnits).toBe(5);
    expect(line24.packetsPerUnit).toBe(20);
    expect(line24.mrpPaise).toBe(22000);
    expect(line24.baseUnit).toBe('jar');
    expect(line24.grossValuePaise).toBe(1050000);

    const totalGross = parsed.lines.reduce((a, l) => a + l.grossValuePaise, 0);
    expect(totalGross).toBe(2748900);
    expect(parsed.printedTableTotalPaise).toBe(2748900);

    // Verify strictXMin / strictXMax diagnostic on srNo & --diagnose joined row output
    const srDiag = (parsed.columnXPositions || []).find((c) => c.key === 'srNo');
    expect(srDiag?.strictXMin).toBeDefined();
    expect(srDiag?.strictXMax).toBeDefined();
    expect(parsed.joinedRows?.length).toBeGreaterThanOrEqual(2);

    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    try {
      const inspected = await inspectInvoiceBufferRedacted({
        buffer: pdfBytes,
        fileName: 'synthetic-wrapped-split.pdf',
      });
      const diagOut = formatRedactedInspectionOutput(inspected, { diagnose: true });
      expect(diagOut).toContain('Joined Split Rows');
      expect(diagOut).toMatch(/joined page=1 rows \d+\+\d+ into serial=22/);
      expect(diagOut).toMatch(/joined page=1 row \d+ \+ page=2 row \d+ into serial=24/);
      expect(diagOut).toContain('strictBand=[');
      // Redaction invariant: zero invoice values or descriptions appear
      expect(diagOut).not.toContain('Spicy Bites');
      expect(diagOut).not.toContain('4200.00');
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it('Fix 1 & 2: flags orphan values-only row (with qty=5 and no preceding empty-values row) as UNATTACHED_VALUES instead of dropping or assigning serial=5', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([612, 792]);

    await drawTableRow(p, font, 740, [
      { x: 20, text: 'SR. No' },
      { x: 60, text: 'Description' },
      { x: 255, text: 'HSN' },
      { x: 310, text: 'Qty' },
      { x: 350, text: 'UOM' },
      { x: 400, text: 'Unit Price' },
      { x: 465, text: 'Net Value' },
      { x: 530, text: 'Total' },
    ]);
    await drawTableRow(p, font, 715, [
      { x: 22, text: '1' },
      { x: 60, text: 'SYN Complete Row 20 Gm 100 Pkt Rs 5' },
      { x: 255, text: '19053100' },
      { x: 312, text: '2' },
      { x: 350, text: 'Carton' },
      { x: 400, text: '400.00' },
      { x: 465, text: '800.00' },
      { x: 530, text: '840.00' },
    ]);
    // Standalone orphan values-only row: no srNo, no description, qty=5 (must NOT become serial=5!), preceding row already has values!
    await drawTableRow(p, font, 690, [
      { x: 312, text: '5' },
      { x: 400, text: '500.00' },
      { x: 465, text: '2500.00' },
      { x: 530, text: '2625.00' },
    ]);
    await drawTableRow(p, font, 660, [
      { x: 60, text: 'Total Sales Value' },
      { x: 530, text: '3465.00' },
    ]);

    const pdfBytes = Buffer.from(await doc.save());
    const pages = await extractPdfPagesFromBuffer(pdfBytes);
    const parsed = detectAndParsePdfTablePages(pages);

    expect(parsed.lines).toHaveLength(1);
    expect(parsed.duplicateSerialNumbers).toEqual([]);
    expect(parsed.unattachedValueRows).toHaveLength(1);
    expect(parsed.ignoredNonItemRows?.some((r) => r.reason === 'UNATTACHED_VALUES' && !r.explained)).toBe(true);

    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    try {
      const inspected = await inspectInvoiceBufferRedacted({
        buffer: pdfBytes,
        fileName: 'synthetic-orphan-values.pdf',
      });
      expect(inspected.failingChecks.some((c) => c.code === 'UNATTACHED_VALUES' && c.severity === 'ERROR')).toBe(true);
      const out = formatRedactedInspectionOutput(inspected, { diagnose: true });
      expect(out).toContain('UNATTACHED_VALUES');
      expect(out).toContain('Unattached Value Rows (1):');
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it('Fix 5 & glued currency/jar variants: parses glued jar/pack/MRP variants case-insensitively without guessing unrelated text', () => {
    const variants: { desc: string; pkts: number; mrpPaise: number; unit: string; extra?: string }[] = [
      { desc: 'SYN Item 22 Gm 240Pkt Rs5', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 240 Pkt Rs 5', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 240pkts Rs.5', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 240 PKT RS. 5', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 240 Pkt RS5', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 240 Pkt Rs5TR', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 240PktRs5TR', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 240 Pkt R5', pkts: 240, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 144 Pkts MRP 5', pkts: 144, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 144Pkts MRP5', pkts: 144, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Item 22 Gm 60pk R5', pkts: 60, mrpPaise: 500, unit: 'packet' },
      { desc: 'SYN Candy 22pc20jarRs220', pkts: 20, mrpPaise: 22000, unit: 'jar', extra: '22 pc per jar' },
      { desc: 'SYN Candy 22pc 20jar Rs220', pkts: 20, mrpPaise: 22000, unit: 'jar', extra: '22 pc per jar' },
      { desc: 'SYN Candy 22pc 20jar Rs220 (TR)', pkts: 20, mrpPaise: 22000, unit: 'jar', extra: '22 pc per jar' },
      { desc: 'SYN CANDY 22PC20JARRS220 (TR)', pkts: 20, mrpPaise: 22000, unit: 'jar', extra: '22 pc per jar' },
      { desc: 'SYN Candy 22pc 20jr R10 (TR)', pkts: 20, mrpPaise: 1000, unit: 'jar', extra: '22 pc per jar' },
      { desc: 'SYN Candy 22 pc 20 jar Rs 220', pkts: 20, mrpPaise: 22000, unit: 'jar', extra: '22 pc per jar' },
      { desc: 'SYN Candy 22pcs 20jars Rs.220', pkts: 20, mrpPaise: 22000, unit: 'jar', extra: '22 pc per jar' },
    ];
    for (const v of variants) {
      const ext = extractEmbeddedDescriptionDetails(v.desc, []);
      expect(ext.packetsPerUnit).toBe(v.pkts);
      expect(ext.mrpPaise).toBe(v.mrpPaise);
      expect(ext.inferredBaseUnit).toBe(v.unit);
      if (v.extra) expect(ext.extraPackInfo).toBe(v.extra);
      expect(ext.flags).toEqual([]);
    }

    // Must NOT guess unrelated text or false-match 'r' at the end of words like Burger/Sugar
    for (const badDesc of [
      'SYN Gift Box Promo Edition 500g',
      'SYN Burger Spice 50g Pack',
      'SYN Sugar Free Mix 1kg',
      'SYN Plain Assortment SKU-R5 Box',
    ]) {
      const unrelated = extractEmbeddedDescriptionDetails(badDesc, []);
      expect(unrelated.packetsPerUnit).toBeNull();
      expect(unrelated.mrpPaise).toBeNull();
      expect(unrelated.flags).toContain('MISSING_PACKETS_PER_UNIT');
      expect(unrelated.flags).toContain('MISSING_MRP');
    }
  });

  it('Fix 7: synthetic 68-item multi-page invoice with tall-wrapped split & compact pack strings yields strictly 68 lines, 0 gaps, 0 duplicates, exact totals', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const drawHeader = async (page: any, y: number) => {
      await drawTableRow(page, font, y, [
        { x: 20, text: 'SR. No' },
        { x: 58, text: 'Description' },
        { x: 260, text: 'HSN' },
        { x: 315, text: 'Qty' },
        { x: 350, text: 'UOM' },
        { x: 398, text: 'Unit Price' },
        { x: 462, text: 'Net Value' },
        { x: 530, text: 'Total' },
      ]);
    };

    let page = doc.addPage([612, 792]);
    await drawHeader(page, 750);
    let y = 730;
    let totalGrossPaise = 0;

    for (let sr = 1; sr <= 68; sr++) {
      if (y < 90) {
        page = doc.addPage([612, 792]);
        y = 750;
      }
      const isSplitRow = sr === 22;
      const isJarRow = sr % 15 === 0;
      const isCompact = sr === 30;
      const desc = isJarRow
        ? `SYN Candy ${sr} 22pc 20jar Rs220`
        : isCompact
        ? `SYN Crunch ${sr} 22Gm 240Pkt Rs5`
        : `SYN Snack ${sr} 20 Gm 144 Pkt Rs 5`;
      const qty = isSplitRow ? 5 : 2;
      const ratePaise = 50000;
      const netPaise = qty * ratePaise;
      const grossPaise = Math.round(netPaise * 1.05);
      totalGrossPaise += grossPaise;

      if (isSplitRow) {
        await drawTableRow(page, font, y, [
          { x: 22, text: String(sr) },
          { x: 58, text: `${desc} Split Cell Line` },
          { x: 260, text: '19059010' },
          { x: 350, text: 'Carton' },
        ]);
        y -= 24;
        await drawTableRow(page, font, y, [
          { x: 315, text: String(qty) },
          { x: 398, text: (ratePaise / 100).toFixed(2) },
          { x: 462, text: (netPaise / 100).toFixed(2) },
          { x: 530, text: (grossPaise / 100).toFixed(2) },
        ]);
        y -= 18;
      } else {
        await drawTableRow(page, font, y, [
          { x: 22, text: String(sr) },
          { x: 58, text: desc },
          { x: 260, text: '19059010' },
          { x: 315, text: String(qty) },
          { x: 350, text: 'Carton' },
          { x: 398, text: (ratePaise / 100).toFixed(2) },
          { x: 462, text: (netPaise / 100).toFixed(2) },
          { x: 530, text: (grossPaise / 100).toFixed(2) },
        ]);
        y -= 18;
      }
    }
    await drawTableRow(page, font, y - 8, [
      { x: 58, text: 'Total Sales Value' },
      { x: 530, text: (totalGrossPaise / 100).toFixed(2) },
    ]);

    const pdfBytes = Buffer.from(await doc.save());
    const pages = await extractPdfPagesFromBuffer(pdfBytes);
    const parsed = detectAndParsePdfTablePages(pages);

    expect(parsed.lines).toHaveLength(68);
    expect(parsed.duplicateSerialNumbers).toEqual([]);
    expect(parsed.missingSerialNumbers).toEqual([]);
    expect(parsed.unattachedValueRows || []).toEqual([]);
    expect(parsed.printedTableTotalPaise).toBe(totalGrossPaise);
    expect(parsed.lines.reduce((a, l) => a + l.grossValuePaise, 0)).toBe(totalGrossPaise);
    expect(parsed.lines.every((l) => l.packetsPerUnit && l.mrpPaise)).toBe(true);

    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    try {
      const inspected = await inspectInvoiceBufferRedacted({
        buffer: pdfBytes,
        fileName: 'synthetic-68-clean.pdf',
      });
      expect(inspected.lineCount).toBe(68);
      expect(inspected.failingChecks).toEqual([]);
      expect(inspected.missingFields.map((m) => m.field)).toEqual(['supplierItemCode']);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it('Reproduces real 3-page 68-item geometry: keeps left-aligned wrapped "5"/"5 TR"/"Pkt Rs 5" out of srNo, handles TEXT/VALUES/MIXED continuations across pages & page breaks, enforces lineCount===maxSerial, and prints full --diagnose traceability', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    // Match the exact column X bands from real Yellow Diamond --diagnose:
    // srNo header centered around x=20.3 (x=15, size=6 => hMin=15, hMax~26),
    // description header centered around x=82.5, while description BODY tokens wrap left-aligned at x=32!
    const drawRealGeometryHeader = async (page: any, y: number) => {
      await drawTableRow(
        page,
        font,
        y,
        [
          { x: 15, text: 'SR. No' },
          { x: 68, text: 'Description' },
          { x: 170, text: 'HSN' },
          { x: 208, text: 'Qty' },
          { x: 242, text: 'UOM' },
          { x: 280, text: 'Unit Price' },
          { x: 320, text: 'Tax %' },
          { x: 365, text: 'Net Value' },
          { x: 412, text: 'CGST' },
          { x: 458, text: 'SGST' },
          { x: 502, text: 'IGST' },
          { x: 552, text: 'Total' },
        ],
        6
      );
    };

    const p1 = doc.addPage([595, 842]);
    const p2 = doc.addPage([595, 842]);
    const p3 = doc.addPage([595, 842]);

    await drawRealGeometryHeader(p1, 800);

    let totalGrossPaise = 0;
    const addItemValues = async (
      page: any,
      y: number,
      qty: number,
      ratePaise = 40000
    ): Promise<number> => {
      const net = qty * ratePaise;
      const cgst = Math.round(net * 0.025);
      const sgst = Math.round(net * 0.025);
      const gross = net + cgst + sgst;
      totalGrossPaise += gross;
      await drawTableRow(
        page,
        font,
        y,
        [
          { x: 212, text: String(qty) },
          { x: 280, text: (ratePaise / 100).toFixed(2) },
          { x: 320, text: '2.5 +' },
          { x: 365, text: (net / 100).toFixed(2) },
          { x: 412, text: (cgst / 100).toFixed(2) },
          { x: 458, text: (sgst / 100).toFixed(2) },
          { x: 504, text: '0.00' },
          { x: 550, text: (gross / 100).toFixed(2) },
        ],
        6
      );
      return gross;
    };

    // Page 1: serials 1..20
    let y = 782;
    for (let sr = 1; sr <= 20; sr++) {
      if (sr === 20) {
        // Shape (c) TEXT continuation across Page 1 -> Page 2 break!
        await drawTableRow(
          p1,
          font,
          y,
          [
            { x: 18, text: '20' },
            { x: 32, text: `SYN CrossPage Wrap 20 22 Gm 240` },
            { x: 170, text: '19053100' },
            { x: 242, text: 'Carton' },
          ],
          6
        );
        await addItemValues(p1, y, 2);
      } else if (sr % 2 === 1) {
        // Shape (a): 22 Gm 240 on row 1 with values, then wrapped "Pkt Rs 5 TR" at x=32 + taxText "2.5" 8pt lower!
        await drawTableRow(
          p1,
          font,
          y,
          [
            { x: 18, text: String(sr) },
            { x: 32, text: `SYN Crunchy Wafer ${sr} 22 Gm 240` },
            { x: 170, text: '19053100' },
            { x: 242, text: 'Carton' },
          ],
          6
        );
        await addItemValues(p1, y, 2);
        y -= 8;
        await drawTableRow(
          p1,
          font,
          y,
          [
            { x: 32, text: 'Pkt Rs 5 TR' },
            { x: 320, text: '2.5' },
          ],
          6
        );
        y -= 16;
      } else {
        // Even items: wrapped "5 TR" right at x=32 (the exact edge that failed previously!), AND values on middle row while desc ends with Rs on top!
        await drawTableRow(
          p1,
          font,
          y,
          [
            { x: 18, text: String(sr) },
            { x: 32, text: `SYN Savory Mix ${sr} 22 Gm 240 Pkt Rs` },
            { x: 170, text: '21069099' },
            { x: 242, text: 'Carton' },
          ],
          6
        );
        y -= 8;
        await drawTableRow(p1, font, y, [{ x: 32, text: '5 TR' }], 6);
        await addItemValues(p1, y, 2);
        y -= 16;
      }
    }

    // Page 2 (no repeated header): starts with TEXT continuation for serial 20!
    y = 800;
    await drawTableRow(
      p2,
      font,
      y,
      [
        { x: 32, text: 'Pkt Rs 5 TR' },
        { x: 320, text: '2.5' },
      ],
      6
    );
    y -= 20;

    // Serials 21..45 on Page 2
    for (let sr = 21; sr <= 45; sr++) {
      if (sr === 22) {
        // Shape (b) serial 22 analogue: row 1 holds desc + HSN + UOM (empty values); row 2 holds wrapped "5" at x=32 PLUS qty=5 & values 10pt lower!
        await drawTableRow(
          p2,
          font,
          y,
          [
            { x: 18, text: '22' },
            { x: 32, text: 'SYN Tall Split Bites 22 Gm 240 Pkt Rs' },
            { x: 170, text: '19053100' },
            { x: 242, text: 'Carton' },
          ],
          6
        );
        y -= 10;
        await drawTableRow(p2, font, y, [{ x: 32, text: '5' }], 6);
        await addItemValues(p2, y, 5);
        y -= 18;
      } else if (sr === 45) {
        // Shape (c) VALUES continuation across Page 2 -> Page 3 break!
        await drawTableRow(
          p2,
          font,
          y,
          [
            { x: 18, text: '45' },
            { x: 32, text: 'SYN PageBreak Split 45 20 Gm 144 Pkt Rs 5' },
            { x: 170, text: '19059010' },
            { x: 242, text: 'Carton' },
          ],
          6
        );
      } else {
        await drawTableRow(
          p2,
          font,
          y,
          [
            { x: 18, text: String(sr) },
            { x: 32, text: `SYN Biscuit Pack ${sr} 20 Gm 144` },
            { x: 170, text: '19053100' },
            { x: 242, text: 'Carton' },
          ],
          6
        );
        await addItemValues(p2, y, 1);
        y -= 8;
        await drawTableRow(p2, font, y, [{ x: 32, text: 'Pkt Rs 5' }], 6);
        y -= 16;
      }
    }

    // Page 3 (no repeated header): starts with VALUES continuation (qty=5) for serial 45!
    y = 800;
    await addItemValues(p3, y, 5);
    y -= 20;

    // Serials 46..68 on Page 3 (with 4 candy-jar items that lack packet format only on jars, wait — candy jars HAVE 220 pc 20 jar Rs 220 -> zero warnings; keep 2 truly unformatted items? Requirement 7 expects pack warnings ONLY on truly non-standard/lacking pack text; keep all 68 valid or include candy jars matching valid pack format)
    for (let sr = 46; sr <= 68; sr++) {
      const descLine1 =
        sr % 10 === 0
          ? `SYN Sweet Jar ${sr} 220 pc 20 jar`
          : `SYN Masala Chips ${sr} 20 Gm 240`;
      const descLine2 = sr % 10 === 0 ? 'Rs 220 (TR)' : 'Pkt Rs 5';
      await drawTableRow(
        p3,
        font,
        y,
        [
          { x: 18, text: String(sr) },
          { x: 32, text: descLine1 },
          { x: 170, text: '19059010' },
          { x: 242, text: 'Carton' },
        ],
        6
      );
      await addItemValues(p3, y, 1);
      y -= 8;
      await drawTableRow(p3, font, y, [{ x: 32, text: descLine2 }], 6);
      y -= 16;
    }

    await drawTableRow(
      p3,
      font,
      y - 6,
      [
        { x: 32, text: 'Total Sales Value' },
        { x: 550, text: (totalGrossPaise / 100).toFixed(2) },
      ],
      6
    );

    const pdfBytes = Buffer.from(await doc.save());
    const pages = await extractPdfPagesFromBuffer(pdfBytes);
    const parsed = detectAndParsePdfTablePages(pages);

    // Requirement 4e: final parsed line count equals highest serial number (68 === 68)
    const maxSerial = parsed.lines.reduce((m, l) => Math.max(m, l.serialNo), 0);
    expect(parsed.lines).toHaveLength(68);
    expect(maxSerial).toBe(68);
    expect(parsed.duplicateSerialNumbers).toEqual([]);
    expect(parsed.missingSerialNumbers).toEqual([]);
    expect(parsed.unattachedValueRows || []).toEqual([]);
    expect(parsed.printedTableTotalPaise).toBe(totalGrossPaise);
    expect(parsed.lines.reduce((a, l) => a + l.grossValuePaise, 0)).toBe(totalGrossPaise);

    // Shape (a): wrapped text concatenated & 240 pkt MRP 5 extracted without warnings
    const l1 = parsed.lines[0];
    expect(l1.descriptionPrinted).toContain('22 Gm 240 Pkt Rs 5 TR');
    expect(l1.packetsPerUnit).toBe(240);
    expect(l1.mrpPaise).toBe(500);

    // Shape (b): serial 22 merged with wrapped "5" + qty=5 without triggering duplicate serial=5
    const l22 = parsed.lines.find((l) => l.serialNo === 22)!;
    expect(l22.descriptionPrinted).toContain('240 Pkt Rs 5');
    expect(l22.packetsPerUnit).toBe(240);
    expect(l22.mrpPaise).toBe(500);
    expect(l22.quantityUnits).toBe(5);
    expect(l22.hsnCode).toBe('19053100');

    // Shape (c): cross-page TEXT (serial 20) & cross-page VALUES (serial 45) both succeeded
    const l20 = parsed.lines.find((l) => l.serialNo === 20)!;
    expect(l20.descriptionPrinted).toContain('Pkt Rs 5 TR');
    expect(l20.packetsPerUnit).toBe(240);
    expect(l20.mrpPaise).toBe(500);
    const l45 = parsed.lines.find((l) => l.serialNo === 45)!;
    expect(l45.quantityUnits).toBe(5);

    // Verify all 68 lines extracted pack+MRP with zero WRONG_LAYOUT_SUSPECTED & full --diagnose output
    expect(parsed.lines.every((l) => l.packetsPerUnit && l.mrpPaise)).toBe(true);

    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    try {
      const inspected = await inspectInvoiceBufferRedacted({
        buffer: pdfBytes,
        fileName: 'synthetic-68-real-geometry.pdf',
      });
      expect(inspected.lineCount).toBe(68);
      expect(inspected.failingChecks).toEqual([]);
      const diag = formatRedactedInspectionOutput(inspected, { diagnose: true });
      // Summarised --diagnose output: prints N continuation rows joined into M items and lists ONLY VALUES/MIXED joins (not every TEXT row)
      expect(diag).toMatch(/Joined Split Rows: \d+ continuation rows joined into \d+ items/);
      expect(diag).not.toContain('kind=TEXT');
      expect(diag).toContain('kind=MIXED');
      expect(diag).toContain('kind=VALUES');
      expect(diag).toContain('packExtractedOnConcatenatedText=true');
      expect(diag).toContain('Serial Assignment Sources: srNo_strict_band: 68, continuation_merged:');
      expect(diag).not.toContain('sourceSlot=srNo codePath=srNo_strict_band');
      // Never print invoice values or item descriptions
      expect(diag).not.toContain('Crunchy Wafer');
      expect(diag).not.toContain('Tall Split Bites');
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it('Britannia header resilience: handles 4-line split + merged superheader, prints header diagnostics in --diagnose without leaking metadata/body text', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([780, 500]);

    // Header-block text above table that must NEVER appear in --diagnose output
    await drawTableRow(p1, font, 475, [{ x: 20, text: 'SECRET PARTY TRADERS GSTIN: 23AAAAA0000A1Z5' }], 8);
    await drawTableRow(p1, font, 460, [{ x: 20, text: 'Invoice No: PRIV-9991 Address: Market Road' }], 8);

    // 4-line tall split header + merged "SGST" super-header spanning "%" and "Amt"
    await drawTableRow(p1, font, 430, [
      { x: 20, text: 'Sr.' },
      { x: 65, text: 'Var.' },
      { x: 195, text: 'No.' },
      { x: 245, text: 'Qty.' },
      { x: 295, text: 'Rate/' },
      { x: 445, text: 'SGST' },
      { x: 525, text: 'Gross' },
    ], 7);
    await drawTableRow(p1, font, 416, [
      { x: 20, text: 'No.' },
      { x: 65, text: 'Pack' },
      { x: 195, text: 'of' },
      { x: 245, text: 'in' },
      { x: 295, text: 'Unit' },
      { x: 432, text: '%' },
      { x: 462, text: 'Amt.' },
      { x: 525, text: 'Val.' },
    ], 7);
    await drawTableRow(p1, font, 402, [
      { x: 65, text: 'Desc.' },
      { x: 195, text: 'PKT/' },
      { x: 245, text: 'Units' },
      { x: 350, text: 'MRP' },
    ], 7);
    await drawTableRow(p1, font, 388, [
      { x: 65, text: '(Cat)' },
      { x: 195, text: 'Unit' },
    ], 7);

    // Body rows strictly below the 4-line header band
    await drawTableRow(p1, font, 360, [
      { x: 22, text: '1' },
      { x: 65, text: 'SYN BUTTER COOKIE' },
      { x: 198, text: '120' },
      { x: 248, text: '4' },
      { x: 295, text: '500.00' },
      { x: 350, text: '10.00' },
      { x: 432, text: '2.50' },
      { x: 462, text: '50.00' },
      { x: 525, text: '2100.00' },
    ], 7);
    await drawTableRow(p1, font, 335, [
      { x: 65, text: 'Total' },
      { x: 525, text: '2100.00' },
    ], 7);

    const bytes = Buffer.from(await doc.save());
    const pages = await extractPdfPagesFromBuffer(bytes);
    const parsed = detectAndParsePdfTablePages(pages);

    expect(parsed.needsColumnMapping).toBe(false);
    expect(parsed.templateKey).toBe('LAYOUT_A_EXPLICIT');
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.lines[0].packetsPerUnit).toBe(120);
    expect(parsed.lines[0].quantityUnits).toBe(4);
    expect(parsed.lines[0].ratePerUnitPaise).toBe(50000);
    expect(parsed.lines[0].mrpPaise).toBe(1000);
    expect(parsed.lines[0].sgstPercent).toBe(2.5);
    expect(parsed.lines[0].sgstPaise).toBe(5000);
    expect(parsed.lines[0].grossValuePaise).toBe(210000);
    expect(parsed.headerDiagnostics?.candidateHeaderBand?.lineSpanCount).toBe(4);
    expect(parsed.headerDiagnostics?.candidateHeaderBand?.layoutStructure).toBe('split-and-merged');

    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    try {
      const inspected = await inspectInvoiceBufferRedacted({
        buffer: bytes,
        fileName: 'britannia-4line-superheader.pdf',
      });
      const diag = formatRedactedInspectionOutput(inspected, { diagnose: true });
      expect(diag).toContain('Page Structure: pageCount=1');
      expect(diag).toContain('structure=split-and-merged');
      expect(diag).toContain('Required Field Matches:');
      expect(diag).toContain('- qty:');
      expect(diag).toContain('- rate:');
      expect(diag).toContain('- description:');
      // Privacy guard: NEVER leak header-block text or body item descriptions
      expect(diag).not.toContain('SECRET PARTY TRADERS');
      expect(diag).not.toContain('23AAAAA0000A1Z5');
      expect(diag).not.toContain('PRIV-9991');
      expect(diag).not.toContain('BUTTER COOKIE');
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it('Britannia header resilience: tolerates extra columns, reordered columns, synonym renames, and page-2-only headers; enforces minRequiredHeaderShare and reports TABLE_NOT_FOUND cleanly', async () => {
    // 1. Extra columns + reordered columns + synonym titles + header on Page 2 ONLY
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const p1 = doc.addPage([760, 500]);
    await drawTableRow(p1, font, 460, [{ x: 30, text: 'COVER SUMMARY PAGE: PARTY DESK COPY ONLY' }], 9);
    await drawTableRow(p1, font, 435, [{ x: 30, text: 'GSTIN: 23BBBBB1111B1Z2 DISPATCH NOTES' }], 9);

    const p2 = doc.addPage([760, 500]);
    // Different column order + renamed synonyms + extra unmapped "Promo Flag" column
    await drawTableRow(p2, font, 450, [
      { x: 20, text: 'Sl.No.' },
      { x: 70, text: 'Total Amt' },
      { x: 140, text: 'Basic Rate' },
      { x: 210, text: 'Particulars' },
      { x: 350, text: 'Promo Flag' },
      { x: 430, text: 'Billed Qty' },
      { x: 510, text: 'Pkts / Unit' },
      { x: 590, text: 'Unit MRP' },
    ], 7);
    await drawTableRow(p2, font, 425, [
      { x: 22, text: '1' },
      { x: 70, text: '1500.00' },
      { x: 140, text: '500.00' },
      { x: 210, text: 'SYN CRUNCHY RUSK' },
      { x: 350, text: 'SCHEME' },
      { x: 432, text: '3' },
      { x: 512, text: '48' },
      { x: 590, text: '15.00' },
    ], 7);
    await drawTableRow(p2, font, 400, [
      { x: 210, text: 'Grand Total' },
      { x: 70, text: '1500.00' },
    ], 7);

    const pdfBytes = Buffer.from(await doc.save());
    const pages = await extractPdfPagesFromBuffer(pdfBytes);
    const parsed = detectAndParsePdfTablePages(pages);

    expect(parsed.needsColumnMapping).toBe(false);
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.lines[0].descriptionPrinted).toBe('SYN CRUNCHY RUSK');
    expect(parsed.lines[0].quantityUnits).toBe(3);
    expect(parsed.lines[0].ratePerUnitPaise).toBe(50000);
    expect(parsed.lines[0].packetsPerUnit).toBe(48);
    expect(parsed.lines[0].mrpPaise).toBe(1500);
    expect(parsed.lines[0].grossValuePaise).toBe(150000);
    expect(parsed.headerDiagnostics?.candidateHeaderBand?.pageNumber).toBe(2);
    expect(parsed.headerDiagnostics?.unmatchedHeaderLabels).toContain('promo flag');

    // 2. Configurable minRequiredHeaderShare check: if rate is missing and minRequiredHeaderShare=1 -> mapping required; with minRequiredHeaderShare=0.66 -> allowed!
    const docPartial = await PDFDocument.create();
    const fontPartial = await docPartial.embedFont(StandardFonts.Helvetica);
    const pp = docPartial.addPage([680, 420]);
    await drawTableRow(pp, fontPartial, 380, [
      { x: 20, text: 'Sr. No.' },
      { x: 70, text: 'Description' },
      { x: 260, text: 'Qty' },
      { x: 330, text: 'Gross Value' },
    ], 8);
    await drawTableRow(pp, fontPartial, 355, [
      { x: 20, text: '1' },
      { x: 70, text: 'SYN PACK' },
      { x: 260, text: '2' },
      { x: 330, text: '800.00' },
    ], 8);
    const partialPages = await extractPdfPagesFromBuffer(Buffer.from(await docPartial.save()));
    const strictPartial = detectAndParsePdfTablePages(partialPages);
    expect(strictPartial.needsColumnMapping).toBe(true);
    const relaxedPartial = detectAndParsePdfTablePages(partialPages, {
      pageRules: { minRequiredHeaderShare: 0.66 },
    });
    expect(relaxedPartial.needsColumnMapping).toBe(false);
    expect(relaxedPartial.lines).toHaveLength(1);

    // 3. No table header at all -> throws TableNotFoundError, and --diagnose prints clean structural report without crashing or leaking text
    const docEmptyTable = await PDFDocument.create();
    const fontEmpty = await docEmptyTable.embedFont(StandardFonts.Helvetica);
    const pe = docEmptyTable.addPage([600, 400]);
    await drawTableRow(pe, fontEmpty, 360, [{ x: 30, text: 'PRIVATE NARRATIVE LETTER NO TABLE' }], 9);
    const emptyBytes = Buffer.from(await docEmptyTable.save());
    const emptyPages = await extractPdfPagesFromBuffer(emptyBytes);
    expect(() => detectAndParsePdfTablePages(emptyPages)).toThrow(TableNotFoundError);

    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    try {
      const inspectedEmpty = await inspectInvoiceBufferRedacted({
        buffer: emptyBytes,
        fileName: 'no-table-narrative.pdf',
      });
      expect(inspectedEmpty.failingChecks[0]?.code).toBe('TABLE_NOT_FOUND');
      const diagEmpty = formatRedactedInspectionOutput(inspectedEmpty, { diagnose: true });
      expect(diagEmpty).toContain('Candidate Header Band: not found');
      expect(diagEmpty).toContain('Missing Required Fields: description, qty, rate');
      expect(diagEmpty).not.toContain('PRIVATE NARRATIVE LETTER');
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it('Reproduces Britannia concatenated header tokens ("Discount Taxable TO SGST", "Unit No. of", tiny punctuation next to "Pack Code / Cat"): splits cleanly into distinct slots without duplicateFields', () => {
    // Construct PdfPageTokens directly simulating pdfjs emitting wide multi-column header tokens
    // and punctuation orphan near "Pack Code / Cat" matching the real 980pt landscape table geometry.
    const page1Tokens = [
      // Row 14 (top of header band, y=500)
      { str: 'Sr.', x: 8, y: 500, width: 12, height: 7 },
      { str: 'Pack Code', x: 40, y: 500, width: 25, height: 7 },
      { str: 'Var Pack Desc', x: 123, y: 500, width: 74, height: 7 },
      { str: 'HSN Code', x: 248, y: 500, width: 48, height: 7 },
      { str: 'Batch No', x: 309, y: 500, width: 44, height: 7 },
      { str: 'MRP/', x: 366, y: 500, width: 24, height: 7 },
      { str: 'GST', x: 401, y: 500, width: 20, height: 7 },
      { str: 'No. of', x: 452, y: 500, width: 24, height: 7 },
      { str: 'Qty in', x: 480, y: 500, width: 26, height: 7 },
      { str: 'Rate/', x: 515, y: 500, width: 26, height: 7 },
      { str: 'Base', x: 562, y: 500, width: 25, height: 7 },
      { str: 'Discnt', x: 608, y: 500, width: 27, height: 7 },
      { str: 'Discount Taxable TO SGST', x: 645, y: 500, width: 125, height: 7 },
      { str: 'SGST', x: 780, y: 500, width: 32, height: 7 },
      { str: 'CGST', x: 824, y: 500, width: 26, height: 7 },
      { str: 'CGST', x: 861, y: 500, width: 32, height: 7 },
      { str: 'Gross Value', x: 908, y: 500, width: 55, height: 7 },

      // Row 15 (middle of header band, y=490)
      { str: 'No.', x: 8, y: 490, width: 12, height: 7 },
      { str: '(', x: 35.6, y: 490, width: 2.7, height: 7 },
      { str: 'Cat)', x: 42, y: 490, width: 22, height: 7 },
      { str: 'Pack', x: 366, y: 490, width: 24, height: 7 },
      { str: 'Disc', x: 401, y: 490, width: 20, height: 7 },
      { str: 'Unit   PKT/', x: 429, y: 490, width: 47, height: 7 },
      { str: 'Units', x: 480, y: 490, width: 26, height: 7 },
      { str: 'Unit', x: 515, y: 490, width: 26, height: 7 },
      { str: 'Value', x: 562, y: 490, width: 25, height: 7 },
      { str: 'Rs', x: 608, y: 490, width: 18, height: 7 },
      { str: '%', x: 758, y: 490, width: 10, height: 7 },
      { str: 'Amount', x: 780, y: 490, width: 34, height: 7 },
      { str: '%', x: 832, y: 490, width: 10, height: 7 },
      { str: 'Amount', x: 861, y: 490, width: 34, height: 7 },

      // Row 16 (bottom of header band, y=480)
      { str: 'Unit', x: 454, y: 480, width: 22, height: 7 },

      // Item Row 1 (y=455)
      { str: '1', x: 10, y: 455, width: 6, height: 7 },
      { str: 'CODE-101', x: 38, y: 455, width: 30, height: 7 },
      { str: 'SYN BUTTER COOKIE 60G', x: 123, y: 455, width: 90, height: 7 },
      { str: '19053100', x: 250, y: 455, width: 35, height: 7 },
      { str: 'B01', x: 312, y: 455, width: 20, height: 7 },
      { str: '10.00', x: 368, y: 455, width: 22, height: 7 },
      { str: '0.00', x: 403, y: 455, width: 18, height: 7 },
      { str: 'CAS', x: 430, y: 455, width: 16, height: 7 },
      { str: '120', x: 456, y: 455, width: 16, height: 7 },
      { str: '2', x: 488, y: 455, width: 8, height: 7 },
      { str: '500.00', x: 517, y: 455, width: 24, height: 7 },
      { str: '1000.00', x: 562, y: 455, width: 30, height: 7 },
      { str: '0.00', x: 610, y: 455, width: 18, height: 7 },
      { str: '0.00', x: 650, y: 455, width: 20, height: 7 },
      { str: '1000.00', x: 700, y: 455, width: 30, height: 7 },
      { str: '2.50', x: 752, y: 455, width: 16, height: 7 },
      { str: '25.00', x: 785, y: 455, width: 22, height: 7 },
      { str: '2.50', x: 830, y: 455, width: 16, height: 7 },
      { str: '25.00', x: 865, y: 455, width: 22, height: 7 },
      { str: '1050.00', x: 912, y: 455, width: 32, height: 7 },

      // Total row (y=430)
      { str: 'Total', x: 123, y: 430, width: 25, height: 7 },
      { str: '1050.00', x: 912, y: 430, width: 32, height: 7 },
    ];

    const parsed = detectAndParsePdfTablePages([{ pageNumber: 1, tokens: page1Tokens, rows: [] }]);
    expect(parsed.needsColumnMapping).toBe(false);
    expect(parsed.templateKey).toBe('LAYOUT_A_EXPLICIT');
    expect(parsed.lines).toHaveLength(1);
    const l = parsed.lines[0];
    expect(l.supplierItemCode).toBe('CODE-101');
    expect(l.descriptionPrinted).toBe('SYN BUTTER COOKIE 60G');
    expect(l.uom).toBe('CAS');
    expect(l.packetsPerUnit).toBe(120);
    expect(l.quantityUnits).toBe(2);
    expect(l.ratePerUnitPaise).toBe(50000);
    expect(l.taxableValuePaise).toBe(100000);
    expect(l.sgstPercent).toBe(2.5);
    expect(l.sgstPaise).toBe(2500);
    expect(l.cgstPercent).toBe(2.5);
    expect(l.cgstPaise).toBe(2500);
    expect(l.grossValuePaise).toBe(105000);
    expect(parsed.printedTableTotalPaise).toBe(105000);
    // Ensure distinct columns were created cleanly with no merged mega-column
    expect(parsed.headerDiagnostics?.headerCells.length).toBeGreaterThanOrEqual(19);
    expect(parsed.headerDiagnostics?.headerCells.some((c) => c.matchedFieldKey === 'uom')).toBe(true);
    expect(parsed.headerDiagnostics?.headerCells.some((c) => c.matchedFieldKey === 'sgstPct')).toBe(true);
    expect(parsed.headerDiagnostics?.headerCells.some((c) => c.matchedFieldKey === 'taxableValue')).toBe(true);
  });

  it('ignores Page 3 HSN/GST summary table (grossValue @ x=902.1) after valid Page 1 Britannia 20-col header instead of failing strict column check', () => {
    const p1HeaderAndItem = [
      { str: 'Sr', x: 10, y: 510, width: 10, height: 7 },
      { str: 'No', x: 10, y: 500, width: 10, height: 7 },
      { str: 'Pack Code', x: 30, y: 510, width: 32, height: 7 },
      { str: 'Cat', x: 40, y: 500, width: 14, height: 7 },
      { str: 'Var Pack Desc', x: 123, y: 505, width: 74, height: 7 },
      { str: 'HSN Code', x: 250, y: 505, width: 42, height: 7 },
      { str: 'Batch No', x: 310, y: 505, width: 40, height: 7 },
      { str: 'MRP', x: 372, y: 510, width: 18, height: 7 },
      { str: 'Pack', x: 372, y: 500, width: 18, height: 7 },
      { str: 'Qty', x: 412, y: 505, width: 14, height: 7 },
      { str: 'UOM', x: 440, y: 505, width: 18, height: 7 },
      { str: 'Pack Qty', x: 472, y: 505, width: 28, height: 7 },
      { str: 'Rate/Unit', x: 516, y: 505, width: 34, height: 7 },
      { str: 'Base Value', x: 562, y: 505, width: 40, height: 7 },
      { str: 'Taxable Value', x: 695, y: 505, width: 48, height: 7 },
      { str: 'SGST%', x: 752, y: 505, width: 22, height: 7 },
      { str: 'SGST Amt', x: 785, y: 505, width: 34, height: 7 },
      { str: 'CGST%', x: 830, y: 505, width: 22, height: 7 },
      { str: 'CGST Amt', x: 865, y: 505, width: 34, height: 7 },
      { str: 'Gross Value', x: 912, y: 505, width: 42, height: 7 },
      // Item 1 on Page 1
      { str: '1', x: 12, y: 460, width: 6, height: 7 },
      { str: 'BR-01', x: 32, y: 460, width: 24, height: 7 },
      { str: 'SYN GOLD DIGESTIVE 100G', x: 123, y: 460, width: 100, height: 7 },
      { str: '19053100', x: 250, y: 460, width: 34, height: 7 },
      { str: 'B01', x: 312, y: 460, width: 18, height: 7 },
      { str: '20.00', x: 370, y: 460, width: 22, height: 7 },
      { str: '2', x: 414, y: 460, width: 8, height: 7 },
      { str: 'CAS', x: 440, y: 460, width: 18, height: 7 },
      { str: '60', x: 478, y: 460, width: 10, height: 7 },
      { str: '500.00', x: 518, y: 460, width: 24, height: 7 },
      { str: '1000.00', x: 565, y: 460, width: 30, height: 7 },
      { str: '1000.00', x: 698, y: 460, width: 30, height: 7 },
      { str: '2.50', x: 754, y: 460, width: 16, height: 7 },
      { str: '25.00', x: 787, y: 460, width: 22, height: 7 },
      { str: '2.50', x: 832, y: 460, width: 16, height: 7 },
      { str: '25.00', x: 867, y: 460, width: 22, height: 7 },
      { str: '1050.00', x: 916, y: 460, width: 32, height: 7 },
    ];

    const p2ContinuationItemsAndTotal = [
      // Page 2 has NO repeated header; directly continues items 2 and 3 + Total row
      { str: '2', x: 12, y: 740, width: 6, height: 7 },
      { str: 'BR-02', x: 32, y: 740, width: 24, height: 7 },
      { str: 'SYN CREAM CRACKER 50G', x: 123, y: 740, width: 96, height: 7 },
      { str: '19053100', x: 250, y: 740, width: 34, height: 7 },
      { str: 'B02', x: 312, y: 740, width: 18, height: 7 },
      { str: '10.00', x: 370, y: 740, width: 22, height: 7 },
      { str: '3', x: 414, y: 740, width: 8, height: 7 },
      { str: 'CAS', x: 440, y: 740, width: 18, height: 7 },
      { str: '120', x: 476, y: 740, width: 14, height: 7 },
      { str: '600.00', x: 518, y: 740, width: 24, height: 7 },
      { str: '1800.00', x: 565, y: 740, width: 30, height: 7 },
      { str: '1800.00', x: 698, y: 740, width: 30, height: 7 },
      { str: '2.50', x: 754, y: 740, width: 16, height: 7 },
      { str: '45.00', x: 787, y: 740, width: 22, height: 7 },
      { str: '2.50', x: 832, y: 740, width: 16, height: 7 },
      { str: '45.00', x: 867, y: 740, width: 22, height: 7 },
      { str: '1890.00', x: 916, y: 740, width: 32, height: 7 },

      { str: 'Total', x: 123, y: 710, width: 24, height: 7 },
      { str: '2940.00', x: 916, y: 710, width: 32, height: 7 },
    ];

    const p3HsnTaxSummaryOnly = [
      // Secondary HSN / GST summary table (NO description, qty, rate; Total sits at xCenter=902.1)
      { str: 'HSN Code', x: 120, y: 740, width: 42, height: 7 },
      { str: 'Taxable Value', x: 360, y: 740, width: 52, height: 7 },
      { str: 'CGST%', x: 520, y: 740, width: 26, height: 7 },
      { str: 'CGST Amt', x: 590, y: 740, width: 38, height: 7 },
      { str: 'SGST%', x: 690, y: 740, width: 26, height: 7 },
      { str: 'SGST Amt', x: 760, y: 740, width: 38, height: 7 },
      { str: 'Total', x: 889.1, y: 740, width: 26, height: 7 },

      { str: '19053100', x: 120, y: 720, width: 36, height: 7 },
      { str: '2800.00', x: 360, y: 720, width: 32, height: 7 },
      { str: '2.50', x: 520, y: 720, width: 16, height: 7 },
      { str: '70.00', x: 590, y: 720, width: 22, height: 7 },
      { str: '2.50', x: 690, y: 720, width: 16, height: 7 },
      { str: '70.00', x: 760, y: 720, width: 22, height: 7 },
      { str: '2940.00', x: 889.1, y: 720, width: 32, height: 7 },
    ];

    const parsed = detectAndParsePdfTablePages([
      { pageNumber: 1, tokens: p1HeaderAndItem, rows: [] },
      { pageNumber: 2, tokens: p2ContinuationItemsAndTotal, rows: [] },
      { pageNumber: 3, tokens: p3HsnTaxSummaryOnly, rows: [] },
    ]);

    expect(parsed.needsColumnMapping).toBe(false);
    expect(parsed.templateKey).toBe('LAYOUT_A_EXPLICIT');
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0].serialNo).toBe(1);
    expect(parsed.lines[0].grossValuePaise).toBe(105000);
    expect(parsed.lines[1].serialNo).toBe(2);
    expect(parsed.lines[1].descriptionPrinted).toBe('SYN CREAM CRACKER 50G');
    expect(parsed.lines[1].grossValuePaise).toBe(189000);
    expect(parsed.printedTableTotalPaise).toBe(294000);
    expect(parsed.unclassifiedRowsCount).toBe(0);
    expect(parsed.unattachedValueRows?.length ?? 0).toBe(0);
    expect(parsed.columnXPositions?.some((c) => c.key === 'description')).toBe(true);
    const grossCol = parsed.columnXPositions?.find((c) => c.key === 'grossValue');
    expect(grossCol?.xCenter).toBeGreaterThan(915);
  });

  it('parses Page 2 items above an in-page HSN summary table and stops cleanly before summary rows', () => {
    const p1HeaderAndItem = [
      { str: 'Sr No', x: 10, y: 505, width: 22, height: 7 },
      { str: 'Var Pack Desc', x: 123, y: 505, width: 74, height: 7 },
      { str: 'HSN Code', x: 250, y: 505, width: 42, height: 7 },
      { str: 'MRP', x: 372, y: 505, width: 18, height: 7 },
      { str: 'Qty', x: 412, y: 505, width: 14, height: 7 },
      { str: 'Rate', x: 516, y: 505, width: 22, height: 7 },
      { str: 'Taxable Value', x: 695, y: 505, width: 48, height: 7 },
      { str: 'Gross Value', x: 912, y: 505, width: 42, height: 7 },
      { str: '1', x: 12, y: 460, width: 6, height: 7 },
      { str: 'SYN BUTTER BITE 100G', x: 123, y: 460, width: 90, height: 7 },
      { str: '19053100', x: 250, y: 460, width: 34, height: 7 },
      { str: '10.00', x: 370, y: 460, width: 22, height: 7 },
      { str: '1', x: 414, y: 460, width: 8, height: 7 },
      { str: '400.00', x: 516, y: 460, width: 24, height: 7 },
      { str: '400.00', x: 698, y: 460, width: 24, height: 7 },
      { str: '420.00', x: 916, y: 460, width: 24, height: 7 },
    ];

    const p2ItemAboveSummaryAndHsnTableBelow = [
      // Continuation item #2 at top of Page 2 (no repeated item header on Page 2)
      { str: '2', x: 12, y: 740, width: 6, height: 7 },
      { str: 'SYN GOOD DAY 50G', x: 123, y: 740, width: 82, height: 7 },
      { str: '19053100', x: 250, y: 740, width: 34, height: 7 },
      { str: '20.00', x: 370, y: 740, width: 22, height: 7 },
      { str: '2', x: 414, y: 740, width: 8, height: 7 },
      { str: '500.00', x: 516, y: 740, width: 24, height: 7 },
      { str: '1000.00', x: 698, y: 740, width: 30, height: 7 },
      { str: '1050.00', x: 916, y: 740, width: 30, height: 7 },

      // Item table closing Total right above HSN summary
      { str: 'Total', x: 123, y: 715, width: 24, height: 7 },
      { str: '1470.00', x: 916, y: 715, width: 30, height: 7 },

      // HSN/GST tax summary table starts mid-page on Page 2
      { str: 'HSN Code', x: 120, y: 680, width: 42, height: 7 },
      { str: 'Taxable Value', x: 360, y: 680, width: 52, height: 7 },
      { str: 'CGST%', x: 520, y: 680, width: 26, height: 7 },
      { str: 'SGST%', x: 640, y: 680, width: 26, height: 7 },
      { str: 'Total', x: 889.1, y: 680, width: 26, height: 7 },
      { str: '19053100', x: 120, y: 660, width: 36, height: 7 },
      { str: '1400.00', x: 360, y: 660, width: 30, height: 7 },
      { str: '2.50', x: 520, y: 660, width: 16, height: 7 },
      { str: '2.50', x: 640, y: 660, width: 16, height: 7 },
      { str: '1470.00', x: 889.1, y: 660, width: 30, height: 7 },
    ];

    const parsed = detectAndParsePdfTablePages([
      { pageNumber: 1, tokens: p1HeaderAndItem, rows: [] },
      { pageNumber: 2, tokens: p2ItemAboveSummaryAndHsnTableBelow, rows: [] },
    ]);

    expect(parsed.needsColumnMapping).toBe(false);
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0].grossValuePaise).toBe(42000);
    expect(parsed.lines[1].descriptionPrinted).toBe('SYN GOOD DAY 50G');
    expect(parsed.lines[1].grossValuePaise).toBe(105000);
    expect(parsed.printedTableTotalPaise).toBe(147000);
    expect(parsed.unclassifiedRowsCount).toBe(0);
    expect(parsed.unattachedValueRows?.length ?? 0).toBe(0);
  });

  it('builds clean shop-facing display_name by expanding abbreviations, title-casing, dropping trailing lone noise and redundant pack-count suffixes, while keeping size text', () => {
    const abbrs = {
      GD: 'Good Day',
      MG: 'Marie Gold',
      LH: 'Little Hearts',
      SYN: 'Synthetic Brand',
    };
    expect(buildDefaultDisplayName('GD BUTTER 50G 60PK 1', abbrs, 60)).toBe(
      'Good Day Butter 50g'
    );
    expect(buildDefaultDisplayName('MG CLASSIC WHEAT 80GM 1', abbrs, 48)).toBe(
      'Marie Gold Classic Wheat 80gm'
    );
    expect(buildDefaultDisplayName('LH SUGAR CRUNCH 35G 120PKTS', abbrs, 120)).toBe(
      'Little Hearts Sugar Crunch 35g'
    );
    expect(buildDefaultDisplayName('GDX SPECIAL DRINK 500ML 24PCS 1', abbrs, 24)).toBe(
      'Gdx Special Drink 500ml'
    );
    expect(buildDefaultDisplayName('SYN ORANGE JUICE 1L', abbrs, 12)).toBe(
      'Synthetic Brand Orange Juice 1L'
    );
  });

  it('suggests existing brand subgroup ONLY from longest known prefix or first word matching that brand and never invents 2-word subgroups', () => {
    const brandA = 'brand_a';
    const brandB = 'brand_b';
    const subgroups = [
      { id: 'sg_1', brand_id: brandA, name: 'Butter', normalized_name: 'butter' },
      { id: 'sg_2', brand_id: brandA, name: 'Good Day', normalized_name: 'good day' },
      { id: 'sg_3', brand_id: brandB, name: 'Crunch', normalized_name: 'crunch' },
    ];

    expect(
      suggestExistingBrandSubgroup({
        description: 'Good Day Cashew 60g',
        brandId: brandA,
        existingSubgroups: subgroups,
        longestKnownPrefix: 'Good Day',
      })
    ).toEqual({ id: 'sg_2', name: 'Good Day' });

    expect(
      suggestExistingBrandSubgroup({
        description: 'Butter Wafer 50g',
        brandId: brandA,
        existingSubgroups: subgroups,
        longestKnownPrefix: null,
      })
    ).toEqual({ id: 'sg_1', name: 'Butter' });

    // First word belongs to brandB only -> MUST NOT match for brandA
    expect(
      suggestExistingBrandSubgroup({
        description: 'Crunch Chips 30g',
        brandId: brandA,
        existingSubgroups: subgroups,
        longestKnownPrefix: null,
      })
    ).toBeNull();

    // Unrecognized words -> MUST NOT invent "Mystery Wafer"
    expect(
      suggestExistingBrandSubgroup({
        description: 'Mystery Wafer 40g',
        brandId: brandA,
        existingSubgroups: subgroups,
        longestKnownPrefix: null,
      })
    ).toBeNull();
  });

  it('extracts Total row quantity and flags QUANTITY_TOTAL_MISMATCH in redacted inspection & --diagnose when mismatched', async () => {
    const csvMismatch = [
      'Sr,Description,Qty,UOM,Pkts,MRP,Rate,Total',
      '1,SYN BISCUIT 50G 60PK RS10,4,CBB,60,10,400.00,1600.00',
      '2,SYN COOKIE 50G 60PK RS10,6,CBB,60,10,400.00,2400.00',
      'Total,,12,,,,,4000.00',
    ].join('\n');

    const insp = await inspectInvoiceBufferRedacted({
      buffer: Buffer.from(csvMismatch, 'utf8'),
      fileName: 'qty_mismatch.csv',
    });
    expect(insp.printedTotalQuantity).toBe(12);
    expect(insp.sumOfLineQuantities).toBe(10);
    expect(insp.failingChecks.some((c) => c.code === 'QUANTITY_TOTAL_MISMATCH')).toBe(true);
    const diagText = formatRedactedInspectionOutput(insp, { diagnose: true });
    expect(diagText).toContain('QUANTITY_TOTAL_MISMATCH');
    expect(diagText).toContain('printedTotalQty=12, sumOfLineQtys=10, match=MISMATCH');

    const csvMatch = csvMismatch.replace('Total,,12,,,,,4000.00', 'Total,,10,,,,,4000.00');
    const inspOk = await inspectInvoiceBufferRedacted({
      buffer: Buffer.from(csvMatch, 'utf8'),
      fileName: 'qty_ok.csv',
    });
    expect(inspOk.printedTotalQuantity).toBe(10);
    expect(inspOk.sumOfLineQuantities).toBe(10);
    expect(inspOk.failingChecks.some((c) => c.code === 'QUANTITY_TOTAL_MISMATCH')).toBe(false);
  });

  it('parses non-zero GST disc, Discnt Rs, and Discount columns cleanly and formats unambiguous dates in EN/HI', () => {
    const tokens = [
      { str: 'Sr No', x: 10, y: 505, width: 22, height: 7 },
      { str: 'Var Pack Desc', x: 90, y: 505, width: 70, height: 7 },
      { str: 'MRP', x: 240, y: 505, width: 18, height: 7 },
      { str: 'GST Disc', x: 280, y: 505, width: 32, height: 7 },
      { str: 'UOM', x: 330, y: 505, width: 18, height: 7 },
      { str: 'No of Pkt Unit', x: 370, y: 505, width: 46, height: 7 },
      { str: 'Qty', x: 430, y: 505, width: 14, height: 7 },
      { str: 'Rate', x: 470, y: 505, width: 20, height: 7 },
      { str: 'Base Value', x: 520, y: 505, width: 40, height: 7 },
      { str: 'Discnt Rs', x: 580, y: 505, width: 36, height: 7 },
      { str: 'Discount', x: 635, y: 505, width: 34, height: 7 },
      { str: 'Taxable TO', x: 690, y: 505, width: 44, height: 7 },
      { str: 'SGST Amt', x: 750, y: 505, width: 34, height: 7 },
      { str: 'CGST Amt', x: 800, y: 505, width: 34, height: 7 },
      { str: 'Gross Value', x: 860, y: 505, width: 44, height: 7 },

      // Qty=5, Rate=500 -> Base=2500.00; GST Disc=25.00, Discnt Rs=50.00, Discount=25.00 -> total disc=100.00 -> Taxable=2400.00 -> SGST=60, CGST=60 -> Gross=2520.00
      { str: '1', x: 12, y: 460, width: 6, height: 7 },
      { str: 'SYN BUTTER COOKIES 50G', x: 90, y: 460, width: 95, height: 7 },
      { str: '10.00', x: 240, y: 460, width: 22, height: 7 },
      { str: '25.00', x: 280, y: 460, width: 22, height: 7 },
      { str: 'CBB', x: 330, y: 460, width: 18, height: 7 },
      { str: '60', x: 380, y: 460, width: 10, height: 7 },
      { str: '5', x: 432, y: 460, width: 8, height: 7 },
      { str: '500.00', x: 470, y: 460, width: 24, height: 7 },
      { str: '2500.00', x: 520, y: 460, width: 30, height: 7 },
      { str: '50.00', x: 580, y: 460, width: 22, height: 7 },
      { str: '25.00', x: 635, y: 460, width: 22, height: 7 },
      { str: '2400.00', x: 690, y: 460, width: 30, height: 7 },
      { str: '60.00', x: 750, y: 460, width: 22, height: 7 },
      { str: '60.00', x: 800, y: 460, width: 22, height: 7 },
      { str: '2520.00', x: 860, y: 460, width: 30, height: 7 },

      { str: 'Total', x: 90, y: 430, width: 24, height: 7 },
      { str: '5', x: 432, y: 430, width: 8, height: 7 },
      { str: '2520.00', x: 860, y: 430, width: 30, height: 7 },
    ];

    const parsed = detectAndParsePdfTablePages([{ pageNumber: 1, tokens, rows: [] }]);
    expect(parsed.lines).toHaveLength(1);
    const l = parsed.lines[0];
    expect(l.discountDetail.schemeDiscountPaise).toBe(2500);
    expect(l.discountDetail.cashDiscountPaise).toBe(5000);
    expect(l.discountDetail.disc_extra_1).toBe(2500);
    expect(l.discountPaise).toBe(10000);
    expect(l.baseValuePaise).toBe(250000);
    expect(l.taxableValuePaise).toBe(240000);
    expect(l.grossValuePaise).toBe(252000);
    expect(parsed.printedTableTotalPaise).toBe(252000);
    expect(parsed.printedTotalQuantity).toBe(5);

    expect(formatUnambiguousDate('2026-12-04', 'en')).toBe('4 Dec 2026');
    expect(formatUnambiguousDate('2026-12-04', 'hi')).toBe('4 दिस॰ 2026');
  });

  it('auto-detects Layout B Yellow Diamond PDF strictly from file headings even when tieBreakerTemplate is Layout A', () => {
    const layoutBTokens = [
      { str: 'Sr No', x: 10, y: 505, width: 22, height: 7 },
      { str: 'Description of Goods', x: 60, y: 505, width: 88, height: 7 },
      { str: 'HSN', x: 220, y: 505, width: 20, height: 7 },
      { str: 'Qty', x: 260, y: 505, width: 16, height: 7 },
      { str: 'Unit', x: 300, y: 505, width: 18, height: 7 },
      { str: 'Unit Price', x: 340, y: 505, width: 42, height: 7 },
      { str: 'Tax %', x: 400, y: 505, width: 24, height: 7 },
      { str: 'Net Value', x: 450, y: 505, width: 38, height: 7 },
      { str: 'CGST', x: 510, y: 505, width: 24, height: 7 },
      { str: 'SGST', x: 560, y: 505, width: 24, height: 7 },
      { str: 'Total', x: 615, y: 505, width: 24, height: 7 },

      { str: '1', x: 12, y: 460, width: 6, height: 7 },
      { str: 'SYN MASALA CHIPS 60PKT RS5', x: 60, y: 460, width: 120, height: 7 },
      { str: '21069099', x: 220, y: 460, width: 34, height: 7 },
      { str: '3', x: 262, y: 460, width: 8, height: 7 },
      { str: 'BOX', x: 300, y: 460, width: 18, height: 7 },
      { str: '240.00', x: 340, y: 460, width: 26, height: 7 },
      { str: '2.5/2.5', x: 400, y: 460, width: 26, height: 7 },
      { str: '720.00', x: 450, y: 460, width: 26, height: 7 },
      { str: '18.00', x: 510, y: 460, width: 22, height: 7 },
      { str: '18.00', x: 560, y: 460, width: 22, height: 7 },
      { str: '756.00', x: 615, y: 460, width: 26, height: 7 },

      { str: 'Total', x: 60, y: 430, width: 24, height: 7 },
      { str: '3', x: 262, y: 430, width: 8, height: 7 },
      { str: '756.00', x: 615, y: 430, width: 26, height: 7 },
    ];

    const parsed = detectAndParsePdfTablePages([{ pageNumber: 1, tokens: layoutBTokens, rows: [] }], {
      tieBreakerTemplate: 'LAYOUT_A_EXPLICIT',
    });
    expect(parsed.needsColumnMapping).toBe(false);
    expect(parsed.detectedLayoutKey).toBe('LAYOUT_B_EMBEDDED');
    expect(parsed.templateKey).toBe('LAYOUT_B_EMBEDDED');
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.lines[0].packetsPerUnit).toBe(60);
    expect(parsed.lines[0].mrpPaise).toBe(500);
    expect(parsed.printedTableTotalPaise).toBe(75600);
  });

  it('continues across headerless continuation pages when Page 2 begins on a decimal values row and repeatHeaderOnEveryPage is true', () => {
    const p1Tokens = [
      { str: 'Sr No', x: 14, y: 700, width: 20, height: 7 },
      { str: 'Description', x: 60, y: 700, width: 60, height: 7 },
      { str: 'HSN', x: 170, y: 700, width: 20, height: 7 },
      { str: 'Qty', x: 210, y: 700, width: 16, height: 7 },
      { str: 'UOM', x: 245, y: 700, width: 20, height: 7 },
      { str: 'Unit Price', x: 285, y: 700, width: 35, height: 7 },
      { str: 'Tax %', x: 330, y: 700, width: 24, height: 7 },
      { str: 'Net Value', x: 375, y: 700, width: 38, height: 7 },
      { str: 'CGST', x: 425, y: 700, width: 24, height: 7 },
      { str: 'SGST', x: 470, y: 700, width: 24, height: 7 },
      { str: 'Total', x: 540, y: 700, width: 24, height: 7 },

      { str: '1', x: 16, y: 660, width: 6, height: 7 },
      { str: 'SYN AURORA CHIPS 60PKT RS5', x: 60, y: 660, width: 100, height: 7 },
      { str: '21069099', x: 170, y: 660, width: 30, height: 7 },
      { str: '2', x: 212, y: 660, width: 8, height: 7 },
      { str: 'BOX', x: 245, y: 660, width: 18, height: 7 },
      { str: '240.00', x: 285, y: 660, width: 26, height: 7 },
      { str: '2.5/2.5', x: 330, y: 660, width: 26, height: 7 },
      { str: '480.00', x: 375, y: 660, width: 26, height: 7 },
      { str: '12.00', x: 425, y: 660, width: 22, height: 7 },
      { str: '12.00', x: 470, y: 660, width: 22, height: 7 },
      { str: '504.00', x: 540, y: 660, width: 26, height: 7 },
    ];

    // Page 2 has NO header band and begins with split item #2 (desc line, then >=4 decimal value tokens) + item #3
    const p2Tokens = [
      { str: '2', x: 16, y: 740, width: 6, height: 7 },
      { str: 'SYN ORION PUFFS MASALA', x: 60, y: 740, width: 100, height: 7 },
      { str: '21069099', x: 170, y: 730, width: 30, height: 7 },
      { str: '1', x: 212, y: 730, width: 8, height: 7 },
      { str: 'BOX', x: 245, y: 730, width: 18, height: 7 },
      { str: '240.00', x: 285, y: 730, width: 26, height: 7 },
      { str: '2.5/2.5', x: 330, y: 730, width: 26, height: 7 },
      { str: '240.00', x: 375, y: 730, width: 26, height: 7 },
      { str: '6.00', x: 425, y: 730, width: 22, height: 7 },
      { str: '6.00', x: 470, y: 730, width: 22, height: 7 },
      { str: '252.00', x: 540, y: 730, width: 26, height: 7 },
      { str: '60 PKT RS5', x: 60, y: 720, width: 60, height: 7 },

      { str: '3', x: 16, y: 690, width: 6, height: 7 },
      { str: 'SYN ZENITH RINGS 48PKT RS10', x: 60, y: 690, width: 100, height: 7 },
      { str: '21069099', x: 170, y: 690, width: 30, height: 7 },
      { str: '3', x: 212, y: 690, width: 8, height: 7 },
      { str: 'BOX', x: 245, y: 690, width: 18, height: 7 },
      { str: '240.00', x: 285, y: 690, width: 26, height: 7 },
      { str: '2.5/2.5', x: 330, y: 690, width: 26, height: 7 },
      { str: '720.00', x: 375, y: 690, width: 26, height: 7 },
      { str: '18.00', x: 425, y: 690, width: 22, height: 7 },
      { str: '18.00', x: 470, y: 690, width: 22, height: 7 },
      { str: '756.00', x: 540, y: 690, width: 26, height: 7 },
    ];

    // Page 3 has item #4 and the printed Total row
    const p3Tokens = [
      { str: '4', x: 16, y: 740, width: 6, height: 7 },
      { str: 'SYN KIRAN CRISP 60PKT RS5', x: 60, y: 740, width: 100, height: 7 },
      { str: '21069099', x: 170, y: 740, width: 30, height: 7 },
      { str: '4', x: 212, y: 740, width: 8, height: 7 },
      { str: 'BOX', x: 245, y: 740, width: 18, height: 7 },
      { str: '240.00', x: 285, y: 740, width: 26, height: 7 },
      { str: '2.5/2.5', x: 330, y: 740, width: 26, height: 7 },
      { str: '960.00', x: 375, y: 740, width: 26, height: 7 },
      { str: '24.00', x: 425, y: 740, width: 22, height: 7 },
      { str: '24.00', x: 470, y: 740, width: 22, height: 7 },
      { str: '1008.00', x: 540, y: 740, width: 26, height: 7 },

      { str: 'Total', x: 60, y: 700, width: 24, height: 7 },
      { str: '10', x: 212, y: 700, width: 10, height: 7 },
      { str: '2520.00', x: 540, y: 700, width: 30, height: 7 },
    ];

    const parsed = detectAndParsePdfTablePages(
      [
        { pageNumber: 1, tokens: p1Tokens, rows: [] },
        { pageNumber: 2, tokens: p2Tokens, rows: [] },
        { pageNumber: 3, tokens: p3Tokens, rows: [] },
      ],
      {
        templateOverride: 'LAYOUT_B_EMBEDDED',
        pageRules: { repeatHeaderOnEveryPage: true },
      }
    );

    expect(parsed.lines.map((l) => l.serialNo)).toEqual([1, 2, 3, 4]);
    expect(parsed.lines[1].packetsPerUnit).toBe(60);
    expect(parsed.lines[1].mrpPaise).toBe(500);
    expect(parsed.printedTableTotalPaise).toBe(252000);
    expect(parsed.printedTotalQuantity).toBe(10);
  });
});
