import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import {
  GET as getSuppliersRoute,
  POST as createSupplierRoute,
  PATCH as patchSupplierRoute,
} from '@/app/api/distributor/suppliers/route';
import { POST as createBrandRoute } from '@/app/api/distributor/brands/route';
import { POST as parseInvoiceRoute } from '@/app/api/distributor/supplier-invoices/parse/route';
import { PATCH as patchInvoiceRoute } from '@/app/api/distributor/supplier-invoices/[id]/route';
import { POST as discardDraftRoute } from '@/app/api/distributor/supplier-invoices/[id]/discard/route';
import { POST as bulkMoveRoute } from '@/app/api/distributor/inventory/bulk-move/route';
import { commitSupplierInvoiceAtomic, InvoiceCommitError } from '@/lib/services/supplier-invoice/commit-and-reverse';
import { findOrCreateBrandSubgroup } from '@/lib/services/supplier-invoice/subgroup-utils';
import { getRetailerCatalogProducts } from '@/lib/services/retailer-catalog';
import { Role, SupplierInvoiceStatus, SupplierLineStatus, TenantStatus } from '@prisma/client';
import { clearRateLimit } from '@/lib/rate-limit';

describe('Parts A-D: Brand Hierarchy, Subgroups, Layout Versions, Wrong-Layout & Resilience Integration Tests', () => {
  let tenantId = '';
  let ownerUserId = '';
  let rawOwnerSessionToken = '';
  let brandAlphaId = '';
  let brandBetaId = '';
  let supplierOneId = '';
  let supplierTwoId = '';

  const tag = `bhl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({
      data: {
        name: `Synthetic Hierarchy Dist ${tag}`,
        owner_name: 'Hierarchy Owner',
        status: TenantStatus.ACTIVE,
        is_active: true,
      },
    });
    tenantId = tenant.id;

    const ownerUser = await prisma.user.create({
      data: {
        name: `Hierarchy Owner ${tag}`,
        email: `bhl_owner_${tag}@example.invalid`,
        memberships: {
          create: { tenant_id: tenantId, role: Role.OWNER, is_active: true },
        },
        devices: {
          create: {
            device_fingerprint: `dev_bhl_${tag}`,
            device_name: 'Owner Terminal',
            pin_hash: 'unused',
          },
        },
      },
      include: { devices: true },
    });
    ownerUserId = ownerUser.id;
    rawOwnerSessionToken = `sess_bhl_${tag}`;
    await prisma.session.create({
      data: {
        user_id: ownerUserId,
        device_id: ownerUser.devices[0].id,
        token_hash: crypto.createHash('sha256').update(rawOwnerSessionToken).digest('hex'),
        unlocked_until: new Date(Date.now() + 14 * 60 * 1000),
        expires_at: new Date(Date.now() + 3600000),
      },
    });

    const [bA, bB] = await Promise.all([
      prisma.brand.create({
        data: { tenant_id: tenantId, name: 'Synthetic Biscuits Co', hindi_name: 'बिस्कुट ब्रांड क' },
      }),
      prisma.brand.create({
        data: { tenant_id: tenantId, name: 'Synthetic Snacks Co', hindi_name: 'नमकीन ब्रांड ख' },
      }),
    ]);
    brandAlphaId = bA.id;
    brandBetaId = bB.id;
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
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    if (ownerUserId) {
      await prisma.user.deleteMany({ where: { id: ownerUserId } });
    }
  });

  it('prevents duplicate subgroups via normalization (trim + collapse spaces + case-insensitive) and returns created suppliers via GET (Part A4 & B1)', async () => {
    const sg1 = await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandAlphaId,
      name: '  Good   Day  ',
    });
    const sg2 = await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandAlphaId,
      name: 'good day',
    });
    expect(sg1.id).toBe(sg2.id);
    expect(sg1.normalized_name).toBe('good day');

    // Create Supplier via API with required defaultBrandId & prefix rules
    const createReq = new NextRequest('http://localhost:3000/api/distributor/suppliers', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
      },
      body: JSON.stringify({
        name: `Supplier One ${tag}`,
        defaultBrandId: brandAlphaId,
        isMultiBrand: true,
        prefixRules: [
          { prefix: 'GD', subgroupName: 'Good Day' },
          { prefix: 'MARIE GOLD', subgroupName: 'Marie Gold' },
          { prefix: 'LITTLE HEARTS', subgroupName: 'Little Hearts' },
          { prefix: 'SNK', subgroupName: 'Crispy Rings', brandOverrideId: brandBetaId },
        ],
      }),
    });
    const createRes = await createSupplierRoute(createReq);
    expect(createRes.status).toBe(200);
    const createJson = await createRes.json();
    supplierOneId = createJson.supplier.id;

    // Bug A4 verification: GET /api/distributor/suppliers returns supplier list cleanly
    const getRes = await getSuppliersRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
      })
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.suppliers.some((s: any) => s.id === supplierOneId)).toBe(true);
  });

  it('resolves GD, MARIE GOLD, LITTLE HEARTS, multi-brand override, case/spacing variants, whole-word GD!=GDX, and keeps unknown prefix defaultBrand + flags subgroup only (Part B2 & D)', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const csv = [
      'Sr,Code,Description,UOM,Pkts,MRP,Qty,Rate,Base,Gross',
      '1,C1,gd butter crisp 60g,Carton,60,10,2,400.00,800.00,800.00',
      '2,C2,MARIE   GOLD Classic 80g,Carton,48,10,1,300.00,300.00,300.00',
      '3,C3,LITTLE HEARTS Crunch 35g,Carton,100,5,3,350.00,1050.00,1050.00',
      '4,C4,SNK Tangy Rings 22g,Carton,120,5,1,420.00,420.00,420.00',
      '5,C5,GDX Experimental Biscuit 50g,Carton,50,10,1,320.00,320.00,320.00',
      '6,C6,UNKNOWNPREFIX Butter Wafer 40g,Carton,40,10,1,280.00,280.00,280.00',
      'Total,,,,,,,,,3170.00',
    ].join('\n');

    const fd = new FormData();
    fd.append('supplierId', supplierOneId);
    fd.append('referenceNumber', `REF-HIER-${tag}`);
    fd.append('file', new File([csv], 'hierarchy.csv', { type: 'text/csv' }));

    const parseRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd,
      })
    );
    expect(parseRes.status).toBe(200);
    const json = await parseRes.json();
    const lines = await prisma.supplierInvoiceLine.findMany({
      where: { invoice_id: json.invoiceId },
      orderBy: { serial_no: 'asc' },
    });

    expect(lines.length).toBe(6);
    // Line 1: lowercase "gd" -> Default Brand (Alpha) + Good Day
    expect(lines[0].brand_id).toBe(brandAlphaId);
    expect(lines[0].sub_group).toBe('Good Day');
    expect(lines[0].line_status).not.toBe(SupplierLineStatus.NEEDS_REVIEW);

    // Line 2: spaced "MARIE   GOLD" -> Default Brand + Marie Gold
    expect(lines[1].brand_id).toBe(brandAlphaId);
    expect(lines[1].sub_group).toBe('Marie Gold');

    // Line 3: "LITTLE HEARTS" -> Default Brand + Little Hearts
    expect(lines[2].brand_id).toBe(brandAlphaId);
    expect(lines[2].sub_group).toBe('Little Hearts');

    // Line 4: "SNK" -> Multi-brand override Brand Beta + Crispy Rings on the SAME invoice!
    expect(lines[3].brand_id).toBe(brandBetaId);
    expect(lines[3].sub_group).toBe('Crispy Rings');

    // Line 5: "GDX" does NOT match "GD" (whole-word matching) -> keeps defaultBrand Alpha, flags SUBGROUP_NEEDS_REVIEW
    expect(lines[4].brand_id).toBe(brandAlphaId);
    expect(lines[4].subgroup_id).toBeNull();
    expect(JSON.parse(lines[4].flags_json)).toContain('SUBGROUP_NEEDS_REVIEW');

    // Line 6: Unknown prefix keeps defaultBrand Alpha, leaves subgroup empty (null) & flagged SUBGROUP_NEEDS_REVIEW
    expect(lines[5].brand_id).toBe(brandAlphaId);
    expect(lines[5].subgroup_id).toBeNull();
    expect(lines[5].sub_group).toBeNull();
    expect(JSON.parse(lines[5].flags_json)).toContain('SUBGROUP_NEEDS_REVIEW');

    // B4: Cannot set visible_to_retailers = true without BOTH brand AND subgroup (plus PTR > 0)
    const noSubgroupVisRes = await patchInvoiceRoute(
      new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${json.invoiceId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          lineId: lines[5].id,
          subGroup: '',
          targetPtrPaise: 1200,
          targetVisibleToRetailers: true,
        }),
      }),
      { params: { id: json.invoiceId } }
    );
    expect(noSubgroupVisRes.status).toBe(400);

    // Assign subgroup & PTR to Line 1, skip unmapped Lines 5 & 6 (no subgroup), and commit
    await prisma.supplierInvoiceLine.update({
      where: { id: lines[0].id },
      data: { target_ptr_paise: 900, target_visible_to_retailers: true },
    });
    await prisma.supplierInvoiceLine.update({
      where: { id: lines[1].id },
      data: { target_ptr_paise: 850, target_visible_to_retailers: false },
    });
    await prisma.supplierInvoiceLine.updateMany({
      where: { id: { in: [lines[4].id, lines[5].id] } },
      data: { line_status: SupplierLineStatus.SKIPPED },
    });

    const commitRes = await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId: json.invoiceId,
      actorUserId: ownerUserId,
    });
    expect(commitRes.updatedInvoice.status).toBe(SupplierInvoiceStatus.COMMITTED);

    // Verify B6 Retailer Catalog groups by Brand & Subgroup, searches subgroup name, excludes hidden items & cost
    const allCatalog = await getRetailerCatalogProducts(tenantId);
    expect(allCatalog.length).toBe(1); // Only visible Line 1! Line 2 (hidden) excluded!
    expect(allCatalog[0].sub_group).toBe('Good Day');
    expect((allCatalog[0] as any).cost_per_base_unit_paise).toBeUndefined();

    const searchBySubgroup = await getRetailerCatalogProducts(tenantId, 'Good Day');
    expect(searchBySubgroup.length).toBe(1);
    expect(searchBySubgroup[0].id).toBe(allCatalog[0].id);

    // C5 Verification: committed product saved packets_per_unit & mrp_paise
    const savedProd = await prisma.tenantProduct.findUnique({ where: { id: allCatalog[0].id } });
    expect(savedProd?.packets_per_unit).toBe(60);
    expect(savedProd?.mrp_paise).toBe(1000);
  });

  it('merges stock for same brand supplied by two suppliers and bulk-moves items between brand/subgroup with audit & no stock change (Part B5 & D)', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);

    // Create second supplier supplying SAME Brand Alpha
    const sup2Res = await createSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          name: `Supplier Two ${tag}`,
          defaultBrandId: brandAlphaId,
          prefixRules: [{ prefix: 'GD', subgroupName: 'Good Day' }],
        }),
      })
    );
    supplierTwoId = (await sup2Res.json()).supplier.id;

    // Supplier Two imports same GD product by exact name
    const existingProd = await prisma.tenantProduct.findFirst({
      where: { tenant_id: tenantId, name: { contains: 'gd butter crisp 60g' } },
    });
    expect(existingProd).not.toBeNull();
    const initialStock = existingProd!.stock_qty;

    const csvSup2 = [
      'Sr,Description,Qty,UOM,Pkts,MRP,Rate,Total',
      '1,gd butter crisp 60g,1,Carton,60,10,400.00,400.00',
      'Total,,,,,,,400.00',
    ].join('\n');

    const fd2 = new FormData();
    fd2.append('supplierId', supplierTwoId);
    fd2.append('referenceNumber', `REF-SUP2-${tag}`);
    fd2.append('file', new File([csvSup2], 'sup2.csv', { type: 'text/csv' }));
    const p2Res = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd2,
      })
    );
    const p2Json = await p2Res.json();
    await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId: p2Json.invoiceId,
      actorUserId: ownerUserId,
    });

    const mergedProd = await prisma.tenantProduct.findUnique({ where: { id: existingProd!.id } });
    expect(mergedProd!.stock_qty).toBe(initialStock + 60);

    // Simulate PIN unlocked > 5 mins ago (6 mins left of 15 min window -> sensitiveAction requires PIN!)
    await prisma.session.updateMany({
      where: { user_id: ownerUserId },
      data: { unlocked_until: new Date(Date.now() + 6 * 60 * 1000) },
    });
    const noPinMoveRes = await bulkMoveRoute(
      new NextRequest('http://localhost:3000/api/distributor/inventory/bulk-move', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          productIds: [existingProd!.id],
          targetBrandId: brandBetaId,
          targetSubgroupName: 'Premium Cookies',
        }),
      })
    );
    expect(noPinMoveRes.status).toBe(403);
    expect((await noPinMoveRes.json()).requiresPinVerification).toBe(true);

    // Refresh recent PIN window (14 mins remaining) -> Bulk Move succeeds (audited, stock unchanged!)
    await prisma.session.updateMany({
      where: { user_id: ownerUserId },
      data: { unlocked_until: new Date(Date.now() + 14 * 60 * 1000) },
    });

    const moveRes = await bulkMoveRoute(
      new NextRequest('http://localhost:3000/api/distributor/inventory/bulk-move', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          productIds: [existingProd!.id],
          targetBrandId: brandBetaId,
          targetSubgroupName: 'Premium Cookies',
        }),
      })
    );
    expect(moveRes.status).toBe(200);

    const movedProd = await prisma.tenantProduct.findUnique({ where: { id: existingProd!.id } });
    expect(movedProd!.brand_id).toBe(brandBetaId);
    expect(movedProd!.sub_group).toBe('Premium Cookies');
    expect(movedProd!.stock_qty).toBe(initialStock + 60); // Stock untouched!

    const moveAudit = await prisma.auditLog.findFirst({
      where: { tenant_id: tenantId, action: 'INVENTORY_BULK_MOVED' },
    });
    expect(moveAudit).not.toBeNull();
  });

  it('enforces Wrong-Layout >30% check, Carton=1 confirmation, Total not found=null, Duplicate fingerprint, Discard Draft vs Committed, and Multi-Version Layout mapping (Part A2, A5, A6, A7, B8, C2-C6)', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);

    // 1. Unknown header triggers Column Mapping Screen (C2) returning first 10 rows -> save creates Version 1 (C3) -> second import triggers Version 2 (C4)
    const changedCsv = [
      'Item Title,Surprise Col,Units Ordered,Cost Each,Row Sum',
      'GD Special Wafers 24 Pkt Rs 10,SKIPME,2,250.00,500.00',
      'Total,,,,500.00',
    ].join('\n');

    const fdNeedMap = new FormData();
    fdNeedMap.append('supplierId', supplierOneId);
    fdNeedMap.append('referenceNumber', `REF-MAP-V1-${tag}`);
    fdNeedMap.append('file', new File([changedCsv], 'changed.csv', { type: 'text/csv' }));
    const mapPromptRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdNeedMap,
      })
    );
    const mapPromptJson = await mapPromptRes.json();
    expect(mapPromptJson.needsColumnMapping).toBe(true);
    expect(mapPromptJson.rawHeaders).toContain('Surprise Col');
    expect(mapPromptJson.rawTableRows.length).toBeGreaterThanOrEqual(1);
    expect(mapPromptJson.rawTableRows.length).toBeLessThanOrEqual(10);

    // Save column mapping -> creates Layout Version 1
    const fdSaveV1 = new FormData();
    fdSaveV1.append('supplierId', supplierOneId);
    fdSaveV1.append('referenceNumber', `REF-MAP-V1-${tag}`);
    fdSaveV1.append('file', new File([changedCsv], 'changed.csv', { type: 'text/csv' }));
    fdSaveV1.append('saveColumnMap', 'true');
    fdSaveV1.append('rawHeadersJson', JSON.stringify(mapPromptJson.rawHeaders));
    fdSaveV1.append(
      'columnMapJson',
      JSON.stringify({
        baseTemplateKey: 'GENERIC_TABULAR',
        indexMap: {
          0: 'description',
          1: 'ignore',
          2: 'quantity',
          3: 'rate',
          4: 'grossValue',
        },
        headerMap: {
          'item title': 'description',
          'surprise col': 'ignore',
          'units ordered': 'quantity',
          'cost each': 'rate',
          'row sum': 'grossValue',
        },
      })
    );
    const saveV1Res = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdSaveV1,
      })
    );
    const saveV1Json = await saveV1Res.json();
    expect(saveV1Json.success).toBe(true);
    expect(saveV1Json.layoutVersionNumber).toBe(1);

    // A6 Verification: Re-importing IDENTICAL file under a DIFFERENT reference MUST warn DUPLICATE_FINGERPRINT!
    const fdDupFp = new FormData();
    fdDupFp.append('supplierId', supplierOneId);
    fdDupFp.append('referenceNumber', `REF-DUP-OTHER-${tag}`);
    fdDupFp.append('file', new File([changedCsv], 'changed.csv', { type: 'text/csv' }));
    const dupFpRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdDupFp,
      })
    );
    const dupFpJson = await dupFpRes.json();
    // Auto-detected via Layout Version 1 without asking to remap!
    expect(dupFpJson.needsColumnMapping).toBe(false);
    expect(dupFpJson.checks.items.some((c: any) => c.code === 'DUPLICATE_FINGERPRINT')).toBe(true);

    // 2. Wrong-Layout (>30% missing pkts/MRP) + Carton packets=1 + Total Not Found (=null)
    const badMathCsv = [
      'Sr,Description,Qty,UOM,Pkts,Rate,Gross',
      '1,GD Bad Line One,3,Carton,1,100.00,300.00',
      '2,GD Bad Line Two,2,Carton,1,100.00,200.00',
    ].join('\n');
    const fdBad = new FormData();
    fdBad.append('supplierId', supplierOneId);
    fdBad.append('referenceNumber', `REF-BAD-${tag}`);
    fdBad.append('file', new File([badMathCsv], 'bad.csv', { type: 'text/csv' }));
    const badRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdBad,
      })
    );
    const badJson = await badRes.json();
    const badInv = await prisma.supplierInvoice.findUnique({ where: { id: badJson.invoiceId } });
    expect(badInv?.printed_table_total_paise).toBeNull(); // A5: never 0.00 when absent
    expect(badJson.checks.items.some((c: any) => c.code === 'TOTAL_NOT_FOUND')).toBe(true);
    expect(badJson.checks.items.some((c: any) => c.code === 'WRONG_LAYOUT_SUSPECTED')).toBe(true);
    expect(badJson.checks.items.some((c: any) => c.code === 'CARTON_PACKETS_ONE')).toBe(true);

    // Commit blocked without acks
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: badJson.invoiceId,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(InvoiceCommitError);

    // Legacy brand warning blocks commit too (B8)
    await prisma.supplierInvoice.update({
      where: { id: saveV1Json.invoiceId },
      data: { legacy_brand_model_warning: true },
    });
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: saveV1Json.invoiceId,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(InvoiceCommitError);

    // 3. A7: Discard Draft works & records reason in audit log; Committed cannot be discarded (409)
    const discardRes = await discardDraftRoute(
      new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${badJson.invoiceId}/discard`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({ reason: 'Wrong synthetic layout uploaded' }),
      }),
      { params: { id: badJson.invoiceId } }
    );
    expect(discardRes.status).toBe(200);
    const discardAudit = await prisma.auditLog.findFirst({
      where: { tenant_id: tenantId, target_id: badJson.invoiceId, action: 'SUPPLIER_INVOICE_DRAFT_DISCARDED' },
    });
    expect(discardAudit?.after_state_json).toContain('Wrong synthetic layout uploaded');

    const committedInv = await prisma.supplierInvoice.findFirst({
      where: { tenant_id: tenantId, status: SupplierInvoiceStatus.COMMITTED },
    });
    expect(committedInv).not.toBeNull();
    const discardCommittedRes = await discardDraftRoute(
      new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${committedInv!.id}/discard`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({ reason: 'Attempt delete committed' }),
      }),
      { params: { id: committedInv!.id } }
    );
    expect(discardCommittedRes.status).toBe(409);
  });

  it('refuses committing legacy pre-change draft invoices and permits discarding them with audit reason (Follow-up 2)', async () => {
    const legacyDraft = await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: supplierOneId,
        reference_number: `REF-LEG-${tag}`,
        invoice_date: new Date('2026-12-01'),
        template_key: 'GENERIC_TABULAR',
        detected_layout_key: 'GENERIC_TABULAR',
        table_fingerprint: `fp_leg_${tag}`,
        status: SupplierInvoiceStatus.DRAFT,
        legacy_brand_model_warning: true,
        checks_json: JSON.stringify({
          items: [
            {
              code: 'LEGACY_BRAND_MODEL_WARNING',
              severity: 'ERROR',
              blocking: true,
              messageEn: 'Brand rules changed before commit.',
              messageHi: 'ब्रांड नियम बदले।',
            },
          ],
          hasBlockingErrors: true,
          allErrorsAcknowledged: false,
        }),
        lines: {
          create: {
            tenant_id: tenantId,
            serial_no: 1,
            description_printed: 'GD Legacy Draft Item',
            brand_id: brandAlphaId,
            uom: 'CARTON',
            base_unit: 'packet',
            packets_per_unit: 24,
            quantity_units: 1,
            quantity_base: 24,
            rate_per_unit_paise: 24000,
            base_value_paise: 24000,
            taxable_value_paise: 24000,
            gross_value_paise: 24000,
            line_status: SupplierLineStatus.NEEDS_REVIEW,
            target_ptr_paise: 1200,
            target_visible_to_retailers: false,
          },
        },
      },
    });

    // Even if client attempts to pass acknowledgedErrorCodes, legacy pre-change draft must remain uncommittable
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: legacyDraft.id,
        actorUserId: ownerUserId,
        acknowledgedErrorCodes: ['LEGACY_BRAND_MODEL_WARNING'],
      })
    ).rejects.toThrow(/Brand rules changed/i);

    const discardRes = await discardDraftRoute(
      new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${legacyDraft.id}/discard`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({ reason: 'Legacy pre-brand draft re-imported' }),
      }),
      { params: { id: legacyDraft.id } }
    );
    expect(discardRes.status).toBe(200);
    const remaining = await prisma.supplierInvoice.findUnique({ where: { id: legacyDraft.id } });
    expect(remaining).toBeNull();
  });

  it('enforces commit guards: fails without brand & subgroup on new item, without selling price when visible, and with unacknowledged blocking checks (Follow-up 3)', async () => {
    const sgGuard = await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandAlphaId,
      name: 'Guard Biscuits',
    });

    // 1. Fails without BOTH brand & subgroup on NEW_ITEM
    const missingSubDraft = await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: supplierOneId,
        reference_number: `REF-GRD-SUB-${tag}`,
        invoice_date: new Date('2026-12-02'),
        template_key: 'GENERIC_TABULAR',
        table_fingerprint: `fp_grd_sub_${tag}`,
        status: SupplierInvoiceStatus.DRAFT,
        checks_json: JSON.stringify({ items: [], hasBlockingErrors: false, allErrorsAcknowledged: true }),
        lines: {
          create: {
            tenant_id: tenantId,
            serial_no: 1,
            description_printed: 'Unclassified New Biscuit 50g',
            brand_id: brandAlphaId,
            subgroup_id: null,
            uom: 'CARTON',
            base_unit: 'packet',
            packets_per_unit: 24,
            quantity_units: 2,
            quantity_base: 48,
            rate_per_unit_paise: 24000,
            base_value_paise: 48000,
            taxable_value_paise: 48000,
            gross_value_paise: 48000,
            line_status: SupplierLineStatus.NEEDS_REVIEW,
            target_ptr_paise: 1200,
            target_visible_to_retailers: false,
          },
        },
      },
    });
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: missingSubDraft.id,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/brand and product subgroup are required/i);

    // 2. Fails without selling price (PTR) when visible_to_retailers = true
    const missingPtrVisibleDraft = await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: supplierOneId,
        reference_number: `REF-GRD-PTR-${tag}`,
        invoice_date: new Date('2026-12-02'),
        template_key: 'GENERIC_TABULAR',
        table_fingerprint: `fp_grd_ptr_${tag}`,
        status: SupplierInvoiceStatus.DRAFT,
        checks_json: JSON.stringify({ items: [], hasBlockingErrors: false, allErrorsAcknowledged: true }),
        lines: {
          create: {
            tenant_id: tenantId,
            serial_no: 1,
            description_printed: 'Visible Without PTR Biscuit 50g',
            brand_id: brandAlphaId,
            subgroup_id: sgGuard.id,
            sub_group: sgGuard.name,
            uom: 'CARTON',
            base_unit: 'packet',
            packets_per_unit: 24,
            quantity_units: 2,
            quantity_base: 48,
            rate_per_unit_paise: 24000,
            base_value_paise: 48000,
            taxable_value_paise: 48000,
            gross_value_paise: 48000,
            line_status: SupplierLineStatus.NEW_ITEM,
            target_ptr_paise: 0,
            target_visible_to_retailers: true,
          },
        },
      },
    });
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: missingPtrVisibleDraft.id,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/selling price \(PTR\) > 0/i);

    // 3. Fails while any blocking check is unacknowledged
    const blockedDraft = await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: supplierOneId,
        reference_number: `REF-GRD-BLK-${tag}`,
        invoice_date: new Date('2026-12-02'),
        template_key: 'GENERIC_TABULAR',
        table_fingerprint: `fp_grd_blk_${tag}`,
        status: SupplierInvoiceStatus.DRAFT,
        checks_json: JSON.stringify({
          items: [
            {
              code: 'TOTAL_MISMATCH',
              severity: 'ERROR',
              blocking: true,
              messageEn: 'Total mismatch.',
              messageHi: 'योग अंतर।',
            },
          ],
          hasBlockingErrors: true,
          allErrorsAcknowledged: false,
        }),
        lines: {
          create: {
            tenant_id: tenantId,
            serial_no: 1,
            description_printed: 'Blocked Check Item 50g',
            brand_id: brandAlphaId,
            subgroup_id: sgGuard.id,
            sub_group: sgGuard.name,
            uom: 'CARTON',
            base_unit: 'packet',
            packets_per_unit: 24,
            quantity_units: 2,
            quantity_base: 48,
            rate_per_unit_paise: 24000,
            base_value_paise: 48000,
            taxable_value_paise: 48000,
            gross_value_paise: 48000,
            line_status: SupplierLineStatus.NEW_ITEM,
            target_ptr_paise: 1200,
            target_visible_to_retailers: true,
          },
        },
      },
    });
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: blockedDraft.id,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/blocking check error\(s\) require owner acknowledgement/i);
  });

  it('persists owner-chosen baseUnit and pack format onto TenantProduct across imports, computes candy jar cost, logs masked shape only, and enforces A7/A9 commit locks (Part A4, A6-A9)', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);

    const sgCandy = await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandAlphaId,
      name: 'Candy Jars',
    });

    // Synthetic CSV with candy jar item (1 carton, rate 2791.37, 20 jars, MRP 220), unrecognised pack format carton=1 line, and 1 orphan empty/fragment row ignored
    const csv = [
      'Sr,Code,Description,UOM,Qty,Rate,Base,Gross',
      `1,SYN-JARS-${tag},SYN Candy Drops 220 pc 20 jar Rs 220,Carton,1,2791.37,2791.37,2930.94`,
      `2,SYN-UNR-${tag},SYN Mystery Crunch Pack,Carton,2,420.00,840.00,882.00`,
      '--,,,,,,,',
      'Total Sales Value,,,,,,,3812.94',
    ].join('\n');

    const fd = new FormData();
    fd.append('supplierId', supplierOneId);
    fd.append('referenceNumber', `REF-JAR-${tag}`);
    fd.append('invoiceDate', '2026-12-03');
    fd.append('file', new File([csv], 'candy_jar.csv', { type: 'text/csv' }));

    const parseRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd,
      })
    );
    expect(parseRes.status).toBe(200);
    const parseJson = await parseRes.json();
    const invId = parseJson.invoiceId as string;

    const invRecord = await prisma.supplierInvoice.findUnique({
      where: { id: invId },
      include: { lines: { orderBy: { serial_no: 'asc' } } },
    });
    expect(invRecord).not.toBeNull();
    expect(invRecord!.ignored_empty_rows_count).toBe(1);
    expect(invRecord!.printed_table_total_paise).toBe(381294);
    expect(invRecord!.lines).toHaveLength(2);

    // Line 1: Candy jar conversion (20 jars, ₹139.57/jar, MRP ₹220)
    const l1 = invRecord!.lines[0];
    expect(l1.packets_per_unit).toBe(20);
    expect(l1.quantity_base).toBe(20);
    expect(l1.base_unit).toBe('jar');
    expect(l1.extra_pack_info).toBe('220 pc per jar');
    expect(l1.computed_cost_per_base_unit_paise).toBe(13957);
    expect(l1.mrp_paise).toBe(22000);

    // Line 2: Unrecognised pack format + Carton=1 flagged & masked shape logged in audit without raw description
    const l2 = invRecord!.lines[1];
    expect(l2.flags_json).toContain('UNRECOGNISED_PACK_FORMAT');
    expect(l2.flags_json).toContain('CARTON_PACKETS_ONE');

    const audit = await prisma.auditLog.findFirst({
      where: { tenant_id: tenantId, target_id: invId, action: 'SUPPLIER_INVOICE_PARSED' },
      orderBy: { created_at: 'desc' },
    });
    expect(audit?.after_state_json).toContain('aaa aaaaaaa aaaaaa aaaa');
    expect(audit?.after_state_json).not.toContain('SYN Mystery Crunch Pack');

    // A9: Attempting to commit with unacknowledged blocking checks fails; AND even with check codes acked
    // and brand/subgroup assigned, unconfirmed Carton=1 STILL blocks!
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: invId,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/blocking check error\(s\) require owner acknowledgement/i);

    await prisma.supplierInvoiceLine.updateMany({
      where: { id: { in: [l1.id, l2.id] } },
      data: { brand_id: brandAlphaId, subgroup_id: sgCandy.id, sub_group: sgCandy.name },
    });

    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: invId,
        actorUserId: ownerUserId,
        acknowledgedErrorCodes: ['WRONG_LAYOUT_SUSPECTED', 'CARTON_PACKETS_ONE'],
      })
    ).rejects.toThrow(/Carton line with packets per unit = 1 requires explicit/i);

    // Assign subgroups & update base_unit='jar' on Line 1 and owner-entered pack format (24 pkts, MRP ₹10, baseUnit='piece') on Line 2
    const patch1 = await patchInvoiceRoute(
      new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${invId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: JSON.stringify({
          lineId: l1.id,
          brandId: brandAlphaId,
          subgroupId: sgCandy.id,
          baseUnit: 'jar',
          targetPtrPaise: 18500,
          targetVisibleToRetailers: true,
        }),
      }),
      { params: { id: invId } }
    );
    expect(patch1.status).toBe(200);

    const patch2 = await patchInvoiceRoute(
      new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${invId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: JSON.stringify({
          lineId: l2.id,
          brandId: brandAlphaId,
          subgroupId: sgCandy.id,
          baseUnit: 'piece',
          packetsPerUnit: 24,
          mrpPaise: 1000,
          targetPtrPaise: 900,
        }),
      }),
      { params: { id: invId } }
    );
    expect(patch2.status).toBe(200);

    // Also confirm unexplained empty row commit protection (A9)
    const unexplainedDraft = await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: supplierOneId,
        reference_number: `REF-UNEXP-${tag}`,
        invoice_date: new Date('2026-12-03'),
        template_key: 'GENERIC_TABULAR',
        table_fingerprint: `fp_unexp_${tag}`,
        status: SupplierInvoiceStatus.DRAFT,
        ignored_empty_rows_count: 1,
        ignored_rows_json: JSON.stringify([
          { pageNumber: 1, rowIndex: 4, serialNo: null, reason: 'UNEXPLAINED', explained: false, maskedShape: '999', emptyColumnSlots: ['description'] },
        ]),
        checks_json: JSON.stringify({ items: [], hasBlockingErrors: false, allErrorsAcknowledged: true }),
        lines: {
          create: {
            tenant_id: tenantId,
            serial_no: 1,
            description_printed: 'SYN Valid Row',
            brand_id: brandAlphaId,
            subgroup_id: sgCandy.id,
            sub_group: sgCandy.name,
            uom: 'CARTON',
            base_unit: 'packet',
            packets_per_unit: 24,
            quantity_units: 1,
            quantity_base: 24,
            rate_per_unit_paise: 24000,
            base_value_paise: 24000,
            taxable_value_paise: 24000,
            gross_value_paise: 24000,
            line_status: SupplierLineStatus.NEW_ITEM,
            target_ptr_paise: 1100,
          },
        },
      },
    });
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: unexplainedDraft.id,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/unexplained empty or fragment row/i);

    // Now commit invId cleanly (acking WRONG_LAYOUT_SUSPECTED) and verify both TenantProducts remembered base_unit, packets_per_unit & mrp_paise
    const committed = await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId: invId,
      actorUserId: ownerUserId,
      acknowledgedErrorCodes: ['WRONG_LAYOUT_SUSPECTED'],
    });
    expect(committed.updatedInvoice.status).toBe(SupplierInvoiceStatus.COMMITTED);

    const committedLines = await prisma.supplierInvoiceLine.findMany({
      where: { invoice_id: invId },
      orderBy: { serial_no: 'asc' },
    });
    const prodJar = await prisma.tenantProduct.findUnique({ where: { id: committedLines[0].committed_product_id! } });
    const prodPiece = await prisma.tenantProduct.findUnique({ where: { id: committedLines[1].committed_product_id! } });
    expect(prodJar?.base_unit).toBe('jar');
    expect(prodJar?.extra_pack_info).toBe('220 pc per jar');
    expect(prodJar?.packets_per_unit).toBe(20);
    expect(prodPiece?.base_unit).toBe('piece');
    expect(prodPiece?.packets_per_unit).toBe(24);
    expect(prodPiece?.mrp_paise).toBe(1000);

    // Next import of SYN Mystery Crunch Pack reuses remembered base_unit='piece', packets=24, mrp=1000 automatically!
    const csvNext = [
      'Sr,Code,Description,UOM,Qty,Rate,Base,Gross',
      `1,SYN-UNR-${tag},SYN Mystery Crunch Pack,Carton,1,420.00,420.00,441.00`,
      'Total Sales Value,,,,,,,441.00',
    ].join('\n');
    const fdNext = new FormData();
    fdNext.append('supplierId', supplierOneId);
    fdNext.append('referenceNumber', `REF-JAR-2-${tag}`);
    fdNext.append('invoiceDate', '2026-12-03');
    fdNext.append('file', new File([csvNext], 'candy_jar_next.csv', { type: 'text/csv' }));
    const nextRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdNext,
      })
    );
    expect(nextRes.status).toBe(200);
    const nextJson = await nextRes.json();
    const nextLine = await prisma.supplierInvoiceLine.findFirst({ where: { invoice_id: nextJson.invoiceId } });
    expect(nextLine?.packets_per_unit).toBe(24);
    expect(nextLine?.mrp_paise).toBe(1000);
    expect(nextLine?.base_unit).toBe('piece');
    expect(nextLine?.flags_json).not.toContain('UNRECOGNISED_PACK_FORMAT');
  });

  it('Real-invoice Fix 2 commit guard: UNATTACHED_VALUES draft blocks atomic commit until resolved', async () => {
    const tag = `${Date.now()}uval`;
    const sgGuard = await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandAlphaId,
      name: `SYN-UVAL-${tag}`,
    });
    const draftWithUnattached = await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: supplierOneId,
        reference_number: `REF-UVAL-${tag}`,
        invoice_date: new Date('2026-12-03'),
        template_key: 'LAYOUT_B_EMBEDDED',
        table_fingerprint: `fp_uval_${tag}`,
        status: SupplierInvoiceStatus.DRAFT,
        ignored_empty_rows_count: 1,
        ignored_rows_json: JSON.stringify([
          {
            pageNumber: 2,
            rowIndex: 4,
            serialNo: null,
            reason: 'UNATTACHED_VALUES',
            explained: false,
            maskedShape: '9 999.99 9999.99',
            emptyColumnSlots: ['srNo', 'description', 'hsn', 'uom'],
          },
        ]),
        checks_json: JSON.stringify({
          items: [
            {
              code: 'UNATTACHED_VALUES',
              severity: 'ERROR',
              blocking: true,
              messageEn: '1 value row had no serial number or description.',
              messageHi: '1 पंक्ति बिना विवरण मिली।',
              acknowledged: false,
            },
          ],
          hasBlockingErrors: true,
          allErrorsAcknowledged: false,
        }),
        lines: {
          create: {
            tenant_id: tenantId,
            serial_no: 1,
            description_printed: 'SYN Valid Companion Item',
            brand_id: brandAlphaId,
            subgroup_id: sgGuard.id,
            sub_group: sgGuard.name,
            uom: 'CARTON',
            base_unit: 'packet',
            packets_per_unit: 24,
            quantity_units: 1,
            quantity_base: 24,
            rate_per_unit_paise: 24000,
            base_value_paise: 24000,
            taxable_value_paise: 24000,
            gross_value_paise: 24000,
            line_status: SupplierLineStatus.NEW_ITEM,
            target_ptr_paise: 1100,
          },
        },
      },
    });

    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: draftWithUnattached.id,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/unattached value row/i);
  });

  it('Safeguard check: non-pack descriptions still produce UNRECOGNISED_PACK_FORMAT + CARTON_PACKETS_ONE and block commit until owner confirms packets_per_unit=1', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const tag = `${Date.now()}safeg`;
    const sgSafe = await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandAlphaId,
      name: `SYN-SAFE-${tag}`,
    });

    const csv = [
      'Sr,Code,Description,UOM,Qty,Rate,Base,Gross',
      `1,SYN-NP1-${tag},SYN Plain Burger Spice 500gm Box,Carton,2,500.00,1000.00,1050.00`,
      'Total Sales Value,,,,,,,1050.00',
    ].join('\n');

    const fd = new FormData();
    fd.append('supplierId', supplierOneId);
    fd.append('referenceNumber', `REF-SAFE-${tag}`);
    fd.append('invoiceDate', '2026-12-03');
    fd.append('file', new File([csv], 'no_pack_format.csv', { type: 'text/csv' }));

    const parseRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd,
      })
    );
    expect(parseRes.status).toBe(200);
    const { invoiceId } = await parseRes.json();

    const line = await prisma.supplierInvoiceLine.findFirst({ where: { invoice_id: invoiceId } });
    expect(line).not.toBeNull();
    expect(line!.packets_per_unit).toBeNull();
    expect(line!.flags_json).toContain('UNRECOGNISED_PACK_FORMAT');
    expect(line!.flags_json).toContain('CARTON_PACKETS_ONE');

    const inv = await prisma.supplierInvoice.findUnique({ where: { id: invoiceId } });
    const checksJson = JSON.parse(inv!.checks_json);
    expect(checksJson.items.some((c: { code: string }) => c.code === 'CARTON_PACKETS_ONE')).toBe(true);
    expect(checksJson.items.some((c: { code: string }) => c.code === 'WRONG_LAYOUT_SUSPECTED')).toBe(true);

    // Owner tries setting packets_per_unit=1 + brand/subgroup & PTR without confirming packets_confirmed -> commit MUST block
    await prisma.supplierInvoiceLine.update({
      where: { id: line!.id },
      data: {
        brand_id: brandAlphaId,
        subgroup_id: sgSafe.id,
        packets_per_unit: 1,
        target_ptr_paise: 55000,
        packets_confirmed: false,
      },
    });

    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId,
        actorUserId: ownerUserId,
        acknowledgedErrorCodes: ['WRONG_LAYOUT_SUSPECTED', 'CARTON_PACKETS_ONE'],
      })
    ).rejects.toThrow(/packets per unit = 1 requires explicit per-line confirmation/i);

    // Explicitly confirming packets_confirmed=true allows commit
    await prisma.supplierInvoiceLine.update({
      where: { id: line!.id },
      data: { packets_confirmed: true },
    });
    const committed = await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId,
      actorUserId: ownerUserId,
      acknowledgedErrorCodes: ['WRONG_LAYOUT_SUSPECTED', 'CARTON_PACKETS_ONE'],
    });
    expect(committed.updatedInvoice.status).toBe(SupplierInvoiceStatus.COMMITTED);
  });

  it('PDF custom layout mapping & replay + privacy guard + TABLE_NOT_FOUND fallback: saves renamed PDF layout once and auto-parses next import without leaking header-block text', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const tag = `${Date.now()}pdfmap`;

    const buildRenamedPdf = async (itemTitle: string, qty: string, rate: string, total: string) => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage([740, 480]);
      // Sensitive header block above table (must never leak in rawTableRows)
      page.drawText('SECRET PARTY DISTRIBUTORS GSTIN: 23XYZZZ8888Z1Z1', { x: 25, y: 455, size: 8, font });
      page.drawText('Address: Secret Market Lane 42', { x: 25, y: 440, size: 8, font });

      const headers = [
        { x: 25, text: 'Line Id' },
        { x: 80, text: 'Catalogue Title' },
        { x: 260, text: 'Cartons Sent' },
        { x: 350, text: 'Unit Cost' },
        { x: 450, text: 'Final Sum' },
      ];
      for (const h of headers) {
        page.drawText(h.text, { x: h.x, y: 405, size: 8, font });
      }
      const row = [
        { x: 25, text: '1' },
        { x: 80, text: itemTitle },
        { x: 260, text: qty },
        { x: 350, text: rate },
        { x: 450, text: total },
      ];
      for (const c of row) {
        page.drawText(c.text, { x: c.x, y: 380, size: 8, font });
      }
      page.drawText('Total', { x: 80, y: 350, size: 8, font });
      page.drawText(total, { x: 450, y: 350, size: 8, font });
      return Buffer.from(await doc.save());
    };

    const pdf1 = await buildRenamedPdf('GD Renamed Cookie 24 Pkt Rs 10', '2', '300.00', '600.00');
    const fd1 = new FormData();
    fd1.append('supplierId', supplierOneId);
    fd1.append('referenceNumber', `REF-PDFMAP-1-${tag}`);
    fd1.append('file', new File([pdf1], 'renamed1.pdf', { type: 'application/pdf' }));

    const res1 = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd1,
      })
    );
    expect(res1.status).toBe(200);
    const json1 = await res1.json();
    expect(json1.needsColumnMapping).toBe(true);
    expect(json1.rawHeaders).toEqual(['Line Id', 'Catalogue Title', 'Cartons Sent', 'Unit Cost', 'Final Sum']);
    expect(json1.rawTableRows.length).toBe(1);
    expect(json1.rawTableRows.length).toBeLessThanOrEqual(10);
    // Strict privacy: header-block GSTIN/address above table never appears
    expect(JSON.stringify(json1.rawTableRows)).not.toContain('SECRET PARTY');
    expect(JSON.stringify(json1.rawTableRows)).not.toContain('23XYZZZ8888Z1Z1');

    // Save the manual column mapping -> creates a SupplierLayoutVersion
    const fdSave = new FormData();
    fdSave.append('supplierId', supplierOneId);
    fdSave.append('referenceNumber', `REF-PDFMAP-1-${tag}`);
    fdSave.append('saveColumnMap', 'true');
    fdSave.append('rawHeadersJson', JSON.stringify(json1.rawHeaders));
    fdSave.append(
      'columnMapJson',
      JSON.stringify({
        baseTemplateKey: 'LAYOUT_A_EXPLICIT',
        indexMap: {
          0: 'ignore',
          1: 'description',
          2: 'quantity',
          3: 'rate',
          4: 'grossValue',
        },
        headerMap: {
          'line id': 'ignore',
          'catalogue title': 'description',
          'cartons sent': 'quantity',
          'unit cost': 'rate',
          'final sum': 'grossValue',
        },
      })
    );
    fdSave.append('file', new File([pdf1], 'renamed1.pdf', { type: 'application/pdf' }));

    const saveRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdSave,
      })
    );
    expect(saveRes.status).toBe(200);
    const saveJson = await saveRes.json();
    expect(saveJson.needsColumnMapping).toBe(false);
    expect(saveJson.lineCount).toBe(1);
    expect(saveJson.layoutVersionNumber).toBeGreaterThanOrEqual(1);

    // Next import with same layout auto-parses without needsColumnMapping
    const pdf2 = await buildRenamedPdf('GD Renamed Butter 48 Pkt Rs 5', '3', '250.00', '750.00');
    const fd2 = new FormData();
    fd2.append('supplierId', supplierOneId);
    fd2.append('referenceNumber', `REF-PDFMAP-2-${tag}`);
    fd2.append('file', new File([pdf2], 'renamed2.pdf', { type: 'application/pdf' }));

    const res2 = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd2,
      })
    );
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    expect(json2.needsColumnMapping).toBe(false);
    expect(json2.lineCount).toBe(1);
    const draftLine2 = await prisma.supplierInvoiceLine.findFirst({ where: { invoice_id: json2.invoiceId } });
    expect(draftLine2?.quantity_units).toBe(3);
    expect(draftLine2?.rate_per_unit_paise).toBe(25000);
    expect(draftLine2?.gross_value_paise).toBe(75000);

    // No-table PDF returns HTTP 422 TABLE_NOT_FOUND so UI shows Manual/CSV fallback
    const docNoTbl = await PDFDocument.create();
    const fntNoTbl = await docNoTbl.embedFont(StandardFonts.Helvetica);
    const pNoTbl = docNoTbl.addPage([600, 400]);
    pNoTbl.drawText('Unstructured Delivery Note With No Columns', { x: 30, y: 360, size: 10, font: fntNoTbl });
    const fdNoTbl = new FormData();
    fdNoTbl.append('supplierId', supplierOneId);
    fdNoTbl.append('referenceNumber', `REF-NOTBL-${tag}`);
    fdNoTbl.append('file', new File([Buffer.from(await docNoTbl.save())], 'notbl.pdf', { type: 'application/pdf' }));
    const resNoTbl = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdNoTbl,
      })
    );
    expect(resNoTbl.status).toBe(422);
    const jsonNoTbl = await resNoTbl.json();
    expect(jsonNoTbl.code).toBe('TABLE_NOT_FOUND');
  });

  it('Review Fix 1 & 2: skips NEEDS_REVIEW migrated prefix rules, enforces supplier default brand before import, and never fabricates 2-word subgroups', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const t = `${Date.now()}nrev`;

    // Supplier created in DB with no default_brand_id yet -> rejected 400 DEFAULT_BRAND_REQUIRED
    const noBrandSupplier = await prisma.supplier.create({
      data: {
        tenant_id: tenantId,
        name: `Unconfigured Supplier ${t}`,
        default_brand_id: null,
        is_multi_brand: true,
        prefix_rules: {
          create: {
            tenant_id: tenantId,
            prefix: 'SNK',
            normalized_prefix: 'snk',
            brand_override_id: brandBetaId,
            needs_review: true,
          },
        },
      },
    });

    const csv = [
      'Sr,Code,Description,UOM,Pkts,MRP,Qty,Rate,Base,Gross',
      '1,X1,SNK CRISP 20G,CBB,60,5,5,200.00,1000.00,1000.00',
      'Total,,,,,,5,,,1000.00',
    ].join('\n');

    const fdNoBrand = new FormData();
    fdNoBrand.append('supplierId', noBrandSupplier.id);
    fdNoBrand.append('referenceNumber', `REF-NOBRAND-${t}`);
    fdNoBrand.append('file', new File([csv], 'nobrand.csv', { type: 'text/csv' }));

    const resNoBrand = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdNoBrand,
      })
    );
    expect(resNoBrand.status).toBe(400);
    const noBrandJson = await resNoBrand.json();
    expect(noBrandJson.code).toBe('DEFAULT_BRAND_REQUIRED');

    // Now set supplier default brand -> NEEDS_REVIEW rule on "SNK" MUST STILL NOT apply brandBetaId!
    await prisma.supplier.update({
      where: { id: noBrandSupplier.id },
      data: { default_brand_id: brandAlphaId },
    });

    const fdWithBrand = new FormData();
    fdWithBrand.append('supplierId', noBrandSupplier.id);
    fdWithBrand.append('referenceNumber', `REF-NREV-${t}`);
    fdWithBrand.append('file', new File([csv], 'nrev.csv', { type: 'text/csv' }));

    const resParsed = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fdWithBrand,
      })
    );
    expect(resParsed.status).toBe(200);
    const parsedJson = await resParsed.json();
    const lines = await prisma.supplierInvoiceLine.findMany({
      where: { invoice_id: parsedJson.invoiceId },
      orderBy: { serial_no: 'asc' },
    });
    expect(lines).toHaveLength(1);
    // Came from supplier defaultBrand (brandAlphaId), NOT the NEEDS_REVIEW override (brandBetaId)
    expect(lines[0].brand_id).toBe(brandAlphaId);
    // Subgroup must remain null (never invented "Snk Crisp") and be flagged SUBGROUP_NEEDS_REVIEW
    expect(lines[0].subgroup_id).toBeNull();
    expect(lines[0].sub_group).toBeNull();
    expect(JSON.parse(lines[0].flags_json)).toContain('SUBGROUP_NEEDS_REVIEW');

    // Also verify GET /api/distributor/suppliers reports hasNeedsReviewRules: true
    const listRes = await getSuppliersRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
      })
    );
    const listJson = await listRes.json();
    const fetchedSup = listJson.suppliers.find((s: any) => s.id === noBrandSupplier.id);
    expect(fetchedSup.hasNeedsReviewRules).toBe(true);
  });

  it('Review Fix 3 & 5: expands supplier abbreviations into editable display_name, hides printed description on retailer catalog, and keeps discount math/cost/total consistent', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const t = `${Date.now()}abbr`;

    const supRes = await createSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          name: `Abbrev Depot ${t}`,
          defaultBrandId: brandAlphaId,
          abbreviations: { GD: 'Good Day', MG: 'Marie Gold' },
          prefixRules: [{ prefix: 'GD', subgroupName: 'Good Day' }],
        }),
      })
    );
    expect(supRes.status).toBe(200);
    const abbrSupId = (await supRes.json()).supplier.id as string;

    // CSV with non-zero GST Disc + Discnt Rs + Discount and shorthand description ending with 60PK 1
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([980, 600]);
    const hdr = [
      { x: 10, text: 'Sr No' },
      { x: 45, text: 'Pack Code' },
      { x: 110, text: 'Var Pack Desc' },
      { x: 300, text: 'MRP Pack' },
      { x: 350, text: 'GST Disc' },
      { x: 405, text: 'Unit' },
      { x: 440, text: 'No of Pkt Unit' },
      { x: 510, text: 'Qty in Units' },
      { x: 570, text: 'Rate Unit' },
      { x: 630, text: 'Base Value' },
      { x: 690, text: 'Discnt Rs' },
      { x: 745, text: 'Discount' },
      { x: 800, text: 'Taxable TO' },
      { x: 860, text: 'SGST Amt' },
      { x: 905, text: 'CGST Amt' },
      { x: 945, text: 'Gross Value' },
    ];
    for (const h of hdr) page.drawText(h.text, { x: h.x, y: 540, size: 7, font });

    // Qty=4, Rate=600 -> Base=2400.00; GST Disc=20.00, Discnt Rs=30.00, Discount=50.00 -> total disc=100.00
    // Taxable=2300.00, SGST=57.50, CGST=57.50 -> Gross=2415.00
    const row = [
      { x: 12, text: '1' },
      { x: 45, text: `PCK-${t}` },
      { x: 110, text: `GD BUTTER 50G 60PK 1` },
      { x: 302, text: '10.00' },
      { x: 352, text: '20.00' },
      { x: 405, text: 'CBB' },
      { x: 450, text: '60' },
      { x: 520, text: '4' },
      { x: 570, text: '600.00' },
      { x: 630, text: '2400.00' },
      { x: 690, text: '30.00' },
      { x: 745, text: '50.00' },
      { x: 800, text: '2300.00' },
      { x: 860, text: '57.50' },
      { x: 905, text: '57.50' },
      { x: 945, text: '2415.00' },
    ];
    for (const c of row) page.drawText(c.text, { x: c.x, y: 505, size: 7, font });
    page.drawText('Total', { x: 110, y: 470, size: 7, font });
    page.drawText('4', { x: 520, y: 470, size: 7, font });
    page.drawText('2415.00', { x: 945, y: 470, size: 7, font });
    const pdfBytes = Buffer.from(await doc.save());

    const fd = new FormData();
    fd.append('supplierId', abbrSupId);
    fd.append('referenceNumber', `REF-ABBR-${t}`);
    fd.append('file', new File([pdfBytes], 'abbr_disc.pdf', { type: 'application/pdf' }));

    const parseRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd,
      })
    );
    expect(parseRes.status).toBe(200);
    const parseJson = await parseRes.json();
    expect(parseJson.checks.hasBlockingErrors).toBe(false);

    const line = await prisma.supplierInvoiceLine.findFirst({ where: { invoice_id: parseJson.invoiceId } });
    expect(line).not.toBeNull();
    // Auto-cleaned shop-facing display_name (expanded GD -> Good Day, dropped 60PK & trailing 1, kept 50g)
    expect(line!.display_name).toBe('Good Day Butter 50g');
    expect(line!.description_printed).toBe('GD BUTTER 50G 60PK 1');
    // Discount tie-out & printed rate unit cost rule: ratePerUnit (60000) / 60 = 1000p
    expect(line!.discount_paise).toBe(10000);
    expect(line!.taxable_value_paise).toBe(230000);
    expect(line!.gross_value_paise).toBe(241500);
    expect(line!.computed_cost_per_base_unit_paise).toBe(1000);

    // Owner customizes shop-facing display_name on review screen and makes item visible
    const editRes = await patchInvoiceRoute(
      new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${parseJson.invoiceId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          lineId: line!.id,
          displayName: `Good Day Butter Cookies 50g ${t}`,
          targetPtrPaise: 950,
          targetVisibleToRetailers: true,
        }),
      }),
      { params: { id: parseJson.invoiceId } }
    );
    expect(editRes.status).toBe(200);

    await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId: parseJson.invoiceId,
      actorUserId: ownerUserId,
    });

    // Retailer catalog uses strictly display_name, NEVER raw invoice printed description
    const retailerCatalog = await getRetailerCatalogProducts(tenantId);
    const matchedRet = retailerCatalog.find((p) => p.name === `Good Day Butter Cookies 50g ${t}`);
    expect(matchedRet).toBeDefined();
    expect(JSON.stringify(retailerCatalog)).not.toContain('GD BUTTER 50G 60PK 1');
  });

  it('Golden 3-page test: 6 lines with wrapped pack codes, 105 cartons Total row, ignored summary & annexure pages, zero leaked text', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const t = `${Date.now()}gold`;

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    // Page 1: Confidential header + 20-col Britannia-style table + 6 items (each has wrapped packCode) + Total row (Qty 105)
    const p1 = doc.addPage([980, 720]);
    p1.drawText('GOLDEN CONFIDENTIAL PARTY HEADER GSTIN: 23GOLD9999Z1Z1', { x: 10, y: 690, size: 8, font });
    const hdr = [
      { x: 10, text: 'Sr No' },
      { x: 45, text: 'Pack Code Cat' },
      { x: 120, text: 'Var Pack Desc' },
      { x: 300, text: 'HSN' },
      { x: 350, text: 'MRP Pack' },
      { x: 400, text: 'Unit' },
      { x: 440, text: 'No of Pkt Unit' },
      { x: 515, text: 'Qty in Units' },
      { x: 575, text: 'Rate Unit' },
      { x: 635, text: 'Base Value' },
      { x: 700, text: 'Discount' },
      { x: 760, text: 'Taxable TO' },
      { x: 825, text: 'SGST Amt' },
      { x: 875, text: 'CGST Amt' },
      { x: 925, text: 'Gross Value' },
    ];
    for (const h of hdr) p1.drawText(h.text, { x: h.x, y: 650, size: 7, font });

    const goldenItems = [
      { sr: 1, p1: 'GD-10', p2: '1', desc: 'GD CASHEW 50G 60PK', qty: 10, rate: 500, disc: 0 },
      { sr: 2, p1: 'MG-20', p2: '2', desc: 'MARIE GOLD 80G 48PK', qty: 20, rate: 400, disc: 100 },
      { sr: 3, p1: 'LH-30', p2: '3', desc: 'LITTLE HEARTS 35G 100PK', qty: 15, rate: 300, disc: 50 },
      { sr: 4, p1: 'GD-40', p2: '4', desc: 'GD BUTTER 60G 60PK', qty: 25, rate: 480, disc: 100 },
      { sr: 5, p1: 'BR-50', p2: '5', desc: 'SYN DIGESTIVE 100G 40PK', qty: 20, rate: 600, disc: 0 },
      { sr: 6, p1: 'BR-60', p2: '6', desc: 'SYN RUSK TOAST 200G 24PK', qty: 15, rate: 700, disc: 50 },
    ]; // 10+20+15+25+20+15 = 105 cartons

    let y = 620;
    let sumGross = 0;
    for (const it of goldenItems) {
      const base = it.qty * it.rate;
      const taxable = base - it.disc;
      const sgst = Math.round(taxable * 0.025 * 100) / 100;
      const cgst = sgst;
      const gross = Math.round((taxable + sgst + cgst) * 100) / 100;
      sumGross += gross;

      const row = [
        { x: 12, text: String(it.sr) },
        { x: 45, text: it.p1 },
        { x: 120, text: it.desc },
        { x: 300, text: '19053100' },
        { x: 352, text: '10.00' },
        { x: 402, text: 'CBB' },
        { x: 450, text: '60' },
        { x: 520, text: String(it.qty) },
        { x: 575, text: it.rate.toFixed(2) },
        { x: 635, text: base.toFixed(2) },
        { x: 700, text: it.disc.toFixed(2) },
        { x: 760, text: taxable.toFixed(2) },
        { x: 825, text: sgst.toFixed(2) },
        { x: 875, text: cgst.toFixed(2) },
        { x: 925, text: gross.toFixed(2) },
      ];
      for (const c of row) p1.drawText(c.text, { x: c.x, y, size: 7, font });
      // Wrapped pack code continuation row (y - 12)
      p1.drawText(it.p2, { x: 45, y: y - 12, size: 7, font });
      y -= 30;
    }

    p1.drawText('Total', { x: 120, y: y - 10, size: 7, font });
    p1.drawText('105', { x: 520, y: y - 10, size: 7, font });
    p1.drawText(sumGross.toFixed(2), { x: 925, y: y - 10, size: 7, font });

    // Page 2: Summary Page (HSN/GST summary + secret text)
    const p2 = doc.addPage([980, 720]);
    p2.drawText('SUMMARY_PAGE_SECRET_SENTINEL_P2 TAX BREAKUP', { x: 40, y: 680, size: 8, font });
    p2.drawText('HSN Code', { x: 40, y: 650, size: 7, font });
    p2.drawText('Taxable Value', { x: 200, y: 650, size: 7, font });
    p2.drawText('CGST%', { x: 350, y: 650, size: 7, font });
    p2.drawText('SGST%', { x: 450, y: 650, size: 7, font });
    p2.drawText('Total', { x: 890, y: 650, size: 7, font });
    p2.drawText('19053100', { x: 40, y: 630, size: 7, font });
    p2.drawText('50000.00', { x: 200, y: 630, size: 7, font });
    p2.drawText('2.50', { x: 350, y: 630, size: 7, font });
    p2.drawText('2.50', { x: 450, y: 630, size: 7, font });
    p2.drawText(sumGross.toFixed(2), { x: 890, y: 630, size: 7, font });

    // Page 3: Annexure Page (secret text)
    const p3 = doc.addPage([980, 720]);
    p3.drawText('ANNEXURE_PAGE_SECRET_SENTINEL_P3 DISPATCH DETAILS', { x: 40, y: 680, size: 8, font });
    p3.drawText('Authorized Signatory', { x: 40, y: 650, size: 7, font });

    const pdfBytes = Buffer.from(await doc.save());

    const fd = new FormData();
    fd.append('supplierId', supplierOneId);
    fd.append('referenceNumber', `REF-GOLD-${t}`);
    fd.append('file', new File([pdfBytes], 'golden3p.pdf', { type: 'application/pdf' }));

    const parseRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd,
      })
    );
    expect(parseRes.status).toBe(200);
    const json = await parseRes.json();
    expect(json.needsColumnMapping).toBe(false);
    expect(json.detectedLayoutKey).toBe('LAYOUT_A_EXPLICIT');
    expect(json.lineCount).toBe(6);

    const inv = await prisma.supplierInvoice.findUnique({
      where: { id: json.invoiceId },
      include: { lines: { orderBy: { serial_no: 'asc' } } },
    });
    expect(inv).not.toBeNull();
    expect(inv!.lines).toHaveLength(6);
    expect(inv!.printed_total_quantity).toBe(105);
    expect(inv!.lines.reduce((acc, l) => acc + l.quantity_units, 0)).toBe(105);
    expect(inv!.printed_table_total_paise).toBe(Math.round(sumGross * 100));
    expect(inv!.lines.reduce((acc, l) => acc + l.gross_value_paise, 0)).toBe(
      inv!.printed_table_total_paise
    );
    // Wrapped pack codes joined accurately across rows
    expect(inv!.lines[0].supplier_item_code).toBe('GD-10 1');
    expect(inv!.lines[5].supplier_item_code).toBe('BR-60 6');

    const auditLogs = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, target_id: json.invoiceId },
    });
    const combinedStored = JSON.stringify({ inv, auditLogs });
    expect(combinedStored).not.toContain('GOLDEN CONFIDENTIAL PARTY HEADER');
    expect(combinedStored).not.toContain('23GOLD9999Z1Z1');
    expect(combinedStored).not.toContain('SUMMARY_PAGE_SECRET_SENTINEL_P2');
    expect(combinedStored).not.toContain('ANNEXURE_PAGE_SECRET_SENTINEL_P3');
  });

  it('Import Fix 4 & 5: parses a Layout B PDF as B under a supplier whose remembered layout is A and enforces LAYOUT_MISMATCH confirmation before commit', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const t = `${Date.now()}mism`;

    // Supplier with established usual layout LAYOUT_A_EXPLICIT (via 1 prior invoice in DB)
    const sgBisc = await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandAlphaId,
      name: `Mismatch SG ${t}`,
    });
    const usualASupplier = await prisma.supplier.create({
      data: {
        tenant_id: tenantId,
        name: `Usual Britannia Supplier ${t}`,
        default_brand_id: brandAlphaId,
        template_key: 'LAYOUT_A_EXPLICIT',
        prefix_rules: {
          create: {
            tenant_id: tenantId,
            prefix: 'SYN',
            normalized_prefix: 'syn',
            subgroup_id: sgBisc.id,
            needs_review: false,
          },
        },
      },
    });
    await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: usualASupplier.id,
        reference_number: `PRIOR-${t}`,
        invoice_date: new Date('2026-12-01'),
        printed_table_total_paise: 10000,
        table_fingerprint: `fp_prior_${t}`,
        status: SupplierInvoiceStatus.COMMITTED,
        template_key: 'LAYOUT_A_EXPLICIT',
      },
    });

    // Build genuine Layout B (Yellow Diamond style) PDF
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([760, 460]);
    const hdrB = [
      { x: 15, text: 'Sr No' },
      { x: 65, text: 'Description of Goods' },
      { x: 240, text: 'HSN' },
      { x: 295, text: 'Qty' },
      { x: 335, text: 'Unit' },
      { x: 380, text: 'Unit Price' },
      { x: 450, text: 'Tax %' },
      { x: 510, text: 'Net Value' },
      { x: 575, text: 'CGST' },
      { x: 625, text: 'SGST' },
      { x: 685, text: 'Total' },
    ];
    for (const h of hdrB) p.drawText(h.text, { x: h.x, y: 410, size: 8, font });
    const rowB = [
      { x: 18, text: '1' },
      { x: 65, text: `SYN CRUNCH CHIPS 60PKT RS5 ${t}` },
      { x: 240, text: '21069099' },
      { x: 298, text: '2' },
      { x: 335, text: 'BOX' },
      { x: 380, text: '240.00' },
      { x: 450, text: '2.5/2.5' },
      { x: 510, text: '480.00' },
      { x: 575, text: '12.00' },
      { x: 625, text: '12.00' },
      { x: 685, text: '504.00' },
    ];
    for (const c of rowB) p.drawText(c.text, { x: c.x, y: 380, size: 8, font });
    p.drawText('Total', { x: 65, y: 350, size: 8, font });
    p.drawText('2', { x: 298, y: 350, size: 8, font });
    p.drawText('504.00', { x: 685, y: 350, size: 8, font });

    const pdfBytes = Buffer.from(await doc.save());

    const fd = new FormData();
    fd.append('supplierId', usualASupplier.id);
    fd.append('referenceNumber', `REF-MISM-${t}`);
    fd.append('file', new File([pdfBytes], 'layout_b_for_a_sup.pdf', { type: 'application/pdf' }));

    const parseRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd,
      })
    );
    expect(parseRes.status).toBe(200);
    const json = await parseRes.json();

    // Must be detected and parsed strictly as Layout B (NEVER parsed as Layout A)
    expect(json.needsColumnMapping).toBe(false);
    expect(json.detectedLayoutKey).toBe('LAYOUT_B_EMBEDDED');
    const mismatchChk = json.checks.items.find((c: any) => c.code === 'LAYOUT_MISMATCH');
    expect(mismatchChk).toBeDefined();
    expect(mismatchChk.blocking).toBe(true);
    expect(mismatchChk.messageEn).toContain(
      `This file looks like Yellow Diamond style, but Usual Britannia Supplier ${t} usually uses Britannia style`
    );

    // Commit MUST be blocked until LAYOUT_MISMATCH is confirmed
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: json.invoiceId,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/blocking check error/i);

    // Confirming LAYOUT_MISMATCH allows commit cleanly
    const committed = await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId: json.invoiceId,
      actorUserId: ownerUserId,
      acknowledgedErrorCodes: ['LAYOUT_MISMATCH'],
    });
    expect(committed.updatedInvoice.status).toBe(SupplierInvoiceStatus.COMMITTED);
  });

  it('Default Brand Modes: Same as supplier reuses normalized brand or creates one, Create new rejects normalized duplicates, and non-multi-brand rejects empty brand', async () => {
    const t = `${Date.now()}dbm`;

    // Pre-create an existing brand via Inventory rules
    const existingBrandRes = await createBrandRoute(
      new NextRequest('http://localhost:3000/api/distributor/brands', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({ name: `Zenith Foods ${t}` }),
      })
    );
    expect(existingBrandRes.status).toBe(201);
    const existingBrand = (await existingBrandRes.json()).brand;

    // Create new rejects normalized duplicate (case + whitespace collapse)
    const dupBrandRes = await createBrandRoute(
      new NextRequest('http://localhost:3000/api/distributor/brands', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({ name: `  zenith   FOODS  ${t} ` }),
      })
    );
    expect(dupBrandRes.status).toBe(409);

    // 1a) Non-multi-brand supplier rejected when no default brand provided
    const missingRes = await createSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          name: `Missing Brand Sup ${t}`,
          multiBrand: false,
          defaultBrandId: null,
        }),
      })
    );
    expect(missingRes.status).toBe(400);
    expect((await missingRes.json()).code).toBe('DEFAULT_BRAND_REQUIRED');

    // 1b) "Same as supplier" reuses existing brand (case-insensitive & extra whitespace normalized)
    const sameReuseRes = await createSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          name: `Zenith Depot ${t}`,
          defaultBrandMode: 'SAME_AS_SUPPLIER',
          defaultBrandName: `  ZENITH   foods   ${t} `,
        }),
      })
    );
    expect(sameReuseRes.status).toBe(200);
    const sameReuseSup = (await sameReuseRes.json()).supplier;
    expect(sameReuseSup.defaultBrandId).toBe(existingBrand.id);
    expect(sameReuseSup.multiBrand).toBe(false);

    // 1c) "Same as supplier" creates new brand when none exists
    const sameCreateRes = await createSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          name: `Aurora Biscuits ${t}`,
          defaultBrandMode: 'SAME_AS_SUPPLIER',
        }),
      })
    );
    expect(sameCreateRes.status).toBe(200);
    const sameCreateSup = (await sameCreateRes.json()).supplier;
    expect(sameCreateSup.defaultBrandId).toBeTruthy();
    expect(sameCreateSup.defaultBrand.name).toBe(`Aurora Biscuits ${t}`);

    // 1d) "Create new brand" via supplier modal also enforces 409 normalized uniqueness
    const dupCreateNewRes = await patchSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          id: sameCreateSup.id,
          defaultBrandMode: 'CREATE_NEW',
          defaultBrandName: `  aurora   BISCUITS  ${t} `,
        }),
      })
    );
    expect(dupCreateNewRes.status).toBe(409);

    // Updating non-multi-brand supplier to empty default brand is rejected
    const emptyPatchRes = await patchSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          id: sameCreateSup.id,
          defaultBrandMode: 'EXISTING',
          defaultBrandId: '',
          multiBrand: false,
        }),
      })
    );
    expect(emptyPatchRes.status).toBe(400);
  });

  it('Multi-brand supplier: assigns brands only from reviewed prefix rules, flags unmatched as BRAND_NEEDS_REVIEW, blocks commit until assigned', async () => {
    await clearRateLimit(`supplier_invoice_upload:${tenantId}`);
    const t = `${Date.now()}mb`;

    // Pre-create subgroup under brandBetaId so line 1 is completely resolved by prefix rule
    await findOrCreateBrandSubgroup(prisma, {
      tenantId,
      brandId: brandBetaId,
      name: `Orion Cookies ${t}`,
    });

    // Multi-brand supplier with null default_brand_id, one reviewed rule and one NEEDS_REVIEW rule
    const mbRes = await createSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          name: `Multi Brand Depot ${t}`,
          defaultBrandMode: 'MULTI_BRAND',
          multiBrand: true,
          prefixRules: [
            {
              prefix: 'ORN',
              subgroupName: `Orion Cookies ${t}`,
              brandOverrideId: brandBetaId,
            },
          ],
        }),
      })
    );
    expect(mbRes.status).toBe(200);
    const mbSup = (await mbRes.json()).supplier;
    expect(mbSup.multiBrand).toBe(true);
    expect(mbSup.defaultBrandId).toBeNull();

    // Add a legacy NEEDS_REVIEW rule that must still be ignored
    await prisma.supplierPrefixRule.create({
      data: {
        tenant_id: tenantId,
        supplier_id: mbSup.id,
        prefix: 'IGN',
        normalized_prefix: 'ign',
        brand_override_id: brandAlphaId,
        needs_review: true,
      },
    });

    const csv = [
      'Sr,Code,Description,UOM,Pkts,MRP,Qty,Rate,Base,Gross',
      `1,MB1,ORN BUTTER COOKIE 50G,CBB,40,10,2,300.00,600.00,600.00`,
      `2,MB2,IGN WAFER BAR 20G,CBB,50,5,1,200.00,200.00,200.00`,
      `3,MB3,UNKNOWN SNACK 10G,CBB,50,5,1,200.00,200.00,200.00`,
      'Total,,,,,,4,,,1000.00',
    ].join('\n');

    const fd = new FormData();
    fd.append('supplierId', mbSup.id);
    fd.append('referenceNumber', `REF-MB-${t}`);
    fd.append('file', new File([csv], 'multibrand.csv', { type: 'text/csv' }));

    const parseRes = await parseInvoiceRoute(
      new NextRequest('http://localhost:3000/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        headers: { cookie: `vitarak_staff_session=${rawOwnerSessionToken}` },
        body: fd,
      })
    );
    expect(parseRes.status).toBe(200);
    const parsed = await parseRes.json();
    expect(parsed.checks.hasBlockingErrors).toBe(true);
    expect(parsed.checks.items.some((c: any) => c.code === 'BRAND_NEEDS_REVIEW' && c.blocking)).toBe(true);

    const lines = await prisma.supplierInvoiceLine.findMany({
      where: { invoice_id: parsed.invoiceId },
      orderBy: { serial_no: 'asc' },
    });
    expect(lines).toHaveLength(3);
    // Line 1 matched ORN -> brandBetaId
    expect(lines[0].brand_id).toBe(brandBetaId);
    // Line 2 has NEEDS_REVIEW rule IGN -> ignored, flagged BRAND_NEEDS_REVIEW
    expect(lines[1].brand_id).toBeNull();
    expect(lines[1].line_status).toBe(SupplierLineStatus.NEEDS_REVIEW);
    expect(JSON.parse(lines[1].flags_json)).toContain('BRAND_NEEDS_REVIEW');
    // Line 3 unmatched -> null brand, flagged BRAND_NEEDS_REVIEW
    expect(lines[2].brand_id).toBeNull();
    expect(JSON.parse(lines[2].flags_json)).toContain('BRAND_NEEDS_REVIEW');

    // Commit MUST be blocked while BRAND_NEEDS_REVIEW lines lack brand (both by blocking check and line guard)
    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: parsed.invoiceId,
        actorUserId: ownerUserId,
      })
    ).rejects.toThrow(/blocking check error/i);

    await expect(
      commitSupplierInvoiceAtomic({
        tenantId,
        invoiceId: parsed.invoiceId,
        actorUserId: ownerUserId,
        acknowledgedErrorCodes: ['BRAND_NEEDS_REVIEW', 'SUBGROUP_NEEDS_REVIEW'],
      })
    ).rejects.toThrow(/brand/i);

    // Owner assigns brand + subgroup + PTR on lines 2 & 3 (and PTR on line 1)
    for (const line of lines) {
      const patchRes = await patchInvoiceRoute(
        new NextRequest(`http://localhost:3000/api/distributor/supplier-invoices/${parsed.invoiceId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
          },
          body: JSON.stringify({
            lineId: line.id,
            brandId: line.brand_id || brandAlphaId,
            subGroup: line.sub_group || `General ${t}`,
            targetPtrPaise: 900,
          }),
        }),
        { params: { id: parsed.invoiceId } }
      );
      expect(patchRes.status).toBe(200);
    }

    const committed = await commitSupplierInvoiceAtomic({
      tenantId,
      invoiceId: parsed.invoiceId,
      actorUserId: ownerUserId,
    });
    expect(committed.updatedInvoice.status).toBe(SupplierInvoiceStatus.COMMITTED);
  });

  it('Conditional PIN & Audited Reset: requires recent PIN only for suppliers with COMMITTED invoices, returns needsReviewRules on change, and logs audit event on Reset all', async () => {
    const t = `${Date.now()}pin`;

    // Fresh session with UNLOCKED but STALE PIN (unlocked 7 minutes ago -> remaining 8 min < 10 min threshold)
    const stalePinToken = `sess_stale_${t}`;
    const dev = await prisma.device.findFirstOrThrow({ where: { user_id: ownerUserId } });
    await prisma.session.create({
      data: {
        user_id: ownerUserId,
        device_id: dev.id,
        token_hash: crypto.createHash('sha256').update(stalePinToken).digest('hex'),
        unlocked_until: new Date(Date.now() + 8 * 60 * 1000),
        expires_at: new Date(Date.now() + 3600000),
      },
    });

    // Unused supplier (0 COMMITTED invoices) with a NEEDS_REVIEW rule
    const unusedSup = await prisma.supplier.create({
      data: {
        tenant_id: tenantId,
        name: `Unused Sup ${t}`,
        default_brand_id: brandAlphaId,
        prefix_rules: {
          create: {
            tenant_id: tenantId,
            prefix: 'OLDX',
            normalized_prefix: 'oldx',
            brand_override_id: brandBetaId,
            needs_review: true,
          },
        },
      },
    });

    // Changing default brand on UNUSED supplier with STALE PIN must SUCCEED (no recent PIN required)
    const unusedPatchRes = await patchSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${stalePinToken}`,
        },
        body: JSON.stringify({
          id: unusedSup.id,
          defaultBrandMode: 'EXISTING',
          defaultBrandId: brandBetaId,
        }),
      })
    );
    expect(unusedPatchRes.status).toBe(200);
    const unusedPatchJson = await unusedPatchRes.json();
    // Prompt data returned with prefix -> brand
    expect(unusedPatchJson.needsReviewRules).toHaveLength(1);
    expect(unusedPatchJson.needsReviewRules[0].prefix).toBe('OLDX');

    // Reset all old NEEDS_REVIEW rules writes audit log & deletes them
    const resetRes = await patchSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          id: unusedSup.id,
          action: 'RESET_NEEDS_REVIEW_RULES',
        }),
      })
    );
    expect(resetRes.status).toBe(200);
    expect((await resetRes.json()).deletedCount).toBe(1);
    const remainingOldRules = await prisma.supplierPrefixRule.count({
      where: { supplier_id: unusedSup.id, needs_review: true },
    });
    expect(remainingOldRules).toBe(0);
    const auditReset = await prisma.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        action: 'SUPPLIER_NEEDS_REVIEW_RULES_RESET',
        target_id: unusedSup.id,
      },
    });
    expect(auditReset).not.toBeNull();

    // Now mark unusedSup as used with a COMMITTED invoice
    await prisma.supplierInvoice.create({
      data: {
        tenant_id: tenantId,
        supplier_id: unusedSup.id,
        reference_number: `COMMITTED-${t}`,
        invoice_date: new Date('2026-12-01'),
        printed_table_total_paise: 50000,
        table_fingerprint: `fp_pin_${t}`,
        status: SupplierInvoiceStatus.COMMITTED,
        template_key: 'LAYOUT_A_EXPLICIT',
      },
    });

    // Changing default brand with STALE PIN now FAILS with 403 PIN_REQUIRED_FOR_SENSITIVE_ACTION
    const blockedRes = await patchSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${stalePinToken}`,
        },
        body: JSON.stringify({
          id: unusedSup.id,
          defaultBrandMode: 'EXISTING',
          defaultBrandId: brandAlphaId,
        }),
      })
    );
    expect(blockedRes.status).toBe(403);
    const blockedJson = await blockedRes.json();
    expect(blockedJson.requiresPinVerification).toBe(true);
    expect(blockedJson.code).toBe('PIN_REQUIRED_FOR_SENSITIVE_ACTION');

    // Same change with RECENT PIN (rawOwnerSessionToken, unlocked_until = +14 min) SUCCEEDS
    const allowedRes = await patchSupplierRoute(
      new NextRequest('http://localhost:3000/api/distributor/suppliers', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: `vitarak_staff_session=${rawOwnerSessionToken}`,
        },
        body: JSON.stringify({
          id: unusedSup.id,
          defaultBrandMode: 'EXISTING',
          defaultBrandId: brandAlphaId,
        }),
      })
    );
    expect(allowedRes.status).toBe(200);
  });
});
