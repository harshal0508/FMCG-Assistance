-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "GstinStatus" AS ENUM ('UNVERIFIED', 'FORMAT_OK', 'VERIFIED', 'REJECTED', 'SUSPENDED');

-- AlterTable tenants
ALTER TABLE "tenants" 
  ADD COLUMN "status" "TenantStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "invite_code" TEXT,
  ADD COLUMN "terms_accepted_at" TIMESTAMP(3),
  ADD COLUMN "terms_version" TEXT,
  ADD COLUMN "privacy_accepted_at" TIMESTAMP(3),
  ADD COLUMN "privacy_version" TEXT,
  ADD COLUMN "enable_gst" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "gstin" TEXT,
  ADD COLUMN "gstin_status" "GstinStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "gstin_verified_at" TIMESTAMP(3),
  ADD COLUMN "gstin_verified_by" TEXT,
  ADD COLUMN "gstin_exception" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "gstin_exception_reason" TEXT;

ALTER TABLE "tenants" ALTER COLUMN "phone" DROP NOT NULL;
ALTER TABLE "tenants" ALTER COLUMN "upi_id" DROP NOT NULL;
ALTER TABLE "tenants" ALTER COLUMN "address" DROP NOT NULL;
ALTER TABLE "tenants" ALTER COLUMN "city" DROP NOT NULL;
ALTER TABLE "tenants" ALTER COLUMN "state" DROP NOT NULL;
ALTER TABLE "tenants" ALTER COLUMN "order_cutoff_time" SET DEFAULT '18:00';

ALTER TABLE "tenants" DROP CONSTRAINT IF EXISTS "tenants_phone_key";
CREATE UNIQUE INDEX "tenants_gstin_key" ON "tenants"("gstin");

-- AlterTable users
ALTER TABLE "users" 
  ALTER COLUMN "phone" DROP NOT NULL,
  ALTER COLUMN "password_hash" DROP NOT NULL,
  ADD COLUMN "google_sub" TEXT,
  ADD COLUMN "google_email" TEXT;

ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_phone_key";
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");

-- AlterTable admin_users
ALTER TABLE "admin_users"
  ALTER COLUMN "password_hash" DROP NOT NULL,
  ADD COLUMN "google_sub" TEXT,
  ADD COLUMN "totp_secret" TEXT,
  ADD COLUMN "totp_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "last_login_at" TIMESTAMP(3);

ALTER TABLE "admin_users" DROP COLUMN IF EXISTS "two_factor_secret";
CREATE UNIQUE INDEX "admin_users_google_sub_key" ON "admin_users"("google_sub");

-- CreateTable devices
CREATE TABLE "devices" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_fingerprint" TEXT NOT NULL,
    "device_name" TEXT NOT NULL DEFAULT 'Unknown Device',
    "is_trusted" BOOLEAN NOT NULL DEFAULT true,
    "pin_hash" TEXT,
    "pin_failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "pin_locked_at" TIMESTAMP(3),
    "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "devices_user_id_idx" ON "devices"("user_id");
CREATE UNIQUE INDEX "devices_user_id_device_fingerprint_key" ON "devices"("user_id", "device_fingerprint");
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable sessions
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "unlocked_until" TIMESTAMP(3),
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "user_agent" TEXT,
    "ip_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");
CREATE INDEX "sessions_device_id_idx" ON "sessions"("device_id");
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable passkey_credentials
CREATE TABLE "passkey_credentials" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "passkey_credentials_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "passkey_credentials_device_id_idx" ON "passkey_credentials"("device_id");
ALTER TABLE "passkey_credentials" ADD CONSTRAINT "passkey_credentials_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable staff_invites
CREATE TABLE "staff_invites" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'ORDER_TAKER',
    "token_hash" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_invites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "staff_invites_token_hash_key" ON "staff_invites"("token_hash");
CREATE INDEX "staff_invites_tenant_id_idx" ON "staff_invites"("tenant_id");
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable gst_verifications
CREATE TABLE "gst_verifications" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "legal_name" TEXT,
    "trade_name" TEXT,
    "state" TEXT,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checked_by" TEXT NOT NULL,

    CONSTRAINT "gst_verifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "gst_verifications_tenant_id_idx" ON "gst_verifications"("tenant_id");
ALTER TABLE "gst_verifications" ADD CONSTRAINT "gst_verifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable rate_limit_entries
CREATE TABLE IF NOT EXISTS "rate_limit_entries" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rate_limit_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "rate_limit_entries_key_timestamp_idx" ON "rate_limit_entries"("key", "timestamp");

-- Enable Row Level Security (RLS) on all new public tables
ALTER TABLE "devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "passkey_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gst_verifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rate_limit_entries" ENABLE ROW LEVEL SECURITY;

-- Revoke PostgREST API access from anon and authenticated roles if they exist
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE "devices", "sessions", "passkey_credentials", "staff_invites", "gst_verifications", "rate_limit_entries" FROM anon, authenticated;
    END IF;
END $$;
