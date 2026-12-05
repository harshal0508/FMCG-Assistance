-- Add per-supplier abbreviation dictionary, printed_total_quantity on supplier_invoices,
-- and separate shop-facing display_name on supplier_invoice_lines and tenant_products
ALTER TABLE "suppliers"
  ADD COLUMN IF NOT EXISTS "abbreviations_json" TEXT NOT NULL DEFAULT '{}';

ALTER TABLE "supplier_invoices"
  ADD COLUMN IF NOT EXISTS "printed_total_quantity" DOUBLE PRECISION;

ALTER TABLE "supplier_invoice_lines"
  ADD COLUMN IF NOT EXISTS "display_name" TEXT;

ALTER TABLE "tenant_products"
  ADD COLUMN IF NOT EXISTS "display_name" TEXT;
