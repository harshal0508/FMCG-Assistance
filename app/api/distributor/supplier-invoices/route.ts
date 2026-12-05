import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { Role, SupplierInvoiceStatus } from '@prisma/client';

export async function GET(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get('status');
    const supplierId = searchParams.get('supplierId');
    const oldDraftsOnly = searchParams.get('oldDrafts') === 'true';
    const q = searchParams.get('q')?.trim();

    const where: any = {
      tenant_id: auth.tenantId!,
    };

    if (oldDraftsOnly) {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      where.status = SupplierInvoiceStatus.DRAFT;
      where.OR = [
        { created_at: { lt: sevenDaysAgo } },
        { legacy_brand_model_warning: true },
      ];
    } else if (
      statusParam &&
      (statusParam === SupplierInvoiceStatus.DRAFT ||
        statusParam === SupplierInvoiceStatus.COMMITTED ||
        statusParam === SupplierInvoiceStatus.REVERSED)
    ) {
      where.status = statusParam;
    }

    if (supplierId) {
      where.supplier_id = supplierId;
    }

    if (q) {
      where.reference_number = { contains: q, mode: 'insensitive' };
    }

    const invoices = await prisma.supplierInvoice.findMany({
      where,
      orderBy: [{ invoice_date: 'desc' }, { created_at: 'desc' }],
      include: {
        supplier: {
          select: { id: true, name: true, template_key: true },
        },
        _count: {
          select: { lines: true },
        },
      },
      take: 100,
    });

    return NextResponse.json({
      invoices: invoices.map((inv) => {
        let checksSummary = { items: [], hasBlockingErrors: false, allErrorsAcknowledged: true };
        try {
          checksSummary = JSON.parse(inv.checks_json || '{}');
        } catch {}

        return {
          id: inv.id,
          supplierId: inv.supplier_id,
          supplierName: inv.supplier.name,
          templateKey: inv.template_key,
          detectedLayoutKey: inv.detected_layout_key,
          legacyBrandModelWarning: inv.legacy_brand_model_warning,
          referenceNumber: inv.reference_number,
          invoiceDate: inv.invoice_date,
          printedTableTotalPaise: inv.printed_table_total_paise,
          status: inv.status,
          duplicateCopiesDetected: inv.duplicate_copies_detected,
          copiesCount: inv.copies_count,
          lineCount: inv._count.lines,
          checksSummary,
          createdAt: inv.created_at,
          committedAt: inv.committed_at,
          reversedAt: inv.reversed_at,
        };
      }),
    });
  } catch (err) {
    console.error('[GET /api/distributor/supplier-invoices] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
