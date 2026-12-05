-- Part B1 & Part C3: Brand Hierarchy (brand_subgroups, supplier default brand, prefix rules),
-- Supplier Layout Versioning (supplier_layout_versions), Nullable Invoice Total, and RLS Enforcement.

-- 1. Create brand_subgroups
CREATE TABLE IF NOT EXISTS "brand_subgroups" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "brand_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "normalized_name" TEXT NOT NULL,
  "hindi_name" TEXT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "brand_subgroups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "brand_subgroups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "brand_subgroups_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "brand_subgroups_tenant_id_brand_id_normalized_name_key"
  ON "brand_subgroups"("tenant_id", "brand_id", "normalized_name");
CREATE INDEX IF NOT EXISTS "brand_subgroups_tenant_id_brand_id_idx"
  ON "brand_subgroups"("tenant_id", "brand_id");

ALTER TABLE "brand_subgroups" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "brand_subgroups" FROM anon, authenticated;

-- 2. Add subgroup_id and packets_per_unit on tenant_products and backfill normalized brand_subgroups
ALTER TABLE "tenant_products"
  ADD COLUMN IF NOT EXISTS "subgroup_id" TEXT,
  ADD COLUMN IF NOT EXISTS "packets_per_unit" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tenant_products_subgroup_id_fkey'
  ) THEN
    ALTER TABLE "tenant_products"
      ADD CONSTRAINT "tenant_products_subgroup_id_fkey"
      FOREIGN KEY ("subgroup_id") REFERENCES "brand_subgroups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "tenant_products_tenant_id_subgroup_id_idx"
  ON "tenant_products"("tenant_id", "subgroup_id");

-- Backfill brand_subgroups from existing tenant_products.sub_group strings
WITH distinct_groups AS (
  SELECT DISTINCT
    "tenant_id",
    "brand_id",
    btrim(regexp_replace("sub_group", '\s+', ' ', 'g')) AS clean_name,
    lower(btrim(regexp_replace("sub_group", '\s+', ' ', 'g'))) AS norm_name
  FROM "tenant_products"
  WHERE "brand_id" IS NOT NULL
    AND "sub_group" IS NOT NULL
    AND btrim(regexp_replace("sub_group", '\s+', ' ', 'g')) <> ''
)
INSERT INTO "brand_subgroups" ("id", "tenant_id", "brand_id", "name", "normalized_name", "updated_at")
SELECT
  'bsg_' || md5("tenant_id" || ':' || "brand_id" || ':' || norm_name),
  "tenant_id",
  "brand_id",
  clean_name,
  norm_name,
  CURRENT_TIMESTAMP
FROM distinct_groups
ON CONFLICT ("tenant_id", "brand_id", "normalized_name") DO NOTHING;

UPDATE "tenant_products" tp
SET
  "subgroup_id" = bsg."id",
  "sub_group" = bsg."name"
FROM "brand_subgroups" bsg
WHERE tp."tenant_id" = bsg."tenant_id"
  AND tp."brand_id" = bsg."brand_id"
  AND tp."sub_group" IS NOT NULL
  AND lower(btrim(regexp_replace(tp."sub_group", '\s+', ' ', 'g'))) = bsg."normalized_name"
  AND tp."subgroup_id" IS NULL;

