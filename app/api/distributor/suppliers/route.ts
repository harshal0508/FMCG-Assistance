import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { authenticateDistributorRequest } from '@/lib/services/guard';
import { isAuthorizedForSensitiveAction } from '@/lib/services/session';
import { logAuditEvent } from '@/lib/services/audit';
import { Prisma, PrismaClient, Role } from '@prisma/client';
import { DEFAULT_TEMPLATE_PAGE_RULES, TemplateKey } from '@/lib/services/supplier-invoice/types';
import {
  createBrandUnique,
  findOrCreateBrandNormalized,
  findOrCreateBrandSubgroup,
  normalizePrefix,
} from '@/lib/services/supplier-invoice/subgroup-utils';

type DbClient = PrismaClient | Prisma.TransactionClient;

const VALID_TEMPLATES: TemplateKey[] = ['LAYOUT_A_EXPLICIT', 'LAYOUT_B_EMBEDDED', 'GENERIC_TABULAR'];

class SupplierValidationError extends Error {
  statusCode: number;
  code?: string;
  constructor(message: string, statusCode = 400, code?: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function resolveSupplierDefaultBrand(
  db: DbClient,
  params: {
    tenantId: string;
    mode?: string;
    defaultBrandId?: string | null;
    defaultBrandName?: string | null;
    multiBrand?: boolean;
  }
): Promise<{ defaultBrandId: string | null; multiBrand: boolean }> {
  const mode = typeof params.mode === 'string' ? params.mode.trim().toUpperCase() : '';
  if (mode === 'MULTI_BRAND' || params.multiBrand === true) {
    return { defaultBrandId: null, multiBrand: true };
  }
  if (mode === 'SAME_AS_SUPPLIER') {
    const brandName = (params.defaultBrandName || '').trim();
    if (!brandName) {
      throw new SupplierValidationError('Brand name is required for Same as supplier.', 400);
    }
    const brand = await findOrCreateBrandNormalized(db, {
      tenantId: params.tenantId,
      name: brandName,
    });
    return { defaultBrandId: brand.id, multiBrand: false };
  }
  if (mode === 'CREATE_NEW') {
    const brandName = (params.defaultBrandName || '').trim();
    if (!brandName) {
      throw new SupplierValidationError('New brand name is required.', 400);
    }
    try {
      const brand = await createBrandUnique(db, {
        tenantId: params.tenantId,
        name: brandName,
      });
      return { defaultBrandId: brand.id, multiBrand: false };
    } catch (err: any) {
      if (err?.statusCode === 409) {
        throw new SupplierValidationError(err.message, 409, 'BRAND_ALREADY_EXISTS');
      }
      throw err;
    }
  }

  const explicitId = typeof params.defaultBrandId === 'string' ? params.defaultBrandId.trim() : '';
  if (!explicitId) {
    throw new SupplierValidationError(
      'Default brand is required unless this supplier sells several brands.',
      400,
      'DEFAULT_BRAND_REQUIRED'
    );
  }
  const bCheck = await db.brand.findFirst({
    where: { id: explicitId, tenant_id: params.tenantId, is_active: true },
    select: { id: true },
  });
  if (!bCheck) {
    throw new SupplierValidationError('Selected default brand does not exist.', 400);
  }
  return { defaultBrandId: bCheck.id, multiBrand: false };
}

interface PrefixRuleInput {
  id?: string;
  prefix: string;
  subgroupId?: string | null;
  subgroupName?: string | null;
  brandOverrideId?: string | null;
}

function serializeSupplier(
  s: any,
  userNameMap: Map<string, string> = new Map(),
  committedCountMap: Map<string, number> = new Map()
) {
  return {
    id: s.id,
    name: s.name,
    templateKey: s.template_key,
    defaultBrandId: s.default_brand_id,
    defaultBrand: s.default_brand
      ? { id: s.default_brand.id, name: s.default_brand.name, hindiName: s.default_brand.hindi_name }
      : null,
    multiBrand: Boolean(s.multi_brand),
    isMultiBrand: Boolean(s.is_multi_brand || s.multi_brand),
    committedInvoiceCount: committedCountMap.get(s.id) ?? 0,
    prefixRules: Array.isArray(s.prefix_rules)
      ? s.prefix_rules.map((r: any) => ({
          id: r.id,
          prefix: r.prefix,
          normalizedPrefix: r.normalized_prefix,
          subgroupId: r.subgroup_id,
          subgroupName: r.subgroup?.name || null,
          subgroupHindiName: r.subgroup?.hindi_name || null,
          brandOverrideId: r.brand_override_id,
          brandOverrideName: r.brand_override?.name || null,
          needsReview: Boolean(r.needs_review),
        }))
      : [],
    layoutVersions: Array.isArray(s.layout_versions)
      ? s.layout_versions.map((lv: any) => ({
          id: lv.id,
          versionNumber: lv.version_number,
          baseTemplateKey: lv.base_template_key,
          createdByName: lv.created_by_user_id ? userNameMap.get(lv.created_by_user_id) || null : null,
          createdAt: lv.created_at,
        }))
      : [],
    brandPrefixMap: safeJsonParse(s.brand_prefix_map_json, {}),
    brandMarginMap: safeJsonParse(s.brand_margin_map_json, {}),
    abbreviations: safeJsonParse(s.abbreviations_json, {}),
    hasNeedsReviewRules:
      Array.isArray(s.prefix_rules) && s.prefix_rules.some((r: any) => Boolean(r.needs_review)),
    csvColumnMap: safeJsonParse(s.csv_column_map_json, {}),
    pageConfig: safeJsonParse(s.page_config_json, {}),
    defaultMarginPercent: s.default_margin_percent,
    isActive: s.is_active,
    invoiceCount: s._count?.invoices ?? 0,
    aliasCount: s._count?.aliases ?? 0,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
}

export async function GET(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const [suppliers, brands, subgroups, committedCounts] = await Promise.all([
      prisma.supplier.findMany({
        where: { tenant_id: auth.tenantId! },
        orderBy: { name: 'asc' },
        include: {
          default_brand: { select: { id: true, name: true, hindi_name: true } },
          prefix_rules: {
            orderBy: [{ needs_review: 'desc' }, { prefix: 'asc' }],
            include: {
              subgroup: { select: { id: true, brand_id: true, name: true, hindi_name: true } },
              brand_override: { select: { id: true, name: true, hindi_name: true } },
            },
          },
          layout_versions: {
            orderBy: { version_number: 'desc' },
          },
          _count: {
            select: {
              invoices: true,
              aliases: true,
            },
          },
        },
      }),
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
      prisma.supplierInvoice.groupBy({
        by: ['supplier_id'],
        where: { tenant_id: auth.tenantId!, status: 'COMMITTED' },
        _count: { _all: true },
      }),
    ]);

    const committedCountMap = new Map<string, number>(
      committedCounts.map((c) => [c.supplier_id, c._count._all])
    );

    const actorIds = Array.from(
      new Set(
        suppliers.flatMap((s) =>
          s.layout_versions.map((lv) => lv.created_by_user_id).filter(Boolean) as string[]
        )
      )
    );
    const actors =
      actorIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, name: true },
          })
        : [];
    const userNameMap = new Map(actors.map((u) => [u.id, u.name]));

