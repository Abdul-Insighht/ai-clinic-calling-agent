import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { getDbPool } from '../db/client.ts';
import { hashPassword } from '../api/auth.ts';

export type TenantStatus = 'active' | 'trial' | 'suspended';
export type PlanTier = 'free' | 'starter' | 'growth' | 'pro' | 'scale' | 'enterprise';

const PLAN_MRR_USD: Record<PlanTier, number> = {
  free: 0,
  starter: 19,
  growth: 59,
  pro: 149,
  scale: 349,
  enterprise: 899,
};

export type SuperAdminOverview = {
  totalBusinesses: number;
  activeBusinesses: number;
  trialBusinesses: number;
  suspendedBusinesses: number;
  totalCalls: number;
  totalMinutes: number;
  totalAppointments: number;
  estimatedMrrUsd: number;
  estimatedMonthlyCostUsd: number;
};

export type SuperAdminBusinessSummary = {
  id: string;
  name: string;
  location: string;
  timezone: string;
  aiVoice: string;
  status: TenantStatus;
  planTier: PlanTier;
  monthlyMinuteLimit: number;
  minutesUsedThisMonth: number;
  totalCalls: number;
  totalAppointments: number;
  ownerEmail: string | null;
  ownerName: string | null;
  createdAt: string;
};

export type SuperAdminAuditLogItem = {
  id: string;
  actorUserId: string;
  actorEmail: string | null;
  targetBusinessId: string | null;
  targetBusinessName: string | null;
  action: string;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
};

export type SuperAdminCallItem = {
  id: string;
  businessId: string;
  businessName: string;
  roomName: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
};

export type CreateClientBusinessInput = {
  businessName: string;
  ownerFullName: string;
  ownerEmail: string;
  ownerPassword: string;
  location?: string | undefined;
  timezone?: string | undefined;
  planTier?: PlanTier | undefined;
  monthlyMinuteLimit?: number | undefined;
  actorUserId: string;
  ipAddress?: string | undefined;
};

export type UpdateClientBusinessInput = {
  businessName?: string | undefined;
  location?: string | undefined;
  timezone?: string | undefined;
  aiVoice?: string | undefined;
  ownerFullName?: string | undefined;
  ownerEmail?: string | undefined;
  status?: TenantStatus | undefined;
  planTier?: PlanTier | undefined;
  monthlyMinuteLimit?: number | undefined;
  actorUserId: string;
  ipAddress?: string | undefined;
};

export interface SuperAdminService {
  getOverview(): Promise<SuperAdminOverview>;
  listBusinesses(filters?: {
    q?: string | undefined;
    status?: string | undefined;
    planTier?: string | undefined;
  }): Promise<SuperAdminBusinessSummary[]>;
  createBusiness(input: CreateClientBusinessInput): Promise<SuperAdminBusinessSummary>;
  updateBusiness(
    businessId: string,
    input: UpdateClientBusinessInput,
  ): Promise<SuperAdminBusinessSummary | null>;
  recordAuditLog(entry: {
    actorUserId: string;
    targetBusinessId?: string | null;
    action: string;
    details?: Record<string, unknown>;
    ipAddress?: string | undefined;
  }): Promise<void>;
  listAuditLogs(limit?: number): Promise<SuperAdminAuditLogItem[]>;
  listRecentCalls(limit?: number): Promise<SuperAdminCallItem[]>;
  resetOwnerPassword(input: {
    businessId: string;
    newPassword: string;
    actorUserId: string;
    ipAddress?: string | undefined;
  }): Promise<boolean>;
}

export class PostgresSuperAdminService implements SuperAdminService {
  private readonly pool: Pool | undefined;

  constructor(pool?: Pool) {
    this.pool = pool;
  }

