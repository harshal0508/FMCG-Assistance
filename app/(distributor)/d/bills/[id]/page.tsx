import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { prisma } from '@/lib/db/prisma';
import BillView, { BillData } from '@/components/distributor/bill-view';
import { calculateGstForBill } from '@/lib/services/gst';

export const dynamic = 'force-dynamic';

interface Props {
  params: {
    id: string;
  };
  searchParams?: {
    mode?: string;
    view?: string;
  };
}

export default async function BillDetailPage({ params, searchParams }: Props) {
  const { id } = params;

  // Find bill by bill id, bill number, or order id
  let billRecord = await prisma.bill.findFirst({
    where: {
      OR: [{ id }, { bill_number: id }, { order_id: id }],
    },
    include: {
      tenant: true,
      shop: {
        include: {
          area: true,
        },
      },
      order: {
        include: {
          lines: {
            include: {
              tenant_product: {
                include: {
                  master_product: {
                    include: {
                      category: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
      allocations: true,
      events: {
        where: { event_type: 'SENT' },
        orderBy: { created_at: 'desc' },
        take: 1,
      },
    },
    orderBy: { version: 'desc' },
  });

  // If no existing bill row exists for this order, create or map from the order record
  if (!billRecord) {
    const orderRecord = await prisma.order.findFirst({
      where: {
        OR: [{ id }, { order_number: id }],
      },
      include: {
        tenant: true,
        shop: {
          include: {
            area: true,
          },
        },
        lines: {
          include: {
            tenant_product: {
              include: {
                master_product: {
                  include: {
                    category: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!orderRecord) {
      notFound();
    }

    const calculatedTotalPaise = orderRecord.lines.reduce(
      (sum, l) => sum + l.price_paise_snapshot * l.display_quantity,
      0
    );
    const billNumber = `BILL-${orderRecord.order_number.replace('ORD-', '')}`;
    const upiRef = `tr_${orderRecord.id.slice(-8)}_${Date.now()}`;
    const upiUri = `upi://pay?pa=${encodeURIComponent(
      orderRecord.tenant.upi_id || 'demo@invalid'
    )}&pn=${encodeURIComponent(orderRecord.tenant.name)}&am=${(
      calculatedTotalPaise / 100
    ).toFixed(2)}&cu=INR&tn=${encodeURIComponent(
      `Bill ${billNumber}`
    )}&tr=${encodeURIComponent(upiRef)}`;

    // Create the bill in database so future lookups are indexed
    billRecord = await prisma.bill.create({
      data: {
        tenant_id: orderRecord.tenant_id,
        shop_id: orderRecord.shop_id,
        order_id: orderRecord.id,
        bill_number: billNumber,
        version: 1,
        total_paise: calculatedTotalPaise,
        upi_reference: upiRef,
        upi_string: upiUri,
      },
      include: {
        tenant: true,
        shop: {
          include: {
            area: true,
          },
        },
        order: {
          include: {
            lines: {
              include: {
                tenant_product: {
                  include: {
                    master_product: {
                      include: {
                        category: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
        allocations: true,
        events: true,
      },
    });
  }

  const paidAmountPaise = billRecord.allocations?.reduce((sum, a) => sum + a.amount_paise, 0) || 0;

  let status: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' = 'UNPAID';
  if (paidAmountPaise >= billRecord.total_paise) {
    status = 'PAID';
  } else if (paidAmountPaise > 0) {
    status = 'PARTIALLY_PAID';
  }

  const sentToRetailerAt = billRecord.events?.[0]?.created_at?.toISOString() || null;

  const formatted: BillData = {
    id: billRecord.id,
    billNumber: billRecord.bill_number,
    version: billRecord.version,
    orderNumber: billRecord.order.order_number,
    createdAt: billRecord.created_at.toISOString(),
    status,
    totalPaise: billRecord.total_paise,
    paidAmountPaise,
    upiReference: billRecord.upi_reference,
    upiString: billRecord.upi_string,
    sentToRetailerAt,
    tenant: {
      name: billRecord.tenant.name,
      ownerName: billRecord.tenant.owner_name,
      phone: billRecord.tenant.phone || '9829012345',
      address: billRecord.tenant.address || 'Station Road, Ratlam, MP',
      gstin: billRecord.tenant.gstin,
      enableGst: billRecord.tenant.enable_gst,
      upiId: billRecord.tenant.upi_id || 'demo@invalid',
    },
    shop: {
      id: billRecord.shop.id,
      name: billRecord.shop.name,
      ownerName: billRecord.shop.owner_name,
      shopNumber: billRecord.shop.shop_number,
      phone: billRecord.shop.phone,
      address: billRecord.shop.address,
      areaName: billRecord.shop.area?.name || 'Ratlam',
    },
    lines: billRecord.order.lines.map((l) => ({
      id: l.id,
      name: l.tenant_product.name || l.tenant_product.master_product?.name || 'Item',
      hindiName: l.tenant_product.hindi_name || l.tenant_product.master_product?.hindi_name,
      unit: l.order_unit_name,
      quantity: l.display_quantity,
      ratePaise: l.price_paise_snapshot,
      totalPaise: l.price_paise_snapshot * l.display_quantity,
      categoryName: l.tenant_product.master_product?.category?.name || null,
      subGroup: l.tenant_product.sub_group || null,
    })),
  };

  // Resolve GST mode from URL query or last recorded send event
  let initialGstMode: 'GST_INVOICE' | 'STANDARD_BILL' | undefined;
  if (searchParams?.mode === 'gst') {
    initialGstMode = 'GST_INVOICE';
  } else if (searchParams?.mode === 'standard') {
    initialGstMode = 'STANDARD_BILL';
  } else if (billRecord.events?.[0]?.metadata_json) {
    try {
      const meta = JSON.parse(billRecord.events[0].metadata_json);
      if (meta.gst_mode === 'GST_INVOICE' || meta.gst_mode === 'STANDARD_BILL') {
        initialGstMode = meta.gst_mode;
      }
    } catch {}
  }

  if (!initialGstMode) {
    initialGstMode = formatted.tenant.enableGst ? 'GST_INVOICE' : 'STANDARD_BILL';
  }

  const isRetailerView = searchParams?.view === 'retailer';

  // Pre-generate UPI QR code on the server for instant client paint
  const gstCalc = calculateGstForBill(formatted.lines);
  const activeTotalPaise = initialGstMode === 'GST_INVOICE' ? gstCalc.grandTotalPaise : formatted.totalPaise;

  const upiUri = `upi://pay?pa=${encodeURIComponent(formatted.tenant.upiId)}&pn=${encodeURIComponent(
    formatted.tenant.name
  )}&am=${(activeTotalPaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(
    `Bill ${formatted.billNumber}`
  )}&tr=${encodeURIComponent(formatted.upiReference || formatted.billNumber)}`;

  let initialQrDataUrl = '';
  try {
    initialQrDataUrl = await QRCode.toDataURL(upiUri, {
      width: 180,
      margin: 1.5,
      color: {
        dark: '#17307A',
        light: '#FFFFFF',
      },
    });
  } catch (err) {
    console.error('Server-side QR generation error:', err);
  }

  return (
    <BillView
      bill={formatted}
      initialGstMode={initialGstMode}
      initialQrDataUrl={initialQrDataUrl}
      initialIsRetailerView={isRetailerView}
    />
  );
}
