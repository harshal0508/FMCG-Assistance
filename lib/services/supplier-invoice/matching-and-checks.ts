/**
 * Product Matching, Brand-Prefix Resolution, Cost/PTR Suggestion & Pre-Commit Checks
 */

import { prisma } from '@/lib/db/prisma';
import { SupplierLineStatus } from '@prisma/client';
import {
  buildDefaultDisplayName,
  matchSupplierPrefixRule,
  normalizeDescriptionForMatch,
  PrefixRuleCandidate,
} from './description-parser';
import { suggestExistingBrandSubgroup } from './subgroup-utils';
import {
  InvoiceCheckItem,
  InvoiceChecksSummary,
  LAYOUT_DISPLAY_NAMES,
  ParsedInvoiceLine,
  ParsedTableResult,
  TemplateKey,
} from './types';

export interface MatchedLineDraft {
  serialNo: number;
  supplierItemCode: string | null;
  descriptionPrinted: string;
  displayName: string;
  brandId: string | null;
  subgroupId: string | null;
  detectedPrefix: string | null;
  subGroup: string | null;
  packSize: string | null;
  extraPackInfo: string | null;
  packetsPerUnit: number | null;
  packetsConfirmed: boolean;
  sourcePageNumber: number | null;
  sourceRowIndex: number | null;
  emptyColumnSlots: string[];
  maskedShape: string;
  mrpPaise: number | null;
  hsnCode: string | null;
  batchNumber: string | null;
  quantityUnits: number;
  uom: string;
  baseUnit: string;
  quantityBase: number;
  ratePerUnitPaise: number;
  baseValuePaise: number;
  discountPaise: number;
  discountDetailJson: string;
  taxableValuePaise: number;
  sgstPercent: number;
  sgstPaise: number;
  cgstPercent: number;
  cgstPaise: number;
  igstPercent: number;
  igstPaise: number;
  taxText: string | null;
  grossValuePaise: number;
  matchedProductId: string | null;
  lineStatus: SupplierLineStatus;
  flags: string[];
  computedCostPerBaseUnitPaise: number | null;
  suggestedPtrPaise: number | null;
  targetPtrPaise: number | null;
  targetVisibleToRetailers: boolean;
  targetDailyMaxLimit: number | null;
}

export function extractFactorForUom(
  unitChainJson: string | null | undefined,
  uom: string
): number | null {
  if (!unitChainJson) return null;
  try {
    const steps: { name: string; factorToBase: number }[] = JSON.parse(unitChainJson);
    if (!Array.isArray(steps)) return null;
    const normUom = uom.toLowerCase().trim();
    const exact = steps.find((s) => s.name.toLowerCase() === normUom);
    if (exact && exact.factorToBase > 1) return exact.factorToBase;
    const cartonLike = steps.find((s) =>
      ['carton', 'box', 'bundle', 'case'].includes(s.name.toLowerCase())
    );
    return cartonLike && cartonLike.factorToBase > 1 ? cartonLike.factorToBase : null;
  } catch {
    return null;
  }
}

