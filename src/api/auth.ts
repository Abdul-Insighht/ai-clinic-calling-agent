import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { getDbPool } from '../db/client.ts';
import { NORTHSTAR_BUSINESS_ID } from '../db/seed.ts';

export type UserRole = 'super_admin' | 'owner' | 'admin' | 'staff';

export type AuthUser = {
  id: string;
  businessId: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  passwordHash: string;
};

export type AuthClaims = {
  sub: string;
  businessId: string;
  email: string;
  role: UserRole;
  impersonatedBy?: string;
  iat: number;
  exp: number;
};

export function hashOpaqueToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('hex');
}

export function validatePasswordStrength(password: string): string | null {
  if (password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include uppercase, lowercase, and at least one number.';
  }
  return null;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(derived, expected);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signJwt(
  claims: Omit<AuthClaims, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds = 3600,
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullClaims: AuthClaims = {
    ...claims,
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(JSON.stringify(fullClaims));
  const signature = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  return `${header}.${payload}.${signature}`;
}

export function verifyJwt(token: string, secret: string): AuthClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) {
    return null;
  }

  const expectedSig = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as AuthClaims;
    const now = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp <= now) {
      return null;
    }
    if (!parsed.sub || !parsed.businessId || !parsed.role) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export type CreateOwnerBusinessInput = {
  businessName: string;
  fullName: string;
  email: string;
  passwordHash: string;
  timezone?: string;
  location?: string;
  description?: string;
};

export type CreateTeamMemberInput = {
  businessId: string;
  fullName: string;
  email: string;
  role: 'admin' | 'staff';
  passwordHash: string;
};

export interface UserRepository {
  findByEmail(email: string): Promise<AuthUser | null>;
  listByBusiness(businessId: string): Promise<Array<Omit<AuthUser, 'passwordHash'>>>;
  isBusinessSuspended(businessId: string): Promise<boolean>;
  createOwnerAndBusiness(input: CreateOwnerBusinessInput): Promise<AuthUser>;
  createTeamMember(input: CreateTeamMemberInput): Promise<Omit<AuthUser, 'passwordHash'>>;
  setUserActive(
    businessId: string,
    userId: string,
    isActive: boolean,
  ): Promise<Omit<AuthUser, 'passwordHash'> | null>;
  updatePassword(userId: string, passwordHash: string): Promise<void>;
  createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  consumePasswordResetToken(tokenHash: string): Promise<string | null>;
  ensureSuperAdminFromEnv(): Promise<void>;
}

export class PostgresUserRepository implements UserRepository {
  private readonly pool: Pool | undefined;

  constructor(pool?: Pool) {
    this.pool = pool;
  }

  async findByEmail(email: string): Promise<AuthUser | null> {
    const pool = this.pool ?? getDbPool();
    const result = await pool.query<{
      id: string;
      business_id: string;
      email: string;
      full_name: string;
      role: UserRole;
      is_active: boolean;
      password_hash: string;
    }>(
      `
      SELECT id, business_id, email, full_name, role, is_active, password_hash
      FROM aibitsol.users
      WHERE LOWER(email) = LOWER($1)
      LIMIT 1
      `,
      [email.trim()],
    );

    const row = result.rows[0];
    if (!row) return null;

    return {
      id: row.id,
      businessId: row.business_id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      isActive: row.is_active,
      passwordHash: row.password_hash,
    };
  }

  async listByBusiness(businessId: string): Promise<Array<Omit<AuthUser, 'passwordHash'>>> {
    const pool = this.pool ?? getDbPool();
    const result = await pool.query<{
      id: string;
      business_id: string;
      email: string;
      full_name: string;
      role: UserRole;
      is_active: boolean;
    }>(
      `
      SELECT id, business_id, email, full_name, role, is_active
      FROM aibitsol.users
      WHERE business_id = $1
      ORDER BY created_at ASC
      `,
      [businessId],
    );

    return result.rows.map((row) => ({
      id: row.id,
      businessId: row.business_id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      isActive: row.is_active,
    }));
  }

