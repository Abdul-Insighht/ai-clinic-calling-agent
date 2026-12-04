-- Phase 1 (SaaS Multi-Tenant RBAC, Security & Audit Trail)

SET search_path TO aibitsol, public;

-- 1. Expand user roles to include super_admin
ALTER TABLE aibitsol.users
  DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE aibitsol.users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('super_admin', 'owner', 'admin', 'staff'));

-- 2. Multi-tenant SaaS columns on businesses (safe defaults preserve current live behavior)
ALTER TABLE aibitsol.businesses
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'trial', 'suspended')),
  ADD COLUMN IF NOT EXISTS plan_tier TEXT NOT NULL DEFAULT 'growth'
    CHECK (plan_tier IN ('free', 'starter', 'growth', 'pro', 'scale', 'enterprise')),
  ADD COLUMN IF NOT EXISTS monthly_minute_limit INTEGER NOT NULL DEFAULT 750
    CHECK (monthly_minute_limit > 0),
  ADD COLUMN IF NOT EXISTS enforce_service_area BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ask_caller_address BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS supported_languages JSONB NOT NULL DEFAULT '["English"]'::jsonb,
  ADD COLUMN IF NOT EXISTS faqs_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 3. Single-use hashed password reset tokens
CREATE TABLE IF NOT EXISTS aibitsol.password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES aibitsol.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON aibitsol.password_reset_tokens(user_id);

-- 4. Super Admin audit trail (every tenant status/plan change or inspect session is logged)
CREATE TABLE IF NOT EXISTS aibitsol.super_admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID NOT NULL REFERENCES aibitsol.users(id) ON DELETE CASCADE,
  target_business_id UUID REFERENCES aibitsol.businesses(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_super_admin_audit_actor ON aibitsol.super_admin_audit_logs(actor_user_id, created_at DESC);
