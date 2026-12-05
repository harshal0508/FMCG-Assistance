import { NextRequest, NextResponse } from 'next/server';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { Role } from '@prisma/client';
import {
  InvoiceCommitError,
  reverseSupplierInvoiceAtomic,
} from '@/lib/services/supplier-invoice/commit-and-reverse';

export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
  // Sensitive action: requires fresh PIN unlock within last 5 minutes
  const auth = await authenticateDistributorRequest(req, {
    requiredRole: Role.OWNER,
    sensitiveAction: true,
  });
  if (!auth.authorized) return auth.response!;

  try {
    const result = await reverseSupplierInvoiceAtomic({
      tenantId: auth.tenantId!,
      invoiceId: context.params.id,
      actorUserId: auth.userId!,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    if (err instanceof InvoiceCommitError) {
      return NextResponse.json(
        { error: err.message, ...(err.details || {}) },
        { status: err.statusCode }
      );
    }
    console.error('[POST /api/distributor/supplier-invoices/[id]/reverse] Error:', err);
    return NextResponse.json({ error: 'Failed to reverse supplier invoice.' }, { status: 500 });
  }
}