    return NextResponse.json({
      suppliers: suppliers.map((s) => serializeSupplier(s, userNameMap, committedCountMap)),
      brands,
      subgroups: subgroups.map((sg) => ({
        id: sg.id,
        brandId: sg.brand_id,
        name: sg.name,
        normalizedName: sg.normalized_name,
        hindiName: sg.hindi_name,
      })),
    });
  } catch (err) {
    console.error('[GET /api/distributor/suppliers] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const body = await req.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const templateKey = (body.templateKey as TemplateKey) || 'LAYOUT_A_EXPLICIT';
    const rawDefaultBrandId = typeof body.defaultBrandId === 'string' ? body.defaultBrandId.trim() : '';
    const defaultBrandMode = typeof body.defaultBrandMode === 'string' ? body.defaultBrandMode.trim() : '';
    const defaultBrandName = typeof body.defaultBrandName === 'string' ? body.defaultBrandName.trim() : name;
    const requestedStrictMultiBrand = Boolean(body.multiBrand) || defaultBrandMode.toUpperCase() === 'MULTI_BRAND';
    const isMultiBrand = Boolean(body.isMultiBrand) || requestedStrictMultiBrand;
    const rawPrefixRules: PrefixRuleInput[] = Array.isArray(body.prefixRules) ? body.prefixRules : [];

    if (!name || name.length > 120) {
      return NextResponse.json({ error: 'Supplier name is required (max 120 characters).' }, { status: 400 });
    }

    if (!VALID_TEMPLATES.includes(templateKey)) {
      return NextResponse.json({ error: 'Invalid invoice template key.' }, { status: 400 });
    }

    // Enforce default_brand_id required unless multi_brand === true
    if (
      !requestedStrictMultiBrand &&
      defaultBrandMode.toUpperCase() !== 'SAME_AS_SUPPLIER' &&
      defaultBrandMode.toUpperCase() !== 'CREATE_NEW' &&
      !rawDefaultBrandId
    ) {
      return NextResponse.json(
        {
          error: 'Default brand is required unless this supplier sells several brands.',
          code: 'DEFAULT_BRAND_REQUIRED',
        },
        { status: 400 }
      );
    }

    const brandMarginMap = sanitizeMarginRecord(body.brandMarginMap);
    const abbreviationsMap = sanitizeAbbreviationsRecord(body.abbreviations);
    const csvColumnMap = body.csvColumnMap && typeof body.csvColumnMap === 'object' ? body.csvColumnMap : {};
    const defaultPageRules = DEFAULT_TEMPLATE_PAGE_RULES[templateKey];
    const pageConfig =
      body.pageConfig && typeof body.pageConfig === 'object'
        ? { ...defaultPageRules, ...body.pageConfig }
        : defaultPageRules;

    const defaultMarginPercent =
      body.defaultMarginPercent !== undefined && body.defaultMarginPercent !== null && body.defaultMarginPercent !== ''
        ? Number(body.defaultMarginPercent)
        : null;

    if (
      defaultMarginPercent !== null &&
      (!Number.isFinite(defaultMarginPercent) || defaultMarginPercent < 0 || defaultMarginPercent > 200)
    ) {
      return NextResponse.json({ error: 'Default margin percentage must be between 0 and 200.' }, { status: 400 });
    }

    const overrideBrandIds = rawPrefixRules
      .map((r) => (isMultiBrand && typeof r.brandOverrideId === 'string' ? r.brandOverrideId.trim() : ''))
      .filter(Boolean);
    const referencedBrandIds = Array.from(
      new Set([...(rawDefaultBrandId ? [rawDefaultBrandId] : []), ...overrideBrandIds, ...Object.keys(brandMarginMap)])
    ).filter(Boolean);
    if (referencedBrandIds.length > 0) {
      const validBrands = await prisma.brand.findMany({
        where: { tenant_id: auth.tenantId!, id: { in: referencedBrandIds } },
        select: { id: true },
      });
      if (validBrands.length !== referencedBrandIds.length) {
        return NextResponse.json({ error: 'One or more brand mappings reference invalid brands.' }, { status: 400 });
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      const brandResolution = await resolveSupplierDefaultBrand(tx, {
        tenantId: auth.tenantId!,
        mode: defaultBrandMode || (requestedStrictMultiBrand ? 'MULTI_BRAND' : 'EXISTING'),
        defaultBrandId: rawDefaultBrandId,
        defaultBrandName,
        multiBrand: requestedStrictMultiBrand,
      });

      const legacyPrefixMap: Record<string, string> = {};
      const resolvedRules: {
        tenant_id: string;
        prefix: string;
        normalized_prefix: string;
        subgroup_id: string;
        brand_override_id: string | null;
        needs_review: boolean;
      }[] = [];

      const seenNormPrefixes = new Set<string>();
      for (const r of rawPrefixRules) {
        const prefixDisplay = typeof r.prefix === 'string' ? r.prefix.trim().replace(/\s+/g, ' ') : '';
        const normPref = normalizePrefix(prefixDisplay);
        if (!normPref || seenNormPrefixes.has(normPref)) continue;
        seenNormPrefixes.add(normPref);

        const brandOverrideId =
          (isMultiBrand || brandResolution.multiBrand) &&
          typeof r.brandOverrideId === 'string' &&
          r.brandOverrideId.trim()
            ? r.brandOverrideId.trim()
            : null;
        const targetBrandId = brandOverrideId || brandResolution.defaultBrandId;
        if (!targetBrandId) {
          throw new SupplierValidationError(
            `Select a brand for prefix "${prefixDisplay}".`,
            400
          );
        }

        let resolvedSubgroupId: string;
        if (typeof r.subgroupId === 'string' && r.subgroupId.trim()) {
          const sg = await tx.brandSubgroup.findFirst({
            where: { id: r.subgroupId.trim(), tenant_id: auth.tenantId!, brand_id: targetBrandId },
          });
          if (!sg) {
            throw new Error(`Invalid subgroup selected for prefix "${prefixDisplay}".`);
          }
          resolvedSubgroupId = sg.id;
        } else if (typeof r.subgroupName === 'string' && r.subgroupName.trim()) {
          const sg = await findOrCreateBrandSubgroup(tx, {
            tenantId: auth.tenantId!,
            brandId: targetBrandId,
            name: r.subgroupName,
          });
          resolvedSubgroupId = sg.id;
        } else {
          throw new Error(`Product group (subgroup) is required for prefix "${prefixDisplay}".`);
        }

        legacyPrefixMap[prefixDisplay.toUpperCase()] = targetBrandId;
        resolvedRules.push({
          tenant_id: auth.tenantId!,
          prefix: prefixDisplay,
          normalized_prefix: normPref,
          subgroup_id: resolvedSubgroupId,
          brand_override_id: brandOverrideId,
          needs_review: false,
        });
      }

      return tx.supplier.create({
        data: {
          tenant_id: auth.tenantId!,
          name,
          default_brand_id: brandResolution.defaultBrandId,
          multi_brand: brandResolution.multiBrand,
          is_multi_brand: isMultiBrand || brandResolution.multiBrand,
          template_key: templateKey,
          brand_prefix_map_json: JSON.stringify(legacyPrefixMap),
          brand_margin_map_json: JSON.stringify(brandMarginMap),
          abbreviations_json: JSON.stringify(abbreviationsMap),
          csv_column_map_json: JSON.stringify(csvColumnMap),
          page_config_json: JSON.stringify(pageConfig),
          default_margin_percent: defaultMarginPercent,
          prefix_rules: resolvedRules.length > 0 ? { create: resolvedRules } : undefined,
        },
        include: {
          default_brand: { select: { id: true, name: true, hindi_name: true } },
          prefix_rules: {
            orderBy: { prefix: 'asc' },
            include: {
              subgroup: { select: { id: true, brand_id: true, name: true, hindi_name: true } },
              brand_override: { select: { id: true, name: true, hindi_name: true } },
            },
          },
          layout_versions: {
            orderBy: { version_number: 'desc' },
          },
        },
      });
    });

    await logAuditEvent({
      tenantId: auth.tenantId!,
      actorUserId: auth.userId!,
      action: 'SUPPLIER_CREATED',
      targetEntity: 'Supplier',
      targetId: created.id,
      afterState: {
        name: created.name,
        defaultBrandId: created.default_brand_id,
        isMultiBrand: created.is_multi_brand,
        prefixRulesCount: created.prefix_rules.length,
      },
    });

    return NextResponse.json({
      success: true,
      supplier: serializeSupplier(created),
    });
  } catch (err: any) {
    if (err instanceof SupplierValidationError) {
      return NextResponse.json(
        { error: err.message, ...(err.code ? { code: err.code } : {}) },
        { status: err.statusCode }
      );
    }
    if (err?.code === 'P2002') {
      return NextResponse.json({ error: 'A supplier or brand with this name already exists.' }, { status: 409 });
    }
    if (
      err?.message &&
      (err.message.includes('Invalid subgroup') ||
        err.message.includes('required for prefix') ||
        err.message.includes('Subgroup name'))
    ) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error('[POST /api/distributor/suppliers] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await authenticateDistributorRequest(req, { requiredRole: Role.OWNER });
  if (!auth.authorized) return auth.response!;

  try {
    const body = await req.json();
    const id = typeof body.id === 'string' ? body.id : '';
    if (!id) {
      return NextResponse.json({ error: 'Supplier id is required.' }, { status: 400 });
    }

    const existing = await prisma.supplier.findFirst({
      where: { id, tenant_id: auth.tenantId! },
      include: {
        default_brand: { select: { id: true, name: true } },
        prefix_rules: {
          include: {
            brand_override: { select: { id: true, name: true } },
            subgroup: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Supplier not found.' }, { status: 404 });
    }

    // Special action: Reset all NEEDS_REVIEW migrated prefix rules (audited deletion)
    if (body.action === 'RESET_NEEDS_REVIEW_RULES' || body.resetNeedsReviewRules === true) {
      const rulesToDelete = existing.prefix_rules.filter((r) => r.needs_review);
      if (rulesToDelete.length > 0) {
        await prisma.$transaction(async (tx) => {
          await tx.supplierPrefixRule.deleteMany({
            where: {
              tenant_id: auth.tenantId!,
              supplier_id: existing.id,
              needs_review: true,
            },
          });
          const remaining = existing.prefix_rules.filter((r) => !r.needs_review);
          const nextMap: Record<string, string> = {};
          for (const rem of remaining) {
            const b = rem.brand_override_id || existing.default_brand_id;
            if (b) nextMap[rem.prefix.toUpperCase()] = b;
          }
          await tx.supplier.update({
            where: { id: existing.id },
            data: { brand_prefix_map_json: JSON.stringify(nextMap) },
          });
        });

        await logAuditEvent({
          tenantId: auth.tenantId!,
          actorUserId: auth.userId!,
          action: 'SUPPLIER_NEEDS_REVIEW_RULES_RESET',
          targetEntity: 'Supplier',
          targetId: existing.id,
          afterState: {
            deletedCount: rulesToDelete.length,
            deletedRules: rulesToDelete.map((r) => ({
              prefix: r.prefix,
              brandOverrideId: r.brand_override_id,
              brandOverrideName: r.brand_override?.name || null,
            })),
          },
        });
      }

      const [refreshed, committedCount] = await Promise.all([
        prisma.supplier.findUnique({
          where: { id: existing.id },
          include: {
            default_brand: { select: { id: true, name: true, hindi_name: true } },
            prefix_rules: {
              orderBy: [{ needs_review: 'desc' }, { prefix: 'asc' }],
              include: {
                subgroup: { select: { id: true, brand_id: true, name: true, hindi_name: true } },
                brand_override: { select: { id: true, name: true, hindi_name: true } },
              },
            },
            layout_versions: { orderBy: { version_number: 'desc' } },
            _count: { select: { invoices: true, aliases: true } },
          },
        }),
        prisma.supplierInvoice.count({
          where: { tenant_id: auth.tenantId!, supplier_id: existing.id, status: 'COMMITTED' },
        }),
      ]);

      return NextResponse.json({
        success: true,
        deletedCount: rulesToDelete.length,
        supplier: serializeSupplier(refreshed, new Map(), new Map([[existing.id, committedCount]])),
      });
    }

    const updateData: any = {};

    if (typeof body.name === 'string') {
      const trimmed = body.name.trim();
      if (!trimmed || trimmed.length > 120) {
        return NextResponse.json({ error: 'Supplier name cannot be empty.' }, { status: 400 });
      }
      updateData.name = trimmed;
    }

    let effectiveDefaultBrandId = existing.default_brand_id;
    let effectiveStrictMultiBrand = Boolean(existing.multi_brand);
    let effectiveMultiBrand = Boolean(existing.is_multi_brand || existing.multi_brand);

    const hasBrandConfigChange =
      body.defaultBrandMode !== undefined ||
      body.defaultBrandId !== undefined ||
      body.multiBrand !== undefined;

    let pendingBrandModeInput: {
      mode?: string;
      defaultBrandId?: string | null;
      defaultBrandName?: string | null;
      multiBrand?: boolean;
    } | null = null;

    if (hasBrandConfigChange) {
      const modeRaw = typeof body.defaultBrandMode === 'string' ? body.defaultBrandMode.trim().toUpperCase() : '';
      const reqStrictMulti = Boolean(body.multiBrand) || modeRaw === 'MULTI_BRAND';
      const fallbackSupplierName = typeof updateData.name === 'string' ? updateData.name : existing.name;
      const brandNameInput =
        typeof body.defaultBrandName === 'string' && body.defaultBrandName.trim()
          ? body.defaultBrandName.trim()
          : modeRaw === 'SAME_AS_SUPPLIER'
          ? fallbackSupplierName
          : '';

      if (!reqStrictMulti && !modeRaw && typeof body.defaultBrandId === 'string' && !body.defaultBrandId.trim()) {
        return NextResponse.json(
          { error: 'Default brand cannot be empty unless supplier sells several brands.' },
          { status: 400 }
        );
      }

      // Check whether this change modifies an already-used supplier (one with committed invoices)
      const normExistingBrand = (existing.default_brand?.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const normRequestedBrand = brandNameInput.trim().replace(/\s+/g, ' ').toLowerCase();
      const willChangeDefaultBrand =
        reqStrictMulti !== Boolean(existing.multi_brand) ||
        (reqStrictMulti
          ? Boolean(existing.default_brand_id !== null)
          : modeRaw === 'CREATE_NEW'
          ? true
          : modeRaw === 'SAME_AS_SUPPLIER'
          ? !existing.default_brand_id || normRequestedBrand !== normExistingBrand
          : typeof body.defaultBrandId === 'string' && body.defaultBrandId.trim() !== (existing.default_brand_id || ''));

      if (willChangeDefaultBrand) {
        const committedCount = await prisma.supplierInvoice.count({
          where: { tenant_id: auth.tenantId!, supplier_id: existing.id, status: 'COMMITTED' },
        });
        if (committedCount > 0) {
          if (!auth.sessionData || !isAuthorizedForSensitiveAction(auth.sessionData.session)) {
            return NextResponse.json(
              {
                error: 'Changing the default brand of a supplier with committed invoices requires recent PIN verification.',
                requiresPinVerification: true,
                code: 'PIN_REQUIRED_FOR_SENSITIVE_ACTION',
              },
              { status: 403 }
            );
          }
        }
      }

      pendingBrandModeInput = {
        mode: modeRaw || undefined,
        defaultBrandId: typeof body.defaultBrandId === 'string' ? body.defaultBrandId : undefined,
        defaultBrandName: brandNameInput,
        multiBrand: reqStrictMulti,
      };
    }

    if (typeof body.isMultiBrand === 'boolean' && !pendingBrandModeInput?.multiBrand) {
      effectiveMultiBrand = body.isMultiBrand;
      updateData.is_multi_brand = body.isMultiBrand;
    }

    if (body.templateKey !== undefined) {
      if (!VALID_TEMPLATES.includes(body.templateKey)) {
        return NextResponse.json({ error: 'Invalid invoice template key.' }, { status: 400 });
      }
      updateData.template_key = body.templateKey;
    }

    if (body.brandMarginMap !== undefined) {
      const sanitized = sanitizeMarginRecord(body.brandMarginMap);
      const brandIds = Object.keys(sanitized);
      if (brandIds.length > 0) {
        const count = await prisma.brand.count({
          where: { tenant_id: auth.tenantId!, id: { in: brandIds } },
        });
        if (count !== brandIds.length) {
          return NextResponse.json({ error: 'Invalid brandId in brandMarginMap.' }, { status: 400 });
        }
      }
      updateData.brand_margin_map_json = JSON.stringify(sanitized);
    }

    if (body.abbreviations !== undefined) {
      updateData.abbreviations_json = JSON.stringify(
        sanitizeAbbreviationsRecord(body.abbreviations)
      );
    }

    if (body.csvColumnMap !== undefined && typeof body.csvColumnMap === 'object') {
      updateData.csv_column_map_json = JSON.stringify(body.csvColumnMap);
    }

    if (body.pageConfig !== undefined && typeof body.pageConfig === 'object') {
      const curConfig = safeJsonParse(existing.page_config_json, {});
      updateData.page_config_json = JSON.stringify({ ...curConfig, ...body.pageConfig });
    }

    if (body.defaultMarginPercent !== undefined) {
      if (body.defaultMarginPercent === null || body.defaultMarginPercent === '') {
        updateData.default_margin_percent = null;
      } else {
        const val = Number(body.defaultMarginPercent);
        if (!Number.isFinite(val) || val < 0 || val > 200) {
          return NextResponse.json({ error: 'Default margin percentage must be 0–200.' }, { status: 400 });
        }
        updateData.default_margin_percent = val;
      }
    }

    if (typeof body.isActive === 'boolean') {
      updateData.is_active = body.isActive;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (pendingBrandModeInput) {
        const resolved = await resolveSupplierDefaultBrand(tx, {
          tenantId: auth.tenantId!,
          ...pendingBrandModeInput,
        });
        effectiveDefaultBrandId = resolved.defaultBrandId;
        effectiveStrictMultiBrand = resolved.multiBrand;
        updateData.default_brand_id = resolved.defaultBrandId;
        updateData.multi_brand = resolved.multiBrand;
        if (resolved.multiBrand) {
          effectiveMultiBrand = true;
          updateData.is_multi_brand = true;
        }
      }

      if (!effectiveStrictMultiBrand && !effectiveDefaultBrandId) {
        throw new SupplierValidationError(
          'Default brand is required unless this supplier sells several brands.',
          400,
          'DEFAULT_BRAND_REQUIRED'
        );
      }

      // Case 1: Full replacement of prefix rules (from Edit Supplier modal)
      if (Array.isArray(body.prefixRules)) {
        const rulesInput: PrefixRuleInput[] = body.prefixRules;
        await tx.supplierPrefixRule.deleteMany({
          where: { tenant_id: auth.tenantId!, supplier_id: existing.id },
        });

        const legacyPrefixMap: Record<string, string> = {};
        const seen = new Set<string>();
        for (const r of rulesInput) {
          const prefixDisplay = typeof r.prefix === 'string' ? r.prefix.trim().replace(/\s+/g, ' ') : '';
          const normPref = normalizePrefix(prefixDisplay);
          if (!normPref || seen.has(normPref)) continue;
          seen.add(normPref);

          const brandOverrideId =
            effectiveMultiBrand && typeof r.brandOverrideId === 'string' && r.brandOverrideId.trim()
              ? r.brandOverrideId.trim()
              : null;
          const targetBrandId = brandOverrideId || effectiveDefaultBrandId;
          if (!targetBrandId) {
            throw new Error('Default brand must be set before saving prefix rules.');
          }

          let resolvedSubgroupId: string | null = null;
          if (typeof r.subgroupId === 'string' && r.subgroupId.trim()) {
            const sg = await tx.brandSubgroup.findFirst({
              where: { id: r.subgroupId.trim(), tenant_id: auth.tenantId!, brand_id: targetBrandId },
            });
            if (!sg) {
              throw new Error(`Invalid subgroup selected for prefix "${prefixDisplay}".`);
            }
            resolvedSubgroupId = sg.id;
          } else if (typeof r.subgroupName === 'string' && r.subgroupName.trim()) {
            const sg = await findOrCreateBrandSubgroup(tx, {
              tenantId: auth.tenantId!,
              brandId: targetBrandId,
              name: r.subgroupName,
            });
            resolvedSubgroupId = sg.id;
          }

          if (resolvedSubgroupId) {
            legacyPrefixMap[prefixDisplay.toUpperCase()] = targetBrandId;
          }

          await tx.supplierPrefixRule.create({
            data: {
              tenant_id: auth.tenantId!,
              supplier_id: existing.id,
              prefix: prefixDisplay,
              normalized_prefix: normPref,
              subgroup_id: resolvedSubgroupId,
              brand_override_id: brandOverrideId,
              needs_review: !resolvedSubgroupId,
            },
          });
        }
        updateData.brand_prefix_map_json = JSON.stringify(legacyPrefixMap);
      }

      // Case 2: Incremental upsert of one prefix rule ("remember this for future invoices" from Review Grid B4)
      if (body.addPrefixRule && typeof body.addPrefixRule === 'object') {
        const r = body.addPrefixRule as PrefixRuleInput;
        const prefixDisplay = typeof r.prefix === 'string' ? r.prefix.trim().replace(/\s+/g, ' ') : '';
        const normPref = normalizePrefix(prefixDisplay);
        if (!normPref) {
          throw new Error('Prefix cannot be empty.');
        }

        const brandOverrideId =
          typeof r.brandOverrideId === 'string' &&
          r.brandOverrideId.trim() &&
          r.brandOverrideId.trim() !== effectiveDefaultBrandId
            ? r.brandOverrideId.trim()
            : null;
        const targetBrandId = brandOverrideId || effectiveDefaultBrandId;
        if (!targetBrandId) {
          throw new Error('A brand is required to remember a prefix rule.');
        }

        if (brandOverrideId) {
          const bCheck = await tx.brand.findFirst({
            where: { id: brandOverrideId, tenant_id: auth.tenantId!, is_active: true },
          });
          if (!bCheck) throw new Error('Invalid brand override.');
          updateData.is_multi_brand = true;
        }

        let resolvedSubgroupId: string;
        if (typeof r.subgroupId === 'string' && r.subgroupId.trim()) {
          const sg = await tx.brandSubgroup.findFirst({
            where: { id: r.subgroupId.trim(), tenant_id: auth.tenantId!, brand_id: targetBrandId },
          });
          if (!sg) throw new Error('Invalid subgroup for selected brand.');
          resolvedSubgroupId = sg.id;
        } else if (typeof r.subgroupName === 'string' && r.subgroupName.trim()) {
          const sg = await findOrCreateBrandSubgroup(tx, {
            tenantId: auth.tenantId!,
            brandId: targetBrandId,
            name: r.subgroupName,
          });
          resolvedSubgroupId = sg.id;
        } else {
          throw new Error('Product group (subgroup) is required.');
        }

        await tx.supplierPrefixRule.upsert({
          where: {
            tenant_id_supplier_id_normalized_prefix: {
              tenant_id: auth.tenantId!,
              supplier_id: existing.id,
              normalized_prefix: normPref,
            },
          },
          update: {
            prefix: prefixDisplay,
            subgroup_id: resolvedSubgroupId,
            brand_override_id: brandOverrideId,
            needs_review: false,
          },
          create: {
            tenant_id: auth.tenantId!,
            supplier_id: existing.id,
            prefix: prefixDisplay,
            normalized_prefix: normPref,
            subgroup_id: resolvedSubgroupId,
            brand_override_id: brandOverrideId,
            needs_review: false,
          },
        });
      }

      return tx.supplier.update({
        where: { id: existing.id },
        data: updateData,
        include: {
          default_brand: { select: { id: true, name: true, hindi_name: true } },
          prefix_rules: {
            orderBy: [{ needs_review: 'desc' }, { prefix: 'asc' }],
            include: {
              subgroup: { select: { id: true, brand_id: true, name: true, hindi_name: true } },
              brand_override: { select: { id: true, name: true, hindi_name: true } },
            },
          },
          layout_versions: {
            orderBy: { version_number: 'desc' },
          },
          _count: { select: { invoices: true, aliases: true } },
        },
      });
    });

    const committedCountAfter = await prisma.supplierInvoice.count({
      where: { tenant_id: auth.tenantId!, supplier_id: updated.id, status: 'COMMITTED' },
    });

    await logAuditEvent({
      tenantId: auth.tenantId!,
      actorUserId: auth.userId!,
      action: 'SUPPLIER_UPDATED',
      targetEntity: 'Supplier',
      targetId: updated.id,
      afterState: {
        name: updated.name,
        defaultBrandId: updated.default_brand_id,
        multiBrand: updated.multi_brand,
        isMultiBrand: updated.is_multi_brand,
        templateKey: updated.template_key,
        isActive: updated.is_active,
      },
    });

    const defaultBrandChanged =
      updated.default_brand_id !== existing.default_brand_id ||
      updated.multi_brand !== existing.multi_brand;
    const needsReviewRules = defaultBrandChanged
      ? updated.prefix_rules
          .filter((r: any) => r.needs_review)
          .map((r: any) => ({
            id: r.id,
            prefix: r.prefix,
            brandOverrideId: r.brand_override_id,
            brandOverrideName: r.brand_override?.name || null,
            subgroupName: r.subgroup?.name || null,
          }))
      : [];

    return NextResponse.json({
      success: true,
      supplier: serializeSupplier(updated, new Map(), new Map([[updated.id, committedCountAfter]])),
      needsReviewRules,
    });
  } catch (err: any) {
    if (err instanceof SupplierValidationError) {
      return NextResponse.json(
        { error: err.message, ...(err.code ? { code: err.code } : {}) },
        { status: err.statusCode }
      );
    }
    if (err?.code === 'P2002') {
      return NextResponse.json({ error: 'Another supplier already uses that name.' }, { status: 409 });
    }
    if (
      err?.message &&
      (err.message.includes('Invalid') ||
        err.message.includes('required') ||
        err.message.includes('empty') ||
        err.message.includes('Default brand'))
    ) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error('[PATCH /api/distributor/suppliers] Error:', err);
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

function sanitizeMarginRecord(input: unknown): Record<string, number> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(input)) {
    const key = String(k).trim();
    const val = Number(v);
    if (key && Number.isFinite(val) && val >= 0 && val <= 200) {
      out[key] = val;
    }
  }
  return out;
}

function sanitizeAbbreviationsRecord(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    const key = String(k).trim().replace(/\s+/g, ' ');
    const val = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
    if (key && val && key.length <= 40 && val.length <= 100) {
      out[key] = val;
    }
  }
  return out;
}