  async isBusinessSuspended(businessId: string): Promise<boolean> {
    const pool = this.pool ?? getDbPool();
    const res = await pool.query<{ status: string }>(
      `SELECT status FROM aibitsol.businesses WHERE id = $1 LIMIT 1`,
      [businessId],
    );
    return res.rows[0]?.status === 'suspended';
  }

  async createOwnerAndBusiness(input: CreateOwnerBusinessInput): Promise<AuthUser> {
    const pool = this.pool ?? getDbPool();
    const client = await pool.connect();
    const businessId = randomUUID();
    const userId = randomUUID();
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanBizName = input.businessName.trim();
    const timezone = input.timezone?.trim() || 'America/Chicago';
    const inferredCity = timezone.split('/').pop()?.replace(/_/g, ' ').trim();
    const location = input.location?.trim() || inferredCity || 'Global';
    const description =
      input.description?.trim() ||
      `${cleanBizName} — AI-powered customer reception and appointment scheduling.`;

    try {
      await client.query('BEGIN');

      await client.query(
        `
        INSERT INTO aibitsol.businesses (
          id, name, receptionist_name, description, location, timezone,
          emergency_policy, pricing_policy, default_appointment_duration_minutes,
          ai_voice, ai_model, status, plan_tier, monthly_minute_limit,
          enforce_service_area, ask_caller_address, supported_languages
        )
        VALUES (
          $1, $2, 'Sarah', $3, $4, $5,
          'If there is an immediate life-safety emergency, instruct the caller to hang up and dial 911.',
          'Pricing depends on the specific service and inspection. Never invent prices.',
          60,
          'Aoede', 'gemini-4-live', 'trial', 'starter', 250,
          FALSE, TRUE, '["English"]'::jsonb
        )
        `,
        [businessId, cleanBizName, description, location, timezone],
      );

      // Default Mon-Fri 9-5, Sat 10-2, Sun Closed
      const defaultHours = [
        { day: 0, open: null, close: null, closed: true, label: 'Closed' },
        { day: 1, open: '09:00', close: '17:00', closed: false, label: '9:00 AM - 5:00 PM' },
        { day: 2, open: '09:00', close: '17:00', closed: false, label: '9:00 AM - 5:00 PM' },
        { day: 3, open: '09:00', close: '17:00', closed: false, label: '9:00 AM - 5:00 PM' },
        { day: 4, open: '09:00', close: '17:00', closed: false, label: '9:00 AM - 5:00 PM' },
        { day: 5, open: '09:00', close: '17:00', closed: false, label: '9:00 AM - 5:00 PM' },
        { day: 6, open: '10:00', close: '14:00', closed: false, label: '10:00 AM - 2:00 PM' },
      ];
      for (const h of defaultHours) {
        await client.query(
          `
          INSERT INTO aibitsol.business_hours (
            business_id, day_of_week, open_time, close_time, is_closed, display_label
          )
          VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [businessId, h.day, h.open, h.close, h.closed, h.label],
        );
      }

      await client.query(
        `
        INSERT INTO aibitsol.services (business_id, name, duration_minutes, is_active)
        VALUES ($1, 'General Consultation', 60, TRUE)
        `,
        [businessId],
      );

      await client.query(
        `
        INSERT INTO aibitsol.users (
          id, business_id, email, password_hash, full_name, role, is_active
        )
        VALUES ($1, $2, $3, $4, $5, 'owner', TRUE)
        `,
        [userId, businessId, cleanEmail, input.passwordHash, input.fullName.trim()],
      );

      await client.query('COMMIT');

      return {
        id: userId,
        businessId,
        email: cleanEmail,
        fullName: input.fullName.trim(),
        role: 'owner',
        isActive: true,
        passwordHash: input.passwordHash,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createTeamMember(input: CreateTeamMemberInput): Promise<Omit<AuthUser, 'passwordHash'>> {
    const pool = this.pool ?? getDbPool();
    const id = randomUUID();
    const cleanEmail = input.email.trim().toLowerCase();
    await pool.query(
      `
      INSERT INTO aibitsol.users (id, business_id, email, password_hash, full_name, role, is_active)
      VALUES ($1, $2, $3, $4, $5, $6, TRUE)
      `,
      [id, input.businessId, cleanEmail, input.passwordHash, input.fullName.trim(), input.role],
    );
    return {
      id,
      businessId: input.businessId,
      email: cleanEmail,
      fullName: input.fullName.trim(),
      role: input.role,
      isActive: true,
    };
  }

  async setUserActive(
    businessId: string,
    userId: string,
    isActive: boolean,
  ): Promise<Omit<AuthUser, 'passwordHash'> | null> {
    const pool = this.pool ?? getDbPool();
    const res = await pool.query<{
      id: string;
      business_id: string;
      email: string;
      full_name: string;
      role: UserRole;
      is_active: boolean;
    }>(
      `
      UPDATE aibitsol.users
      SET is_active = $3, updated_at = NOW()
      WHERE id = $1 AND business_id = $2 AND role <> 'super_admin'
      RETURNING id, business_id, email, full_name, role, is_active
      `,
      [userId, businessId, isActive],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      businessId: row.business_id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      isActive: row.is_active,
    };
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    const pool = this.pool ?? getDbPool();
    await pool.query(
      `UPDATE aibitsol.users SET password_hash = $2, updated_at = NOW() WHERE id = $1`,
      [userId, passwordHash],
    );
  }

  async createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    const pool = this.pool ?? getDbPool();
    await pool.query(
      `
      INSERT INTO aibitsol.password_reset_tokens (user_id, token_hash, expires_at)
      VALUES ($1, $2, $3)
      `,
      [userId, tokenHash, expiresAt.toISOString()],
    );
  }

  async consumePasswordResetToken(tokenHash: string): Promise<string | null> {
    const pool = this.pool ?? getDbPool();
    const res = await pool.query<{ user_id: string }>(
      `
      UPDATE aibitsol.password_reset_tokens
      SET used_at = NOW()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
      RETURNING user_id
      `,
      [tokenHash],
    );
    return res.rows[0]?.user_id ?? null;
  }

  async ensureSuperAdminFromEnv(): Promise<void> {
    const email = process.env['SUPER_ADMIN_EMAIL']?.trim().toLowerCase();
    const password = process.env['SUPER_ADMIN_PASSWORD']?.trim();
    if (!email || !password) return;

    const existing = await this.findByEmail(email);
    if (existing) return;

    const pool = this.pool ?? getDbPool();
    const bizRes = await pool.query<{ id: string }>(
      `SELECT id FROM aibitsol.businesses ORDER BY created_at ASC LIMIT 1`,
    );
    const anchorBusinessId = bizRes.rows[0]?.id ?? NORTHSTAR_BUSINESS_ID;
    await pool.query(
      `
      INSERT INTO aibitsol.users (id, business_id, email, password_hash, full_name, role, is_active)
      VALUES ($1, $2, $3, $4, 'VoxDesk Super Admin', 'super_admin', TRUE)
      ON CONFLICT (email) DO NOTHING
      `,
      [randomUUID(), anchorBusinessId, email, hashPassword(password)],
    );
  }
}

export class InMemoryUserRepository implements UserRepository {
  private readonly users: AuthUser[];
  private readonly suspendedBusinesses = new Set<string>();
  private readonly resetTokens = new Map<
    string,
    { userId: string; expiresAt: Date; usedAt: Date | null }
  >();

  constructor(users: AuthUser[]) {
    this.users = [...users];
  }

  async findByEmail(email: string): Promise<AuthUser | null> {
    const normalized = email.trim().toLowerCase();
    return this.users.find((u) => u.email.toLowerCase() === normalized) ?? null;
  }

  async listByBusiness(businessId: string): Promise<Array<Omit<AuthUser, 'passwordHash'>>> {
    return this.users
      .filter((u) => u.businessId === businessId && u.role !== 'super_admin')
      .map((u) => ({
        id: u.id,
        businessId: u.businessId,
        email: u.email,
        fullName: u.fullName,
        role: u.role,
        isActive: u.isActive,
      }));
  }

  async isBusinessSuspended(businessId: string): Promise<boolean> {
    return this.suspendedBusinesses.has(businessId);
  }

  setBusinessSuspended(businessId: string, suspended: boolean): void {
    if (suspended) this.suspendedBusinesses.add(businessId);
    else this.suspendedBusinesses.delete(businessId);
  }

  async createOwnerAndBusiness(input: CreateOwnerBusinessInput): Promise<AuthUser> {
    const cleanEmail = input.email.trim().toLowerCase();
    if (this.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      const err = new Error('Email already exists') as Error & { code?: string };
      err.code = '23505';
      throw err;
    }
    const created: AuthUser = {
      id: randomUUID(),
      businessId: randomUUID(),
      email: cleanEmail,
      fullName: input.fullName.trim(),
      role: 'owner',
      isActive: true,
      passwordHash: input.passwordHash,
    };
    this.users.push(created);
    return created;
  }

  async createTeamMember(input: CreateTeamMemberInput): Promise<Omit<AuthUser, 'passwordHash'>> {
    const cleanEmail = input.email.trim().toLowerCase();
    if (this.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      const err = new Error('Email already exists') as Error & { code?: string };
      err.code = '23505';
      throw err;
    }
    const created: AuthUser = {
      id: randomUUID(),
      businessId: input.businessId,
      email: cleanEmail,
      fullName: input.fullName.trim(),
      role: input.role,
      isActive: true,
      passwordHash: input.passwordHash,
    };
    this.users.push(created);
    return {
      id: created.id,
      businessId: created.businessId,
      email: created.email,
      fullName: created.fullName,
      role: created.role,
      isActive: created.isActive,
    };
  }

  async setUserActive(
    businessId: string,
    userId: string,
    isActive: boolean,
  ): Promise<Omit<AuthUser, 'passwordHash'> | null> {
    const target = this.users.find(
      (u) => u.id === userId && u.businessId === businessId && u.role !== 'super_admin',
    );
    if (!target) return null;
    target.isActive = isActive;
    return {
      id: target.id,
      businessId: target.businessId,
      email: target.email,
      fullName: target.fullName,
      role: target.role,
      isActive: target.isActive,
    };
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    const target = this.users.find((u) => u.id === userId);
    if (target) target.passwordHash = passwordHash;
  }

  async createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    this.resetTokens.set(tokenHash, { userId, expiresAt, usedAt: null });
  }

  async consumePasswordResetToken(tokenHash: string): Promise<string | null> {
    const entry = this.resetTokens.get(tokenHash);
    if (!entry || entry.usedAt || entry.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    entry.usedAt = new Date();
    return entry.userId;
  }

  async ensureSuperAdminFromEnv(): Promise<void> {
    const email = process.env['SUPER_ADMIN_EMAIL']?.trim().toLowerCase();
    const password = process.env['SUPER_ADMIN_PASSWORD']?.trim();
    if (!email || !password) return;
    if (this.users.some((u) => u.email.toLowerCase() === email)) return;
    this.users.push({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0',
      businessId: NORTHSTAR_BUSINESS_ID,
      email,
      fullName: 'VoxDesk Super Admin',
      role: 'super_admin',
      isActive: true,
      passwordHash: hashPassword(password),
    });
  }
}

export function createDemoUsers(): AuthUser[] {
  return [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      businessId: NORTHSTAR_BUSINESS_ID,
      email: 'admin@northstar.example',
      fullName: 'NorthStar Admin',
      role: 'admin',
      isActive: true,
      passwordHash: hashPassword('NorthStarAdmin123!'),
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      businessId: NORTHSTAR_BUSINESS_ID,
      email: 'staff@northstar.example',
      fullName: 'NorthStar Staff',
      role: 'staff',
      isActive: true,
      passwordHash: hashPassword('NorthStarStaff123!'),
    },
  ];
}