export async function matchLinesAndRunChecks(params: {
  tenantId: string;
  supplier: {
    id: string;
    name?: string;
    default_brand_id?: string | null;
    multi_brand?: boolean;
    is_multi_brand?: boolean;
    template_key?: string;
    abbreviations_json?: string | null;
    brand_prefix_map_json: string;
    brand_margin_map_json: string;
    page_config_json: string;
    default_margin_percent: number | null;
  };
  referenceNumber: string;
  parsed: ParsedTableResult;
  excludeInvoiceId?: string;
  hasPriorInvoices?: boolean;
}): Promise<{
  lines: MatchedLineDraft[];
  checks: InvoiceChecksSummary;
}> {
  const { tenantId, supplier, referenceNumber, parsed, excludeInvoiceId, hasPriorInvoices } = params;

  let brandPrefixMap: Record<string, string> = {};
  let brandMarginMap: Record<string, number> = {};
  let abbreviationsMap: Record<string, string> = {};
  let pageConfig: { rateTolerancePaise?: number } = {};
  try {
    brandPrefixMap = JSON.parse(supplier.brand_prefix_map_json || '{}');
  } catch {}
  try {
    brandMarginMap = JSON.parse(supplier.brand_margin_map_json || '{}');
  } catch {}
  try {
    abbreviationsMap = JSON.parse(supplier.abbreviations_json || '{}');
  } catch {}
  try {
    pageConfig = JSON.parse(supplier.page_config_json || '{}');
  } catch {}

  const rateTolerancePaise =
    typeof pageConfig.rateTolerancePaise === 'number' && pageConfig.rateTolerancePaise >= 0
      ? pageConfig.rateTolerancePaise
      : 50;

  // Load tenant products, brands, prefix rules, subgroups, and saved supplier aliases in parallel
  const [products, brands, prefixRules, subgroups, aliases, duplicateRefInv, duplicateFpInv] =
    await Promise.all([
      prisma.tenantProduct.findMany({
        where: { tenant_id: tenantId },
        select: {
          id: true,
          name: true,
          display_name: true,
          brand_id: true,
          subgroup_id: true,
          sub_group: true,
          packets_per_unit: true,
          rate_paise: true,
          mrp_paise: true,
          base_unit: true,
          default_order_unit: true,
          unit_chain_json: true,
          visible_to_retailers: true,
          daily_max_limit: true,
          master_product: {
            select: { name: true, mrp_paise: true, unit_chain_json: true },
          },
        },
      }),
      prisma.brand.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true, name: true },
      }),
      prisma.supplierPrefixRule.findMany({
        where: { tenant_id: tenantId, supplier_id: supplier.id },
        include: {
          subgroup: { select: { id: true, name: true } },
        },
      }),
      prisma.brandSubgroup.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true, brand_id: true, name: true, normalized_name: true },
      }),
      prisma.supplierItemAlias.findMany({
        where: { tenant_id: tenantId, supplier_id: supplier.id },
      }),
      prisma.supplierInvoice.findFirst({
        where: {
          tenant_id: tenantId,
          supplier_id: supplier.id,
          reference_number: referenceNumber.trim(),
          status: { not: 'REVERSED' },
          ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}),
        },
        select: { id: true, status: true, reference_number: true },
      }),
      parsed.tableFingerprint
        ? prisma.supplierInvoice.findFirst({
            where: {
              tenant_id: tenantId,
              table_fingerprint: parsed.tableFingerprint,
              status: { in: ['DRAFT', 'COMMITTED'] },
              ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}),
            },
            select: { id: true, reference_number: true, status: true },
          })
        : Promise.resolve(null),
    ]);

  const productById = new Map(products.map((p) => [p.id, p]));
  const subgroupById = new Map(subgroups.map((sg) => [sg.id, sg]));
  const codeAliases = new Map<string, string>();
  const descAliases = new Map<string, string>();
  for (const a of aliases) {
    if (a.match_type === 'CODE') codeAliases.set(a.match_key, a.tenant_product_id);
    if (a.match_type === 'DESCRIPTION') descAliases.set(a.match_key, a.tenant_product_id);
  }

  const normalizedProductNameMap = new Map<string, typeof products[number]>();
  for (const p of products) {
    const nm = p.name || p.master_product?.name || '';
    if (nm) {
      normalizedProductNameMap.set(normalizeDescriptionForMatch(nm), p);
    }
  }

  const ruleCandidates: PrefixRuleCandidate[] = prefixRules.map((r) => ({
    id: r.id,
    prefix: r.prefix,
    normalizedPrefix: r.normalized_prefix,
    subgroupId: r.subgroup_id,
    subgroupName: r.subgroup?.name || null,
    brandOverrideId: r.brand_override_id,
    needsReview: r.needs_review,
  }));

  // Legacy fallback map (for rows imported before SupplierPrefixRule rows exist)
  const upperPrefixMap: Record<string, string> = {};
  for (const [pref, bId] of Object.entries(brandPrefixMap)) {
    upperPrefixMap[pref.trim().replace(/\s+/g, ' ').toUpperCase()] = bId;
  }

  const checkItems: InvoiceCheckItem[] = [];
  const matchedDrafts: MatchedLineDraft[] = [];
  let mathFailCount = 0;
  let missingPktsOrMrpCount = 0;
  let cartonPacketsOneCount = 0;

  const activeRuleCandidates = ruleCandidates.filter((r) => !r.needsReview);
  const useLegacyPrefixFallback = ruleCandidates.length === 0;

  for (const raw of parsed.lines) {
    const lineFlags = [...raw.flags];

    // 1. Match ONLY reviewed supplier prefix rules (NEEDS_REVIEW rules are never applied automatically)
    const { matchedRule, detectedPrefix } = matchSupplierPrefixRule(
      raw.descriptionPrinted,
      activeRuleCandidates
    );

    // 2. Match existing product priority:
    // (1) supplier item code alias -> (2) cleaned description alias -> (3) direct name match
    let matchedProd: typeof products[number] | undefined;
    if (raw.supplierItemCode) {
      const aliasProdId = codeAliases.get(raw.supplierItemCode.trim().toUpperCase());
      if (aliasProdId) matchedProd = productById.get(aliasProdId);
    }
    const cleanedDesc = normalizeDescriptionForMatch(raw.descriptionPrinted);
    if (!matchedProd && cleanedDesc) {
      const aliasProdId = descAliases.get(cleanedDesc);
      if (aliasProdId) matchedProd = productById.get(aliasProdId);
    }
    if (!matchedProd && cleanedDesc) {
      matchedProd = normalizedProductNameMap.get(cleanedDesc);
    }

    // 3. Resolve Brand & Subgroup cleanly from Hierarchy:
    // - Unreviewed migrated rules (NEEDS_REVIEW) are skipped so brand falls back to supplier default brand.
    // - When prefix rule gives no subgroup, suggest ONLY if longest known prefix or first word matches
    //   an existing subgroup of that brand; otherwise leave empty (null) and flagged.
    let resolvedBrandId: string | null = null;
    let resolvedSubgroupId: string | null = null;
    let resolvedSubgroupName: string | null = null;
    const isStrictlyMultiBrand = Boolean(supplier.multi_brand);

    if (matchedRule && !matchedRule.needsReview) {
      resolvedBrandId = isStrictlyMultiBrand
        ? matchedRule.brandOverrideId || null
        : matchedRule.brandOverrideId ||
          supplier.default_brand_id ||
          matchedProd?.brand_id ||
          null;
      if (matchedRule.subgroupId) {
        resolvedSubgroupId = matchedRule.subgroupId;
        resolvedSubgroupName =
          matchedRule.subgroupName ||
          subgroupById.get(matchedRule.subgroupId)?.name ||
          null;
      } else if (matchedProd?.subgroup_id) {
        resolvedSubgroupId = matchedProd.subgroup_id;
        resolvedSubgroupName =
          subgroupById.get(matchedProd.subgroup_id)?.name || matchedProd.sub_group || null;
      } else {
        lineFlags.push('SUBGROUP_NEEDS_REVIEW');
        const suggested = suggestExistingBrandSubgroup({
          description: raw.descriptionPrinted,
          brandId: resolvedBrandId,
          existingSubgroups: subgroups,
          longestKnownPrefix: matchedRule.prefix || detectedPrefix,
        });
        if (suggested) {
          resolvedSubgroupId = suggested.id;
          resolvedSubgroupName = suggested.name;
        }
      }
    } else {
      // Unmatched or NEEDS_REVIEW prefix:
      // - For multi_brand suppliers, brand comes ONLY from prefix rule brand overrides -> stays null & flagged
      // - Otherwise, brand comes from supplier default brand
      resolvedBrandId = isStrictlyMultiBrand
        ? null
        : supplier.default_brand_id ||
          (useLegacyPrefixFallback && detectedPrefix && upperPrefixMap[detectedPrefix]
            ? upperPrefixMap[detectedPrefix]
            : null) ||
          matchedProd?.brand_id ||
          null;

      if (matchedProd?.subgroup_id && (!isStrictlyMultiBrand || resolvedBrandId === matchedProd.brand_id)) {
        resolvedSubgroupId = matchedProd.subgroup_id;
        resolvedSubgroupName =
          subgroupById.get(matchedProd.subgroup_id)?.name || matchedProd.sub_group || null;
      } else {
        lineFlags.push('SUBGROUP_NEEDS_REVIEW');
        const longestKnownPrefix =
          activeRuleCandidates
            .filter((r) =>
              new RegExp(
                `^${(r.normalizedPrefix || r.prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`,
                'i'
              ).test(raw.descriptionPrinted.trim().replace(/\s+/g, ' '))
            )
            .sort((a, b) => b.normalizedPrefix.length - a.normalizedPrefix.length)[0]?.prefix ||
          detectedPrefix;
        const suggested = suggestExistingBrandSubgroup({
          description: raw.descriptionPrinted,
          brandId: resolvedBrandId,
          existingSubgroups: subgroups,
          longestKnownPrefix,
        });
        if (suggested) {
          resolvedSubgroupId = suggested.id;
          resolvedSubgroupName = suggested.name;
        }
      }
    }

    if (!resolvedBrandId) {
      if (!lineFlags.includes('BRAND_NEEDS_REVIEW')) {
        lineFlags.push('BRAND_NEEDS_REVIEW');
      }
      checkItems.push({
        code: 'BRAND_NEEDS_REVIEW',
        severity: 'ERROR',
        blocking: true,
        lineSerialNo: raw.serialNo,
        messageEn: `Row #${raw.serialNo}: No matching prefix rule resolved a brand. Assign a brand before committing.`,
        messageHi: `पंक्ति #${raw.serialNo}: किसी उपसर्ग नियम से ब्रांड नहीं मिला। कमिट करने से पहले ब्रांड चुनें।`,
        acknowledged: false,
      });
    }

    // 4. C5 Fallback: Recover saved packetsPerUnit / MRP from matched product if pack format changed
    let pkts = raw.packetsPerUnit && raw.packetsPerUnit > 0 ? raw.packetsPerUnit : null;
    if (!pkts && matchedProd) {
      const savedPkts =
        matchedProd.packets_per_unit && matchedProd.packets_per_unit > 0
          ? matchedProd.packets_per_unit
          : extractFactorForUom(
              matchedProd.unit_chain_json || matchedProd.master_product?.unit_chain_json,
              raw.uom
            );
      if (savedPkts && savedPkts > 0) {
        pkts = savedPkts;
        const idx = lineFlags.indexOf('MISSING_PACKETS_PER_UNIT');
        if (idx >= 0) lineFlags.splice(idx, 1);
      }
    }

    let resolvedMrpPaise =
      raw.mrpPaise ||
      matchedProd?.mrp_paise ||
      matchedProd?.master_product?.mrp_paise ||
      null;
    if (resolvedMrpPaise && resolvedMrpPaise > 0) {
      const idx = lineFlags.indexOf('MISSING_MRP');
      if (idx >= 0) lineFlags.splice(idx, 1);
    }

    if (!pkts || !resolvedMrpPaise) {
      missingPktsOrMrpCount++;
      if (!lineFlags.includes('UNRECOGNISED_PACK_FORMAT')) {
        lineFlags.push('UNRECOGNISED_PACK_FORMAT');
      }
    } else if (raw.flags.includes('AMBIGUOUS_PACKETS_PER_UNIT') || raw.flags.includes('AMBIGUOUS_MRP')) {
      if (!lineFlags.includes('UNRECOGNISED_PACK_FORMAT')) {
        lineFlags.push('UNRECOGNISED_PACK_FORMAT');
      }
    }

    const effectiveBaseUnit =
      matchedProd?.base_unit && matchedProd.base_unit.trim()
        ? matchedProd.base_unit.trim().toLowerCase()
        : raw.baseUnit || 'packet';

    // Check A2 & A7: Carton line with packetsPerUnit === 1 (or unset -> 1) requires explicit per-line confirmation
    const isCartonUom = /\b(carton|box|cbb|case|bundle|bag)\b/i.test(raw.uom);
    const effectivePktsForCartonCheck = pkts ?? 1;
    const packetsConfirmed = !(isCartonUom && effectivePktsForCartonCheck === 1);
    if (!packetsConfirmed) {
      cartonPacketsOneCount++;
      lineFlags.push('CARTON_PACKETS_ONE');
      checkItems.push({
        code: 'CARTON_PACKETS_ONE',
        severity: 'ERROR',
        blocking: true,
        lineSerialNo: raw.serialNo,
        messageEn: `Row #${raw.serialNo}: ${raw.uom} has packets per unit = 1. Confirm or correct before commit.`,
        messageHi: `पंक्ति #${raw.serialNo}: ${raw.uom} में पैकेट/इकाई 1 है। पुष्टि करने से पहले इसे सत्यापित करें।`,
        acknowledged: false,
      });
    }

    // Check 2.7(e): Packets per carton vs matched product unit chain
    if (matchedProd && pkts) {
      const chainJson = matchedProd.unit_chain_json || matchedProd.master_product?.unit_chain_json;
      const expectedFactor = matchedProd.packets_per_unit || extractFactorForUom(chainJson, raw.uom);
      if (expectedFactor && expectedFactor !== pkts) {
        lineFlags.push('PACKETS_PER_CARTON_MISMATCH');
        checkItems.push({
          code: 'PACKETS_PER_CARTON_MISMATCH',
          severity: 'WARNING',
          blocking: false,
          lineSerialNo: raw.serialNo,
          messageEn: `Row #${raw.serialNo}: Invoice prints ${pkts} per ${raw.uom}, while saved product has ${expectedFactor}.`,
          messageHi: `पंक्ति #${raw.serialNo}: बिल में प्रति ${raw.uom} ${pkts} पैकेट हैं जबकि उत्पाद में ${expectedFactor} सहेजे गए हैं।`,
        });
      }
    }

    // Check 2.7(a): Quantity * Rate vs Base Value per line (tolerance default 50 paise)
    if (!raw.rawRowIssue && raw.quantityUnits > 0 && raw.ratePerUnitPaise > 0) {
      const expectedBasePaise = Math.round(raw.quantityUnits * raw.ratePerUnitPaise);
      const diffPaise = Math.abs(expectedBasePaise - raw.baseValuePaise);
      if (diffPaise > rateTolerancePaise) {
        mathFailCount++;
        lineFlags.push('LINE_MATH_MISMATCH');
        checkItems.push({
          code: 'LINE_MATH_MISMATCH',
          severity: 'ERROR',
          blocking: true,
          lineSerialNo: raw.serialNo,
          messageEn: `Row #${raw.serialNo}: Qty (${raw.quantityUnits}) × Rate (₹${(
            raw.ratePerUnitPaise / 100
          ).toFixed(2)}) = ₹${(expectedBasePaise / 100).toFixed(
            2
          )}, differs from printed base value ₹${(raw.baseValuePaise / 100).toFixed(
            2
          )} by ₹${(diffPaise / 100).toFixed(2)} (tolerance ₹${(
            rateTolerancePaise / 100
          ).toFixed(2)}).`,
          messageHi: `पंक्ति #${raw.serialNo}: मात्रा (${raw.quantityUnits}) × दर = ₹${(
            expectedBasePaise / 100
          ).toFixed(2)}, बिल मूल्य ₹${(raw.baseValuePaise / 100).toFixed(2)} से ₹${(
            diffPaise / 100
          ).toFixed(2)} अलग है।`,
          acknowledged: false,
        });
      }
    } else if (raw.rawRowIssue || (raw.quantityUnits > 0 && raw.ratePerUnitPaise <= 0 && raw.baseValuePaise > 0)) {
      mathFailCount++;
    }

    // Compute cost per base unit and suggested selling price (PTR)
    const computedCostPerBaseUnitPaise =
      raw.ratePerUnitPaise > 0
        ? pkts
          ? Math.round(raw.ratePerUnitPaise / pkts)
          : raw.ratePerUnitPaise
        : null;

    let suggestedPtrPaise: number | null = null;
    if (matchedProd) {
      suggestedPtrPaise = matchedProd.rate_paise;
    } else if (computedCostPerBaseUnitPaise !== null) {
      const marginPct =
        (resolvedBrandId && typeof brandMarginMap[resolvedBrandId] === 'number'
          ? brandMarginMap[resolvedBrandId]
          : supplier.default_margin_percent) ?? null;
      if (typeof marginPct === 'number' && marginPct >= 0) {
        suggestedPtrPaise = Math.round(
          computedCostPerBaseUnitPaise * (1 + marginPct / 100)
        );
      }
    }

    const quantityBase = pkts ? Math.round(raw.quantityUnits * pkts) : Math.round(raw.quantityUnits);

    const hasReviewFlag = lineFlags.some(
      (f) =>
        f.startsWith('AMBIGUOUS_') ||
        f.startsWith('MISSING_') ||
        f === 'UNRECOGNISED_PACK_FORMAT' ||
        f === 'SUBGROUP_NEEDS_REVIEW' ||
        f === 'BRAND_NEEDS_REVIEW' ||
        f === 'CARTON_PACKETS_ONE' ||
        f === 'UNCLASSIFIED_ROW' ||
        f === 'LINE_MATH_MISMATCH' ||
        f.startsWith('SERIAL_GAP') ||
        f.startsWith('DUPLICATE_SERIAL_')
    );

    const lineStatus: SupplierLineStatus = raw.rawRowIssue || hasReviewFlag
      ? SupplierLineStatus.NEEDS_REVIEW
      : matchedProd
      ? SupplierLineStatus.MATCHED
      : SupplierLineStatus.NEW_ITEM;

    const displayName =
      (matchedProd?.display_name && matchedProd.display_name.trim()) ||
      buildDefaultDisplayName(raw.descriptionPrinted, abbreviationsMap, pkts) ||
      raw.descriptionPrinted.trim();

    matchedDrafts.push({
      serialNo: raw.serialNo,
      supplierItemCode: raw.supplierItemCode,
      descriptionPrinted: raw.descriptionPrinted,
      displayName,
      brandId: resolvedBrandId,
      subgroupId: resolvedSubgroupId,
      detectedPrefix,
      subGroup: resolvedSubgroupName,
      packSize: raw.packSize,
      extraPackInfo: raw.extraPackInfo ?? null,
      packetsPerUnit: pkts,
      packetsConfirmed,
      sourcePageNumber: raw.sourcePageNumber ?? null,
      sourceRowIndex: raw.sourceRowIndex ?? null,
      emptyColumnSlots: raw.emptyColumnSlots || [],
      maskedShape: raw.maskedShape || '',
      mrpPaise: resolvedMrpPaise,
      hsnCode: raw.hsnCode,
      batchNumber: raw.batchNumber,
      quantityUnits: raw.quantityUnits,
      uom: raw.uom,
      baseUnit: effectiveBaseUnit,
      quantityBase,
      ratePerUnitPaise: raw.ratePerUnitPaise,
      baseValuePaise: raw.baseValuePaise,
      discountPaise: raw.discountPaise,
      discountDetailJson: JSON.stringify(raw.discountDetail || {}),
      taxableValuePaise: raw.taxableValuePaise,
      sgstPercent: raw.sgstPercent,
      sgstPaise: raw.sgstPaise,
      cgstPercent: raw.cgstPercent,
      cgstPaise: raw.cgstPaise,
      igstPercent: raw.igstPercent,
      igstPaise: raw.igstPaise,
      taxText: raw.taxText,
      grossValuePaise: raw.grossValuePaise,
      matchedProductId: matchedProd?.id || null,
      lineStatus,
      flags: Array.from(new Set(lineFlags)),
      computedCostPerBaseUnitPaise,
      suggestedPtrPaise,
      targetPtrPaise: matchedProd ? suggestedPtrPaise : null,
      targetVisibleToRetailers: matchedProd ? matchedProd.visible_to_retailers : false,
      targetDailyMaxLimit: matchedProd?.daily_max_limit ?? null,
    });
  }

  // Check A5 & 2.7(b): Sum of line values vs printed Total row (or TOTAL_NOT_FOUND warning if null)
  let hasTotalMismatch = false;
  if (parsed.printedTableTotalPaise === null) {
    checkItems.push({
      code: 'TOTAL_NOT_FOUND',
      severity: 'WARNING',
      blocking: false,
      messageEn: 'Total row not found in table; review line amounts carefully before committing.',
      messageHi: 'तालिका में कुल योग पंक्ति नहीं मिली; कृपया पुष्टि से पहले पंक्ति राशियाँ जांचें।',
    });
  } else if (parsed.printedTableTotalPaise > 0) {
    const sumGross = matchedDrafts.reduce((acc, l) => acc + l.grossValuePaise, 0);
    const totalDiff = Math.abs(sumGross - parsed.printedTableTotalPaise);
    if (totalDiff > rateTolerancePaise) {
      hasTotalMismatch = true;
      checkItems.push({
        code: 'TOTAL_MISMATCH',
        severity: 'ERROR',
        blocking: true,
        messageEn: `Sum of line totals (₹${(sumGross / 100).toFixed(
          2
        )}) does not match printed table Total (₹${(parsed.printedTableTotalPaise / 100).toFixed(
          2
        )}). Difference: ₹${(totalDiff / 100).toFixed(2)}.`,
        messageHi: `पंक्तियों का कुल योग (₹${(sumGross / 100).toFixed(
          2
        )}) बिल के कुल योग (₹${(parsed.printedTableTotalPaise / 100).toFixed(
          2
        )}) से ₹${(totalDiff / 100).toFixed(2)} अलग है।`,
        acknowledged: false,
      });
    }
  }

  // Quantity-total check: sum of line quantities vs quantity printed in table's own Total row
  if (
    parsed.printedTotalQuantity !== null &&
    parsed.printedTotalQuantity !== undefined &&
    parsed.printedTotalQuantity > 0
  ) {
    const sumLineQuantities = matchedDrafts.reduce((acc, l) => acc + l.quantityUnits, 0);
    if (Math.abs(sumLineQuantities - parsed.printedTotalQuantity) > 0.01) {
      checkItems.push({
        code: 'QUANTITY_TOTAL_MISMATCH',
        severity: 'ERROR',
        blocking: true,
        messageEn: `Sum of line quantities (${sumLineQuantities}) does not equal the Total row quantity (${parsed.printedTotalQuantity}).`,
        messageHi: `पंक्तियों की कुल मात्रा (${sumLineQuantities}) कुल पंक्ति की मात्रा (${parsed.printedTotalQuantity}) के बराबर नहीं है।`,
        acknowledged: false,
      });
    }
  }

  // Layout mismatch check: detected layout differs from supplier's usual established layout
  const detectedKey = (parsed.detectedLayoutKey || parsed.templateKey) as TemplateKey;
  const usualKey = supplier.template_key as TemplateKey | undefined;
  if (hasPriorInvoices && usualKey && detectedKey && detectedKey !== usualKey) {
    const detEn = LAYOUT_DISPLAY_NAMES[detectedKey]?.en || detectedKey;
    const detHi = LAYOUT_DISPLAY_NAMES[detectedKey]?.hi || detectedKey;
    const usualEn = LAYOUT_DISPLAY_NAMES[usualKey]?.en || usualKey;
    const usualHi = LAYOUT_DISPLAY_NAMES[usualKey]?.hi || usualKey;
    const supplierLabel = supplier.name || 'this supplier';
    checkItems.push({
      code: 'LAYOUT_MISMATCH',
      severity: 'ERROR',
      blocking: true,
      messageEn: `This file looks like ${detEn}, but ${supplierLabel} usually uses ${usualEn}. Confirm before committing.`,
      messageHi: `यह फ़ाइल ${detHi} जैसी दिखती है, लेकिन ${supplierLabel} आमतौर पर ${usualHi} का उपयोग करता है। कमिट करने से पहले पुष्टि करें।`,
      acknowledged: false,
    });
  }

  // Check A2: Wrong-layout protection
  if (matchedDrafts.length > 0) {
    const mathFailRatio = mathFailCount / matchedDrafts.length;
    const missingPktMrpRatio = missingPktsOrMrpCount / matchedDrafts.length;
    if (mathFailRatio > 0.3 || missingPktMrpRatio > 0.3 || hasTotalMismatch) {
      checkItems.push({
        code: 'WRONG_LAYOUT_SUSPECTED',
        severity: 'ERROR',
        blocking: true,
        messageEn:
          'This file may use a different layout: more than 30% of lines have math/packet/MRP issues or invoice totals do not match.',
        messageHi:
          'यह फ़ाइल किसी अलग लेआउट में हो सकती है: 30% से अधिक पंक्तियों में गणित/पैकेट/एमआरपी त्रुटि है या कुल योग मेल नहीं खाता।',
        acknowledged: false,
      });
    }
  }

  // Missing Subgroup flag summary notice (non-blocking at invoice level, per-line blocks visibility)
  const subgroupNeedsReviewCount = matchedDrafts.filter((l) =>
    l.flags.includes('SUBGROUP_NEEDS_REVIEW')
  ).length;
  if (subgroupNeedsReviewCount > 0) {
    checkItems.push({
      code: 'SUBGROUP_NEEDS_REVIEW',
      severity: 'WARNING',
      blocking: false,
      messageEn: `${subgroupNeedsReviewCount} line(s) need product subgroup review before becoming visible to retailers.`,
      messageHi: `${subgroupNeedsReviewCount} पंक्तियों के उत्पाद उप-समूह की समीक्षा आवश्यक है।`,
    });
  }

  // Check 2.7(c): Item-group summary table vs lines
  if (parsed.groupSummary && parsed.groupSummary.length > 0) {
    const totalGroupQty = parsed.groupSummary.reduce((acc, g) => acc + g.quantityUnits, 0);
    const totalLinesQty = matchedDrafts.reduce((acc, l) => acc + l.quantityUnits, 0);
    if (Math.abs(totalGroupQty - totalLinesQty) > 0.01) {
      checkItems.push({
        code: 'GROUP_SUMMARY_MISMATCH',
        severity: 'ERROR',
        blocking: true,
        messageEn: `Item-group summary total (${totalGroupQty} units) differs from parsed line quantities total (${totalLinesQty} units).`,
        messageHi: `समूह सारांश कुल मात्रा (${totalGroupQty}) और पंक्तियों की कुल मात्रा (${totalLinesQty}) मेल नहीं खाती।`,
        acknowledged: false,
      });
    } else {
      // Also verify each individual group against lines matching that group keyword if possible
      for (const grp of parsed.groupSummary) {
        const gNorm = normalizeDescriptionForMatch(grp.groupName);
        const matchingLines = matchedDrafts.filter((l) => {
          const sg = normalizeDescriptionForMatch(l.subGroup || '');
          const desc = normalizeDescriptionForMatch(l.descriptionPrinted);
          return sg.includes(gNorm) || gNorm.includes(sg) || desc.includes(gNorm);
        });
        if (matchingLines.length > 0) {
          const groupSum = matchingLines.reduce((acc, l) => acc + l.quantityUnits, 0);
          if (Math.abs(groupSum - grp.quantityUnits) > 0.01) {
            checkItems.push({
              code: 'GROUP_SUMMARY_MISMATCH',
              severity: 'ERROR',
              blocking: true,
              messageEn: `Group "${grp.groupName}" summary prints ${grp.quantityUnits} units, but matching lines sum to ${groupSum} units.`,
              messageHi: `समूह "${grp.groupName}" सारांश मात्रा ${grp.quantityUnits} है जबकि पंक्तियाँ ${groupSum} हैं।`,
              acknowledged: false,
            });
          }
        }
      }
    }
  }

  // Check 2.7(d): Duplicate reference number OR duplicate table fingerprint
  if (duplicateRefInv) {
    checkItems.push({
      code: 'DUPLICATE_REFERENCE',
      severity: 'ERROR',
      blocking: true,
      messageEn: `An active (${duplicateRefInv.status}) invoice with reference "${referenceNumber}" already exists for this supplier.`,
      messageHi: `इस सप्लायर के लिए संदर्भ संख्या "${referenceNumber}" पहले से दर्ज है।`,
      acknowledged: false,
    });
  }
  if (duplicateFpInv) {
    checkItems.push({
      code: 'DUPLICATE_FINGERPRINT',
      severity: 'ERROR',
      blocking: true,
      messageEn: `Identical line-item table fingerprint detected (previously imported as ${duplicateFpInv.status} under reference "${duplicateFpInv.reference_number}").`,
      messageHi: `समान तालिका फ़िंगरप्रिंट पहले भी संदर्भ "${duplicateFpInv.reference_number}" (${duplicateFpInv.status}) में आयात हो चुका है।`,
      acknowledged: false,
    });
  }

  // Check 2.7(f) & A4: Unbroken unique serial numbers (missing AND duplicate numbers)
  const missingSerials = parsed.missingSerialNumbers || [];
  const duplicateSerials = parsed.duplicateSerialNumbers || [];
  if (missingSerials.length > 0 || duplicateSerials.length > 0) {
    const enParts: string[] = [];
    const hiParts: string[] = [];
    if (missingSerials.length > 0) {
      enParts.push(`Missing serial(s): ${missingSerials.join(', ')}`);
      hiParts.push(`अनुपस्थित क्रम संख्या: ${missingSerials.join(', ')}`);
    }
    if (duplicateSerials.length > 0) {
      enParts.push(`Duplicate serial(s): ${duplicateSerials.join(', ')}`);
      hiParts.push(`दोहराई गई क्रम संख्या: ${duplicateSerials.join(', ')}`);
    }
    checkItems.push({
      code: 'SERIAL_GAP',
      severity: 'ERROR',
      blocking: true,
      messageEn: `Serial sequence issue. ${enParts.join('. ')}.`,
      messageHi: `क्रम संख्या में त्रुटि मिली। ${hiParts.join('। ')}।`,
      acknowledged: false,
    });
  }

  // Check A10 (Real-invoice Fix 2): Orphan values-only row with no preceding empty-values item blocks commit
  const unattachedValueRows = (parsed.unattachedValueRows || []).length > 0
    ? parsed.unattachedValueRows!
    : (parsed.ignoredNonItemRows || []).filter((r) => r.reason === 'UNATTACHED_VALUES' && !r.explained);
  if (unattachedValueRows.length > 0) {
    checkItems.push({
      code: 'UNATTACHED_VALUES',
      severity: 'ERROR',
      blocking: true,
      messageEn: `${unattachedValueRows.length} value row(s) had no serial number or description and could not attach to a preceding item — inspect the invoice before committing.`,
      messageHi: `बिल में ${unattachedValueRows.length} ऐसी मूल्य पंक्ति मिली जिसमें क्रम संख्या या विवरण नहीं था — कमिट से पहले जांचें।`,
      acknowledged: false,
    });
  }

  // Check A11: Reversible join safety — if any continuation join aborted to avoid dropping text, block commit
  const joinLossRows = (parsed.ignoredNonItemRows || []).filter(
    (r) => r.reason === 'JOIN_TEXT_LOSS' && !r.explained
  );
  if (joinLossRows.length > 0) {
    checkItems.push({
      code: 'JOIN_TEXT_LOSS',
      severity: 'ERROR',
      blocking: true,
      messageEn: `${joinLossRows.length} continuation row join(s) were rejected to prevent dropping description text — inspect the invoice before committing.`,
      messageHi: `पाठ खोने से बचाने के लिए ${joinLossRows.length} पंक्ति जोड़ अस्वीकार किए गए — कमिट से पहले बिल की जांच करें।`,
      acknowledged: false,
    });
  }

  // Check A3 & A9: Unexplained empty/fragment rows block commit
  const unexplainedRows = (parsed.ignoredNonItemRows || []).filter(
    (r) => !r.explained && r.reason !== 'UNATTACHED_VALUES' && r.reason !== 'JOIN_TEXT_LOSS'
  );
  if (unexplainedRows.length > 0) {
    checkItems.push({
      code: 'UNEXPLAINED_EMPTY_ROW',
      severity: 'ERROR',
      blocking: true,
      messageEn: `${unexplainedRows.length} unexplained fragment row(s) found in the invoice table — inspect and discard or acknowledge before commit.`,
      messageHi: `बिल तालिका में ${unexplainedRows.length} अस्पष्ट पंक्ति मिली है — कमिट से पहले जांचें या सत्यापित करें।`,
      acknowledged: false,
    });
  }

  const hasBlockingErrors = checkItems.some((c) => c.blocking);

  return {
    lines: matchedDrafts,
    checks: {
      items: checkItems,
      hasBlockingErrors,
      allErrorsAcknowledged: !hasBlockingErrors,
    },
  };
}

