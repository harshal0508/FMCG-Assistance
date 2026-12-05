-- Add extra pack info, ignored empty row diagnostics, and per-line structural metadata
ALTER TABLE "tenant_products"
  ADD COLUMN IF NOT EXISTS "extra_pack_info" TEXT;

ALTER TABLE "supplier_invoices"
  ADD COLUMN IF NOT EXISTS "ignored_empty_rows_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "ignored_rows_json" TEXT NOT NULL DEFAULT '[]';

ALTER TABLE "supplier_invoice_lines"
  ADD COLUMN IF NOT EXISTS "extra_pack_info" TEXT,
  ADD COLUMN IF NOT EXISTS "source_page_number" INTEGER,
  ADD COLUMN IF NOT EXISTS "source_row_index" INTEGER,
  ADD COLUMN IF NOT EXISTS "empty_column_slots_json" TEXT NOT NULL DEFAULT '[]';
