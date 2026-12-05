import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { generateShopToken } from '@/lib/services/token';
import {
  getRetailerCatalogProducts,
  getRetailerVisibleSchemes,
  buildRepeatOrderSummary,
  buildRetailerFestivalSuggestions,
} from '@/lib/services/retailer-catalog';
import { POST as placeRetailerOrder } from '@/app/api/retailer/orders/route';
import { POST as calcRetailerPricing } from '@/app/api/retailer/pricing/calculate/route';
import { POST as respondSubstitution } from '@/app/api/retailer/substitutions/route';
import { PATCH as patchInventory } from '@/app/api/distributor/inventory/route';
import { GET as getSchemes } from '@/app/api/distributor/schemes/route';
import { Role, SchemeType, SubstitutionStatus, TenantStatus } from '@prisma/client';

describe('Part 1: Catalog Visibility End-to-End', () => {
  let tenantId = '';
  let ownerUserId = '';
  let rawSessToken = '';
  let categoryId = '';
  let shopId = '';
  let rawToken = '';
  let brandAId = '';
  let prodVisibleId = '';
  let prodHiddenId = '';
  let prodNoPriceId = '';
  let prodOutOfStockId = '';
  let schemeWithHiddenId = '';
  let festivalId = '';
  let hiddenOrderLineSubId = '';
  let testOrderId = '';
  let masterProductIds: string[] = [];

  beforeAll(async () => {
    const tag = `vis_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const tenant = await prisma.tenant.create({
      data: {
        name: `Synthetic Vis Store ${tag}`,
        owner_name: 'Demo Owner',
        status: TenantStatus.ACTIVE,
        is_active: true,
      },
    });
    tenantId = tenant.id;

    const ownerUser = await prisma.user.create({
      data: {
        name: `Owner ${tag}`,
        email: `owner_${tag}@example.invalid`,
        memberships: {
          create: {
            tenant_id: tenantId,
            role: Role.OWNER,
            is_active: true,
          },
        },
        devices: {
          create: {
            device_fingerprint: `dev_${tag}`,
            device_name: 'Test Device',
            pin_hash: 'unused',
          },
        },
      },
      include: { devices: true },
    });
    ownerUserId = ownerUser.id;
    rawSessToken = `sess_${tag}`;
    await prisma.session.create({
      data: {
        user_id: ownerUserId,
        device_id: ownerUser.devices[0].id,
        token_hash: crypto.createHash('sha256').update(rawSessToken).digest('hex'),
        unlocked_until: new Date(Date.now() + 600000),
        expires_at: new Date(Date.now() + 3600000),
      },
    });

    const cat = await prisma.category.create({
      data: {
        tenant_id: tenantId,
        name: 'Snacks & Wafers',
        hindi_name: 'स्नैक्स',
        icon: 'cookie',
      },
    });
    categoryId = cat.id;

    const tokenGen = generateShopToken(7);
    rawToken = tokenGen.rawToken;

    const shop = await prisma.shop.create({
      data: {
        tenant_id: tenantId,
        shop_number: 'SHP-VIS-TEST-1',
        name: 'Visibility Check Store',
        owner_name: 'Kiran Patel',
        phone: '9777700011',
        address: 'Market Road, Ratlam',
        tokens: {
          create: {
            tenant_id: tenantId,
            token_hash: tokenGen.tokenHash,
            expires_at: tokenGen.expiresAt,
          },
        },
      },
    });
    shopId = shop.id;

    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenantId,
        name: 'Visibility Test Snacks',
        hindi_name: 'दृश्यता परीक्षण स्नैक्स',
      },
    });
    brandAId = brand.id;

    const makeMaster = async (suffix: string) => {
      const m = await prisma.masterProduct.create({
        data: {
          category_id: categoryId,
          name: `Test Biscuit ${suffix}`,
          base_unit: 'packet',
          default_order_unit: 'box',
          mrp_paise: 1000,
          image_url: '/placeholder.png',
          unit_chain_json: '[]',
        },
      });
      masterProductIds.push(m.id);
      return m.id;
    };

    const [m1, m2, m3, m4] = await Promise.all([
      makeMaster('Vis'),
      makeMaster('Hid'),
      makeMaster('NoPtr'),
      makeMaster('Oos'),
    ]);

    const pVis = await prisma.tenantProduct.create({
      data: {
        tenant_id: tenantId,
        brand_id: brandAId,
        master_product_id: m1,
        name: 'Crunch Wafer Pack Visible',
        sub_group: 'Wafers',
        rate_paise: 900,
        mrp_paise: 1000,
        base_unit: 'packet',
        default_order_unit: 'box',
        stock_qty: 50,
        in_stock_flag: true,
        is_visible: true,
        visible_to_retailers: true,
        is_new: true,
      },
    });
    prodVisibleId = pVis.id;

    const pHid = await prisma.tenantProduct.create({
      data: {
        tenant_id: tenantId,
        brand_id: brandAId,
        master_product_id: m2,
        name: 'Crunch Wafer Pack Hidden',
        sub_group: 'Wafers',
        rate_paise: 850,
        mrp_paise: 1000,
        base_unit: 'packet',
        default_order_unit: 'box',
        stock_qty: 40,
        in_stock_flag: true,
        is_visible: false,
        visible_to_retailers: false,
        is_new: true,
        cost_per_base_unit_paise: 620,
      },
    });
    prodHiddenId = pHid.id;

    const pNoPrice = await prisma.tenantProduct.create({
      data: {
        tenant_id: tenantId,
        brand_id: brandAId,
        master_product_id: m3,
        name: 'Unpriced Imported Wafer',
        sub_group: 'Wafers',
        rate_paise: 0,
        mrp_paise: 1000,
        base_unit: 'packet',
        default_order_unit: 'box',
        stock_qty: 25,
        in_stock_flag: true,
        is_visible: false,
        visible_to_retailers: false,
        is_new: true,
      },
    });
    prodNoPriceId = pNoPrice.id;

    const pOos = await prisma.tenantProduct.create({
      data: {
        tenant_id: tenantId,
        brand_id: brandAId,
        master_product_id: m4,
        name: 'Crunch Wafer OutOfStock',
        sub_group: 'Wafers',
        rate_paise: 900,
        mrp_paise: 1000,
        base_unit: 'packet',
        default_order_unit: 'box',
        stock_qty: 0,
        in_stock_flag: false,
        is_visible: true,
        visible_to_retailers: true,
      },
    });
    prodOutOfStockId = pOos.id;

    // Scheme referencing hidden product
    const scheme = await prisma.scheme.create({
      data: {
        tenant_id: tenantId,
        name: 'Hidden Combo Scheme',
        type: SchemeType.SLAB_DISCOUNT,
        start_date: new Date(Date.now() - 86400000),
        end_date: new Date(Date.now() + 7 * 86400000),
        rule_json: JSON.stringify({ discountPercent: 5, description: 'Hidden item deal' }),
        is_active: true,
        products: {
          create: [{ tenant_id: tenantId, tenant_product_id: prodHiddenId }],
        },
      },
    });
    schemeWithHiddenId = scheme.id;

    // Festival referencing both visible & hidden items
    const fest = await prisma.festivalSuggestion.create({
      data: {
        tenant_id: tenantId,
        festival_name: 'Harvest Fair',
        start_date: new Date(Date.now() - 86400000),
        end_date: new Date(Date.now() + 7 * 86400000),
        items_json: JSON.stringify([
          { tenant_product_id: prodVisibleId, suggested_qty_base: 10 },
          { tenant_product_id: prodHiddenId, suggested_qty_base: 10 },
        ]),
        is_active: true,
      },
    });
    festivalId = fest.id;

    // Historical order + pending substitution pointing to hidden product
    const ord = await prisma.order.create({
      data: {
        tenant_id: tenantId,
        shop_id: shopId,
        order_number: `ORD-VIS-${Date.now()}`,
        subtotal_paise: 1750,
        total_paise: 1750,
        lines: {
          create: [
            {
              tenant_id: tenantId,
              tenant_product_id: prodVisibleId,
              order_unit_name: 'packet',
              display_quantity: 1,
              quantity_base: 1,
              price_paise_snapshot: 900,
            },
            {
              tenant_id: tenantId,
              tenant_product_id: prodHiddenId,
              order_unit_name: 'packet',
              display_quantity: 1,
              quantity_base: 1,
              price_paise_snapshot: 850,
            },
          ],
        },
      },
      include: { lines: true },
    });
    testOrderId = ord.id;

    const sub = await prisma.substitution.create({
      data: {
        tenant_id: tenantId,
        order_id: ord.id,
        order_line_id: ord.lines[0].id,
        original_product_id: prodVisibleId,
        suggested_product_id: prodHiddenId,
        requested_qty_base: 1,
        shop_reply: SubstitutionStatus.PENDING,
      },
    });
    hiddenOrderLineSubId = sub.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await prisma.substitution.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.orderLine.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.order.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.tenantProduct.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.masterProduct.deleteMany({ where: { category: { tenant_id: tenantId } } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    if (ownerUserId) {
      await prisma.user.deleteMany({ where: { id: ownerUserId } });
    }
  });

  it('excludes hidden items from retailer catalog, search, festivals, new items, and schemes, while keeping out-of-stock visible', async () => {
    const allVisible = await getRetailerCatalogProducts(tenantId);
    const searched = await getRetailerCatalogProducts(tenantId, 'Crunch Wafer');

    const idsAll = new Set(allVisible.map((p) => p.id));
    expect(idsAll.has(prodVisibleId)).toBe(true);
    expect(idsAll.has(prodOutOfStockId)).toBe(true);
    expect(idsAll.has(prodHiddenId)).toBe(false);
    expect(idsAll.has(prodNoPriceId)).toBe(false);

    const searchIds = new Set(searched.map((p) => p.id));
    expect(searchIds.has(prodVisibleId)).toBe(true);
    expect(searchIds.has(prodOutOfStockId)).toBe(true);
    expect(searchIds.has(prodHiddenId)).toBe(false);

    // Repeat order skips hidden item cleanly and increments skippedHiddenCount
    const lastOrder = await prisma.order.findUnique({
      where: { id: testOrderId },
      include: {
        lines: { include: { tenant_product: { select: { name: true, visible_to_retailers: true } } } },
      },
    });
    const repeat = buildRepeatOrderSummary(lastOrder, idsAll);
    expect(repeat).not.toBeNull();
    expect(repeat!.skippedHiddenCount).toBe(1);
    expect(repeat!.lines.map((l: any) => l.tenant_product_id)).toEqual([prodVisibleId]);

    // Festivals only surface visible items
    const festRow = await prisma.festivalSuggestion.findUnique({ where: { id: festivalId } });
    const visLookup = new Map(allVisible.map((p) => [p.id, p]));
    const fests = buildRetailerFestivalSuggestions([festRow], visLookup);
    expect(fests[0].items.map((i: any) => i.tenant_product_id)).toEqual([prodVisibleId]);

    // Schemes containing hidden items are excluded from retailer view
    const retailerSchemes = await getRetailerVisibleSchemes(tenantId);
    expect(retailerSchemes.some((s) => s.id === schemeWithHiddenId)).toBe(false);

    // Owner sees warning on distributor schemes endpoint (authenticated with isolated owner session cookie)
    const schemeReq = new NextRequest('http://localhost:3000/api/distributor/schemes', {
      method: 'GET',
      headers: { cookie: `vitarak_staff_session=${rawSessToken}` },
    });
    const schemeRes = await getSchemes(schemeReq);
    expect(schemeRes.status).toBe(200);
    const schemeBody = await schemeRes.json();
    const flagged = (schemeBody.schemes || []).find((s: any) => s.id === schemeWithHiddenId);
    expect(flagged).toBeDefined();
    expect(flagged.hasHiddenProducts).toBe(true);
    expect(flagged.hiddenProductNames).toContain('Crunch Wafer Pack Hidden');
  });

  it('rejects hidden items across retailer pricing, order placement, and substitution APIs, plus blocks out-of-stock orders', async () => {
    // 1. Retailer pricing calculate rejects hidden item
    const calcReq = new NextRequest('http://localhost:3000/api/retailer/pricing/calculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        items: [{ tenantProductId: prodHiddenId, orderQty: 2 }],
      }),
    });
    const calcRes = await calcRetailerPricing(calcReq);
    expect(calcRes.status).toBe(400);
    const calcJson = await calcRes.json();
    expect(calcJson.pricing?.allowed).toBe(false);

    // 2. Retailer order placement rejects hidden item
    const orderHiddenReq = new NextRequest('http://localhost:3000/api/retailer/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        items: [{ tenant_product_id: prodHiddenId, order_qty: 2 }],
      }),
    });
    const orderHiddenRes = await placeRetailerOrder(orderHiddenReq);
    expect(orderHiddenRes.status).toBe(400);

    // 3. Retailer order placement rejects out-of-stock (even though visible)
    const orderOosReq = new NextRequest('http://localhost:3000/api/retailer/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        items: [{ tenant_product_id: prodOutOfStockId, order_qty: 1 }],
      }),
    });
    const orderOosRes = await placeRetailerOrder(orderOosReq);
    expect(orderOosRes.status).toBe(400);

    // 4. Substitution acceptance fails if substitute is hidden
    const subReq = new NextRequest('http://localhost:3000/api/retailer/substitutions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        substitutionId: hiddenOrderLineSubId,
        action: 'ACCEPT',
      }),
    });
    const subRes = await respondSubstitution(subReq);
    expect(subRes.status).toBe(400);
  });

  it('prevents switching an unpriced (PTR = 0) item to visible, and supports per-brand bulk show/hide', async () => {
    // Attempt to enable visibility on PTR=0 item -> rejected 400
    const noPtrReq = new NextRequest('http://localhost:3000/api/distributor/inventory', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorRole: Role.OWNER,
        tenantId,
        tenantProductId: prodNoPriceId,
        visibleToRetailers: true,
      }),
    });
    const noPtrRes = await patchInventory(noPtrReq);
    expect(noPtrRes.status).toBe(400);

    // Per-brand bulk hide turns all items of brand off
    const hideBrandReq = new NextRequest('http://localhost:3000/api/distributor/inventory', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorRole: Role.OWNER,
        tenantId,
        brandId: brandAId,
        visibleToRetailers: false,
      }),
    });
    const hideBrandRes = await patchInventory(hideBrandReq);
    expect(hideBrandRes.status).toBe(200);

    const visibleAfterHide = await prisma.tenantProduct.count({
      where: { brand_id: brandAId, visible_to_retailers: true },
    });
    expect(visibleAfterHide).toBe(0);

    // Per-brand bulk show turns priced items ON while skipping unpriced (PTR=0) item
    const showBrandReq = new NextRequest('http://localhost:3000/api/distributor/inventory', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorRole: Role.OWNER,
        tenantId,
        brandId: brandAId,
        visibleToRetailers: true,
      }),
    });
    const showBrandRes = await patchInventory(showBrandReq);
    expect(showBrandRes.status).toBe(200);
    const showJson = await showBrandRes.json();
    expect(showJson.skippedNoPriceIds).toContain(prodNoPriceId);

    const noPtrRow = await prisma.tenantProduct.findUnique({ where: { id: prodNoPriceId } });
    expect(noPtrRow?.visible_to_retailers).toBe(false);
    const visRow = await prisma.tenantProduct.findUnique({ where: { id: prodVisibleId } });
    expect(visRow?.visible_to_retailers).toBe(true);
  });
});
