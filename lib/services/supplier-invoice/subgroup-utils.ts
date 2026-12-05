/**
 * Brand Subgroup Normalization, Prefix Normalization & Lookup Helpers
 */

import { Prisma, PrismaClient } from '@prisma/client';

type DbClient = PrismaClient | Prisma.TransactionClient;

export function normalizeSubgroupName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function formatSubgroupDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

export function normalizePrefix(prefix: string): string {
  return prefix.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeBrandName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function formatBrandDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

export async function findNormalizedBrand(
  db: DbClient,
  tenantId: string,
  rawName: string
) {
  const norm = normalizeBrandName(rawName);
  if (!norm) return null;
  const allBrands = await db.brand.findMany({
    where: { tenant_id: tenantId },
  });
  return allBrands.find((b) => normalizeBrandName(b.name) === norm) || null;
}

/**
 * Reuses an existing brand matching normalized name (case-insensitive, whitespace-collapsed)
 * or creates it if none exists ("Same as supplier").
 */
export async function findOrCreateBrandNormalized(
  db: DbClient,
  params: { tenantId: string; name: string; hindiName?: string | null }
) {
  const displayName = formatBrandDisplayName(params.name);
  if (!displayName) {
    throw new Error('Brand name cannot be empty.');
  }
  const existing = await findNormalizedBrand(db, params.tenantId, displayName);
  if (existing) {
    if (!existing.is_active) {
      return db.brand.update({
        where: { id: existing.id },
        data: { is_active: true },
      });
    }
    return existing;
  }
  return db.brand.create({
    data: {
      tenant_id: params.tenantId,
      name: displayName,
      hindi_name: params.hindiName ? params.hindiName.trim() : null,
      is_active: true,
    },
  });
}

/**
 * Creates a new brand using Inventory uniqueness rules (case-insensitive,
 * whitespace-normalized unique per distributor). Rejects duplicates cleanly.
 */
export async function createBrandUnique(
  db: DbClient,
  params: { tenantId: string; name: string; hindiName?: string | null; sortOrder?: number }
) {
  const displayName = formatBrandDisplayName(params.name);
  if (!displayName) {
    const err: any = new Error('Brand name is required.');
    err.statusCode = 400;
    throw err;
  }
  const existing = await findNormalizedBrand(db, params.tenantId, displayName);
  if (existing) {
    const err: any = new Error(`Brand "${existing.name}" already exists for this distributor.`);
    err.code = 'BRAND_ALREADY_EXISTS';
    err.statusCode = 409;
    throw err;
  }
  return db.brand.create({
    data: {
      tenant_id: params.tenantId,
      name: displayName,
      hindi_name: params.hindiName ? params.hindiName.trim() : null,
      sort_order: typeof params.sortOrder === 'number' ? params.sortOrder : 0,
      is_active: true,
    },
  });
}

export interface BrandSubgroupRef {
  id: string;
  brand_id: string;
  name: string;
  normalized_name: string;
}

/**
 * Suggests an existing subgroup of `brandId` ONLY when the longest known prefix
 * or the first word of `description` matches an existing active subgroup of that brand.
 * Never fabricates a subgroup from the first two words of a description.
 */
export function suggestExistingBrandSubgroup(params: {
  description: string;
  brandId: string | null | undefined;
  existingSubgroups: BrandSubgroupRef[];
  longestKnownPrefix?: string | null;
}): { id: string; name: string } | null {
  if (!params.brandId || params.existingSubgroups.length === 0) return null;
  const brandSubgroups = params.existingSubgroups.filter(
    (sg) => sg.brand_id === params.brandId
  );
  if (brandSubgroups.length === 0) return null;

  const byNorm = new Map(
    brandSubgroups.map((sg) => [normalizeSubgroupName(sg.normalized_name || sg.name), sg])
  );

  if (params.longestKnownPrefix) {
    const prefNorm = normalizeSubgroupName(params.longestKnownPrefix);
    const prefMatch = byNorm.get(prefNorm);
    if (prefMatch) return { id: prefMatch.id, name: prefMatch.name };
  }

  const firstWordRaw = params.description.trim().replace(/\s+/g, ' ').split(/[\s\-_:]+/)[0] || '';
  if (firstWordRaw) {
    const firstWordNorm = normalizeSubgroupName(firstWordRaw.replace(/[^a-zA-Z0-9]/g, ''));
    if (firstWordNorm) {
      const wordMatch = byNorm.get(firstWordNorm);
      if (wordMatch) return { id: wordMatch.id, name: wordMatch.name };
    }
  }

  return null;
}

export function suggestSubgroupFromDescription(
  description: string,
  brandSubgroups: BrandSubgroupRef[] = [],
  brandId?: string | null,
  longestKnownPrefix?: string | null
): string | null {
  if (!brandId || brandSubgroups.length === 0) return null;
  return (
    suggestExistingBrandSubgroup({
      description,
      brandId,
      existingSubgroups: brandSubgroups,
      longestKnownPrefix,
    })?.name ?? null
  );
}

export async function findOrCreateBrandSubgroup(
  db: DbClient,
  params: {
    tenantId: string;
    brandId: string;
    name: string;
    hindiName?: string | null;
  }
) {
  const displayName = formatSubgroupDisplayName(params.name);
  const normalizedName = normalizeSubgroupName(displayName);
  if (!displayName || !normalizedName) {
    throw new Error('Subgroup name cannot be empty.');
  }

  return db.brandSubgroup.upsert({
    where: {
      tenant_id_brand_id_normalized_name: {
        tenant_id: params.tenantId,
        brand_id: params.brandId,
        normalized_name: normalizedName,
      },
    },
    update: {
      is_active: true,
      ...(params.hindiName ? { hindi_name: params.hindiName.trim() } : {}),
    },
    create: {
      tenant_id: params.tenantId,
      brand_id: params.brandId,
      name: displayName,
      normalized_name: normalizedName,
      hindi_name: params.hindiName ? params.hindiName.trim() : null,
      is_active: true,
    },
  });
}
