import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { logAuditEvent } from '@/lib/services/audit';
import { Role, SupplierInvoiceStatus } from '@prisma/client';

/**
 * A7: Discard Draft (DRAFT status only — committed invoices can only be reversed, never deleted).
 * Records the owner's reason cleanly in the immutable audit log.
 */
export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const invoiceId = context.params.id;
    const body = await req.json().catch(() => ({}));
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

    if (!reason || reason.length < 3) {
      return NextResponse.json(
        { error: 'A discard reason (minimum 3 characters) is required.' },
        { status: 400 }
      );
    }

    const existing = await prisma.supplierInvoice.findFirst({
      where: { id: invoiceId, tenant_id: auth.tenantId! },
      select: {
        id: true,
        supplier_id: true,
        reference_number: true,
        status: true,
        legacy_brand_model_warning: true,
      },
    });

    if (!existing) {
      return NextResponse.json({ error: 'Supplier invoice not found.' }, { status: 404 });
    }

    if (existing.status !== SupplierInvoiceStatus.DRAFT) {
      return NextResponse.json(
        {
          error: `Only DRAFT invoices can be discarded (current status: ${existing.status}). Committed invoices can only be reversed.`,
        },
        { status: 409 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.supplierInvoiceLine.deleteMany({
        where: { invoice_id: existing.id, tenant_id: auth.tenantId! },
      });
      await tx.supplierInvoice.delete({
        where: { id: existing.id },
      });
    });

    await logAuditEvent({
      tenantId: auth.tenantId!,
      actorUserId: auth.userId!,
      action: 'SUPPLIER_INVOICE_DRAFT_DISCARDED',
      targetEntity: 'SupplierInvoice',
      targetId: existing.id,
      beforeState: {
        supplierId: existing.supplier_id,
        referenceNumber: existing.reference_number,
        status: existing.status,
        legacyBrandModelWarning: existing.legacy_brand_model_warning,
      },
      afterState: {
        discarded: true,
        reason,
      },
    });

    return NextResponse.json({
      success: true,
      discardedId: existing.id,
      reason,
    });
  } catch (err) {
    console.error('[POST /api/distributor/supplier-invoices/[id]/discard] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
