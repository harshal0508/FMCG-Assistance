/**
 * Server-Side Retailer Catalog & Visibility Filter Service
 *
 * Strictly enforces:
 * 1. Only products with `visible_to_retailers === true` appear in retailer catalog, search,
 *    repeat orders, smart reorder prompts, festival suggestions, new-item prompts,
 *    substitution suggestions, and active schemes.
 * 2. Out-of-stock items (`in_stock_flag === false` or `stock_qty <= 0`) REMAIN visible
 *    when `visible_to_retailers === true` (they just cannot be ordered).
 * 3. Cost prices (`cost_per_base_unit_paise`, `last_cost_updated_at`, margins) are
 *    NEVER selected or returned in any retailer payload.
 */

import { prisma } from '@/lib/db/prisma';

export interface SafeRetailerProductDTO {
  id: string;
  name: string;
  hindi_name: string | null;
  brand_id: string | null;
  brand_name: string;
  brand_hindi_name?: string | null;
  subgroup_id?: string | null;
  sub_group: string | null;
  sub_group_hindi_name?: string | null;
  mrp_paise: number | null;
  rate_paise: number;
  stock_qty: number;
  in_stock_flag: boolean;
  default_order_unit: string | null;
  base_unit: string | null;
  is_new: boolean;
}

export async function getRetailerCatalogProducts(
  tenantId: string,
  searchQuery?: string
): Promise<SafeRetailerProductDTO[]> {
  const products = await prisma.tenantProduct.findMany({
    where: {
      tenant_id: tenantId,
      visible_to_retailers: true,
    },
    select: {
      id: true,
      name: true,
      display_name: true,
      hindi_name: true,
      brand_id: true,
      subgroup_id: true,
      sub_group: true,
      mrp_paise: true,
      rate_paise: true,
      stock_qty: true,
      in_stock_flag: true,
      default_order_unit: true,
      base_unit: true,
      is_new: true,
      brand: {
        select: { id: true, name: true, hindi_name: true },
      },
      subgroup: {
        select: { id: true, name: true, hindi_name: true },
      },
      master_product: {
        select: {
          name: true,
          hindi_name: true,
          mrp_paise: true,
          default_order_unit: true,
          base_unit: true,
          category: {
            select: { name: true, hindi_name: true },
          },
        },
      },
    },
    orderBy: [{ brand: { name: 'asc' } }, { name: 'asc' }],
  });

  const mapped: SafeRetailerProductDTO[] = products.map((p) => ({
    id: p.id,
    name: p.display_name || p.name || p.master_product?.name || 'Product',
    hindi_name: p.hindi_name || p.master_product?.hindi_name || null,
    brand_id: p.brand_id,
    brand_name: p.brand?.name || 'General FMCG',
    brand_hindi_name: p.brand?.hindi_name || null,
    subgroup_id: p.subgroup_id || null,
    sub_group: p.subgroup?.name || p.sub_group || p.master_product?.category?.name || 'General',
    sub_group_hindi_name: p.subgroup?.hindi_name || p.master_product?.category?.hindi_name || null,
    mrp_paise: p.mrp_paise || p.master_product?.mrp_paise || null,
    rate_paise: p.rate_paise,
    stock_qty: p.stock_qty,
    in_stock_flag: p.in_stock_flag,
    default_order_unit: p.default_order_unit || p.master_product?.default_order_unit || 'unit',
    base_unit: p.base_unit || p.master_product?.base_unit || 'unit',
    is_new: p.is_new,
  }));

  const q = (searchQuery || '').toLowerCase().trim();
  if (!q) return mapped;

  return mapped.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      (p.hindi_name && p.hindi_name.toLowerCase().includes(q)) ||
      p.brand_name.toLowerCase().includes(q) ||
      (p.brand_hindi_name && p.brand_hindi_name.toLowerCase().includes(q)) ||
      (p.sub_group && p.sub_group.toLowerCase().includes(q)) ||
      (p.sub_group_hindi_name && p.sub_group_hindi_name.toLowerCase().includes(q))
  );
}