-- 3. Update suppliers with default_brand_id and is_multi_brand
ALTER TABLE "suppliers"
  ADD COLUMN IF NOT EXISTS "default_brand_id" TEXT,
  ADD COLUMN IF NOT EXISTS "is_multi_brand" BOOLEAN NOT NULL DEFAULT false,
  ALTER COLUMN "template_key" SET DEFAULT 'LAYOUT_A_EXPLICIT';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_default_brand_id_fkey'
  ) THEN
    ALTER TABLE "suppliers"
      ADD CONSTRAINT "suppliers_default_brand_id_fkey"
      FOREIGN KEY ("default_brand_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 4. Create supplier_prefix_rules and migrate legacy brand_prefix_map_json rules safely
-- Existing rules keep old brand as brand_override_id, leave subgroup_id NULL, and set needs_review = true (no guessing)
CREATE TABLE IF NOT EXISTS "supplier_prefix_rules" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "supplier_id" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "normalized_prefix" TEXT NOT NULL,
  "subgroup_id" TEXT,
  "brand_override_id" TEXT,
  "needs_review" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "supplier_prefix_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_prefix_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "supplier_prefix_rules_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "supplier_prefix_rules_subgroup_id_fkey" FOREIGN KEY ("subgroup_id") REFERENCES "brand_subgroups"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "supplier_prefix_rules_brand_override_id_fkey" FOREIGN KEY ("brand_override_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "supplier_prefix_rules_tenant_id_supplier_id_normalized_prefix_key"
  ON "supplier_prefix_rules"("tenant_id", "supplier_id", "normalized_prefix");
CREATE INDEX IF NOT EXISTS "supplier_prefix_rules_tenant_id_supplier_id_idx"
  ON "supplier_prefix_rules"("tenant_id", "supplier_id");

ALTER TABLE "supplier_prefix_rules" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "supplier_prefix_rules" FROM anon, authenticated;

-- Migrate existing suppliers.brand_prefix_map_json entries safely without auto-guessing subgroup
INSERT INTO "supplier_prefix_rules" ("id", "tenant_id", "supplier_id", "prefix", "normalized_prefix", "subgroup_id", "brand_override_id", "needs_review", "updated_at")
SELECT
  'spr_' || md5(s."id" || ':' || lower(btrim(kv.key))),
  s."tenant_id",
  s."id",
  upper(btrim(kv.key)),
  lower(btrim(regexp_replace(kv.key, '\s+', ' ', 'g'))),
  NULL,
  b."id",
  true,
  CURRENT_TIMESTAMP
FROM "suppliers" s
CROSS JOIN LATERAL jsonb_each_text(
  CASE
    WHEN s."brand_prefix_map_json" IS NOT NULL AND left(btrim(s."brand_prefix_map_json"), 1) = '{'
    THEN s."brand_prefix_map_json"::jsonb
    ELSE '{}'::jsonb
  END
) AS kv(key, value)
LEFT JOIN "brands" b ON b."id" = kv.value AND b."tenant_id" = s."tenant_id"
WHERE btrim(kv.key) <> ''
ON CONFLICT ("tenant_id", "supplier_id", "normalized_prefix") DO NOTHING;

-- Mark suppliers as multi-brand if migrated rules span more than one distinct brand
UPDATE "suppliers" s
SET "is_multi_brand" = true
WHERE (
  SELECT COUNT(DISTINCT spr."brand_override_id")
  FROM "supplier_prefix_rules" spr
  WHERE spr."supplier_id" = s."id" AND spr."brand_override_id" IS NOT NULL
) > 1;

-- 5. Create supplier_layout_versions
CREATE TABLE IF NOT EXISTS "supplier_layout_versions" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "supplier_id" TEXT NOT NULL,
  "version_number" INTEGER NOT NULL,
  "base_template_key" TEXT NOT NULL,
  "header_signature_json" TEXT NOT NULL DEFAULT '[]',
  "column_map_json" TEXT NOT NULL DEFAULT '{}',
  "created_by_user_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "supplier_layout_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_layout_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "supplier_layout_versions_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "supplier_layout_versions_tenant_id_supplier_id_version_number_key"
  ON "supplier_layout_versions"("tenant_id", "supplier_id", "version_number");
CREATE INDEX IF NOT EXISTS "supplier_layout_versions_tenant_id_supplier_id_idx"
  ON "supplier_layout_versions"("tenant_id", "supplier_id");

ALTER TABLE "supplier_layout_versions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "supplier_layout_versions" FROM anon, authenticated;

-- 6. Update supplier_invoices & supplier_invoice_lines
ALTER TABLE "supplier_invoices"
  ALTER COLUMN "printed_table_total_paise" DROP NOT NULL,
  ALTER COLUMN "printed_table_total_paise" DROP DEFAULT,
  ADD COLUMN IF NOT EXISTS "detected_layout_key" TEXT,
  ADD COLUMN IF NOT EXISTS "layout_version_id" TEXT,
  ADD COLUMN IF NOT EXISTS "legacy_brand_model_warning" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'supplier_invoices_layout_version_id_fkey'
  ) THEN
    ALTER TABLE "supplier_invoices"
      ADD CONSTRAINT "supplier_invoices_layout_version_id_fkey"
      FOREIGN KEY ("layout_version_id") REFERENCES "supplier_layout_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Part B8: Pre-existing DRAFT invoices stay uncommitted and show a review warning
UPDATE "supplier_invoices"
SET "legacy_brand_model_warning" = true
WHERE "status" = 'DRAFT';

ALTER TABLE "supplier_invoice_lines"
  ADD COLUMN IF NOT EXISTS "subgroup_id" TEXT,
  ADD COLUMN IF NOT EXISTS "packets_confirmed" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'supplier_invoice_lines_subgroup_id_fkey'
  ) THEN
    ALTER TABLE "supplier_invoice_lines"
      ADD CONSTRAINT "supplier_invoice_lines_subgroup_id_fkey"
      FOREIGN KEY ("subgroup_id") REFERENCES "brand_subgroups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
