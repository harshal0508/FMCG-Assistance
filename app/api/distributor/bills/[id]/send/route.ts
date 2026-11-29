import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { SESSION_COOKIE_NAME, validateServerSession } from '@/lib/services/session';
import { BillEventType } from '@prisma/client';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const rawToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const authSession = rawToken ? await validateServerSession(rawToken) : null;

    // Find bill by bill id, bill number, or order id
    const bill = await prisma.bill.findFirst({
      where: {
        OR: [{ id }, { bill_number: id }, { order_id: id }],
      },
      include: {
        shop: true,
        tenant: true,
      },
    });

    if (!bill) {
      return NextResponse.json({ error: 'Bill not found' }, { status: 404 });
    }

    if (authSession && authSession.tenantId && authSession.tenantId !== bill.tenant_id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      // Body is optional
    }

    const now = new Date();

    const event = await prisma.billEvent.create({
      data: {
        tenant_id: bill.tenant_id,
        bill_id: bill.id,
        event_type: BillEventType.SENT,
        actor_user_id: authSession?.userId || null,
        metadata_json: JSON.stringify({
          sent_via: body.sentVia || 'WHATSAPP_LINK',
          sent_at: now.toISOString(),
          shop_phone: bill.shop.phone,
          gst_mode: body.gstMode || 'STANDARD_BILL',
          total_paise: body.totalPaise || bill.total_paise,
        }),
        created_at: now,
      },
    });

    return NextResponse.json({
      success: true,
      sentAt: now.toISOString(),
      billNumber: bill.bill_number,
      eventId: event.id,
    });
  } catch (error: any) {
    console.error('Error recording bill sent event:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to record bill send event' },
      { status: 500 }
    );
  }
}