export function extractSchemeProductIds(scheme: {
  rule_json: string;
  products?: { tenant_product_id: string }[];
}): string[] {
  const ids = new Set<string>();
  for (const sp of scheme.products || []) {
    ids.add(sp.tenant_product_id);
  }
  try {
    const rule = JSON.parse(scheme.rule_json);
    if (Array.isArray(rule.triggerProductIds)) {
      for (const id of rule.triggerProductIds) ids.add(id);
    }
    if (typeof rule.rewardProductId === 'string') {
      ids.add(rule.rewardProductId);
    }
    if (Array.isArray(rule.targetProductIds)) {
      for (const id of rule.targetProductIds) ids.add(id);
    }
    if (Array.isArray(rule.requiredItems)) {
      for (const item of rule.requiredItems) {
        if (item?.productId) ids.add(item.productId);
      }
    }
  } catch {
    // ignore malformed rule JSON
  }
  return Array.from(ids);
}

export async function getRetailerVisibleSchemes(tenantId: string) {
  const [schemes, hiddenProducts] = await Promise.all([
    prisma.scheme.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
      },
      include: {
        products: {
          select: {
            tenant_product_id: true,
            tenant_product: {
              select: { id: true, visible_to_retailers: true },
            },
          },
        },
      },
      orderBy: { created_at: 'desc' },
    }),
    prisma.tenantProduct.findMany({
      where: {
        tenant_id: tenantId,
        visible_to_retailers: false,
      },
      select: { id: true },
    }),
  ]);

  const hiddenSet = new Set(hiddenProducts.map((h) => h.id));

  return schemes
    .filter((s) => {
      // Exclude any scheme that includes a hidden item (via join table OR rule_json)
      if (s.products.some((sp) => !sp.tenant_product.visible_to_retailers)) {
        return false;
      }
      const referencedIds = extractSchemeProductIds(s);
      if (referencedIds.some((id) => hiddenSet.has(id))) {
        return false;
      }
      return true;
    })
    .slice(0, 4)
    .map((s) => {
      let parsedRule: any = {};
      try {
        parsedRule = JSON.parse(s.rule_json);
      } catch {}
      return {
        id: s.id,
        name: s.name,
        type: s.type,
        discount_percent: parsedRule.discountPercent || null,
        discount_paise: parsedRule.discountPaise || null,
        description: parsedRule.description || s.name,
      };
    });
}

export function buildRepeatOrderSummary(
  lastOrderRaw: any | null,
  visibleProductIds: Set<string>
) {
  if (!lastOrderRaw) return null;

  const visibleLines = (lastOrderRaw.lines || []).filter(
    (l: any) =>
      visibleProductIds.has(l.tenant_product_id) &&
      l.tenant_product?.visible_to_retailers !== false
  );

  const skippedHiddenCount = Math.max(
    0,
    (lastOrderRaw.lines || []).length - visibleLines.length
  );

  return {
    id: lastOrderRaw.id,
    order_number: lastOrderRaw.order_number,
    created_at:
      lastOrderRaw.created_at instanceof Date
        ? lastOrderRaw.created_at.toISOString()
        : lastOrderRaw.created_at,
    total_paise: lastOrderRaw.total_paise,
    skippedHiddenCount,
    lines: visibleLines.map((l: any) => ({
      tenant_product_id: l.tenant_product_id,
      product_name:
        l.tenant_product?.display_name ||
        l.tenant_product?.name ||
        l.tenant_product?.master_product?.name ||
        'Item',
      display_quantity: l.display_quantity,
      order_unit_name: l.order_unit_name,
      price_paise: l.price_paise_snapshot,
    })),
  };
}

export function buildRetailerFestivalSuggestions(
  activeFestivals: any[],
  visibleProductLookup: Map<string, SafeRetailerProductDTO>
) {
  return activeFestivals
    .map((fest) => {
      let parsedItems: { tenant_product_id: string; suggested_qty_base: number }[] = [];
      try {
        parsedItems = JSON.parse(fest.items_json);
      } catch {}

      const visibleItems = parsedItems
        .map((it) => {
          const prod = visibleProductLookup.get(it.tenant_product_id);
          if (!prod) return null; // Strictly omit hidden items!
          return {
            tenant_product_id: it.tenant_product_id,
            product_name: prod.name,
            brand_name: prod.brand_name,
            suggested_qty_base: it.suggested_qty_base || 1,
            unit_name: prod.default_order_unit || prod.base_unit || 'unit',
            rate_paise: prod.rate_paise,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (visibleItems.length === 0) return null;

      return {
        id: fest.id,
        name: fest.festival_name,
        start_date:
          fest.start_date instanceof Date
            ? fest.start_date.toISOString()
            : fest.start_date,
        end_date:
          fest.end_date instanceof Date
            ? fest.end_date.toISOString()
            : fest.end_date,
        notes: fest.notes,
        items: visibleItems,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}
