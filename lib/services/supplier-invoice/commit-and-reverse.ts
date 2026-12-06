/**
 * Atomic Commit & Reversal Services for Inward Supplier Invoices
 *
 * Commit:
 * - Executes in ONE database transaction (all-or-nothing rollback on any failure).
 * - Creates NEW_ITEM products (`visible_to_retailers: false` default unless PTR > 0 and opted in).
 * - Updates existing product stock, cost per base unit, optional PTR / daily limit.
 * - Writes append-only `PURCHASE_INWARD` stock movements linked to `invoiceLine.id`.
 * - Upserts supplier aliases so future imports match automatically.
 *
 * Reversal:
 * - Only allowed for `COMMITTED` invoices.
 * - Checks every committed product's current stock: if reversing would cause negative stock,
 *   aborts and returns exact blocking products.
 * - Never edits history — writes append-only `PURCHASE_REVERSAL` stock movements and marks `REVERSED`.
 */

import { prisma } from '@/lib/db/prisma';
import { StockMovementReason, SupplierInvoiceStatus, SupplierLineStatus } from '@prisma/client';
import { logAuditEvent } from '@/lib/services/audit';
import { normalizeDescriptionForMatch } from './description-parser';
import { findOrCreateBrandSubgroup } from './subgroup-utils';
import { InvoiceChecksSummary } from './types';

