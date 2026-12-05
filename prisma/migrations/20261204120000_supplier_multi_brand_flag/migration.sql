-- Add suppliers.multi_brand flag so default_brand_id can be null only when multi_brand = true
-- Existing rows keep their existing default_brand_id values untouched.
ALTER TABLE "suppliers"
  ADD COLUMN IF NOT EXISTS "multi_brand" BOOLEAN NOT NULL DEFAULT false;
