import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { logAuditEvent } from '@/lib/services/audit';
import { Role, SupplierInvoiceStatus } from '@prisma/client';
import {
  computeTableFingerprint,
  generateCsvFallbackTemplate,
} from '@/lib/services/supplier-invoice/table-parser';
import { detectDescriptionPrefix } from '@/lib/services/supplier-invoice/description-parser';
import { matchLinesAndRunChecks } from '@/lib/services/supplier-invoice/matching-and-checks';
import { ParsedInvoiceLine, ParsedTableResult } from '@/lib/services/supplier-invoice/types';

export async function GET(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  const { searchParams } = new URL(req.url);
  if (searchParams.get('template') === 'csv') {
    const csv = generateCsvFallbackTemplate();
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="supplier-inward-template.csv"',
      },
    });
  }

  return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
}

/**
 * C7: Manual Stock Entry Fallback (no PDF/CSV upload needed)
 */
export async function POST(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const body = await req.json();
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    const referenceNumber = typeof body.referenceNumber === 'string' ? body.referenceNumber.trim() : '';
    const invoiceDate = body.invoiceDate ? new Date(body.invoiceDate) : new Date();
    const rawLines = Array.isArray(body.lines) ? body.lines : [];

    if (!supplierId || !referenceNumber) {
      return NextResponse.json(
        { error: 'Supplier and invoice reference number are required.' },
        { status: 400 }
      );
    }
    if (Number.isNaN(invoiceDate.getTime())) {
      return NextResponse.json({ error: 'Invalid invoice date.' }, { status: 400 });
    }
    if (rawLines.length === 0) {
      return NextResponse.json({ error: 'Add at least one line item.' }, { status: 400 });
    }

    const supplier = await prisma.supplier.findFirst({
      where: { id: supplierId, tenant_id: auth.tenantId! },
      include: { prefix_rules: { select: { prefix: true } } },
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

    const existingSameRef = await prisma.supplierInvoice.findFirst({
      where: {
        tenant_id: auth.tenantId!,
        supplier_id: supplier.id,
        reference_number: referenceNumber,
      },
      select: { id: true, status: true },
    });
    if (
      existingSameRef &&
      (existingSameRef.status === SupplierInvoiceStatus.COMMITTED ||
        existingSameRef.status === SupplierInvoiceStatus.REVERSED)
    ) {
      return NextResponse.json(
        { error: `Invoice reference "${referenceNumber}" already exists with status ${existingSameRef.status}.` },
        { status: 409 }
      );
    }

    const knownPrefixes = supplier.prefix_rules.map((r) => r.prefix);
    const parsedLines: ParsedInvoiceLine[] = [];

    rawLines.forEach((row: any, idx: number) => {
      const desc = String(row.description || '').trim();
      const qty = Number(row.quantity) || 0;
      const pkts = Math.max(1, Math.round(Number(row.packetsPerUnit) || 1));
      const ratePaise = Math.max(0, Math.round((Number(row.rateRupees) || 0) * 100));
      const mrpPaise = Number(row.mrpRupees) > 0 ? Math.round(Number(row.mrpRupees) * 100) : null;
      const baseValuePaise = Math.round(qty * ratePaise);
      const uom = String(row.uom || 'CARTON').trim() || 'CARTON';
      const itemCode = row.supplierItemCode ? String(row.supplierItemCode).trim() : null;

      if (!desc || qty <= 0) return;
      parsedLines.push({
        serialNo: idx + 1,
        supplierItemCode: itemCode,
        descriptionPrinted: desc,
        packSize: null,
        packetsPerUnit: pkts,
        mrpPaise,
        hsnCode: null,
        batchNumber: null,
        uom,
        baseUnit: 'packet',
        quantityUnits: qty,
        ratePerUnitPaise: ratePaise,
        baseValuePaise,
        discountPaise: 0,
        discountDetail: {},
        taxableValuePaise: baseValuePaise,
        sgstPercent: 0,
        sgstPaise: 0,
        cgstPercent: 0,
        cgstPaise: 0,
        igstPercent: 0,
        igstPaise: 0,
        taxText: null,
        grossValuePaise: baseValuePaise,
        detectedPrefix: detectDescriptionPrefix(desc, knownPrefixes),
        inferredSubGroup: null,
        flags: mrpPaise ? [] : ['MISSING_MRP'],
      });
    });

    if (parsedLines.length === 0) {
      return NextResponse.json(
        { error: 'Provide valid description and quantity > 0 for manual rows.' },
        { status: 400 }
      );
    }

    const totalPaise = parsedLines.reduce((acc, l) => acc + l.grossValuePaise, 0);
    const parsed: ParsedTableResult = {
      templateKey: 'GENERIC_TABULAR',
      detectedLayoutKey: 'GENERIC_TABULAR',
      lines: parsedLines,
      printedTableTotalPaise: totalPaise,
      groupSummary: [],
      tableFingerprint: computeTableFingerprint(parsedLines),
      duplicateCopiesDetected: false,
      copiesCount: 1,
      missingSerialNumbers: [],
      unclassifiedRowsCount: 0,
      unclassifiedDescriptions: [],
    };

    const { lines, checks } = await matchLinesAndRunChecks({
      tenantId: auth.tenantId!,
      supplier,
      referenceNumber,
      parsed,
      excludeInvoiceId: existingSameRef?.id,
    });

    const invId = await prisma.$transaction(async (tx) => {
      let id: string;
      if (existingSameRef && existingSameRef.status === SupplierInvoiceStatus.DRAFT) {
        await tx.supplierInvoiceLine.deleteMany({
          where: { invoice_id: existingSameRef.id, tenant_id: auth.tenantId! },
        });
        await tx.supplierInvoice.update({
          where: { id: existingSameRef.id },
          data: {
            invoice_date: invoiceDate,
            printed_table_total_paise: totalPaise,
            table_fingerprint: parsed.tableFingerprint,
            template_key: 'GENERIC_TABULAR',
            detected_layout_key: 'GENERIC_TABULAR',
            legacy_brand_model_warning: false,
            checks_json: JSON.stringify(checks),
            group_summary_json: '[]',
          },
        });
        id = existingSameRef.id;
      } else {
        const created = await tx.supplierInvoice.create({
          data: {
            tenant_id: auth.tenantId!,
            supplier_id: supplier.id,
            reference_number: referenceNumber,
            invoice_date: invoiceDate,
            printed_table_total_paise: totalPaise,
            table_fingerprint: parsed.tableFingerprint,
            status: SupplierInvoiceStatus.DRAFT,
            template_key: 'GENERIC_TABULAR',
            detected_layout_key: 'GENERIC_TABULAR',
            legacy_brand_model_warning: false,
            duplicate_copies_detected: false,
            copies_count: 1,
            checks_json: JSON.stringify(checks),
            group_summary_json: '[]',
            created_by_user_id: auth.userId!,
          },
        });
        id = created.id;
      }

      await tx.supplierInvoiceLine.createMany({
        data: lines.map((l) => ({
          tenant_id: auth.tenantId!,
          invoice_id: id,
          serial_no: l.serialNo,
          supplier_item_code: l.supplierItemCode,
          description_printed: l.descriptionPrinted,
          display_name: l.displayName,
          brand_id: l.brandId,
          subgroup_id: l.subgroupId,
          detected_prefix: l.detectedPrefix,
          sub_group: l.subGroup,
          pack_size: l.packSize,
          packets_per_unit: l.packetsPerUnit,
          packets_confirmed: l.packetsConfirmed,
          mrp_paise: l.mrpPaise,
          hsn_code: null,
          batch_number: null,
          quantity_units: l.quantityUnits,
          uom: l.uom,
          base_unit: l.baseUnit,
          quantity_base: l.quantityBase,
          rate_per_unit_paise: l.ratePerUnitPaise,
          base_value_paise: l.baseValuePaise,
          discount_paise: 0,
          discount_detail_json: '{}',
          taxable_value_paise: l.taxableValuePaise,
          sgst_percent: 0,
          sgst_paise: 0,
          cgst_percent: 0,
          cgst_paise: 0,
          igst_percent: 0,
          igst_paise: 0,
          tax_text: null,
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

      return id;
    });

    await logAuditEvent({
      tenantId: auth.tenantId!,
      actorUserId: auth.userId!,
      action: 'SUPPLIER_INVOICE_MANUAL_CREATED',
      targetEntity: 'SupplierInvoice',
      targetId: invId,
      afterState: { supplierId: supplier.id, referenceNumber, lineCount: lines.length },
    });

    return NextResponse.json({ success: true, invoiceId: invId, lineCount: lines.length });
  } catch (err) {
    console.error('[POST /api/distributor/supplier-invoices/manual] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
