import { NextRequest, NextResponse } from 'next/server';
import { calculateOrderPricing } from '@/lib/services/pricing';
import { SESSION_COOKIE_NAME, validateServerSession } from '@/lib/services/session';
import { prisma } from '@/lib/db/prisma';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { shopId, items } = body;

    if (!shopId || !items || !Array.isArray(items)) {
      return NextResponse.json(
        { error: 'shopId and items array are required' },
        { status: 400 }
      );
    }

    const rawToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const authSession = rawToken ? await validateServerSession(rawToken) : null;

    let tenantId = authSession?.tenantId || body.tenantId;

    // Look up tenant from shop to guarantee tenant isolation and alignment
    const shop = await prisma.shop.findUnique({
      where: { id: shopId },
      select: { tenant_id: true },
    });

    if (shop?.tenant_id) {
      tenantId = shop.tenant_id;
    } else if (!tenantId) {
      tenantId = 'tenant_shree_shyam_alwar';
    }

    const result = await calculateOrderPricing(tenantId, shopId, items, {
      checkStock: true,
      checkCutoff: true,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
