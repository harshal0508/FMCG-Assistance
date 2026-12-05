-- CreateTable: Brands
CREATE TABLE IF NOT EXISTS "brands" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hindi_name" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

-- AlterTable: TenantProducts (Add brand_id, sub_group, direct product attributes, and make master_product_id nullable)
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "brand_id" TEXT;
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "sub_group" TEXT;
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "name" TEXT;
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "hindi_name" TEXT;
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "mrp_paise" INTEGER;
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "base_unit" TEXT;
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "default_order_unit" TEXT;
ALTER TABLE "tenant_products" ADD COLUMN IF NOT EXISTS "unit_chain_json" TEXT;
ALTER TABLE "tenant_products" ALTER COLUMN "master_product_id" DROP NOT NULL;

-- Drop previous unique constraint on tenant_id, master_product_id if it exists
ALTER TABLE "tenant_products" DROP CONSTRAINT IF EXISTS "tenant_products_tenant_id_master_product_id_key";

-- Create unique indexes for duplicate prevention
CREATE UNIQUE INDEX IF NOT EXISTS "brands_tenant_id_name_key" ON "brands"("tenant_id", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "areas_tenant_id_name_key" ON "areas"("tenant_id", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "route_groups_tenant_id_name_key" ON "route_groups"("tenant_id", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "shops_tenant_id_phone_key" ON "shops"("tenant_id", "phone");

-- Create performance indexes
CREATE INDEX IF NOT EXISTS "brands_tenant_id_idx" ON "brands"("tenant_id");
CREATE INDEX IF NOT EXISTS "tenant_products_tenant_id_brand_id_idx" ON "tenant_products"("tenant_id", "brand_id");

-- Foreign key constraints
DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'brands_tenant_id_fkey'
    ) THEN
        ALTER TABLE "brands" ADD CONSTRAINT "brands_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'tenant_products_brand_id_fkey'
    ) THEN
        ALTER TABLE "tenant_products" ADD CONSTRAINT "tenant_products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- Enable Row Level Security (RLS) on brands
ALTER TABLE "brands" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "brands" FROM anon, authenticated;