  async getOverview(): Promise<SuperAdminOverview> {
    const pool = this.pool ?? getDbPool();
    const [bizRes, callRes, apptRes] = await Promise.all([
      pool.query<{
        status: TenantStatus;
        plan_tier: PlanTier;
        cnt: string;
      }>(
        `
        SELECT status, plan_tier, COUNT(*)::text AS cnt
        FROM aibitsol.businesses
        GROUP BY status, plan_tier
        `,
      ),
      pool.query<{ total_calls: string; total_seconds: string }>(
        `
        SELECT
          COUNT(*)::text AS total_calls,
          COALESCE(SUM(duration_seconds), 0)::text AS total_seconds
        FROM aibitsol.calls
        `,
      ),
      pool.query<{ total_appts: string }>(
        `SELECT COUNT(*)::text AS total_appts FROM aibitsol.appointments`,
      ),
    ]);

    let totalBusinesses = 0;
    let activeBusinesses = 0;
    let trialBusinesses = 0;
    let suspendedBusinesses = 0;
    let estimatedMrrUsd = 0;

    for (const row of bizRes.rows) {
      const count = Number.parseInt(row.cnt, 10) || 0;
      totalBusinesses += count;
      if (row.status === 'active') activeBusinesses += count;
      if (row.status === 'trial') trialBusinesses += count;
      if (row.status === 'suspended') suspendedBusinesses += count;
      if (row.status !== 'suspended') {
        estimatedMrrUsd += (PLAN_MRR_USD[row.plan_tier] ?? 0) * count;
      }
    }

    const totalCalls = Number.parseInt(callRes.rows[0]?.total_calls ?? '0', 10) || 0;
    const totalSeconds = Number.parseInt(callRes.rows[0]?.total_seconds ?? '0', 10) || 0;
    const totalMinutes = Math.round(totalSeconds / 60);
    const totalAppointments = Number.parseInt(apptRes.rows[0]?.total_appts ?? '0', 10) || 0;
    const estimatedMonthlyCostUsd = Number((totalMinutes * 0.0384).toFixed(2));

    return {
      totalBusinesses,
      activeBusinesses,
      trialBusinesses,
      suspendedBusinesses,
      totalCalls,
      totalMinutes,
      totalAppointments,
      estimatedMrrUsd,
      estimatedMonthlyCostUsd,
    };
  }

