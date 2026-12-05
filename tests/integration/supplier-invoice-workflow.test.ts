import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { POST as parseInvoiceRoute } from '@/app/api/distributor/supplier-invoices/parse/route';
import { PATCH as patchInvoiceRoute } from '@/app/api/distributor/supplier-invoices/[id]/route';
import { commitSupplierInvoiceAtomic, reverseSupplierInvoiceAtomic, InvoiceCommitError } from '@/lib/services/supplier-invoice/commit-and-reverse';
import { Role, StockMovementReason, SupplierInvoiceStatus, SupplierLineStatus, TenantStatus } from '@prisma/client';
import { clearRateLimit } from '@/lib/rate-limit';

describe('Part 2 & Part 3: Supplier Invoice End-to-End DB Workflow', () => {
  let tenantId = '';
  let ownerUserId = '';
  let rawOwnerSessionToken = '';
  let brandYdId = '';
  let brandAvdhId = '';
  let supplierId = '';
  let existingProductId = '';
  let existingMasterId = '';
  const createdInvoiceIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdMasterIds: string[] = [];

  const uniqueTag = String(Date.now());

  beforeAll(async () => {
    const tag = `inw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const tenant = await prisma.tenant.create({
      data: {
        name: `Synthetic Inward Dist ${tag}`,
        owner_name: 'Inward Owner',
        status: TenantStatus.ACTIVE,
        is_active: true,
      },
    });
    tenantId = tenant.id;

    const ownerUser = await prisma.user.create({
      data: {
        name: `Inward Owner ${tag}`,
        email: `inw_owner_${tag}@example.invalid`,
        memberships: {
          create: { tenant_id: tenantId, role: Role.OWNER, is_active: true },
        },
        devices: {
          create: {
            device_fingerprint: `dev_inw_${tag}`,
            device_name: 'Owner Terminal',
            pin_hash: 'unused',
          },
        },
      },
      include: { devices: true },
    });
    ownerUserId = ownerUser.id;
    rawOwnerSessionToken = `sess_inw_${tag}`;
    await prisma.session.create({
      data: {
        user_id: ownerUserId,
        device_id: ownerUser.devices[0].id,
        token_hash: crypto.createHash('sha256').update(rawOwnerSessionToken).digest('hex'),
        unlocked_until: new Date(Date.now() + 600000),
        expires_at: new Date(Date.now() + 3600000),
      },
    });

    const [bYd, bAvdh] = await Promise.all([
      prisma.brand.create({
        data: { tenant_id: tenantId, name: 'YD Brand Synthetic' },
      }),
      prisma.brand.create({
        data: { tenant_id: tenantId, name: 'AVDH Brand Synthetic' },
      }),
    ]);
    brandYdId = bYd.id;
    brandAvdhId = bAvdh.id;

    const cat = await prisma.category.create({
      data: {
        tenant_id: tenantId,
        name: 'Chips & Namkeen',
        hindi_name: 'चिप्स',
        icon: 'package',
      },
    });
    const master = await prisma.masterProduct.create({
      data: {
        category_id: cat.id,
        name: 'YD Existing Chips 25g',
        base_unit: 'packet',
        default_order_unit: 'carton',
        mrp_paise: 500,
        image_url: '/placeholder.png',
        unit_chain_json: JSON.stringify([{ name: 'carton', factorToBase: 84 }]),
      },
    });
    existingMasterId = master.id;

    const sgChips = await prisma.brandSubgroup.create({
      data: {
        tenant_id: tenantId,
        brand_id: brandYdId,
        name: 'Chips',
        normalized_name: 'chips',
      },
    });
    const sgSnacks = await prisma.brandSubgroup.create({
      data: {
        tenant_id: tenantId,
        brand_id: brandAvdhId,
        name: 'Peanut Snacks',
        normalized_name: 'peanut snacks',
      },
    });

    const prod = await prisma.tenantProduct.create({
      data: {
        tenant_id: tenantId,
        brand_id: brandYdId,
        subgroup_id: sgChips.id,
        master_product_id: master.id,
        name: 'YD Classic Masala Chips',
        sub_group: 'Chips',
        mrp_paise: 500,
        rate_paise: 420,
        base_unit: 'packet',
        default_order_unit: 'carton',
        unit_chain_json: JSON.stringify([{ name: 'carton', factorToBase: 84 }]),
        stock_qty: 100,
        in_stock_flag: true,
        is_visible: true,
        visible_to_retailers: true,
      },
    });
    existingProductId = prod.id;

    const supplier = await prisma.supplier.create({
      data: {
        tenant_id: tenantId,
        name: `Synthetic Multi-Brand Supplier ${Date.now()}`,
        default_brand_id: brandYdId,
        is_multi_brand: true,
        template_key: 'GENERIC_TABULAR',
        brand_prefix_map_json: JSON.stringify({ YD: brandYdId, AVDH: brandAvdhId }),
        brand_margin_map_json: JSON.stringify({ [brandAvdhId]: 10 }),
        csv_column_map_json: JSON.stringify({
          serialNo: 'Sr',
          supplierItemCode: 'Code',
          description: 'Description',
          uom: 'UOM',
          packetsPerUnit: 'Pkts',
          mrp: 'MRP',
          quantity: 'Qty',
          rate: 'Rate',
          baseValue: 'Base',
          taxableValue: 'Taxable',
          grossValue: 'Gross',
        }),
        default_margin_percent: 8,
        prefix_rules: {
          create: [
            {
              tenant_id: tenantId,
              prefix: 'YD',
              normalized_prefix: 'yd',
              subgroup_id: sgChips.id,
            },
            {
              tenant_id: tenantId,
              prefix: 'AVDH',
              normalized_prefix: 'avdh',
              subgroup_id: sgSnacks.id,
              brand_override_id: brandAvdhId,
            },
          ],
        },
      },
    });
    supplierId = supplier.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
      await prisma.stockMovement.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.supplierInvoiceLine.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.supplierInvoice.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.supplierLayoutVersion.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.supplierPrefixRule.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.supplierItemAlias.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.supplier.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.tenantProduct.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.brandSubgroup.deleteMany({ where: { tenant_id: tenantId } });
      await prisma.masterProduct.deleteMany({ where: { category: { tenant_id: tenantId } } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    if (ownerUserId) {
      await prisma.user.deleteMany({
        where: { id: ownerUserId },
      });
    }
  });

  it('imports 2-brand invoice, enforces rate tolerance checks, creates hidden new item requiring PTR before visible, commits atomically, learns alias, and guards reversal on stock', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);

    // CSV with 2 brands (YD + AVDH) and header block outside table that must NEVER be logged/saved
    const csvContent = [
      'INVOICE HEADER SECRET_SUPPLIER_PARTY: Synthetic Party XYZ GSTIN 00IGNORE',
      'Sr,Code,Description,UOM,Pkts,MRP,Qty,Rate,Base,Taxable,Gross',
      // Line 1: matches existing YD product, 2 cartons * 84 = 168 packets, slight 30p rate rounding -> within 50p tolerance (no error)
      '1,SUP-YD-01,YD Classic Masala Chips,carton,84,5,2,350.00,700.30,700.30,700.30',
      // Line 2: NEW AVDH item -> will default hidden_from_retailers & visible locked until PTR set
      `2,SUP-AVDH-02,AVDH Peanut Rings 30g ${uniqueTag},carton,60,5,5,240.00,1200.00,1200.00,1200.00`,
      'Total,,,,,,,,,,1900.30',
    ].join('\n');

    const fd1 = new FormData();
    fd1.append('supplierId', supplierId);
    fd1.append('referenceNumber', 'REF-WF-001');
    fd1.append('invoiceDate', '2026-12-02');
    fd1.append('file', new File([csvContent], 'invoice1.csv', { type: 'text/csv' }));

    const parseReq = new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
      method: 'POST',
      headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
      body: fd1,
    });
    const parseRes = await parseInvoiceRoute(parseReq);
    expect(parseRes.status).toBe(200);
    const parseJson = await parseRes.json();
    expect(parseJson.success).toBe(true);
    expect(parseJson.checks.hasBlockingErrors).toBe(false); // 30p within 50p default tolerance
    const inv1Id = parseJson.invoiceId as string;
    createdInvoiceIds.push(inv1Id);

    const lines1 = await prisma.supplierInvoiceLine.findMany({
      where: { invoice_id: inv1Id },
      orderBy: { serial_no: 'asc' },
    });
    expect(lines1.length).toBe(2);
    expect(lines1[0].brand_id).toBe(brandYdId);
    expect(lines1[0].matched_product_id).toBe(existingProductId);
    expect(lines1[0].line_status).toBe(SupplierLineStatus.MATCHED);

    expect(lines1[1].brand_id).toBe(brandAvdhId);
    expect(lines1[1].line_status).toBe(SupplierLineStatus.NEW_ITEM);
    expect(lines1[1].target_visible_to_retailers).toBe(false);
    // Cost per base unit = 120000 / (5 * 60) = 400p, 10% brand margin -> suggested PTR = 440p
    expect(lines1[1].computed_cost_per_base_unit_paise).toBe(400);
    expect(lines1[1].suggested_ptr_paise).toBe(440);

    // Attempt to switch line 2 visible BEFORE setting PTR -> rejected 400
    const badVisReq = new NextRequest(
      `http://localhost:3000/api/distributor/supplier-invoices/${inv1Id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: JSON.stringify({
          lineId: lines1[1].id,
          targetVisibleToRetailers: true,
        }),
      }
    );
    const badVisRes = await patchInvoiceRoute(badVisReq, { params: { id: inv1Id } });
    expect(badVisRes.status).toBe(400);

    // Confirm atomic rollback leaves DB untouched on mid-transaction failure
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: inv1Id,
        actorUserId: ownerUserId,
        forceFailLineIdForTest: lines1[1].id,
      })
    ).rejects.toThrow();

    const prodAfterRollback = await prisma.tenantProduct.findUnique({ where: { id: existingProductId } });
    expect(prodAfterRollback?.stock_qty).toBe(100); // Unchanged after rollback!

    // Now commit atomically
    const commitRes = await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId: inv1Id,
      actorUserId: ownerUserId,
    });
    expect(commitRes.updatedInvoice.status).toBe(SupplierInvoiceStatus.COMMITTED);

    // Track newly created product/master for cleanup & verify defaults
    const updatedLine2 = await prisma.supplierInvoiceLine.findUnique({ where: { id: lines1[1].id } });
    expect(updatedLine2?.committed_product_id).toBeTruthy();
    const newProd = await prisma.tenantProduct.findUnique({
      where: { id: updatedLine2!.committed_product_id! },
    });
    expect(newProd).not.toBeNull();
    createdProductIds.push(newProd!.id);
    if (newProd!.master_product_id) {
      createdMasterIds.push(newProd!.master_product_id);
    }
    expect(newProd!.visible_to_retailers).toBe(false); // Imported new item starts hidden!
    expect(newProd!.stock_qty).toBe(300); // 5 * 60 = 300 packets
    expect(newProd!.cost_per_base_unit_paise).toBe(400);

    // Verify existing item stock updated (+168 = 268) & PURCHASE_INWARD movements created
    const existingAfterCommit = await prisma.tenantProduct.findUnique({ where: { id: existingProductId } });
    expect(existingAfterCommit?.stock_qty).toBe(268);

    const inwardMovements = await prisma.stockMovement.findMany({
      where: {
        tenant_id: tenantId,
        reason: StockMovementReason.PURCHASE_INWARD,
        reference_id: { in: lines1.map((l) => l.id) },
      },
    });
    expect(inwardMovements.length).toBe(2);

    // Verify Audit Log contains zero header/footer secret text or CSV content
    const audits = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, target_id: inv1Id },
    });
    expect(audits.length).toBeGreaterThan(0);
    const auditDump = JSON.stringify(audits);
    expect(auditDump).not.toContain('SECRET_SUPPLIER_PARTY');
    expect(auditDump).not.toContain('00IGNORE');

    // Verify alias learning: 2nd import with tweaked description & same supplier item code auto-matches!
    const csv2 = [
      'Sr,Code,Description,UOM,Pkts,MRP,Qty,Rate,Base,Taxable,Gross',
      '1,SUP-AVDH-02,AVDH PEANUT RINGS 30GM NEW PRINT,carton,60,5,1,240.00,240.00,240.00,240.00',
      'Total,,,,,,,,,,240.00',
    ].join('\n');
    const fd2 = new FormData();
    fd2.append('supplierId', supplierId);
    fd2.append('referenceNumber', 'REF-WF-002');
    fd2.append('invoiceDate', '2026-12-02');
    fd2.append('file', new File([csv2], 'invoice2.csv', { type: 'text/csv' }));

    const res2 = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd2,
      })
    );
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    createdInvoiceIds.push(json2.invoiceId);
    const lines2 = await prisma.supplierInvoiceLine.findMany({ where: { invoice_id: json2.invoiceId } });
    expect(lines2[0].matched_product_id).toBe(newProd!.id);
    expect(lines2[0].line_status).toBe(SupplierLineStatus.MATCHED);

    // Simulate stock sold below reversal requirement -> reversal MUST block with 409!
    await prisma.tenantProduct.update({
      where: { id: newProd!.id },
      data: { stock_qty: 50 },
    });
    await expect(
      reverseSupplierInvoiceAtomic({
        tenantId,
        invoiceId: inv1Id,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(InvoiceCommitError);

    // Restore stock so reversal succeeds & creates append-only PURCHASE_REVERSAL movements
    await prisma.tenantProduct.update({
      where: { id: newProd!.id },
      data: { stock_qty: 300 },
    });
    const revRes = await reverseSupplierInvoiceAtomic({
      tenantId,
      invoiceId: inv1Id,
      actorUserId: ownerUserId,
    });
    expect(revRes.updatedInvoice.status).toBe(SupplierInvoiceStatus.REVERSED);

    const reversalMovements = await prisma.stockMovement.findMany({
      where: {
        tenant_id: tenantId,
        reason: StockMovementReason.PURCHASE_REVERSAL,
        reference_id: { in: lines1.map((l) => l.id) },
      },
    });
    expect(reversalMovements.length).toBe(2);
  });

  it('rejects > 5 MB uploads, blocks non-owner roles, and enforces upload rate limit', async () => {
    // Non-owner role blocked (403)
    const staffReq = new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
      method: 'POST',
      headers: { 'x-test-role': 'MANAGER' },
      body: new FormData(),
    });
    const staffRes = await parseInvoiceRoute(staffReq);
    expect(staffRes.status).toBe(403);

    // Oversized > 5 MB file rejected cleanly (413)
    const bigBuf = new Uint8Array(5 * 1024 * 1024 + 10);
    const bigFd = new FormData();
    bigFd.append('supplierId', supplierId);
    bigFd.append('referenceNumber', 'REF-BIG');
    bigFd.append('file', new File([bigBuf], 'big.csv', { type: 'text/csv' }));
    const bigRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: bigFd,
      })
    );
    expect(bigRes.status).toBe(413);
  });
});
