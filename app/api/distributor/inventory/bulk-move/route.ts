import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { logAuditEvent } from '@/lib/services/audit';
import { Role } from '@prisma/client';
import { findOrCreateBrandSubgroup } from '@/lib/services/supplier-invoice/subgroup-utils';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, {
    sensitiveAction: true, // Requires recent PIN verification within 5 minutes (Part B5)
    requiredRole: Role.OWNER,
  });
  if (!auth.authorized) return auth.response!;

  try {
    const body = await req.json();
    const productIds: string[] = Array.isArray(body.productIds)
      ? body.productIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    const targetBrandId = typeof body.targetBrandId === 'string' ? body.targetBrandId.trim() : '';
    const targetSubgroupId = typeof body.targetSubgroupId === 'string' ? body.targetSubgroupId.trim() : '';
    const targetSubgroupName = typeof body.targetSubgroupName === 'string' ? body.targetSubgroupName.trim() : '';

    if (productIds.length === 0) {
      return NextResponse.json({ error: 'Select at least one product to move.' }, { status: 400 });
    }
    if (!targetBrandId) {
      return NextResponse.json({ error: 'Target brand is required.' }, { status: 400 });
    }
    if (!targetSubgroupId && !targetSubgroupName) {
      return NextResponse.json({ error: 'Target product group (subgroup) is required.' }, { status: 400 });
    }

    const brand = await prisma.brand.findFirst({
      where: { id: targetBrandId, tenant_id: auth.tenantId!, is_active: true },
      select: { id: true, name: true },
    });
    if (!brand) {
      return NextResponse.json({ error: 'Target brand not found.' }, { status: 404 });
    }

    const validProducts = await prisma.tenantProduct.findMany({
      where: { tenant_id: auth.tenantId!, id: { in: productIds } },
      select: { id: true, brand_id: true, subgroup_id: true, sub_group: true },
    });
    if (validProducts.length !== productIds.length) {
      return NextResponse.json(
        { error: 'One or more selected products were not found in your inventory.' },
        { status: 404 }
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      let subgroupRecord;
      if (targetSubgroupId) {
        subgroupRecord = await tx.brandSubgroup.findFirst({
          where: { id: targetSubgroupId, tenant_id: auth.tenantId!, brand_id: targetBrandId },
        });
        if (!subgroupRecord) {
          throw new Error('Selected subgroup does not belong to the chosen brand.');
        }
      } else {
        subgroupRecord = await findOrCreateBrandSubgroup(tx, {
          tenantId: auth.tenantId!,
          brandId: targetBrandId,
          name: targetSubgroupName,
        });
      }

      // Move brand and subgroup WITHOUT modifying stock_qty
      await tx.tenantProduct.updateMany({
        where: {
          tenant_id: auth.tenantId!,
          id: { in: productIds },
        },
        data: {
          brand_id: targetBrandId,
          subgroup_id: subgroupRecord.id,
          sub_group: subgroupRecord.name,
        },
      });

      return subgroupRecord;
    });

    await logAuditEvent({
      tenantId: auth.tenantId!,
      actorUserId: auth.userId!,
      action: 'INVENTORY_BULK_MOVED',
      targetEntity: 'TenantProduct',
      targetId: productIds.join(','),
      beforeState: {
        items: validProducts.map((p) => ({
          id: p.id,
          brandId: p.brand_id,
          subgroupId: p.subgroup_id,
          subGroup: p.sub_group,
        })),
      },
      afterState: {
        movedCount: productIds.length,
        targetBrandId: brand.id,
        targetBrandName: brand.name,
        targetSubgroupId: result.id,
        targetSubgroupName: result.name,
        stockChanged: false,
      },
    });

    return NextResponse.json({
      success: true,
      movedCount: productIds.length,
      targetBrandId: brand.id,
      targetBrandName: brand.name,
      targetSubgroupId: result.id,
      targetSubgroupName: result.name,
    });
  } catch (err: any) {
    if (err?.message?.includes('Selected subgroup')) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error('[POST /api/distributor/inventory/bulk-move] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