export class InvoiceCommitError extends Error {
  statusCode: number;
  details?: any;
  constructor(message: string, statusCode = 400, details?: any) {
    super(message);
    this.name = 'InvoiceCommitError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

export async function commitSupplierInvoiceAtomic(params: {
  tenantId: string;
  invoiceId: string;
  actorUserId: string;
  acknowledgedErrorCodes?: string[];
  forceFailLineIdForTest?: string;
}) {
  const { tenantId, invoiceId, actorUserId, acknowledgedErrorCodes = [], forceFailLineIdForTest } = params;

  const result = await prisma.$transaction(async (tx) => {
    const invoice = await tx.supplierInvoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId },
      include: {
        lines: { orderBy: { serial_no: 'asc' } },
      },
    });

    if (!invoice) {
      throw new InvoiceCommitError('Supplier invoice not found.', 404);
    }

    if (invoice.status !== SupplierInvoiceStatus.DRAFT) {
      throw new InvoiceCommitError(
        `Invoice cannot be committed because its current status is ${invoice.status}.`,
        409
      );
    }

    if (invoice.legacy_brand_model_warning) {
      throw new InvoiceCommitError(
        'Brand rules changed since this draft was imported. Discard or re-import before commit.',
        400
      );
    }

    // Verify all blocking check errors have been explicitly acknowledged by owner
    let checks: InvoiceChecksSummary = { items: [], hasBlockingErrors: false, allErrorsAcknowledged: true };
    try {
      checks = JSON.parse(invoice.checks_json || '{}');
    } catch {}

    // Enforce A9 & UNATTACHED_VALUES: Unexplained/unattached non-item rows cannot be committed silently
    let ignoredRows: { explained?: boolean; reason?: string }[] = [];
    try {
      const parsedIgnored = JSON.parse(invoice.ignored_rows_json || '[]');
      if (Array.isArray(parsedIgnored)) ignoredRows = parsedIgnored;
    } catch {}
    const hasUnattachedValues = ignoredRows.some(
      (r) => r && r.reason === 'UNATTACHED_VALUES' && r.explained === false
    );
    const unattachedValuesAcked =
      acknowledgedErrorCodes.includes('UNATTACHED_VALUES') ||
      (checks.items || []).some((c) => c.code === 'UNATTACHED_VALUES' && c.acknowledged);
    if (hasUnattachedValues && !unattachedValuesAcked) {
      throw new InvoiceCommitError(
        'Cannot commit: invoice contains unattached value row(s) with no matching item description. Review and re-import or discard this draft.',
        400
      );
    }

    const hasJoinTextLoss = ignoredRows.some(
      (r) => r && r.reason === 'JOIN_TEXT_LOSS' && r.explained === false
    );
    const joinTextLossAcked =
      acknowledgedErrorCodes.includes('JOIN_TEXT_LOSS') ||
      (checks.items || []).some((c) => c.code === 'JOIN_TEXT_LOSS' && c.acknowledged);
    if (hasJoinTextLoss && !joinTextLossAcked) {
      throw new InvoiceCommitError(
        'Cannot commit: continuation row join could have dropped text and requires owner review.',
        400
      );
    }

    const hasUnexplainedEmptyRow = ignoredRows.some(
      (r) =>
        r &&
        r.explained === false &&
        r.reason !== 'UNATTACHED_VALUES' &&
        r.reason !== 'JOIN_TEXT_LOSS'
    );
    const emptyRowCheckAcked =
      acknowledgedErrorCodes.includes('UNEXPLAINED_EMPTY_ROW') ||
      (checks.items || []).some((c) => c.code === 'UNEXPLAINED_EMPTY_ROW' && c.acknowledged);
    if (hasUnexplainedEmptyRow && !emptyRowCheckAcked) {
      throw new InvoiceCommitError(
        'Cannot commit: invoice contains an unexplained empty or fragment row. Review and confirm or discard this draft.',
        400
      );
    }

    const unackedErrors = (checks.items || []).filter(
      (c) =>
        c.blocking &&
        c.code !== 'BRAND_NEEDS_REVIEW' &&
        !c.acknowledged &&
        !acknowledgedErrorCodes.includes(c.code)
    );
    if (unackedErrors.length > 0) {
      throw new InvoiceCommitError(
        `Cannot commit: ${unackedErrors.length} blocking check error(s) require owner acknowledgement.`,
        400,
        { unacknowledgedErrors: unackedErrors }
      );
    }

    // Mark checks acknowledged in snapshot
    const updatedChecks: InvoiceChecksSummary = {
      ...checks,
      items: (checks.items || []).map((c) => ({
        ...c,
        acknowledged: c.blocking ? true : c.acknowledged,
      })),
      allErrorsAcknowledged: true,
    };

    const committedProducts: { lineId: string; productId: string; qtyBase: number }[] = [];

    for (const line of invoice.lines) {
      if (line.line_status === SupplierLineStatus.SKIPPED) {
        continue;
      }

      if (forceFailLineIdForTest && line.id === forceFailLineIdForTest) {
        throw new Error('Simulated atomic failure for rollback test');
      }

      const pkts = line.packets_per_unit && line.packets_per_unit > 0 ? line.packets_per_unit : 1;
      const isCartonUom = /\b(carton|box|cbb|case|bundle|bag)\b/i.test(line.uom || '');
      if (isCartonUom && pkts === 1 && !line.packets_confirmed) {
        throw new InvoiceCommitError(
          `Row #${line.serial_no}: Carton line with packets per unit = 1 requires explicit per-line confirmation before commit.`,
          400
        );
      }

      const qtyBase = Math.max(0, Math.round(line.quantity_units * pkts));
      if (qtyBase <= 0) {
        throw new InvoiceCommitError(
          `Row #${line.serial_no} has invalid quantity (${qtyBase} base units). Fix or skip before committing.`,
          400
        );
      }

      const costPerBase =
        line.computed_cost_per_base_unit_paise ??
        (line.rate_per_unit_paise > 0 ? Math.round(line.rate_per_unit_paise / pkts) : null);

      const targetPtr = line.target_ptr_paise ?? 0;

      // Resolve brand & subgroup (normalized BrandSubgroup creation if sub_group string supplied)
      let productId = line.matched_product_id;
      const existingProd = productId
        ? await tx.tenantProduct.findFirst({
            where: { id: productId, tenant_id: tenantId },
          })
        : null;

      if (productId && !existingProd) {
        throw new InvoiceCommitError(`Matched product for row #${line.serial_no} no longer exists.`, 404);
      }

      const effectiveBrandId = line.brand_id || existingProd?.brand_id || null;
      let effectiveSubgroupId = line.subgroup_id || existingProd?.subgroup_id || null;
      let effectiveSubgroupName = line.sub_group || existingProd?.sub_group || null;

      if (!effectiveSubgroupId && effectiveBrandId && effectiveSubgroupName && effectiveSubgroupName.trim()) {
        const sgRecord = await findOrCreateBrandSubgroup(tx, {
          tenantId,
          brandId: effectiveBrandId,
          name: effectiveSubgroupName,
        });
        effectiveSubgroupId = sgRecord.id;
        effectiveSubgroupName = sgRecord.name;
      }

      // Enforce B4 / Commit guard: A brand is always required, and a new item needs both Brand and Subgroup
      let lineFlags: string[] = [];
      try {
        lineFlags = JSON.parse(line.flags_json || '[]');
      } catch {}
      if (!effectiveBrandId || (lineFlags.includes('BRAND_NEEDS_REVIEW') && !line.brand_id)) {
        throw new InvoiceCommitError(
          `Row #${line.serial_no}: Brand needs review — assign a brand before committing.`,
          400
        );
      }
      if (!existingProd && !effectiveSubgroupId) {
        throw new InvoiceCommitError(
          `Row #${line.serial_no}: Both brand and product subgroup are required before committing a new item.`,
          400
        );
      }

      // Enforce B4: A line cannot be made visible to retailers without PTR > 0 AND both Brand and Subgroup
      if (line.target_visible_to_retailers) {
        if (targetPtr <= 0 && (!existingProd || existingProd.rate_paise <= 0)) {
          throw new InvoiceCommitError(
            `Row #${line.serial_no}: Cannot set visible_to_retailers to true without a selling price (PTR) > 0.`,
            400
          );
        }
        if (!effectiveBrandId || !effectiveSubgroupId) {
          throw new InvoiceCommitError(
            `Row #${line.serial_no}: Brand and product subgroup are both required before making an item visible to retailers.`,
            400
          );
        }
      }

      if (existingProd) {
        const effectiveRate = targetPtr > 0 ? targetPtr : existingProd.rate_paise;
        const canShow =
          effectiveRate > 0 && effectiveBrandId && effectiveSubgroupId
            ? Boolean(line.target_visible_to_retailers)
            : false;
        const uomNorm = (line.uom || existingProd.default_order_unit || 'carton').toLowerCase().trim();
        const baseNorm = (line.base_unit || existingProd.base_unit || 'packet').toLowerCase().trim();
        const unitSteps = [
          { name: baseNorm, factorToBase: 1, allowDecimal: false },
          ...(uomNorm !== baseNorm && pkts > 1
            ? [{ name: uomNorm, factorToBase: pkts, allowDecimal: false }]
            : []),
        ];

        await tx.tenantProduct.update({
          where: { id: existingProd.id },
          data: {
            stock_qty: { increment: qtyBase },
            in_stock_flag: true,
            base_unit: baseNorm,
            ...(line.extra_pack_info ? { extra_pack_info: line.extra_pack_info } : {}),
            ...(pkts > 1 || line.packets_confirmed ? { unit_chain_json: JSON.stringify(unitSteps) } : {}),
            ...(costPerBase !== null ? { cost_per_base_unit_paise: costPerBase, last_cost_updated_at: new Date() } : {}),
            ...(targetPtr > 0 ? { rate_paise: targetPtr } : {}),
            ...(line.mrp_paise ? { mrp_paise: line.mrp_paise } : {}),
            ...(pkts > 1 || line.packets_confirmed ? { packets_per_unit: pkts } : {}),
            ...(effectiveBrandId ? { brand_id: effectiveBrandId } : {}),
            ...(effectiveSubgroupId ? { subgroup_id: effectiveSubgroupId } : {}),
            ...(effectiveSubgroupName ? { sub_group: effectiveSubgroupName } : {}),
            ...(line.display_name && line.display_name.trim()
              ? { display_name: line.display_name.trim().slice(0, 140) }
              : {}),
            ...(line.target_daily_max_limit !== null ? { daily_max_limit: line.target_daily_max_limit } : {}),
            visible_to_retailers: canShow,
            is_visible: canShow,
          },
        });
        productId = existingProd.id;
      } else {
        // New product created from supplier invoice import MUST default visible_to_retailers = false
        // unless selling price is confirmed AND both brand & subgroup are set AND explicitly turned on!
        const effectiveRate = targetPtr > 0 ? targetPtr : 0;
        const visible =
          effectiveRate > 0 && effectiveBrandId && effectiveSubgroupId
            ? Boolean(line.target_visible_to_retailers)
            : false;
        const uomNorm = (line.uom || 'carton').toLowerCase().trim();
        const baseNorm = (line.base_unit || 'packet').toLowerCase().trim();

        const unitSteps = [
          { name: baseNorm, factorToBase: 1, allowDecimal: false },
          ...(uomNorm !== baseNorm && pkts > 1
            ? [{ name: uomNorm, factorToBase: pkts, allowDecimal: false }]
            : []),
        ];

        const createdProd = await tx.tenantProduct.create({
          data: {
            tenant_id: tenantId,
            brand_id: effectiveBrandId,
            subgroup_id: effectiveSubgroupId,
            sub_group: effectiveSubgroupName,
            extra_pack_info: line.extra_pack_info || null,
            packets_per_unit: pkts > 1 || line.packets_confirmed ? pkts : null,
            name: line.description_printed.slice(0, 140),
            display_name: (line.display_name && line.display_name.trim()
              ? line.display_name.trim()
              : line.description_printed
            ).slice(0, 140),
            mrp_paise: line.mrp_paise || (effectiveRate > 0 ? effectiveRate : null),
            base_unit: baseNorm,
            default_order_unit: uomNorm,
            unit_chain_json: JSON.stringify(unitSteps),
            rate_paise: effectiveRate,
            cost_per_base_unit_paise: costPerBase,
            last_cost_updated_at: costPerBase !== null ? new Date() : null,
            stock_qty: qtyBase,
            in_stock_flag: qtyBase > 0,
            daily_max_limit: line.target_daily_max_limit,
            is_new: true,
            new_until_date: new Date(Date.now() + 21 * 86400000),
            visible_to_retailers: visible,
            is_visible: visible,
          },
        });
        productId = createdProd.id;
      }

      // Persist line commitment link, resolved hierarchy, and base qty
      await tx.supplierInvoiceLine.update({
        where: { id: line.id },
        data: {
          committed_product_id: productId,
          matched_product_id: productId,
          brand_id: effectiveBrandId,
          subgroup_id: effectiveSubgroupId,
          sub_group: effectiveSubgroupName,
          quantity_base: qtyBase,
        },
      });

      // Write append-only PURCHASE_INWARD stock movement linked to invoice line ID
      await tx.stockMovement.create({
        data: {
          tenant_id: tenantId,
          tenant_product_id: productId,
          change: qtyBase,
          reason: StockMovementReason.PURCHASE_INWARD,
          reference_id: line.id,
          actor_user_id: actorUserId,
          notes: `Supplier inward invoice #${invoice.reference_number} (Line ${line.serial_no})`,
        },
      });

      // Upsert supplier item aliases for code & cleaned description
      if (line.supplier_item_code && line.supplier_item_code.trim()) {
        const codeKey = line.supplier_item_code.trim().toUpperCase();
        await tx.supplierItemAlias.upsert({
          where: {
            tenant_id_supplier_id_match_type_match_key: {
              tenant_id: tenantId,
              supplier_id: invoice.supplier_id,
              match_type: 'CODE',
              match_key: codeKey,
            },
          },
          update: { tenant_product_id: productId, raw_code: line.supplier_item_code.trim() },
          create: {
            tenant_id: tenantId,
            supplier_id: invoice.supplier_id,
            match_type: 'CODE',
            match_key: codeKey,
            raw_code: line.supplier_item_code.trim(),
            tenant_product_id: productId,
          },
        });
      }

      const cleanedDesc = normalizeDescriptionForMatch(line.description_printed);
      if (cleanedDesc) {
        await tx.supplierItemAlias.upsert({
          where: {
            tenant_id_supplier_id_match_type_match_key: {
              tenant_id: tenantId,
              supplier_id: invoice.supplier_id,
              match_type: 'DESCRIPTION',
              match_key: cleanedDesc,
            },
          },
          update: { tenant_product_id: productId, cleaned_description: cleanedDesc },
          create: {
            tenant_id: tenantId,
            supplier_id: invoice.supplier_id,
            match_type: 'DESCRIPTION',
            match_key: cleanedDesc,
            cleaned_description: cleanedDesc,
            tenant_product_id: productId,
          },
        });
      }

      committedProducts.push({ lineId: line.id, productId, qtyBase });
    }

    if (committedProducts.length === 0) {
      throw new InvoiceCommitError('Cannot commit an invoice where all lines are skipped.', 400);
    }

    const updatedInvoice = await tx.supplierInvoice.update({
      where: { id: invoice.id },
      data: {
        status: SupplierInvoiceStatus.COMMITTED,
        checks_json: JSON.stringify(updatedChecks),
        committed_by_user_id: actorUserId,
        committed_at: new Date(),
      },
    });

    return { updatedInvoice, committedProducts };
  });

  await logAuditEvent({
    tenantId,
    actorUserId,
    action: 'SUPPLIER_INVOICE_COMMITTED',
    targetEntity: 'SupplierInvoice',
    targetId: invoiceId,
    afterState: {
      supplierId: result.updatedInvoice.supplier_id,
      referenceNumber: result.updatedInvoice.reference_number,
      committedLinesCount: result.committedProducts.length,
    },
  });

  return result;
}

