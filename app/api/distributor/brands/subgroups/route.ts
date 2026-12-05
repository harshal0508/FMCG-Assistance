import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { Role } from '@prisma/client';
import { findOrCreateBrandSubgroup } from '@/lib/services/supplier-invoice/subgroup-utils';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const { searchParams } = new URL(req.url);
    const brandId = searchParams.get('brandId');

    const subgroups = await prisma.brandSubgroup.findMany({
      where: {
        tenant_id: auth.tenantId!,
        is_active: true,
        ...(brandId ? { brand_id: brandId } : {}),
      },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        brand_id: true,
        name: true,
        normalized_name: true,
        hindi_name: true,
      },
    });

    return NextResponse.json({
      subgroups: subgroups.map((sg) => ({
        id: sg.id,
        brandId: sg.brand_id,
        name: sg.name,
        normalizedName: sg.normalized_name,
        hindiName: sg.hindi_name,
      })),
    });
  } catch (err) {
    console.error('[GET /api/distributor/brands/subgroups] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const body = await req.json();
    const brandId = typeof body.brandId === 'string' ? body.brandId.trim() : '';
    const name = typeof body.name === 'string' ? body.name : '';
    const hindiName = typeof body.hindiName === 'string' ? body.hindiName : null;

    if (!brandId || !name.trim()) {
      return NextResponse.json({ error: 'brandId and subgroup name are required.' }, { status: 400 });
    }

    const brand = await prisma.brand.findFirst({
      where: { id: brandId, tenant_id: auth.tenantId!, is_active: true },
      select: { id: true },
    });
    if (!brand) {
      return NextResponse.json({ error: 'Brand not found.' }, { status: 404 });
    }

    const subgroup = await findOrCreateBrandSubgroup(prisma, {
      tenantId: auth.tenantId!,
      brandId,
      name,
      hindiName,
    });

    return NextResponse.json({
      success: true,
      subgroup: {
        id: subgroup.id,
        brandId: subgroup.brand_id,
        name: subgroup.name,
        normalizedName: subgroup.normalized_name,
        hindiName: subgroup.hindi_name,
      },
    });
  } catch (err: any) {
    console.error('[POST /api/distributor/brands/subgroups] Error:', err);
    return NextResponse.json({ error: err?.message || 'Internal Server Error' }, { status: 500 });
  }
}
