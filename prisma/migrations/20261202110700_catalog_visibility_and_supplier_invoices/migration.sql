-- CreateEnum
CREATE TYPE "SupplierInvoiceStatus" AS ENUM ('DRAFT', 'COMMITTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "SupplierLineStatus" AS ENUM ('MATCHED', 'NEW_ITEM', 'NEEDS_REVIEW', 'SKIPPED');

-- AlterEnum
ALTER TYPE "StockMovementReason" ADD VALUE 'PURCHASE_INWARD';
ALTER TYPE "StockMovementReason" ADD VALUE 'PURCHASE_REVERSAL';

-- AlterTable
ALTER TABLE "tenant_products" ADD COLUMN     "cost_per_base_unit_paise" INTEGER,
ADD COLUMN     "last_cost_updated_at" TIMESTAMP(3),
ADD COLUMN     "visible_to_retailers" BOOLEAN NOT NULL DEFAULT true;

-- Sync existing visibility state cleanly
UPDATE "tenant_products" SET "visible_to_retailers" = "is_visible";

-- CreateTable
CREATE TABLE "suppliers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "template_key" TEXT NOT NULL,
    "brand_prefix_map_json" TEXT NOT NULL DEFAULT '{}',
    "brand_margin_map_json" TEXT NOT NULL DEFAULT '{}',
    "csv_column_map_json" TEXT NOT NULL DEFAULT '{}',
    "page_config_json" TEXT NOT NULL DEFAULT '{}',
    "default_margin_percent" DOUBLE PRECISION,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_invoices" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "reference_number" TEXT NOT NULL,
    "invoice_date" TIMESTAMP(3) NOT NULL,
    "printed_table_total_paise" INTEGER NOT NULL DEFAULT 0,
    "table_fingerprint" TEXT NOT NULL,
    "status" "SupplierInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "template_key" TEXT NOT NULL,
    "duplicate_copies_detected" BOOLEAN NOT NULL DEFAULT false,
    "copies_count" INTEGER NOT NULL DEFAULT 1,
    "checks_json" TEXT NOT NULL DEFAULT '{}',
    "group_summary_json" TEXT NOT NULL DEFAULT '[]',
    "created_by_user_id" TEXT,
    "committed_by_user_id" TEXT,
    "committed_at" TIMESTAMP(3),
    "reversed_by_user_id" TEXT,
    "reversed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_invoice_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "serial_no" INTEGER NOT NULL,
    "supplier_item_code" TEXT,
    "description_printed" TEXT NOT NULL,
    "brand_id" TEXT,
    "detected_prefix" TEXT,
    "sub_group" TEXT,
    "pack_size" TEXT,
    "packets_per_unit" INTEGER,
    "mrp_paise" INTEGER,
    "hsn_code" TEXT,
    "batch_number" TEXT,
    "quantity_units" DOUBLE PRECISION NOT NULL,
    "uom" TEXT NOT NULL,
    "base_unit" TEXT NOT NULL DEFAULT 'packet',
    "quantity_base" INTEGER NOT NULL DEFAULT 0,
    "rate_per_unit_paise" INTEGER NOT NULL,
    "base_value_paise" INTEGER NOT NULL,
    "discount_paise" INTEGER NOT NULL DEFAULT 0,
    "discount_detail_json" TEXT NOT NULL DEFAULT '{}',
    "taxable_value_paise" INTEGER NOT NULL,
    "sgst_percent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sgst_paise" INTEGER NOT NULL DEFAULT 0,
    "cgst_percent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cgst_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_percent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "igst_paise" INTEGER NOT NULL DEFAULT 0,
    "tax_text" TEXT,
    "gross_value_paise" INTEGER NOT NULL,
    "matched_product_id" TEXT,
    "committed_product_id" TEXT,
    "line_status" "SupplierLineStatus" NOT NULL DEFAULT 'NEEDS_REVIEW',
    "flags_json" TEXT NOT NULL DEFAULT '[]',
    "computed_cost_per_base_unit_paise" INTEGER,
    "suggested_ptr_paise" INTEGER,
    "target_ptr_paise" INTEGER,
    "target_visible_to_retailers" BOOLEAN NOT NULL DEFAULT false,
    "target_daily_max_limit" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_item_aliases" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "match_key" TEXT NOT NULL,
    "match_type" TEXT NOT NULL,
    "raw_code" TEXT,
    "cleaned_description" TEXT,
    "tenant_product_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_item_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "suppliers_tenant_id_idx" ON "suppliers"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_tenant_id_name_key" ON "suppliers"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "supplier_invoices_tenant_id_table_fingerprint_idx" ON "supplier_invoices"("tenant_id", "table_fingerprint");

-- CreateIndex
CREATE INDEX "supplier_invoices_tenant_id_status_idx" ON "supplier_invoices"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoices_tenant_id_supplier_id_reference_number_key" ON "supplier_invoices"("tenant_id", "supplier_id", "reference_number");

-- CreateIndex
CREATE INDEX "supplier_invoice_lines_tenant_id_invoice_id_idx" ON "supplier_invoice_lines"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "supplier_item_aliases_tenant_id_supplier_id_idx" ON "supplier_item_aliases"("tenant_id", "supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_item_aliases_tenant_id_supplier_id_match_type_matc_key" ON "supplier_item_aliases"("tenant_id", "supplier_id", "match_type", "match_key");

-- AddForeignKey
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_lines" ADD CONSTRAINT "supplier_invoice_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_lines" ADD CONSTRAINT "supplier_invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "supplier_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_lines" ADD CONSTRAINT "supplier_invoice_lines_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_lines" ADD CONSTRAINT "supplier_invoice_lines_matched_product_id_fkey" FOREIGN KEY ("matched_product_id") REFERENCES "tenant_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_lines" ADD CONSTRAINT "supplier_invoice_lines_committed_product_id_fkey" FOREIGN KEY ("committed_product_id") REFERENCES "tenant_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_item_aliases" ADD CONSTRAINT "supplier_item_aliases_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_item_aliases" ADD CONSTRAINT "supplier_item_aliases_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_item_aliases" ADD CONSTRAINT "supplier_item_aliases_tenant_product_id_fkey" FOREIGN KEY ("tenant_product_id") REFERENCES "tenant_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enable RLS
ALTER TABLE "suppliers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_invoice_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_item_aliases" ENABLE ROW LEVEL SECURITY;

-- Revoke PostgREST API access safely
DO $$
BEGIN
  REVOKE ALL ON TABLE "suppliers" FROM anon, authenticated;
  REVOKE ALL ON TABLE "supplier_invoices" FROM anon, authenticated;
  REVOKE ALL ON TABLE "supplier_invoice_lines" FROM anon, authenticated;
  REVOKE ALL ON TABLE "supplier_item_aliases" FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN
  NULL;
END $$;
