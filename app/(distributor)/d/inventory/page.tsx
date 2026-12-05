import { cookies } from 'next/headers';
import { SESSION_COOKIE_NAME, validateServerSession } from '@/lib/services/session';
import { prisma } from '@/lib/db/prisma';
import InventoryManager from '@/components/distributor/inventory-manager';

export const dynamic = 'force-dynamic';

export default async function DistributorInventoryPage() {
  const cookieStore = cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const sessionData = sessionToken ? await validateServerSession(sessionToken) : null;

  let tenantId = sessionData?.tenantId;
  if (!tenantId) {
    const defaultTenant = await prisma.tenant.findFirst({
      where: { is_active: true },
      select: { id: true },
    });
    tenantId = defaultTenant?.id || 'tenant_shree_shyam_alwar';
  }

  const [brands, subgroups, categories, products] = await Promise.all([
    prisma.brand.findMany({
      where: { tenant_id: tenantId, is_active: true },
      orderBy: { sort_order: 'asc' },
    }),
    prisma.brandSubgroup.findMany({
      where: { tenant_id: tenantId, is_active: true },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      select: { id: true, brand_id: true, name: true, hindi_name: true },
    }),
    prisma.category.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, name: true, hindi_name: true },
      orderBy: { sort_order: 'asc' },
    }),
    prisma.tenantProduct.findMany({
      where: { tenant_id: tenantId },
      include: {
        brand: true,
        subgroup: { select: { id: true, name: true, hindi_name: true } },
        master_product: {
          include: {
            category: {
              select: { id: true, name: true, hindi_name: true },
            },
          },
        },
      },
      orderBy: { created_at: 'asc' },
    }),
  ]);

  return (
    <div className="space-y-6">
      <InventoryManager
        initialProducts={products as any}
        initialBrands={brands}
        initialSubgroups={subgroups}
        categories={categories}
      />
    </div>
  );
}
