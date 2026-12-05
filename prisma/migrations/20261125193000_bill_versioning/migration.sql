-- AlterTable
ALTER TABLE "bills" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

-- DropIndex
DROP INDEX IF EXISTS "bills_order_id_key";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "bills_tenant_id_order_id_idx" ON "bills"("tenant_id", "order_id");
