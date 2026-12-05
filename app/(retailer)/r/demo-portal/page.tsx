import { prisma } from '@/lib/db/prisma';
import { getShopRouteCutoffInfo } from '@/lib/services/route-cutoff';
import {
  getRetailerCatalogProducts,
  getRetailerVisibleSchemes,
  buildRepeatOrderSummary,
  buildRetailerFestivalSuggestions,
} from '@/lib/services/retailer-catalog';
import RetailerPortal, {
  RetailerProduct,
  RetailerScheme,
  LastOrderSummary,
  HistoricalOrder,
} from '@/components/retailer/retailer-portal';

export const revalidate = 10;

export default async function RetailerDemoPortalPage() {
  const shop = await prisma.shop.findFirst({
    where: { phone: '9829100001' },
    include: {
      tenant: true,
      area: true,
      tokens: { where: { revoked_at: null }, take: 1 },
      orders: {
        orderBy: { created_at: 'desc' },
        include: {
          lines: {
            include: {
              tenant_product: {
                select: {
                  id: true,
                  name: true,
                  display_name: true,
                  visible_to_retailers: true,
                  brand: { select: { id: true, name: true } },
                  master_product: { select: { name: true } },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!shop) {
    return <div className="p-8 text-center text-sm">Please run seed script first.</div>;
  }

  const { tenant } = shop;
  const lastOrderRaw = shop.orders[0];

  const [brands, serializedProducts, serializedSchemes, routeCutoff, activeFestivals] =
    await Promise.all([
      prisma.brand.findMany({
        where: {
          tenant_id: tenant.id,
          is_active: true,
          tenant_products: { some: { visible_to_retailers: true } },
        },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      getRetailerCatalogProducts(tenant.id),
      getRetailerVisibleSchemes(tenant.id),
      getShopRouteCutoffInfo(shop.id).catch((err) => {
        console.error('Failed to compute route cutoff for shop:', err);
        return null;
      }),
      prisma.festivalSuggestion.findMany({
        where: {
          tenant_id: tenant.id,
          is_active: true,
          end_date: { gte: new Date() },
        },
        orderBy: { start_date: 'asc' },
        take: 3,
      }),
    ]);

  const productLookup = new Map<string, RetailerProduct>(
    serializedProducts.map((p) => [p.id, p])
  );
  const visibleProductIds = new Set(serializedProducts.map((p) => p.id));

  const serializedOrdersHistory: HistoricalOrder[] = shop.orders.map((o) => ({
    id: o.id,
    order_number: o.order_number,
    created_at: o.created_at.toISOString(),
    status: o.status,
    total_paise: o.total_paise,
    lines: o.lines.map((l) => ({
      tenant_product_id: l.tenant_product_id,
      product_name:
        l.tenant_product.display_name || l.tenant_product.name || l.tenant_product.master_product?.name || 'Item',
      display_quantity: l.display_quantity,
      order_unit_name: l.order_unit_name,
      price_paise: l.price_paise_snapshot,
    })),
  }));

  const serializedLastOrder: LastOrderSummary | null = buildRepeatOrderSummary(
    lastOrderRaw,
    visibleProductIds
  );

  const serializedFestivals = buildRetailerFestivalSuggestions(
    activeFestivals,
    productLookup
  );

  return (
    <RetailerPortal
      token="demo_token_123"
      shop={{
        id: shop.id,
        name: shop.name,
        owner_name: shop.owner_name,
        shop_number: shop.shop_number,
        phone: shop.phone,
        area_name: shop.area?.name || 'Ratlam',
        hold_flag: shop.hold_flag,
        usual_order_interval_days: shop.usual_order_interval_days,
      }}
      tenant={{
        id: tenant.id,
        name: tenant.name,
        owner_name: tenant.owner_name,
        order_cutoff_time: tenant.order_cutoff_time,
        upi_id: tenant.upi_id,
        phone: tenant.phone,
        address: tenant.address,
      }}
      routeCutoff={routeCutoff}
      brands={brands}
      products={serializedProducts}
      schemes={serializedSchemes as RetailerScheme[]}
      lastOrder={serializedLastOrder}
      ordersHistory={serializedOrdersHistory}
      substitutions={[]}
      festivalSuggestions={serializedFestivals}
      isSmartReorderEligible={Boolean(serializedLastOrder && serializedLastOrder.lines.length > 0)}
    />
  );
}