  async listBusinesses(filters?: {
    q?: string | undefined;
    status?: string | undefined;
    planTier?: string | undefined;
  }): Promise<SuperAdminBusinessSummary[]> {
    const pool = this.pool ?? getDbPool();
    const res = await pool.query<{
      id: string;
      name: string;
      location: string;
      timezone: string;
      ai_voice: string;
      status: TenantStatus;
      plan_tier: PlanTier;
      monthly_minute_limit: number;
      seconds_this_month: string;
      total_calls: string;
      total_appts: string;
      owner_email: string | null;
      owner_name: string | null;
      created_at: Date;
    }>(
      `
      SELECT
        b.id,
        b.name,
        b.location,
        b.timezone,
        b.ai_voice,
        b.status,
        b.plan_tier,
        b.monthly_minute_limit,
        COALESCE((
          SELECT SUM(c.duration_seconds)
          FROM aibitsol.calls c
          WHERE c.business_id = b.id
            AND c.started_at >= date_trunc('month', NOW())
        ), 0)::text AS seconds_this_month,
        (SELECT COUNT(*) FROM aibitsol.calls c WHERE c.business_id = b.id)::text AS total_calls,
        (SELECT COUNT(*) FROM aibitsol.appointments a WHERE a.business_id = b.id)::text AS total_appts,
        (
          SELECT u.email FROM aibitsol.users u
          WHERE u.business_id = b.id AND u.role IN ('owner', 'admin')
          ORDER BY (u.role = 'owner') DESC, u.created_at ASC
          LIMIT 1
        ) AS owner_email,
        (
          SELECT u.full_name FROM aibitsol.users u
          WHERE u.business_id = b.id AND u.role IN ('owner', 'admin')
          ORDER BY (u.role = 'owner') DESC, u.created_at ASC
          LIMIT 1
        ) AS owner_name,
        b.created_at
      FROM aibitsol.businesses b
      ORDER BY b.created_at DESC
      `,
    );

    const q = filters?.q?.trim().toLowerCase() ?? '';
    const statusFilter = filters?.status?.trim().toLowerCase() ?? '';
    const planFilter = filters?.planTier?.trim().toLowerCase() ?? '';

    return res.rows
      .map((r) => ({
        id: r.id,
        name: r.name,
        location: r.location,
        timezone: r.timezone,
        aiVoice: r.ai_voice,
        status: r.status,
        planTier: r.plan_tier,
        monthlyMinuteLimit: r.monthly_minute_limit,
        minutesUsedThisMonth: Math.round((Number.parseInt(r.seconds_this_month, 10) || 0) / 60),
        totalCalls: Number.parseInt(r.total_calls, 10) || 0,
        totalAppointments: Number.parseInt(r.total_appts, 10) || 0,
        ownerEmail: r.owner_email,
        ownerName: r.owner_name,
        createdAt: r.created_at.toISOString(),
      }))
      .filter((item) => {
        if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
        if (planFilter && planFilter !== 'all' && item.planTier !== planFilter) return false;
        if (q) {
          const hay = `${item.name} ${item.ownerEmail ?? ''} ${item.location}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }

  async createBusiness(input: CreateClientBusinessInput): Promise<SuperAdminBusinessSummary> {
    const pool = this.pool ?? getDbPool();
    const client = await pool.connect();
    const businessId = randomUUID();
    const userId = randomUUID();
    const cleanName = input.businessName.trim();
    const cleanEmail = input.ownerEmail.trim().toLowerCase();
    const cleanOwnerName = input.ownerFullName.trim();
    const location = input.location?.trim() || 'United States';
    const timezone = input.timezone?.trim() || 'America/Chicago';
    const planTier: PlanTier = input.planTier ?? 'growth';
    const monthlyMinuteLimit = input.monthlyMinuteLimit ?? 750;
    const passwordHash = hashPassword(input.ownerPassword);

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
          'Aoede', 'gemini-4-live', 'active', $6, $7,
          FALSE, TRUE, '["English"]'::jsonb
        )
        `,
        [
          businessId,
          cleanName,
          `${cleanName} — AI-powered customer reception and appointment scheduling.`,
          location,
          timezone,
          planTier,
          monthlyMinuteLimit,
        ],
      );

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
        [userId, businessId, cleanEmail, passwordHash, cleanOwnerName],
      );

      await client.query(
        `
        INSERT INTO aibitsol.super_admin_audit_logs (
          actor_user_id, target_business_id, action, details_json, ip_address
        )
        VALUES ($1, $2, 'business.created', $3::jsonb, $4)
        `,
        [
          input.actorUserId,
          businessId,
          JSON.stringify({ businessName: cleanName, planTier, monthlyMinuteLimit }),
          input.ipAddress ?? null,
        ],
      );

      await client.query('COMMIT');

      return {
        id: businessId,
        name: cleanName,
        location,
        timezone,
        aiVoice: 'Aoede',
        status: 'active',
        planTier,
        monthlyMinuteLimit,
        minutesUsedThisMonth: 0,
        totalCalls: 0,
        totalAppointments: 0,
        ownerEmail: cleanEmail,
        ownerName: cleanOwnerName,
        createdAt: new Date().toISOString(),
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateBusiness(
    businessId: string,
    input: UpdateClientBusinessInput,
  ): Promise<SuperAdminBusinessSummary | null> {
    const pool = this.pool ?? getDbPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query<{ id: string }>(
        `
        UPDATE aibitsol.businesses
        SET name = COALESCE($2, name),
            location = COALESCE($3, location),
            timezone = COALESCE($4, timezone),
            ai_voice = COALESCE($5, ai_voice),
            status = COALESCE($6, status),
            plan_tier = COALESCE($7, plan_tier),
            monthly_minute_limit = COALESCE($8, monthly_minute_limit),
            updated_at = NOW()
        WHERE id = $1
        RETURNING id
        `,
        [
          businessId,
          input.businessName?.trim() || null,
          input.location?.trim() || null,
          input.timezone?.trim() || null,
          input.aiVoice?.trim() || null,
          input.status ?? null,
          input.planTier ?? null,
          input.monthlyMinuteLimit ?? null,
        ],
      );
      if (res.rows.length === 0) {
        await client.query('ROLLBACK');
        return null;
      }

      if (input.ownerFullName?.trim() || input.ownerEmail?.trim()) {
        await client.query(
          `
          UPDATE aibitsol.users
          SET full_name = COALESCE($2, full_name),
              email = COALESCE($3, email),
              updated_at = NOW()
          WHERE id = (
            SELECT id FROM aibitsol.users
            WHERE business_id = $1 AND role IN ('owner', 'admin')
            ORDER BY (role = 'owner') DESC, created_at ASC
            LIMIT 1
          )
          `,
          [
            businessId,
            input.ownerFullName?.trim() || null,
            input.ownerEmail?.trim().toLowerCase() || null,
          ],
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    await this.recordAuditLog({
      actorUserId: input.actorUserId,
      targetBusinessId: businessId,
      action: 'business.updated',
      details: {
        ...(input.businessName ? { businessName: input.businessName.trim() } : {}),
        ...(input.location ? { location: input.location.trim() } : {}),
        ...(input.timezone ? { timezone: input.timezone.trim() } : {}),
        ...(input.aiVoice ? { aiVoice: input.aiVoice.trim() } : {}),
        ...(input.ownerFullName ? { ownerFullName: input.ownerFullName.trim() } : {}),
        ...(input.ownerEmail ? { ownerEmail: input.ownerEmail.trim().toLowerCase() } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.planTier ? { planTier: input.planTier } : {}),
        ...(input.monthlyMinuteLimit ? { monthlyMinuteLimit: input.monthlyMinuteLimit } : {}),
      },
      ipAddress: input.ipAddress,
    });

    const all = await this.listBusinesses();
    return all.find((b) => b.id === businessId) ?? null;
  }

  async recordAuditLog(entry: {
    actorUserId: string;
    targetBusinessId?: string | null;
    action: string;
    details?: Record<string, unknown>;
    ipAddress?: string | undefined;
  }): Promise<void> {
    const pool = this.pool ?? getDbPool();
    await pool.query(
      `
      INSERT INTO aibitsol.super_admin_audit_logs (
        actor_user_id, target_business_id, action, details_json, ip_address
      )
      VALUES ($1, $2, $3, $4::jsonb, $5)
      `,
      [
        entry.actorUserId,
        entry.targetBusinessId ?? null,
        entry.action,
        JSON.stringify(entry.details ?? {}),
        entry.ipAddress ?? null,
      ],
    );
  }

  async listAuditLogs(limit = 50): Promise<SuperAdminAuditLogItem[]> {
    const pool = this.pool ?? getDbPool();
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    const res = await pool.query<{
      id: string;
      actor_user_id: string;
      actor_email: string | null;
      target_business_id: string | null;
      target_business_name: string | null;
      action: string;
      details_json: Record<string, unknown>;
      ip_address: string | null;
      created_at: Date;
    }>(
      `
      SELECT
        l.id,
        l.actor_user_id,
        u.email AS actor_email,
        l.target_business_id,
        b.name AS target_business_name,
        l.action,
        l.details_json,
        l.ip_address,
        l.created_at
      FROM aibitsol.super_admin_audit_logs l
      LEFT JOIN aibitsol.users u ON u.id = l.actor_user_id
      LEFT JOIN aibitsol.businesses b ON b.id = l.target_business_id
      ORDER BY l.created_at DESC
      LIMIT $1
      `,
      [safeLimit],
    );

    return res.rows.map((r) => ({
      id: r.id,
      actorUserId: r.actor_user_id,
      actorEmail: r.actor_email,
      targetBusinessId: r.target_business_id,
      targetBusinessName: r.target_business_name,
      action: r.action,
      details: r.details_json ?? {},
      ipAddress: r.ip_address,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async listRecentCalls(limit = 50): Promise<SuperAdminCallItem[]> {
    const pool = this.pool ?? getDbPool();
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    const res = await pool.query<{
      id: string;
      business_id: string;
      business_name: string;
      livekit_room_name: string;
      status: string;
      started_at: Date;
      ended_at: Date | null;
      duration_seconds: number | null;
    }>(
      `
      SELECT
        c.id,
        c.business_id,
        b.name AS business_name,
        c.livekit_room_name,
        c.status,
        c.started_at,
        c.ended_at,
        c.duration_seconds
      FROM aibitsol.calls c
      INNER JOIN aibitsol.businesses b ON b.id = c.business_id
      ORDER BY c.started_at DESC
      LIMIT $1
      `,
      [safeLimit],
    );

    return res.rows.map((r) => ({
      id: r.id,
      businessId: r.business_id,
      businessName: r.business_name,
      roomName: r.livekit_room_name,
      status: r.status,
      startedAt: r.started_at.toISOString(),
      endedAt: r.ended_at ? r.ended_at.toISOString() : null,
      durationSeconds: r.duration_seconds,
    }));
  }

  async resetOwnerPassword(input: {
    businessId: string;
    newPassword: string;
    actorUserId: string;
    ipAddress?: string | undefined;
  }): Promise<boolean> {
    const pool = this.pool ?? getDbPool();
    const res = await pool.query<{ id: string }>(
      `
      UPDATE aibitsol.users
      SET password_hash = $2, updated_at = NOW()
      WHERE id = (
        SELECT id FROM aibitsol.users
        WHERE business_id = $1 AND role IN ('owner', 'admin')
        ORDER BY (role = 'owner') DESC, created_at ASC
        LIMIT 1
      )
      RETURNING id
      `,
      [input.businessId, hashPassword(input.newPassword)],
    );
    if (res.rows.length === 0) return false;

    await this.recordAuditLog({
      actorUserId: input.actorUserId,
      targetBusinessId: input.businessId,
      action: 'business.owner_password_reset',
      details: { targetUserId: res.rows[0]!.id },
      ipAddress: input.ipAddress,
    });
    return true;
  }
}

export class InMemorySuperAdminService implements SuperAdminService {
  private readonly businesses: SuperAdminBusinessSummary[];
  private readonly auditLogs: SuperAdminAuditLogItem[] = [];

  constructor(initial: SuperAdminBusinessSummary[] = []) {
    this.businesses = [...initial];
  }

  async getOverview(): Promise<SuperAdminOverview> {
    let activeBusinesses = 0;
    let trialBusinesses = 0;
    let suspendedBusinesses = 0;
    let totalCalls = 0;
    let totalMinutes = 0;
    let totalAppointments = 0;
    let estimatedMrrUsd = 0;

    for (const b of this.businesses) {
      if (b.status === 'active') activeBusinesses += 1;
      if (b.status === 'trial') trialBusinesses += 1;
      if (b.status === 'suspended') suspendedBusinesses += 1;
      totalCalls += b.totalCalls;
      totalMinutes += b.minutesUsedThisMonth;
      totalAppointments += b.totalAppointments;
      if (b.status !== 'suspended') {
        estimatedMrrUsd += PLAN_MRR_USD[b.planTier] ?? 0;
      }
    }

    return {
      totalBusinesses: this.businesses.length,
      activeBusinesses,
      trialBusinesses,
      suspendedBusinesses,
      totalCalls,
      totalMinutes,
      totalAppointments,
      estimatedMrrUsd,
      estimatedMonthlyCostUsd: Number((totalMinutes * 0.0384).toFixed(2)),
    };
  }

  async listBusinesses(filters?: {
    q?: string | undefined;
    status?: string | undefined;
    planTier?: string | undefined;
  }): Promise<SuperAdminBusinessSummary[]> {
    const q = filters?.q?.trim().toLowerCase() ?? '';
    const statusFilter = filters?.status?.trim().toLowerCase() ?? '';
    const planFilter = filters?.planTier?.trim().toLowerCase() ?? '';

    return this.businesses.filter((item) => {
      if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (planFilter && planFilter !== 'all' && item.planTier !== planFilter) return false;
      if (q) {
        const hay = `${item.name} ${item.ownerEmail ?? ''} ${item.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async createBusiness(input: CreateClientBusinessInput): Promise<SuperAdminBusinessSummary> {
    const created: SuperAdminBusinessSummary = {
      id: randomUUID(),
      name: input.businessName.trim(),
      location: input.location?.trim() || 'United States',
      timezone: input.timezone?.trim() || 'America/Chicago',
      aiVoice: 'Aoede',
      status: 'active',
      planTier: input.planTier ?? 'growth',
      monthlyMinuteLimit: input.monthlyMinuteLimit ?? 750,
      minutesUsedThisMonth: 0,
      totalCalls: 0,
      totalAppointments: 0,
      ownerEmail: input.ownerEmail.trim().toLowerCase(),
      ownerName: input.ownerFullName.trim(),
      createdAt: new Date().toISOString(),
    };
    this.businesses.unshift(created);
    await this.recordAuditLog({
      actorUserId: input.actorUserId,
      targetBusinessId: created.id,
      action: 'business.created',
      details: { businessName: created.name, planTier: created.planTier },
      ipAddress: input.ipAddress,
    });
    return created;
  }

  async updateBusiness(
    businessId: string,
    input: UpdateClientBusinessInput,
  ): Promise<SuperAdminBusinessSummary | null> {
    const target = this.businesses.find((b) => b.id === businessId);
    if (!target) return null;
    if (input.businessName?.trim()) target.name = input.businessName.trim();
    if (input.location?.trim()) target.location = input.location.trim();
    if (input.timezone?.trim()) target.timezone = input.timezone.trim();
    if (input.aiVoice?.trim()) target.aiVoice = input.aiVoice.trim();
    if (input.ownerFullName?.trim()) target.ownerName = input.ownerFullName.trim();
    if (input.ownerEmail?.trim()) target.ownerEmail = input.ownerEmail.trim().toLowerCase();
    if (input.status) target.status = input.status;
    if (input.planTier) target.planTier = input.planTier;
    if (input.monthlyMinuteLimit) target.monthlyMinuteLimit = input.monthlyMinuteLimit;
    await this.recordAuditLog({
      actorUserId: input.actorUserId,
      targetBusinessId: businessId,
      action: 'business.updated',
      details: { ...input },
      ipAddress: input.ipAddress,
    });
    return target;
  }

  async recordAuditLog(entry: {
    actorUserId: string;
    targetBusinessId?: string | null;
    action: string;
    details?: Record<string, unknown>;
    ipAddress?: string | undefined;
  }): Promise<void> {
    const target = entry.targetBusinessId
      ? this.businesses.find((b) => b.id === entry.targetBusinessId)
      : undefined;
    this.auditLogs.unshift({
      id: randomUUID(),
      actorUserId: entry.actorUserId,
      actorEmail: null,
      targetBusinessId: entry.targetBusinessId ?? null,
      targetBusinessName: target?.name ?? null,
      action: entry.action,
      details: entry.details ?? {},
      ipAddress: entry.ipAddress ?? null,
      createdAt: new Date().toISOString(),
    });
  }

  async listAuditLogs(limit = 50): Promise<SuperAdminAuditLogItem[]> {
    return this.auditLogs.slice(0, limit);
  }

  async listRecentCalls(limit = 50): Promise<SuperAdminCallItem[]> {
    return this.businesses.slice(0, limit).map((b) => ({
      id: `call-${b.id.slice(0, 8)}`,
      businessId: b.id,
      businessName: b.name,
      roomName: `room-${b.id.slice(0, 8)}`,
      status: 'completed',
      startedAt: b.createdAt,
      endedAt: b.createdAt,
      durationSeconds: 180,
    }));
  }

  async resetOwnerPassword(input: {
    businessId: string;
    newPassword: string;
    actorUserId: string;
    ipAddress?: string | undefined;
  }): Promise<boolean> {
    const target = this.businesses.find((b) => b.id === input.businessId);
    if (!target) return false;
    await this.recordAuditLog({
      actorUserId: input.actorUserId,
      targetBusinessId: input.businessId,
      action: 'business.owner_password_reset',
      details: { businessName: target.name },
      ipAddress: input.ipAddress,
    });
    return true;
  }
}