export async function reverseSupplierInvoiceAtomic(params: {
  tenantId: string;
  invoiceId: string;
  actorUserId: string;
}) {
  const { tenantId, invoiceId, actorUserId } = params;

  const result = await prisma.$transaction(async (tx) => {
    const invoice = await tx.supplierInvoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId },
      include: {
        lines: { orderBy: { serial_no: 'asc' } },
      },
    });

    if (!invoice) {
      throw new InvoiceCommitError('Supplier invoice not found.', 404);
    }

    if (invoice.status !== SupplierInvoiceStatus.COMMITTED) {
      throw new InvoiceCommitError(
        `Only COMMITTED invoices can be reversed (current status: ${invoice.status}).`,
        409
      );
    }

    // Group committed quantities by product ID to check negative stock rule
    const reverseByProd = new Map<string, number>();
    const activeLines = invoice.lines.filter(
      (l) => l.line_status !== SupplierLineStatus.SKIPPED && l.committed_product_id && l.quantity_base > 0
    );

    for (const line of activeLines) {
      const pid = line.committed_product_id!;
      reverseByProd.set(pid, (reverseByProd.get(pid) || 0) + line.quantity_base);
    }

    const prodIds = Array.from(reverseByProd.keys());
    const products = await tx.tenantProduct.findMany({
      where: { tenant_id: tenantId, id: { in: prodIds } },
      select: { id: true, name: true, stock_qty: true, base_unit: true },
    });

    const prodMap = new Map(products.map((p) => [p.id, p]));
    const blockingItems: {
      productId: string;
      productName: string;
      currentStock: number;
      requiredToReverse: number;
      shortfall: number;
      baseUnit: string;
    }[] = [];

    for (const [pid, reqQty] of reverseByProd.entries()) {
      const p = prodMap.get(pid);
      const current = p?.stock_qty ?? 0;
      if (current - reqQty < 0) {
        blockingItems.push({
          productId: pid,
          productName: p?.name || pid,
          currentStock: current,
          requiredToReverse: reqQty,
          shortfall: reqQty - current,
          baseUnit: p?.base_unit || 'unit',
        });
      }
    }

    if (blockingItems.length > 0) {
      throw new InvoiceCommitError(
        `Cannot reverse invoice: reversing would push ${blockingItems.length} product(s) below zero stock.`,
        409,
        { blockingItems }
      );
    }

    // Write reversing append-only stock movements & decrement stock
    for (const line of activeLines) {
      const pid = line.committed_product_id!;
      await tx.tenantProduct.update({
        where: { id: pid },
        data: {
          stock_qty: { decrement: line.quantity_base },
        },
      });

      await tx.stockMovement.create({
        data: {
          tenant_id: tenantId,
          tenant_product_id: pid,
          change: -line.quantity_base,
          reason: StockMovementReason.PURCHASE_REVERSAL,
          reference_id: line.id,
          actor_user_id: actorUserId,
          notes: `Reversal of supplier inward invoice #${invoice.reference_number} (Line ${line.serial_no})`,
        },
      });
    }

    // Refresh in_stock_flag if any reversed product reached 0
    for (const pid of prodIds) {
      const after = await tx.tenantProduct.findUnique({
        where: { id: pid },
        select: { stock_qty: true },
      });
      if (after && after.stock_qty <= 0) {
        await tx.tenantProduct.update({
          where: { id: pid },
          data: { in_stock_flag: false },
        });
      }
    }

    const updatedInvoice = await tx.supplierInvoice.update({
      where: { id: invoice.id },
      data: {
        status: SupplierInvoiceStatus.REVERSED,
        reversed_by_user_id: actorUserId,
        reversed_at: new Date(),
      },
    });

    return { updatedInvoice, reversedLinesCount: activeLines.length };
  });

  await logAuditEvent({
    tenantId,
    actorUserId,
    action: 'SUPPLIER_INVOICE_REVERSED',
    targetEntity: 'SupplierInvoice',
    targetId: invoiceId,
    afterState: {
      supplierId: result.updatedInvoice.supplier_id,
      referenceNumber: result.updatedInvoice.reference_number,
      reversedLinesCount: result.reversedLinesCount,
    },
  });

  return result;
}
