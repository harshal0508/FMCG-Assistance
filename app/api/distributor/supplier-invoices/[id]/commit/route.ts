import { NextRequest, NextResponse } from 'next/server';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { Role } from '@prisma/client';
import {
  commitSupplierInvoiceAtomic,
  InvoiceCommitError,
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
    let acknowledgedErrorCodes: string[] = [];
    try {
      const body = await req.json();
      if (Array.isArray(body?.acknowledgedErrorCodes)) {
        acknowledgedErrorCodes = body.acknowledgedErrorCodes.map(String);
      }
    } catch {
      // Empty body allowed when no blocking errors exist
    }

    const result = await commitSupplierInvoiceAtomic({
      tenantId: auth.tenantId!,
      invoiceId: context.params.id,
      actorUserId: auth.userId!,
      acknowledgedErrorCodes,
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
    console.error('[POST /api/distributor/supplier-invoices/[id]/commit] Error:', err);
    return NextResponse.json({ error: 'Failed to commit supplier invoice.' }, { status: 500 });
  }
}
