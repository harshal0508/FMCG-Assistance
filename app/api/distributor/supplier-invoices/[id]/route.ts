import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { Role, SupplierInvoiceStatus, SupplierLineStatus } from '@prisma/client';
import { learnSupplierAlias } from '@/lib/services/supplier-invoice/matching-and-checks';
import {
  findOrCreateBrandSubgroup,
  normalizePrefix,
} from '@/lib/services/supplier-invoice/subgroup-utils';
import { InvoiceChecksSummary } from '@/lib/services/supplier-invoice/types';

export async function GET(
  req: NextRequest,
  context: { params: { id: string } }
) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const invoiceId = context.params.id;
    const invoice = await prisma.supplierInvoice.findFirst({
      where: { id: invoiceId, tenant_id: auth.tenantId! },
      include: {
        supplier: {
          include: {
            prefix_rules: {
              where: { needs_review: true },
              select: { id: true },
            },
          },
        },
        lines: {
          orderBy: { serial_no: 'asc' },
          include: {
            brand: { select: { id: true, name: true, hindi_name: true } },
            subgroup: { select: { id: true, brand_id: true, name: true, hindi_name: true } },
            matched_product: {
              select: {
                id: true,
                name: true,
                display_name: true,
                hindi_name: true,
                brand_id: true,
                subgroup_id: true,
                sub_group: true,
                packets_per_unit: true,
                base_unit: true,
                rate_paise: true,
                cost_per_base_unit_paise: true,
                stock_qty: true,
                daily_max_limit: true,
                visible_to_retailers: true,
                unit_chain_json: true,
              },
            },
          },
        },
      },
    });

    if (!invoice) {
      return NextResponse.json({ error: 'Supplier invoice not found.' }, { status: 404 });
    }

    const [brands, subgroups, products, movements] = await Promise.all([
      prisma.brand.findMany({
        where: { tenant_id: auth.tenantId!, is_active: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, hindi_name: true },
      }),
      prisma.brandSubgroup.findMany({
        where: { tenant_id: auth.tenantId!, is_active: true },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        select: { id: true, brand_id: true, name: true, normalized_name: true, hindi_name: true },
      }),
      prisma.tenantProduct.findMany({
        where: { tenant_id: auth.tenantId! },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          display_name: true,
          hindi_name: true,
          brand_id: true,
          subgroup_id: true,
          sub_group: true,
          base_unit: true,
          rate_paise: true,
          cost_per_base_unit_paise: true,
          stock_qty: true,
          daily_max_limit: true,
          visible_to_retailers: true,
          unit_chain_json: true,
        },
      }),
      prisma.stockMovement.findMany({
        where: {
          tenant_id: auth.tenantId!,
          reference_id: { in: invoice.lines.map((l) => l.id) },
        },
        orderBy: { created_at: 'desc' },
        include: {
          tenant_product: { select: { id: true, name: true, base_unit: true } },
        },
      }),
    ]);

    return NextResponse.json({
      invoice: {
        id: invoice.id,
        supplierId: invoice.supplier_id,
        supplier: {
          id: invoice.supplier.id,
          name: invoice.supplier.name,
          defaultBrandId: invoice.supplier.default_brand_id,
          multiBrand: Boolean(invoice.supplier.multi_brand),
          isMultiBrand: invoice.supplier.is_multi_brand,
          templateKey: invoice.supplier.template_key,
          abbreviations: safeJsonParse(invoice.supplier.abbreviations_json, {}),
          hasNeedsReviewRules:
            Array.isArray(invoice.supplier.prefix_rules) &&
            invoice.supplier.prefix_rules.length > 0,
          brandPrefixMap: safeJsonParse(invoice.supplier.brand_prefix_map_json, {}),
          brandMarginMap: safeJsonParse(invoice.supplier.brand_margin_map_json, {}),
          defaultMarginPercent: invoice.supplier.default_margin_percent,
        },
        referenceNumber: invoice.reference_number,
        invoiceDate: invoice.invoice_date,
        printedTableTotalPaise: invoice.printed_table_total_paise,
        printedTotalQuantity: invoice.printed_total_quantity ?? null,
        tableFingerprint: invoice.table_fingerprint,
        status: invoice.status,
        templateKey: invoice.template_key,
        detectedLayoutKey: invoice.detected_layout_key,
        layoutVersionId: invoice.layout_version_id,
        legacyBrandModelWarning: invoice.legacy_brand_model_warning,
        duplicateCopiesDetected: invoice.duplicate_copies_detected,
        copiesCount: invoice.copies_count,
        checks: safeJsonParse<InvoiceChecksSummary>(invoice.checks_json, {
          items: [],
          hasBlockingErrors: false,
          allErrorsAcknowledged: true,
        }),
        groupSummary: safeJsonParse(invoice.group_summary_json, []),
        ignoredEmptyRowsCount: invoice.ignored_empty_rows_count ?? 0,
        ignoredRows: safeJsonParse(invoice.ignored_rows_json, []),
        createdAt: invoice.created_at,
        committedAt: invoice.committed_at,
        reversedAt: invoice.reversed_at,
        lines: invoice.lines.map((l) => ({
          id: l.id,
          serialNo: l.serial_no,
          supplierItemCode: l.supplier_item_code,
          descriptionPrinted: l.description_printed,
          displayName: l.display_name,
          brandId: l.brand_id,
          brandName: l.brand?.name || null,
          subgroupId: l.subgroup_id,
          subgroupName: l.subgroup?.name || null,
          detectedPrefix: l.detected_prefix,
          subGroup: l.sub_group,
          packSize: l.pack_size,
          extraPackInfo: l.extra_pack_info,
          packetsPerUnit: l.packets_per_unit,
          packetsConfirmed: l.packets_confirmed,
          sourcePageNumber: l.source_page_number,
          sourceRowIndex: l.source_row_index,
          emptyColumnSlots: safeJsonParse<string[]>(l.empty_column_slots_json, []),
          mrpPaise: l.mrp_paise,
          hsnCode: l.hsn_code,
          batchNumber: l.batch_number,
          quantityUnits: l.quantity_units,
          uom: l.uom,
          baseUnit: l.base_unit,
          quantityBase: l.quantity_base,
          ratePerUnitPaise: l.rate_per_unit_paise,
          baseValuePaise: l.base_value_paise,
          discountPaise: l.discount_paise,
          discountDetail: safeJsonParse(l.discount_detail_json, {}),
          taxableValuePaise: l.taxable_value_paise,
          sgstPercent: l.sgst_percent,
          sgstPaise: l.sgst_paise,
          cgstPercent: l.cgst_percent,
          cgstPaise: l.cgst_paise,
          igstPercent: l.igst_percent,
          igstPaise: l.igst_paise,
          taxText: l.tax_text,
          grossValuePaise: l.gross_value_paise,
          matchedProductId: l.matched_product_id,
          committedProductId: l.committed_product_id,
          matchedProduct: l.matched_product,
          lineStatus: l.line_status,
          flags: safeJsonParse<string[]>(l.flags_json, []),
          computedCostPerBaseUnitPaise: l.computed_cost_per_base_unit_paise,
          suggestedPtrPaise: l.suggested_ptr_paise,
          targetPtrPaise: l.target_ptr_paise,
          targetVisibleToRetailers: l.target_visible_to_retailers,
          targetDailyMaxLimit: l.target_daily_max_limit,
        })),
      },
      brands,
      subgroups: subgroups.map((sg) => ({
        id: sg.id,
        brandId: sg.brand_id,
        name: sg.name,
        normalizedName: sg.normalized_name,
        hindiName: sg.hindi_name,
      })),
      products,
      movements,
    });
  } catch (err) {
    console.error('[GET /api/distributor/supplier-invoices/[id]] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const invoiceId = context.params.id;
    const invoice = await prisma.supplierInvoice.findFirst({
      where: { id: invoiceId, tenant_id: auth.tenantId! },
      include: { supplier: true },
    });

    if (!invoice) {
      return NextResponse.json({ error: 'Supplier invoice not found.' }, { status: 404 });
    }

    if (invoice.status !== SupplierInvoiceStatus.DRAFT) {
      return NextResponse.json(
        { error: `Only DRAFT invoices can be edited (current status: ${invoice.status}).` },
        { status: 409 }
      );
    }

    const body = await req.json();

    // 1. Bulk action: Set daily limit across all lines of a given brand on this invoice
    if (body.action === 'SET_BRAND_DAILY_LIMIT') {
      const brandId = typeof body.brandId === 'string' ? body.brandId : '';
      const dailyLimit =
        body.dailyMaxLimit === null || body.dailyMaxLimit === ''
          ? null
          : Math.max(0, Math.round(Number(body.dailyMaxLimit)));
      if (!brandId) {
        return NextResponse.json({ error: 'brandId is required.' }, { status: 400 });
      }
      await prisma.supplierInvoiceLine.updateMany({
        where: { invoice_id: invoice.id, tenant_id: auth.tenantId!, brand_id: brandId },
        data: { target_daily_max_limit: dailyLimit },
      });
      return NextResponse.json({ success: true });
    }

    // 2. Bulk action: Map a detected description prefix -> brandId (saves to supplier too)
    if (body.action === 'MAP_BRAND_PREFIX') {
      const prefix = String(body.prefix || '').trim().toUpperCase();
      const brandId = String(body.brandId || '').trim();
      if (!prefix || !brandId) {
        return NextResponse.json({ error: 'prefix and brandId are required.' }, { status: 400 });
      }

      const brand = await prisma.brand.findFirst({
        where: { id: brandId, tenant_id: auth.tenantId! },
      });
      if (!brand) {
        return NextResponse.json({ error: 'Brand not found.' }, { status: 404 });
      }

      const prefixMap = safeJsonParse<Record<string, string>>(
        invoice.supplier.brand_prefix_map_json,
        {}
      );
      prefixMap[prefix] = brandId;
      await prisma.supplier.update({
        where: { id: invoice.supplier_id },
        data: { brand_prefix_map_json: JSON.stringify(prefixMap) },
      });

      // Apply to matching lines in this draft invoice and clear UNKNOWN_BRAND_PREFIX flag
      const draftLines = await prisma.supplierInvoiceLine.findMany({
        where: { invoice_id: invoice.id, tenant_id: auth.tenantId! },
      });

      const marginMap = safeJsonParse<Record<string, number>>(
        invoice.supplier.brand_margin_map_json,
        {}
      );
      const brandMarginPct =
        marginMap[brandId] ?? invoice.supplier.default_margin_percent ?? null;

      for (const line of draftLines) {
        const linePrefix = (line.detected_prefix || '').toUpperCase();
        const firstWord = (line.description_printed.split(/[\s-]+/)[0] || '').toUpperCase();
        if (linePrefix === prefix || firstWord === prefix) {
          const flags = safeJsonParse<string[]>(line.flags_json, []).filter(
            (f) => f !== 'UNKNOWN_BRAND_PREFIX' && !f.startsWith('BRAND_PREFIX_UNMAPPED:')
          );
          let suggestedPtr = line.suggested_ptr_paise;
          if (
            brandMarginPct !== null &&
            line.computed_cost_per_base_unit_paise &&
            line.computed_cost_per_base_unit_paise > 0
          ) {
            suggestedPtr = Math.round(
              line.computed_cost_per_base_unit_paise * (1 + brandMarginPct / 100)
            );
          }
          await prisma.supplierInvoiceLine.update({
            where: { id: line.id },
            data: {
              brand_id: brandId,
              detected_prefix: prefix,
              suggested_ptr_paise: suggestedPtr,
              flags_json: JSON.stringify(flags),
            },
          });
        }
      }

      return NextResponse.json({ success: true });
    }

    // 3. Acknowledge pre-commit check errors
    if (Array.isArray(body.acknowledgedErrorCodes)) {
      const checks = safeJsonParse<InvoiceChecksSummary>(invoice.checks_json, {
        items: [],
        hasBlockingErrors: false,
        allErrorsAcknowledged: true,
      });
      const ackSet = new Set<string>(body.acknowledgedErrorCodes.map(String));
      const updatedItems = checks.items.map((item) => ({
        ...item,
        acknowledged: item.blocking ? ackSet.has(item.code) || item.acknowledged : item.acknowledged,
      }));
      const allAcked = updatedItems.filter((i) => i.blocking).every((i) => i.acknowledged);
      await prisma.supplierInvoice.update({
        where: { id: invoice.id },
        data: {
          checks_json: JSON.stringify({
            ...checks,
            items: updatedItems,
            allErrorsAcknowledged: allAcked,
          }),
        },
      });
    }

    // 4. Individual line update
    if (body.lineId) {
      const line = await prisma.supplierInvoiceLine.findFirst({
        where: { id: body.lineId, invoice_id: invoice.id, tenant_id: auth.tenantId! },
      });
      if (!line) {
        return NextResponse.json({ error: 'Invoice line not found.' }, { status: 404 });
      }

      const updateData: any = {};
      let flags = safeJsonParse<string[]>(line.flags_json, []);

      if (body.displayName !== undefined) {
        const cleanDisplay = body.displayName ? String(body.displayName).trim().slice(0, 140) : '';
        updateData.display_name = cleanDisplay || null;
      }

      if (body.brandId !== undefined) {
        if (body.brandId) {
          const brand = await prisma.brand.findFirst({
            where: { id: body.brandId, tenant_id: auth.tenantId! },
          });
          if (!brand) {
            return NextResponse.json({ error: 'Brand not found.' }, { status: 404 });
          }
          updateData.brand_id = brand.id;
          flags = flags.filter(
            (f) =>
              f !== 'UNKNOWN_BRAND_PREFIX' &&
              f !== 'BRAND_NEEDS_REVIEW' &&
              !f.startsWith('BRAND_PREFIX_UNMAPPED:')
          );
          const checks = safeJsonParse<InvoiceChecksSummary>(invoice.checks_json, {
            items: [],
            hasBlockingErrors: false,
            allErrorsAcknowledged: true,
          });
          if (checks.items.some((c) => c.code === 'BRAND_NEEDS_REVIEW' && c.lineSerialNo === line.serial_no && !c.acknowledged)) {
            const updatedItems = checks.items.map((c) =>
              c.code === 'BRAND_NEEDS_REVIEW' && c.lineSerialNo === line.serial_no
                ? { ...c, acknowledged: true }
                : c
            );
            const allAcked = updatedItems.filter((i) => i.blocking).every((i) => i.acknowledged);
            await prisma.supplierInvoice.update({
              where: { id: invoice.id },
              data: {
                checks_json: JSON.stringify({
                  ...checks,
                  items: updatedItems,
                  allErrorsAcknowledged: allAcked,
                }),
              },
            });
          }
          // Clear subgroup_id if brand changed cleanly unless new subgroupId also sent
          if (body.brandId !== line.brand_id && body.subgroupId === undefined) {
            updateData.subgroup_id = null;
          }
        } else {
          updateData.brand_id = null;
          updateData.subgroup_id = null;
          updateData.target_visible_to_retailers = false;
        }
      }

      const effectiveBrandForSubgroup =
        updateData.brand_id !== undefined ? updateData.brand_id : line.brand_id;

      if (body.subgroupId !== undefined) {
        if (body.subgroupId) {
          const sg = await prisma.brandSubgroup.findFirst({
            where: {
              id: body.subgroupId,
              tenant_id: auth.tenantId!,
              ...(effectiveBrandForSubgroup ? { brand_id: effectiveBrandForSubgroup } : {}),
            },
          });
          if (!sg) {
            return NextResponse.json({ error: 'Selected subgroup does not match this brand.' }, { status: 400 });
          }
          updateData.subgroup_id = sg.id;
          updateData.sub_group = sg.name;
          flags = flags.filter((f) => f !== 'SUBGROUP_NEEDS_REVIEW');
        } else {
          updateData.subgroup_id = null;
          updateData.target_visible_to_retailers = false;
        }
      } else if (body.subGroup !== undefined) {
        const cleanSgName = body.subGroup ? String(body.subGroup).trim() : '';
        if (cleanSgName && effectiveBrandForSubgroup) {
          const sg = await findOrCreateBrandSubgroup(prisma, {
            tenantId: auth.tenantId!,
            brandId: effectiveBrandForSubgroup,
            name: cleanSgName,
          });
          updateData.subgroup_id = sg.id;
          updateData.sub_group = sg.name;
          flags = flags.filter((f) => f !== 'SUBGROUP_NEEDS_REVIEW');
        } else {
          updateData.sub_group = cleanSgName || null;
          updateData.subgroup_id = null;
          if (!cleanSgName) updateData.target_visible_to_retailers = false;
        }
      }

      // B4: "remember this for future invoices" creates/updates SupplierPrefixRule when owner saves subgroup for prefix
      if (body.rememberPrefix === true && effectiveBrandForSubgroup) {
        const effectiveSubgroupId = updateData.subgroup_id ?? line.subgroup_id;
        const pref = (body.prefixValue || line.detected_prefix || '').trim();
        if (pref && effectiveSubgroupId) {
          const normPref = normalizePrefix(pref);
          const brandOverride =
            invoice.supplier.default_brand_id &&
            effectiveBrandForSubgroup !== invoice.supplier.default_brand_id
              ? effectiveBrandForSubgroup
              : null;
          if (brandOverride && !invoice.supplier.is_multi_brand) {
            await prisma.supplier.update({
              where: { id: invoice.supplier_id },
              data: { is_multi_brand: true },
            });
          }
          await prisma.supplierPrefixRule.upsert({
            where: {
              tenant_id_supplier_id_normalized_prefix: {
                tenant_id: auth.tenantId!,
                supplier_id: invoice.supplier_id,
                normalized_prefix: normPref,
              },
            },
            update: {
              prefix: pref,
              subgroup_id: effectiveSubgroupId,
              brand_override_id: brandOverride,
              needs_review: false,
            },
            create: {
              tenant_id: auth.tenantId!,
              supplier_id: invoice.supplier_id,
              prefix: pref,
              normalized_prefix: normPref,
              subgroup_id: effectiveSubgroupId,
              brand_override_id: brandOverride,
              needs_review: false,
            },
          });
        }
      }

      if (body.packetsConfirmed === true) {
        updateData.packets_confirmed = true;
        flags = flags.filter((f) => f !== 'CARTON_PACKETS_ONE');
        // Acknowledge matching CARTON_PACKETS_ONE check item cleanly if this was the only line
        const checks = safeJsonParse<InvoiceChecksSummary>(invoice.checks_json, {
          items: [],
          hasBlockingErrors: false,
          allErrorsAcknowledged: true,
        });
        const updatedItems = checks.items.map((c) =>
          c.code === 'CARTON_PACKETS_ONE' && c.lineSerialNo === line.serial_no
            ? { ...c, acknowledged: true }
            : c
        );
        const allAcked = updatedItems.filter((i) => i.blocking).every((i) => i.acknowledged);
        await prisma.supplierInvoice.update({
          where: { id: invoice.id },
          data: {
            checks_json: JSON.stringify({
              ...checks,
              items: updatedItems,
              allErrorsAcknowledged: allAcked,
            }),
          },
        });
      }

      if (body.uom !== undefined) {
        const cleanUom = String(body.uom || '').trim().toUpperCase();
        if (cleanUom) updateData.uom = cleanUom;
      }

      if (body.baseUnit !== undefined) {
        const cleanBase = String(body.baseUnit || '').trim().toLowerCase();
        if (!cleanBase || cleanBase.length > 24) {
          return NextResponse.json({ error: 'Base unit must be 1 to 24 characters.' }, { status: 400 });
        }
        updateData.base_unit = cleanBase;
      }

      if (body.quantityUnits !== undefined) {
        const qUnits = Number(body.quantityUnits);
        if (!Number.isFinite(qUnits) || qUnits < 0) {
          return NextResponse.json({ error: 'Quantity in units must be 0 or greater.' }, { status: 400 });
        }
        updateData.quantity_units = qUnits;
      }

      if (body.packetsPerUnit !== undefined) {
        const pkts = Number(body.packetsPerUnit);
        if (!Number.isFinite(pkts) || pkts < 1) {
          return NextResponse.json({ error: 'Packets per unit must be at least 1.' }, { status: 400 });
        }
        const roundedPkts = Math.round(pkts);
        updateData.packets_per_unit = roundedPkts;
        if (roundedPkts > 1) {
          updateData.packets_confirmed = true;
          flags = flags.filter((f) => f !== 'CARTON_PACKETS_ONE');
          const checks = safeJsonParse<InvoiceChecksSummary>(invoice.checks_json, {
            items: [],
            hasBlockingErrors: false,
            allErrorsAcknowledged: true,
          });
          const hasMatchingCheck = checks.items.some(
            (c) => c.code === 'CARTON_PACKETS_ONE' && c.lineSerialNo === line.serial_no && !c.acknowledged
          );
          if (hasMatchingCheck) {
            const updatedItems = checks.items.map((c) =>
              c.code === 'CARTON_PACKETS_ONE' && c.lineSerialNo === line.serial_no
                ? { ...c, acknowledged: true }
                : c
            );
            const allAcked = updatedItems.filter((i) => i.blocking).every((i) => i.acknowledged);
            await prisma.supplierInvoice.update({
              where: { id: invoice.id },
              data: {
                checks_json: JSON.stringify({
                  ...checks,
                  items: updatedItems,
                  allErrorsAcknowledged: allAcked,
                }),
              },
            });
          }
        }
        flags = flags.filter(
          (f) =>
            f !== 'MISSING_PACKETS_PER_UNIT' &&
            f !== 'AMBIGUOUS_PACKETS_PER_UNIT' &&
            f !== 'UNRECOGNISED_PACK_FORMAT'
        );
      }

      if (body.quantityUnits !== undefined || body.packetsPerUnit !== undefined) {
        const effectiveQtyUnits =
          updateData.quantity_units !== undefined ? updateData.quantity_units : line.quantity_units;
        const effectivePkts =
          updateData.packets_per_unit !== undefined
            ? updateData.packets_per_unit
            : line.packets_per_unit || 1;
        const qtyBase = Math.max(0, Math.round(effectiveQtyUnits * effectivePkts));
        updateData.quantity_base = qtyBase;
        if (line.rate_per_unit_paise > 0) {
          updateData.computed_cost_per_base_unit_paise = Math.round(
            line.rate_per_unit_paise / effectivePkts
          );
        } else if (qtyBase > 0 && line.base_value_paise > 0) {
          updateData.computed_cost_per_base_unit_paise = Math.round(
            line.base_value_paise / qtyBase
          );
        } else if (qtyBase <= 0) {
          updateData.computed_cost_per_base_unit_paise = null;
        }
      }

      if (body.mrpPaise !== undefined) {
        updateData.mrp_paise =
          body.mrpPaise === null || body.mrpPaise === '' ? null : Math.max(0, Math.round(Number(body.mrpPaise)));
        flags = flags.filter(
          (f) => f !== 'MISSING_MRP' && f !== 'AMBIGUOUS_MRP' && f !== 'UNRECOGNISED_PACK_FORMAT'
        );
      }

      // A6 & A8: Remember owner-entered baseUnit / packetsPerUnit / MRP on linked TenantProduct immediately too
      const targetMatchedId =
        typeof body.matchedProductId === 'string' && body.matchedProductId
          ? body.matchedProductId
          : line.matched_product_id;
      if (
        targetMatchedId &&
        (updateData.base_unit !== undefined ||
          updateData.packets_per_unit !== undefined ||
          updateData.mrp_paise !== undefined)
      ) {
        const prodUpdateData: Record<string, unknown> = {};
        if (updateData.base_unit !== undefined) prodUpdateData.base_unit = updateData.base_unit;
        if (updateData.packets_per_unit !== undefined) {
          prodUpdateData.packets_per_unit = updateData.packets_per_unit;
        }
        if (updateData.mrp_paise !== undefined && updateData.mrp_paise > 0) {
          prodUpdateData.mrp_paise = updateData.mrp_paise;
        }
        if (Object.keys(prodUpdateData).length > 0) {
          await prisma.tenantProduct.updateMany({
            where: { id: targetMatchedId, tenant_id: auth.tenantId! },
            data: prodUpdateData,
          });
        }
      }

      if (body.targetPtrPaise !== undefined) {
        const ptrVal =
          body.targetPtrPaise === null || body.targetPtrPaise === ''
            ? null
            : Math.round(Number(body.targetPtrPaise));
        if (ptrVal !== null && (!Number.isFinite(ptrVal) || ptrVal < 0)) {
          return NextResponse.json({ error: 'Invalid selling price (PTR).' }, { status: 400 });
        }
        updateData.target_ptr_paise = ptrVal;
        if (!ptrVal || ptrVal <= 0) {
          // Rule 1.7: cannot stay visible without PTR
          updateData.target_visible_to_retailers = false;
        }
      }

      if (body.targetVisibleToRetailers !== undefined) {
        const wantVisible = Boolean(body.targetVisibleToRetailers);
        const effectivePtr =
          updateData.target_ptr_paise !== undefined
            ? updateData.target_ptr_paise
            : line.target_ptr_paise;
        const effectiveBrand =
          updateData.brand_id !== undefined ? updateData.brand_id : line.brand_id;
        const effectiveSubgroupId =
          updateData.subgroup_id !== undefined ? updateData.subgroup_id : line.subgroup_id;
        const effectiveSubgroupName =
          updateData.sub_group !== undefined ? updateData.sub_group : line.sub_group;

        if (wantVisible && (!effectivePtr || effectivePtr <= 0)) {
          return NextResponse.json(
            { error: 'Set a selling price (PTR > 0) before making an item visible to retailers.' },
            { status: 400 }
          );
        }
        if (wantVisible && (!effectiveBrand || (!effectiveSubgroupId && !effectiveSubgroupName))) {
          return NextResponse.json(
            { error: 'Assign both Brand and Subgroup before making an item visible to retailers.' },
            { status: 400 }
          );
        }
        updateData.target_visible_to_retailers = wantVisible;
      }

      if (body.targetDailyMaxLimit !== undefined) {
        updateData.target_daily_max_limit =
          body.targetDailyMaxLimit === null || body.targetDailyMaxLimit === ''
            ? null
            : Math.max(0, Math.round(Number(body.targetDailyMaxLimit)));
      }

      // Line mode/product matching
      if (body.lineStatus === SupplierLineStatus.SKIPPED) {
        updateData.line_status = SupplierLineStatus.SKIPPED;
      } else if (body.matchedProductId === null || body.lineStatus === SupplierLineStatus.NEW_ITEM) {
        updateData.matched_product_id = null;
        updateData.line_status = SupplierLineStatus.NEW_ITEM;
      } else if (typeof body.matchedProductId === 'string' && body.matchedProductId) {
        const product = await prisma.tenantProduct.findFirst({
          where: { id: body.matchedProductId, tenant_id: auth.tenantId! },
        });
        if (!product) {
          return NextResponse.json({ error: 'Selected product not found.' }, { status: 404 });
        }
        updateData.matched_product_id = product.id;
        updateData.brand_id = updateData.brand_id ?? product.brand_id;
        if (updateData.target_ptr_paise === undefined && line.target_ptr_paise === null) {
          updateData.target_ptr_paise = product.rate_paise > 0 ? product.rate_paise : null;
        }
        updateData.line_status =
          flags.length > 0 ? SupplierLineStatus.NEEDS_REVIEW : SupplierLineStatus.MATCHED;

        // Every owner correction creates or updates an alias immediately
        await learnSupplierAlias({
          tenantId: auth.tenantId!,
          supplierId: invoice.supplier_id,
          supplierItemCode: line.supplier_item_code,
          descriptionPrinted: line.description_printed,
          tenantProductId: product.id,
        });
      } else if (
        line.line_status === SupplierLineStatus.SKIPPED &&
        body.lineStatus &&
        body.lineStatus !== SupplierLineStatus.SKIPPED
      ) {
        updateData.line_status = line.matched_product_id
          ? flags.length > 0
            ? SupplierLineStatus.NEEDS_REVIEW
            : SupplierLineStatus.MATCHED
          : SupplierLineStatus.NEW_ITEM;
      } else if (line.matched_product_id && flags.length === 0 && !updateData.line_status) {
        updateData.line_status = SupplierLineStatus.MATCHED;
      }

      updateData.flags_json = JSON.stringify(flags);

      await prisma.supplierInvoiceLine.update({
        where: { id: line.id },
        data: updateData,
      });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[PATCH /api/distributor/supplier-invoices/[id]] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
