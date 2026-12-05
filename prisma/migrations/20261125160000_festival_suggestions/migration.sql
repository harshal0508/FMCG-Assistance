-- CreateTable
CREATE TABLE "festival_suggestions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "festival_name" TEXT NOT NULL,
    "festival_name_hi" TEXT,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "items_json" TEXT NOT NULL DEFAULT '[]',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "festival_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "festival_suggestions_tenant_id_start_date_end_date_idx" ON "festival_suggestions"("tenant_id", "start_date", "end_date");

-- AddForeignKey
ALTER TABLE "festival_suggestions" ADD CONSTRAINT "festival_suggestions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enable RLS
ALTER TABLE "festival_suggestions" ENABLE ROW LEVEL SECURITY;
