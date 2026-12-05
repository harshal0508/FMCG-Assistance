import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { checkRateLimit } from '@/lib/rate-limit';
import { logAuditEvent } from '@/lib/services/audit';
import { Role, SupplierInvoiceStatus } from '@prisma/client';
import {
  extractPdfPagesFromBuffer,
  NoTextLayerPdfError,
} from '@/lib/services/supplier-invoice/pdf-extractor';
import {
  detectAndParsePdfTablePages,
  parseCsvToGrid,
  parseGenericTabularGrid,
  parseXlsxBufferToGrid,
  SupplierLayoutVersionCandidate,
  TableNotFoundError,
} from '@/lib/services/supplier-invoice/table-parser';
import { matchLinesAndRunChecks } from '@/lib/services/supplier-invoice/matching-and-checks';
import {
  CsvColumnMap,
  DEFAULT_TEMPLATE_PAGE_RULES,
  ParsedTableResult,
  SavedLayoutColumnMap,
  TemplateKey,
} from '@/lib/services/supplier-invoice/types';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB strict limit

export async function POST(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  // Rate limit uploads: 20 per minute per tenant
  const rl = await checkRateLimit(`supplier_invoice_upload:${auth.tenantId}`, 20, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Please retry in ${rl.resetSeconds} seconds.` },
      { status: 429 }
    );
  }

  let supplierId = '';
  let referenceNumber = '';

  try {
    const formData = await req.formData();
    supplierId = String(formData.get('supplierId') || '').trim();
    referenceNumber = String(formData.get('referenceNumber') || '').trim();
    const invoiceDateRaw = String(formData.get('invoiceDate') || '').trim();
    const columnMapJsonRaw = formData.get('columnMapJson')
      ? String(formData.get('columnMapJson'))
      : null;
    const rawHeadersJsonRaw = formData.get('rawHeadersJson')
      ? String(formData.get('rawHeadersJson'))
      : null;
    const saveColumnMap = String(formData.get('saveColumnMap') || '') === 'true';
    const previewOnly = String(formData.get('previewOnly') || '') === 'true';
    const fileEntry = formData.get('file');

    if (!supplierId) {
      return NextResponse.json({ error: 'Supplier is required.' }, { status: 400 });
    }
    if (!referenceNumber || referenceNumber.length > 80) {
      return NextResponse.json(
        { error: 'Invoice reference number is required (max 80 characters).' },
        { status: 400 }
      );
    }
    if (!fileEntry || typeof fileEntry === 'string') {
      return NextResponse.json({ error: 'Invoice file is required.' }, { status: 400 });
    }

    const file = fileEntry as File;
    if (file.size === 0) {
      return NextResponse.json({ error: 'Uploaded file is empty.' }, { status: 400 });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'File exceeds the maximum allowed size of 5 MB.' },
        { status: 413 }
      );
    }

    const invoiceDate = invoiceDateRaw ? new Date(invoiceDateRaw) : new Date();
    if (Number.isNaN(invoiceDate.getTime())) {
      return NextResponse.json({ error: 'Invalid invoice date.' }, { status: 400 });
    }

    const supplier = await prisma.supplier.findFirst({
      where: { id: supplierId, tenant_id: auth.tenantId! },
      include: {
        prefix_rules: { select: { prefix: true } },
        layout_versions: {
          orderBy: { version_number: 'desc' },
          select: {
            id: true,
            version_number: true,
            base_template_key: true,
            header_signature_json: true,
            column_map_json: true,
          },
        },
      },
    });
    if (!supplier) {
      return NextResponse.json({ error: 'Supplier not found.' }, { status: 404 });
    }
    if (!supplier.default_brand_id && !supplier.multi_brand) {
      return NextResponse.json(
        {
          error: 'Please select a default brand for this supplier before importing.',
          code: 'DEFAULT_BRAND_REQUIRED',
        },
        { status: 400 }
      );
    }

    // Check existing invoice under exact (tenant_id, supplier_id, reference_number)
    const [existingSameRef, priorInvoicesCount] = await Promise.all([
      previewOnly
        ? Promise.resolve(null)
        : prisma.supplierInvoice.findFirst({
            where: {
              tenant_id: auth.tenantId!,
              supplier_id: supplier.id,
              reference_number: referenceNumber,
            },
            select: { id: true, status: true },
          }),
      prisma.supplierInvoice.count({
        where: {
          tenant_id: auth.tenantId!,
          supplier_id: supplier.id,
          status: { not: SupplierInvoiceStatus.REVERSED },
          ...(previewOnly ? {} : { reference_number: { not: referenceNumber } }),
        },
      }),
    ]);

    if (
      existingSameRef &&
      (existingSameRef.status === SupplierInvoiceStatus.COMMITTED ||
        existingSameRef.status === SupplierInvoiceStatus.REVERSED)
    ) {
      await logAuditEvent({
        tenantId: auth.tenantId!,
        actorUserId: auth.userId!,
        action: 'SUPPLIER_INVOICE_PARSE_REJECTED',
        targetEntity: 'SupplierInvoice',
        targetId: existingSameRef.id,
        afterState: {
          supplierId: supplier.id,
          referenceNumber,
          reason: `DUPLICATE_REFERENCE_${existingSameRef.status}`,
        },
      });
      return NextResponse.json(
        {
          error: `Duplicate invoice: supplier reference "${referenceNumber}" already exists with status ${existingSameRef.status}.`,
          code: 'DUPLICATE_REFERENCE',
          existingInvoiceId: existingSameRef.id,
          existingStatus: existingSameRef.status,
        },
        { status: 409 }
      );
    }

    const fileName = (file.name || '').toLowerCase();
    const mimeType = (file.type || '').toLowerCase();

    // Explicitly refuse images/photos — no OCR
    if (
      mimeType.startsWith('image/') ||
      /\.(png|jpg|jpeg|webp|gif|bmp|tiff|heic)$/.test(fileName)
    ) {
      return NextResponse.json(
        {
          error:
            'Image and photo invoices are not supported yet. Please upload a text-based PDF, Excel (.xlsx), or CSV file.',
          code: 'UNSUPPORTED_IMAGE_NO_OCR',
        },
        { status: 400 }
      );
    }

    // Read file into memory ONLY — never written to disk or storage
    const arrayBuf = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);

    let legacyPrefixes: string[] = [];
    try {
      const prefixMap = JSON.parse(supplier.brand_prefix_map_json || '{}');
      legacyPrefixes = Object.keys(prefixMap);
    } catch {}
    const knownPrefixes = Array.from(
      new Set([...supplier.prefix_rules.map((r) => r.prefix), ...legacyPrefixes])
    );

    const savedVersions: SupplierLayoutVersionCandidate[] = supplier.layout_versions.map((lv) => {
      let headerSig: string[] = [];
      let colMap: SavedLayoutColumnMap = {};
      try {
        headerSig = JSON.parse(lv.header_signature_json || '[]');
      } catch {}
      try {
        colMap = JSON.parse(lv.column_map_json || '{}');
      } catch {}
      return {
        id: lv.id,
        versionNumber: lv.version_number,
        baseTemplateKey: (lv.base_template_key as TemplateKey) || 'LAYOUT_A_EXPLICIT',
        headerSignature: Array.isArray(headerSig) ? headerSig : [],
        columnMap: colMap,
      };
    });

    let legacySavedCsvMap: CsvColumnMap | null = null;
    try {
      const parsedMap = JSON.parse(supplier.csv_column_map_json || '{}');
      if (parsedMap && parsedMap.description && parsedMap.quantity && parsedMap.rate) {
        legacySavedCsvMap = parsedMap;
      }
    } catch {}

    let overrideLegacyCsvMap: CsvColumnMap | null = null;
    let overrideSavedLayoutMap: SavedLayoutColumnMap | null = null;
    if (columnMapJsonRaw) {
      try {
        const parsedOverride = JSON.parse(columnMapJsonRaw);
        if (parsedOverride && typeof parsedOverride === 'object') {
          if (parsedOverride.indexMap || parsedOverride.headerMap) {
            overrideSavedLayoutMap = parsedOverride as SavedLayoutColumnMap;
          } else {
            overrideLegacyCsvMap = parsedOverride as CsvColumnMap;
          }
        }
      } catch {
        return NextResponse.json({ error: 'Invalid columnMapJson payload.' }, { status: 400 });
      }
    }

    let rawHeadersForSave: string[] = [];
    if (rawHeadersJsonRaw) {
      try {
        const arr = JSON.parse(rawHeadersJsonRaw);
        if (Array.isArray(arr)) rawHeadersForSave = arr.map(String);
      } catch {}
    }

    const isPdf = mimeType === 'application/pdf' || fileName.endsWith('.pdf');
    const isXlsx =
      mimeType.includes('spreadsheet') ||
      mimeType.includes('excel') ||
      fileName.endsWith('.xlsx');
    const isCsv =
      mimeType === 'text/csv' || mimeType === 'application/csv' || fileName.endsWith('.csv');

    if (!isPdf && !isXlsx && !isCsv) {
      return NextResponse.json(
        {
          error:
            'Unsupported file format. Please upload a text-based PDF, Excel (.xlsx), or CSV file.',
        },
        { status: 400 }
      );
    }

    const requestedTemplateRaw = String(formData.get('templateKey') || '').trim();
    const isAutoMode = !requestedTemplateRaw || requestedTemplateRaw === 'AUTO';
    let selectedVersionOverride: SupplierLayoutVersionCandidate | null = null;
    if (requestedTemplateRaw.startsWith('VERSION:')) {
      const verId = requestedTemplateRaw.slice('VERSION:'.length);
      selectedVersionOverride = savedVersions.find((v) => v.id === verId) || null;
      if (!selectedVersionOverride) {
        return NextResponse.json({ error: 'Selected layout version not found.' }, { status: 400 });
      }
    }
    const validTemplates: TemplateKey[] = ['LAYOUT_A_EXPLICIT', 'LAYOUT_B_EMBEDDED', 'GENERIC_TABULAR'];
    if (
      !isAutoMode &&
      !selectedVersionOverride &&
      !validTemplates.includes(requestedTemplateRaw as TemplateKey)
    ) {
      return NextResponse.json({ error: 'Invalid invoice layout selected.' }, { status: 400 });
    }

    let customPageRules: Partial<typeof DEFAULT_TEMPLATE_PAGE_RULES['LAYOUT_A_EXPLICIT']> = {};
    try {
      const cfg = JSON.parse(supplier.page_config_json || '{}');
      if (cfg && typeof cfg === 'object') {
        customPageRules = cfg;
      }
    } catch {}

    let parsed: ParsedTableResult;
    const effectiveLayoutMapOverride =
      overrideSavedLayoutMap || (selectedVersionOverride ? selectedVersionOverride.columnMap : null);

    if (isPdf) {
      if (!isAutoMode && !selectedVersionOverride && requestedTemplateRaw === 'GENERIC_TABULAR') {
        return NextResponse.json(
          {
            error:
              'Please choose Auto-detect, Britannia style, or Yellow Diamond style for PDF invoices.',
          },
          { status: 400 }
        );
      }
      const pages = await extractPdfPagesFromBuffer(buffer, customPageRules.yRowMergeTolerancePts);
      const explicitTemplateOverride = selectedVersionOverride
        ? selectedVersionOverride.baseTemplateKey === 'LAYOUT_B_EMBEDDED'
          ? 'LAYOUT_B_EMBEDDED'
          : 'LAYOUT_A_EXPLICIT'
        : !isAutoMode &&
          (requestedTemplateRaw === 'LAYOUT_A_EXPLICIT' ||
            requestedTemplateRaw === 'LAYOUT_B_EMBEDDED')
        ? requestedTemplateRaw
        : null;
      const tieBreakerTemplate =
        supplier.template_key === 'LAYOUT_B_EMBEDDED' ? 'LAYOUT_B_EMBEDDED' : 'LAYOUT_A_EXPLICIT';
      parsed = detectAndParsePdfTablePages(pages, {
        templateOverride: explicitTemplateOverride,
        tieBreakerTemplate,
        savedVersions,
        savedColumnMapOverride: effectiveLayoutMapOverride,
        knownPrefixes,
        pageRules: customPageRules,
      });
      if (selectedVersionOverride && !parsed.layoutVersionId) {
        parsed.layoutVersionId = selectedVersionOverride.id;
        parsed.layoutVersionNumber = selectedVersionOverride.versionNumber;
      }
    } else if (isXlsx) {
      const grid = await parseXlsxBufferToGrid(buffer);
      parsed = parseGenericTabularGrid(grid, overrideLegacyCsvMap || (isAutoMode ? null : legacySavedCsvMap), {
        knownPrefixes,
        savedVersions,
        savedLayoutColumnMap: effectiveLayoutMapOverride,
      });
    } else {
      const csvText = buffer.toString('utf8');
      const grid = parseCsvToGrid(csvText);
      parsed = parseGenericTabularGrid(grid, overrideLegacyCsvMap || (isAutoMode ? null : legacySavedCsvMap), {
        knownPrefixes,
        savedVersions,
        savedLayoutColumnMap: effectiveLayoutMapOverride,
      });
    }

    if (parsed.needsColumnMapping) {
      return NextResponse.json({
        needsColumnMapping: true,
        detectedLayoutKey: parsed.detectedLayoutKey || parsed.templateKey,
        matchedRequiredColumns: parsed.matchedRequiredColumns ?? 0,
        totalRequiredColumns: parsed.totalRequiredColumns ?? 3,
        reason: parsed.columnMappingReason || "This file's columns have changed.",
        rawHeaders: parsed.rawHeaders || parsed.availableHeaders || [],
        rawTableRows: parsed.rawTableRows || [],
        availableHeaders: parsed.availableHeaders || parsed.rawHeaders || [],
        previewRows: parsed.previewRows || [],
      });
    }

    const { lines, checks } = await matchLinesAndRunChecks({
      tenantId: auth.tenantId!,
      supplier,
      referenceNumber,
      parsed,
      excludeInvoiceId: existingSameRef?.id,
      hasPriorInvoices: priorInvoicesCount > 0,
    });

    const checksPayload = {
      ...checks,
      matchedRequiredColumns: parsed.matchedRequiredColumns ?? 3,
      totalRequiredColumns: parsed.totalRequiredColumns ?? 3,
    };

    if (previewOnly) {
      return NextResponse.json({
        previewOnly: true,
        detectedLayoutKey: parsed.detectedLayoutKey || parsed.templateKey,
        matchedRequiredColumns: checksPayload.matchedRequiredColumns,
        totalRequiredColumns: checksPayload.totalRequiredColumns,
        templateKey: parsed.templateKey,
        printedTableTotalPaise: parsed.printedTableTotalPaise,
        printedTotalQuantity: parsed.printedTotalQuantity ?? null,
        lines: lines.slice(0, 15),
        lineCount: lines.length,
        checks: checksPayload,
      });
    }

    // Persist DRAFT invoice + lines (+ create new SupplierLayoutVersion if mapping saved C3) inside transaction
    const result = await prisma.$transaction(async (tx) => {
      let createdLayoutVersionId: string | null = parsed.layoutVersionId || null;
      let createdLayoutVersionNumber: number | null = parsed.layoutVersionNumber || null;

      if (saveColumnMap && (overrideSavedLayoutMap || overrideLegacyCsvMap)) {
        const latestVer = await tx.supplierLayoutVersion.findFirst({
          where: { tenant_id: auth.tenantId!, supplier_id: supplier.id },
          orderBy: { version_number: 'desc' },
          select: { version_number: true },
        });
        const nextVersion = (latestVer?.version_number || 0) + 1;
        const headerSig =
          rawHeadersForSave.length > 0
            ? rawHeadersForSave
            : parsed.rawHeaders || parsed.availableHeaders || [];
        const versionMapObj = overrideSavedLayoutMap || {
          baseTemplateKey: parsed.templateKey,
          csvColumnMap: overrideLegacyCsvMap,
        };

        const lv = await tx.supplierLayoutVersion.create({
          data: {
            tenant_id: auth.tenantId!,
            supplier_id: supplier.id,
            version_number: nextVersion,
            base_template_key: parsed.templateKey,
            header_signature_json: JSON.stringify(headerSig),
            column_map_json: JSON.stringify(versionMapObj),
            created_by_user_id: auth.userId!,
          },
        });
        createdLayoutVersionId = lv.id;
        createdLayoutVersionNumber = lv.version_number;
      }

      // Remember last used layout per supplier as default (A1) & legacy csv map if used
      await tx.supplier.update({
        where: { id: supplier.id },
        data: {
          template_key: parsed.templateKey,
          ...(overrideLegacyCsvMap && saveColumnMap
            ? { csv_column_map_json: JSON.stringify(overrideLegacyCsvMap) }
            : {}),
        },
      });

      let invId: string;
      if (existingSameRef && existingSameRef.status === SupplierInvoiceStatus.DRAFT) {
        await tx.supplierInvoiceLine.deleteMany({
          where: { invoice_id: existingSameRef.id, tenant_id: auth.tenantId! },
        });
        const updatedInv = await tx.supplierInvoice.update({
          where: { id: existingSameRef.id },
          data: {
            invoice_date: invoiceDate,
            printed_table_total_paise: parsed.printedTableTotalPaise,
            printed_total_quantity: parsed.printedTotalQuantity ?? null,
            table_fingerprint: parsed.tableFingerprint,
            template_key: parsed.templateKey,
            detected_layout_key: parsed.detectedLayoutKey || parsed.templateKey,
            layout_version_id: createdLayoutVersionId,
            legacy_brand_model_warning: false,
            duplicate_copies_detected: parsed.duplicateCopiesDetected,
            copies_count: parsed.copiesCount,
            checks_json: JSON.stringify(checksPayload),
            group_summary_json: JSON.stringify(parsed.groupSummary || []),
            ignored_empty_rows_count: parsed.ignoredEmptyRowsCount ?? 0,
            ignored_rows_json: JSON.stringify(parsed.ignoredNonItemRows || []),
          },
        });
        invId = updatedInv.id;
      } else {
        const createdInv = await tx.supplierInvoice.create({
          data: {
            tenant_id: auth.tenantId!,
            supplier_id: supplier.id,
            reference_number: referenceNumber,
            invoice_date: invoiceDate,
            printed_table_total_paise: parsed.printedTableTotalPaise,
            printed_total_quantity: parsed.printedTotalQuantity ?? null,
            table_fingerprint: parsed.tableFingerprint,
            status: SupplierInvoiceStatus.DRAFT,
            template_key: parsed.templateKey,
            detected_layout_key: parsed.detectedLayoutKey || parsed.templateKey,
            layout_version_id: createdLayoutVersionId,
            legacy_brand_model_warning: false,
            duplicate_copies_detected: parsed.duplicateCopiesDetected,
            copies_count: parsed.copiesCount,
            checks_json: JSON.stringify(checksPayload),
            group_summary_json: JSON.stringify(parsed.groupSummary || []),
            ignored_empty_rows_count: parsed.ignoredEmptyRowsCount ?? 0,
            ignored_rows_json: JSON.stringify(parsed.ignoredNonItemRows || []),
            created_by_user_id: auth.userId!,
          },
        });
        invId = createdInv.id;
      }

      if (lines.length > 0) {
        await tx.supplierInvoiceLine.createMany({
          data: lines.map((l) => ({
            tenant_id: auth.tenantId!,
            invoice_id: invId,
            serial_no: l.serialNo,
            supplier_item_code: l.supplierItemCode,
            description_printed: l.descriptionPrinted,
            display_name: l.displayName,
            brand_id: l.brandId,
            subgroup_id: l.subgroupId,
            detected_prefix: l.detectedPrefix,
            sub_group: l.subGroup,
            pack_size: l.packSize,
            extra_pack_info: l.extraPackInfo,
            packets_per_unit: l.packetsPerUnit,
            packets_confirmed: l.packetsConfirmed,
            source_page_number: l.sourcePageNumber,
            source_row_index: l.sourceRowIndex,
            empty_column_slots_json: JSON.stringify(l.emptyColumnSlots || []),
            mrp_paise: l.mrpPaise,
            hsn_code: l.hsnCode,
            batch_number: l.batchNumber,
            quantity_units: l.quantityUnits,
            uom: l.uom,
            base_unit: l.baseUnit,
            quantity_base: l.quantityBase,
            rate_per_unit_paise: l.ratePerUnitPaise,
            base_value_paise: l.baseValuePaise,
            discount_paise: l.discountPaise,
            discount_detail_json: l.discountDetailJson,
            taxable_value_paise: l.taxableValuePaise,
            sgst_percent: l.sgstPercent,
            sgst_paise: l.sgstPaise,
            cgst_percent: l.cgstPercent,
            cgst_paise: l.cgstPaise,
            igst_percent: l.igstPercent,
            igst_paise: l.igstPaise,
            tax_text: l.taxText,
            gross_value_paise: l.grossValuePaise,
            matched_product_id: l.matchedProductId,
            line_status: l.lineStatus,
            flags_json: JSON.stringify(l.flags),
            computed_cost_per_base_unit_paise: l.computedCostPerBaseUnitPaise,
            suggested_ptr_paise: l.suggestedPtrPaise,
            target_ptr_paise: l.targetPtrPaise,
            target_visible_to_retailers: l.targetVisibleToRetailers,
            target_daily_max_limit: l.targetDailyMaxLimit,
          })),
        });
      }

      return { invId, createdLayoutVersionId, createdLayoutVersionNumber };
    });

    if (saveColumnMap && result.createdLayoutVersionId) {
      await logAuditEvent({
        tenantId: auth.tenantId!,
        actorUserId: auth.userId!,
        action: 'SUPPLIER_LAYOUT_VERSION_CREATED',
        targetEntity: 'SupplierLayoutVersion',
        targetId: result.createdLayoutVersionId,
        afterState: {
          supplierId: supplier.id,
          versionNumber: result.createdLayoutVersionNumber,
          baseTemplateKey: parsed.templateKey,
        },
      });
    }

    // Audit metadata ONLY — zero file content, raw descriptions, or header/footer text (A8: masked pack shapes only)
    const unrecognisedPackShapes = lines
      .filter((l) => l.flags.includes('UNRECOGNISED_PACK_FORMAT'))
      .map((l) => ({
        serialNo: l.serialNo,
        maskedShape: l.maskedShape,
      }));
    await logAuditEvent({
      tenantId: auth.tenantId!,
      actorUserId: auth.userId!,
      action: 'SUPPLIER_INVOICE_PARSED',
      targetEntity: 'SupplierInvoice',
      targetId: result.invId,
      afterState: {
        supplierId: supplier.id,
        referenceNumber,
        detectedLayoutKey: parsed.detectedLayoutKey || parsed.templateKey,
        layoutVersionId: result.createdLayoutVersionId,
        lineCount: lines.length,
        ignoredEmptyRowsCount: parsed.ignoredEmptyRowsCount ?? 0,
        duplicateCopiesDetected: parsed.duplicateCopiesDetected,
        hasBlockingErrors: checks.hasBlockingErrors,
        ...(unrecognisedPackShapes.length > 0 ? { unrecognisedPackShapes } : {}),
      },
    });

    return NextResponse.json({
      success: true,
      invoiceId: result.invId,
      detectedLayoutKey: parsed.detectedLayoutKey || parsed.templateKey,
      matchedRequiredColumns: checksPayload.matchedRequiredColumns,
      totalRequiredColumns: checksPayload.totalRequiredColumns,
      usualLayoutKey: supplier.template_key,
      hasPriorInvoices: priorInvoicesCount > 0,
      layoutVersionNumber: result.createdLayoutVersionNumber,
      needsColumnMapping: false,
      duplicateCopiesDetected: parsed.duplicateCopiesDetected,
      copiesCount: parsed.copiesCount,
      lineCount: lines.length,
      checks: checksPayload,
    });
  } catch (err: any) {
    if (err instanceof NoTextLayerPdfError) {
      await logAuditEvent({
        tenantId: auth.tenantId!,
        actorUserId: auth.userId!,
        action: 'SUPPLIER_INVOICE_PARSE_REJECTED',
        targetEntity: 'SupplierInvoice',
        targetId: supplierId || 'unknown',
        afterState: { supplierId, referenceNumber, reason: 'NO_TEXT_LAYER' },
      });
      return NextResponse.json({ error: err.message, code: 'NO_TEXT_LAYER' }, { status: 422 });
    }
    if (err instanceof TableNotFoundError) {
      await logAuditEvent({
        tenantId: auth.tenantId!,
        actorUserId: auth.userId!,
        action: 'SUPPLIER_INVOICE_PARSE_REJECTED',
        targetEntity: 'SupplierInvoice',
        targetId: supplierId || 'unknown',
        afterState: { supplierId, referenceNumber, reason: 'TABLE_NOT_FOUND' },
      });
      return NextResponse.json({ error: err.message, code: 'TABLE_NOT_FOUND' }, { status: 422 });
    }
    console.error('[POST /api/distributor/supplier-invoices/parse] Error:', err);
    return NextResponse.json({ error: 'Failed to parse supplier invoice.' }, { status: 500 });
  }
}