export async function learnSupplierAlias(params: {
  tenantId: string;
  supplierId: string;
  supplierItemCode?: string | null;
  descriptionPrinted: string;
  tenantProductId: string;
}) {
  const { tenantId, supplierId, supplierItemCode, descriptionPrinted, tenantProductId } = params;
  const cleanedDesc = normalizeDescriptionForMatch(descriptionPrinted);

  if (supplierItemCode && supplierItemCode.trim().length > 0) {
    const key = supplierItemCode.trim().toUpperCase();
    await prisma.supplierItemAlias.upsert({
      where: {
        tenant_id_supplier_id_match_type_match_key: {
          tenant_id: tenantId,
          supplier_id: supplierId,
          match_type: 'CODE',
          match_key: key,
        },
      },
      update: {
        tenant_product_id: tenantProductId,
        raw_code: supplierItemCode.trim(),
      },
      create: {
        tenant_id: tenantId,
        supplier_id: supplierId,
        match_type: 'CODE',
        match_key: key,
        raw_code: supplierItemCode.trim(),
        tenant_product_id: tenantProductId,
      },
    });
  }

  if (cleanedDesc) {
    await prisma.supplierItemAlias.upsert({
      where: {
        tenant_id_supplier_id_match_type_match_key: {
          tenant_id: tenantId,
          supplier_id: supplierId,
          match_type: 'DESCRIPTION',
          match_key: cleanedDesc,
        },
      },
      update: {
        tenant_product_id: tenantProductId,
        cleaned_description: cleanedDesc,
      },
      create: {
        tenant_id: tenantId,
        supplier_id: supplierId,
        match_type: 'DESCRIPTION',
        match_key: cleanedDesc,
        cleaned_description: cleanedDesc,
        tenant_product_id: tenantProductId,
      },
    });
  }
}
