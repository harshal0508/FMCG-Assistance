import { describe, it, expect } from 'vitest';
import { prisma } from '@/lib/db/prisma';
import { POST } from '@/app/api/distributor/bills/[id]/send/route';
import { NextRequest } from 'next/server';
import { BillEventType } from '@prisma/client';

describe('Distributor Bill Send to Retailer API', () => {
  it('returns 404 if bill does not exist', async () => {
    const req = new NextRequest('http://localhost/api/distributor/bills/nonexistent-id/send', {
      method: 'POST',
      body: JSON.stringify({ gstMode: 'GST_INVOICE' }),
    });

    const res = await POST(req, { params: { id: 'nonexistent-id' } });
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toBe('Bill not found');
  });

  it('records BillEvent SENT with audit metadata and returns success', async () => {
    // Find an existing bill from seed data
    const bill = await prisma.bill.findFirst({
      include: { tenant: true, shop: true },
    });

    if (!bill) {
      console.warn('Skipping test: No bill found in test DB');
      return;
    }

    const req = new NextRequest(`http://localhost/api/distributor/bills/${bill.id}/send`, {
      method: 'POST',
      body: JSON.stringify({
        gstMode: 'GST_INVOICE',
        totalPaise: bill.total_paise,
        sentVia: 'WHATSAPP_LINK',
      }),
    });

    const res = await POST(req, { params: { id: bill.id } });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.sentAt).toBeDefined();
    expect(data.billNumber).toBe(bill.bill_number);
    expect(data.eventId).toBeDefined();

    // Verify database record
    const event = await prisma.billEvent.findUnique({
      where: { id: data.eventId },
    });
    expect(event).not.toBeNull();
    expect(event?.bill_id).toBe(bill.id);
    expect(event?.event_type).toBe(BillEventType.SENT);

    const meta = JSON.parse(event?.metadata_json || '{}');
    expect(meta.sent_via).toBe('WHATSAPP_LINK');
    expect(meta.gst_mode).toBe('GST_INVOICE');
    expect(meta.total_paise).toBe(bill.total_paise);
  });
});
