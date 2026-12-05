import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { getAppConfig, loadEnvironmentFiles } from '../config/index.ts';
import { logger } from '../lib/logger.ts';
import type { BusinessContext } from '../models/business.ts';
import {
  type AppointmentRepository,
  InMemoryAppointmentRepository,
  PostgresAppointmentRepository,
} from '../repositories/appointment-repository.ts';
import {
  InMemoryLeadRepository,
  type LeadRepository,
  PostgresLeadRepository,
} from '../repositories/lead-repository.ts';
import { getDbPool } from '../db/client.ts';
import { runMigrations } from '../db/migrate.ts';
import { AvailabilityService } from '../services/availability-service.ts';
import { BackgroundSyncWorker } from '../services/background-sync-worker.ts';
import { BookingService } from '../services/booking-service.ts';
import {
  type BusinessService,
  createDefaultBusinessService,
} from '../services/business-service.ts';
import { type CalendarAdapter, GoogleCalendarAdapter } from '../services/google-calendar-adapter.ts';
import { LeadService } from '../services/lead-service.ts';
import { getPerformanceMetrics, recordToolMetric } from '../services/metrics-service.ts';
import {
  sendPasswordChangedNotificationEmail,
  sendPasswordResetEmail,
} from '../services/email-service.ts';
import { listGemini4Voices } from '../services/voice-catalog.ts';
import {
  InMemorySuperAdminService,
  PostgresSuperAdminService,
  type SuperAdminService,
} from '../services/super-admin-service.ts';
import { NORTHSTAR_BUSINESS_ID } from '../db/seed.ts';
import {
  type AuthClaims,
  InMemoryUserRepository,
  PostgresUserRepository,
  type UserRepository,
  type UserRole,
  createDemoUsers,
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  signJwt,
  validatePasswordStrength,
  verifyJwt,
  verifyPassword,
} from './auth.ts';
import { generateBusinessRoomToken } from './livekit-tokens.ts';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthClaims;
  }
}

export type ApiServerDeps = {
  jwtSecret?: string;
  livekitUrl?: string;
  livekitApiKey?: string;
  livekitApiSecret?: string;
  userRepository?: UserRepository;
  businessService?: BusinessService;
  appointmentRepository?: AppointmentRepository;
  leadRepository?: LeadRepository;
  calendarAdapter?: CalendarAdapter;
  superAdminService?: SuperAdminService;
};

const loginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const registerBodySchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(180),
  password: z.string().min(10).max(128),
  timezone: z.string().trim().min(2).max(80).optional(),
  location: z.string().trim().min(2).max(160).optional(),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(180),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(20).max(200),
  newPassword: z.string().min(10).max(128),
});

const inviteTeamSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(180),
  role: z.enum(['admin', 'staff']),
  password: z.string().min(10).max(128),
});

const livekitTokenBodySchema = z.object({
  participantName: z.string().min(1).max(100).optional(),
});

const availabilityQuerySchema = z.object({
  requestedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  requestedDay: z.string().optional(),
  serviceName: z.string().optional(),
  timePreference: z.enum(['morning', 'afternoon']).optional(),
});

const bookBodySchema = z.object({
  slotId: z.string().min(1),
  customerName: z.string().min(1),
  phone: z.string().min(7),
  address: z.string().optional(),
  reason: z.string().min(1),
  idempotencyKey: z.string().min(1),
});

function getBusinessContext(req: FastifyRequest): BusinessContext {
  if (!req.auth) {
    throw new Error('Missing authenticated context.');
  }
  return {
    businessId: req.auth.businessId,
  };
}

function requireRole(allowed: UserRole[], options?: { blockImpersonatedWrites?: boolean }) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.auth) {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }
    if (!allowed.includes(req.auth.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Insufficient permissions.' });
    }
    if (options?.blockImpersonatedWrites && req.auth.impersonatedBy) {
      return reply.code(403).send({
        error: 'READ_ONLY_INSPECT_MODE',
        message: 'Inspect mode is read-only. Use Super Admin Edit to modify account settings.',
      });
    }
  };
}

async function blockImpersonatedWrite(req: FastifyRequest, reply: FastifyReply) {
  if (req.auth?.impersonatedBy) {
    return reply.code(403).send({
      error: 'READ_ONLY_INSPECT_MODE',
      message: 'Inspect mode is read-only. Use Super Admin Edit to modify account settings.',
    });
  }
}

function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function buildApiServer(deps: ApiServerDeps = {}): Promise<FastifyInstance> {
  const config = getAppConfig();
  const isPostgres = config.database.isPostgresConfigured;

  const jwtSecret =
    deps.jwtSecret ??
    process.env['JWT_ACCESS_SECRET'] ??
    (config.nodeEnv === 'production' ? '' : 'dev-insecure-jwt-secret-change-in-prod');

  if (!jwtSecret) {
    throw new Error('Missing required JWT_ACCESS_SECRET in production.');
  }

  const userRepository =
    deps.userRepository ??
    (isPostgres ? new PostgresUserRepository() : new InMemoryUserRepository(createDemoUsers()));

  if (isPostgres && !deps.userRepository) {
    try {
      await runMigrations();
    } catch (err) {
      logger.warn('db.migration.startup_skipped', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  try {
    await userRepository.ensureSuperAdminFromEnv();
  } catch (err) {
    logger.warn('auth.super_admin.seed_skipped', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  const businessService = deps.businessService ?? createDefaultBusinessService();
  const appointmentRepository =
    deps.appointmentRepository ??
    (isPostgres ? new PostgresAppointmentRepository() : new InMemoryAppointmentRepository());
  const leadRepository =
    deps.leadRepository ??
    (isPostgres ? new PostgresLeadRepository() : new InMemoryLeadRepository());
  const calendarAdapter = deps.calendarAdapter ?? new GoogleCalendarAdapter();
  const superAdminService =
    deps.superAdminService ??
    (isPostgres ? new PostgresSuperAdminService() : new InMemorySuperAdminService());

  const availabilityService = new AvailabilityService({
    businessService,
    appointmentRepository,
    calendarAdapter,
  });
  const bookingService = new BookingService({
    businessService,
    appointmentRepository,
    calendarAdapter,
  });
  const leadService = new LeadService(leadRepository);

  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: true,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  });

  app.setErrorHandler((error, req, reply) => {
    const err = error as { statusCode?: number; name?: string; message?: string } | null;
    logger.error('api.route.error', {
      method: req.method,
      url: req.url,
      error: err?.message ?? String(error),
    });
    const status =
      err?.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
    return reply.code(status).send({
      error: err?.name || 'INTERNAL_SERVER_ERROR',
      message: err?.message || 'An unexpected error occurred',
    });
  });

  // Health endpoints (public)
  app.get('/health/live', async () => ({ status: 'ok' }));
  app.get('/health/ready', async () => ({
    status: 'ok',
    postgresConfigured: config.database.isPostgresConfigured,
    redisConfigured: config.database.isRedisConfigured,
    calendarConfigured: calendarAdapter.isConfigured(),
  }));

  // Authentication endpoint
  app.post(
    '/api/v1/auth/login',
    {
      config: {
        rateLimit: { max: 20, timeWindow: '1 minute' },
      },
    },
    async (req, reply) => {
      const parsed = loginBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_CREDENTIALS_FORMAT' });
      }

      const user = await userRepository.findByEmail(parsed.data.email);
      if (!user || !user.isActive || !verifyPassword(parsed.data.password, user.passwordHash)) {
        return reply.code(401).send({ error: 'INVALID_CREDENTIALS' });
      }

      if (user.role !== 'super_admin' && (await userRepository.isBusinessSuspended(user.businessId))) {
        return reply.code(403).send({
          error: 'TENANT_SUSPENDED',
          message: 'This workspace is currently suspended. Please contact support.',
        });
      }

      const accessToken = signJwt(
        {
          sub: user.id,
          businessId: user.businessId,
          email: user.email,
          role: user.role,
        },
        jwtSecret,
        3600,
      );

      logger.info('auth.login.succeeded', {
        userId: user.id,
        businessId: user.businessId,
        role: user.role,
      });

      return {
        accessToken,
        user: {
          id: user.id,
          businessId: user.businessId,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
        },
      };
    },
  );

  // Self-service Business Owner Sign-Up (always assigns role: 'owner', ignores any client-supplied role)
  app.post(
    '/api/v1/auth/register',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '15 minutes' },
      },
    },
    async (req, reply) => {
      const parsed = registerBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_REGISTRATION_DATA',
          message: 'Please provide valid business name, full name, email, and a strong password.',
        });
      }

      const strengthError = validatePasswordStrength(parsed.data.password);
      if (strengthError) {
        return reply.code(400).send({ error: 'WEAK_PASSWORD', message: strengthError });
      }

      try {
        const created = await userRepository.createOwnerAndBusiness({
          businessName: parsed.data.businessName,
          fullName: parsed.data.fullName,
          email: parsed.data.email,
          passwordHash: hashPassword(parsed.data.password),
          ...(parsed.data.timezone ? { timezone: parsed.data.timezone } : {}),
          ...(parsed.data.location ? { location: parsed.data.location } : {}),
        });

        const accessToken = signJwt(
          {
            sub: created.id,
            businessId: created.businessId,
            email: created.email,
            role: 'owner',
          },
          jwtSecret,
          3600,
        );

        logger.info('auth.register.succeeded', {
          userId: created.id,
          businessId: created.businessId,
        });

        return reply.code(201).send({
          accessToken,
          user: {
            id: created.id,
            businessId: created.businessId,
            email: created.email,
            fullName: created.fullName,
            role: 'owner' as UserRole,
          },
        });
      } catch (err) {
        const pgErr = err as { code?: string } | null;
        if (pgErr?.code === '23505') {
          return reply.code(409).send({
            error: 'ACCOUNT_ALREADY_EXISTS',
            message: 'An account or business with these details already exists.',
          });
        }
        throw err;
      }
    },
  );

  // Generic forgot-password endpoint (prevents email enumeration)
  app.post(
    '/api/v1/auth/forgot-password',
    {
      config: {
        rateLimit: { max: 5, timeWindow: '15 minutes' },
      },
    },
    async (req, reply) => {
      const parsed = forgotPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_EMAIL' });
      }

      const user = await userRepository.findByEmail(parsed.data.email);
      if (user && user.isActive) {
        const rawToken = generateOpaqueToken();
        const tokenHash = hashOpaqueToken(rawToken);
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
        await userRepository.createPasswordResetToken(user.id, tokenHash, expiresAt);
        logger.info('auth.password_reset.requested', { userId: user.id });

        const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
        if (!isTestEnv) {
          const frontendUrl = (
            process.env.FRONTEND_URL || 'https://voxdesk.abdulrehmanai.tech'
          ).replace(/\/+$/, '');
          const resetUrl = `${frontendUrl}/?resetToken=${encodeURIComponent(rawToken)}`;
          await sendPasswordResetEmail({
            toEmail: user.email,
            resetUrl,
            fullName: user.fullName,
          });
        }
      }

      return {
        ok: true,
        message: 'If an active account exists for this email, a password reset link has been sent.',
      };
    },
  );

  app.post(
    '/api/v1/auth/reset-password',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '15 minutes' },
      },
    },
    async (req, reply) => {
      const parsed = resetPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_RESET_REQUEST' });
      }
      const strengthError = validatePasswordStrength(parsed.data.newPassword);
      if (strengthError) {
        return reply.code(400).send({ error: 'WEAK_PASSWORD', message: strengthError });
      }
      const userId = await userRepository.consumePasswordResetToken(
        hashOpaqueToken(parsed.data.token),
      );
      if (!userId) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_RESET_TOKEN',
          message: 'This reset link is invalid or has expired.',
        });
      }
      await userRepository.updatePassword(userId, hashPassword(parsed.data.newPassword));
      logger.info('auth.password_reset.completed', { userId });
      return { ok: true };
    },
  );

  // Protected /api/v1 routes
  await app.register(async (protectedRoutes) => {
    protectedRoutes.addHook('preHandler', async (req, reply) => {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return reply.code(401).send({ error: 'UNAUTHORIZED' });
      }
      const token = authHeader.slice('Bearer '.length).trim();
      const claims = verifyJwt(token, jwtSecret);
      if (!claims) {
        return reply.code(401).send({ error: 'INVALID_OR_EXPIRED_TOKEN' });
      }
      if (claims.role !== 'super_admin' && (await userRepository.isBusinessSuspended(claims.businessId))) {
        return reply.code(403).send({ error: 'TENANT_SUSPENDED' });
      }
      req.auth = claims;
    });

    protectedRoutes.get('/api/v1/auth/me', async (req) => ({
      user: req.auth,
    }));

    protectedRoutes.post(
      '/api/v1/livekit/token',
      {
        config: {
          rateLimit: { max: 30, timeWindow: '1 minute' },
        },
      },
      async (req, reply) => {
        const parsed = livekitTokenBodySchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          return reply.code(400).send({ error: 'INVALID_REQUEST' });
        }

        const context = getBusinessContext(req);
        const livekitUrl = deps.livekitUrl ?? config.livekit.url;
        const apiKey = deps.livekitApiKey ?? config.livekit.apiKey;
        const apiSecret = deps.livekitApiSecret ?? config.livekit.apiSecret;

        if (!livekitUrl || !apiKey || !apiSecret) {
          return reply.code(503).send({ error: 'LIVEKIT_NOT_CONFIGURED' });
        }

        return generateBusinessRoomToken({
          context,
          participantIdentity: req.auth!.sub,
          participantName: parsed.data.participantName ?? req.auth!.email,
          livekitUrl,
          apiKey,
          apiSecret,
          agentName: config.livekit.agentName,
        });
      },
    );

    protectedRoutes.get('/api/v1/voices', async (req) => {
      const query = (req.query ?? {}) as Record<string, string | undefined>;
      const limit = query.limit ? Number.parseInt(query.limit, 10) : 120;
      return listGemini4Voices({
        q: query.q,
        useCase: query.useCase,
        gender: query.gender,
        pitch: query.pitch,
        curatedOnly: query.curatedOnly === 'true',
        limit: Number.isFinite(limit) ? limit : 120,
      });
    });

    protectedRoutes.get('/api/v1/business', async (req) => {
      const context = getBusinessContext(req);
      const profile = await businessService.getBusinessProfile(context);
      let subscription: {
        status: string;
        planTier: string;
        monthlyMinuteLimit: number;
        minutesUsedThisMonth: number;
      } = {
        status: 'active',
        planTier: 'starter',
        monthlyMinuteLimit: 300,
        minutesUsedThisMonth: 0,
      };
      if (isPostgres) {
        try {
          const pool = getDbPool();
          const subRes = await pool.query<{
            status: string;
            plan_tier: string;
            monthly_minute_limit: number;
            seconds_this_month: string;
          }>(
            `SELECT
              b.status,
              b.plan_tier,
              b.monthly_minute_limit,
              COALESCE((
                SELECT SUM(c.duration_seconds)
                FROM aibitsol.calls c
                WHERE c.business_id = b.id
                  AND c.started_at >= date_trunc('month', NOW())
              ), 0)::text AS seconds_this_month
            FROM aibitsol.businesses b
            WHERE b.id = $1`,
            [context.businessId],
          );
          const row = subRes.rows[0];
          if (row) {
            subscription = {
              status: row.status,
              planTier: row.plan_tier,
              monthlyMinuteLimit: row.monthly_minute_limit,
              minutesUsedThisMonth: Math.round(Number(row.seconds_this_month || '0') / 60),
            };
          }
        } catch {
          // Keep safe default subscription summary if table/query unavailable
        }
      }
      return { business: profile, subscription };
    });

    protectedRoutes.patch(
      '/api/v1/business',
      { preHandler: requireRole(['owner', 'admin'], { blockImpersonatedWrites: true }) },
      async (req, reply) => {
        const schema = z.object({
          name: z.string().min(1).optional(),
          receptionistName: z.string().min(1).optional(),
          description: z.string().min(1).optional(),
          location: z.string().min(1).optional(),
          timezone: z.string().min(1).optional(),
          pricingPolicy: z.string().min(1).optional(),
          emergencyPolicy: z.string().min(1).optional(),
          greetingMessage: z.string().trim().max(400).optional(),
          industry: z.string().trim().max(80).optional(),
          customInstructions: z.string().trim().max(2000).optional(),
          aiVoice: z.string().min(1).optional(),
          aiModel: z.string().min(1).optional(),
          appointmentDurationMinutes: z.number().int().min(15).max(240).optional(),
          enforceServiceArea: z.boolean().optional(),
          askCallerAddress: z.boolean().optional(),
          supportedLanguages: z.array(z.string().trim().min(1).max(40)).min(1).max(5).optional(),
          serviceAreas: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
          faqs: z
            .array(
              z.object({
                question: z.string().trim().min(2).max(200),
                answer: z.string().trim().min(2).max(400),
              }),
            )
            .max(20)
            .optional(),
          services: z.array(z.string().min(1)).optional(),
          hours: z.record(z.string(), z.string().min(1)).optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'INVALID_BUSINESS_UPDATE' });
        }

        const context = getBusinessContext(req);
        if (config.database.isPostgresConfigured) {
          const d = parsed.data;
          const sanitizeText = (v: string) => v.replace(/[\r\n\t]+/g, ' ').trim();
          const cleanFaqs = d.faqs?.map((f) => ({
            question: sanitizeText(f.question),
            answer: sanitizeText(f.answer),
          }));
          const pool = getDbPool();
          await pool.query(
            `
            UPDATE aibitsol.businesses
            SET name = COALESCE($2, name),
                receptionist_name = COALESCE($3, receptionist_name),
                description = COALESCE($4, description),
                location = COALESCE($5, location),
                timezone = COALESCE($6, timezone),
                pricing_policy = COALESCE($7, pricing_policy),
                emergency_policy = COALESCE($8, emergency_policy),
                ai_voice = COALESCE($9, ai_voice),
                ai_model = COALESCE($10, ai_model),
                default_appointment_duration_minutes = COALESCE($11, default_appointment_duration_minutes),
                enforce_service_area = COALESCE($12, enforce_service_area),
                ask_caller_address = COALESCE($13, ask_caller_address),
                supported_languages = COALESCE($14::jsonb, supported_languages),
                faqs_json = COALESCE($15::jsonb, faqs_json),
                greeting_message = CASE WHEN $16::boolean THEN $17 ELSE greeting_message END,
                industry = COALESCE($18, industry),
                custom_instructions = CASE WHEN $19::boolean THEN $20 ELSE custom_instructions END,
                updated_at = NOW()
            WHERE id = $1
            `,
            [
              context.businessId,
              d.name ?? null,
              d.receptionistName ?? null,
              d.description ?? null,
              d.location ?? null,
              d.timezone ?? null,
              d.pricingPolicy ?? null,
              d.emergencyPolicy ?? null,
              d.aiVoice ?? null,
              d.aiModel ?? null,
              d.appointmentDurationMinutes ?? null,
              d.enforceServiceArea ?? null,
              d.askCallerAddress ?? null,
              d.supportedLanguages ? JSON.stringify(d.supportedLanguages) : null,
              cleanFaqs ? JSON.stringify(cleanFaqs) : null,
              d.greetingMessage !== undefined,
              d.greetingMessage ? sanitizeText(d.greetingMessage) : null,
              d.industry ?? null,
              d.customInstructions !== undefined,
              d.customInstructions ? sanitizeText(d.customInstructions) : null,
            ],
          );

          if (d.serviceAreas) {
            const cleanAreas = [...new Set(d.serviceAreas.map((a) => sanitizeText(a)).filter(Boolean))];
            await pool.query(`DELETE FROM aibitsol.service_areas WHERE business_id = $1`, [
              context.businessId,
            ]);
            for (const areaName of cleanAreas) {
              await pool.query(
                `
                INSERT INTO aibitsol.service_areas (business_id, area_name)
                VALUES ($1, $2)
                ON CONFLICT (business_id, area_name) DO NOTHING
                `,
                [context.businessId, areaName],
              );
            }
          }

          if (d.services) {
            const cleanServices = [...new Set(d.services.map((s) => s.trim()).filter(Boolean))];
            await pool.query(
              `UPDATE aibitsol.services SET is_active = FALSE WHERE business_id = $1`,
              [context.businessId],
            );
            for (const svcName of cleanServices) {
              await pool.query(
                `
                INSERT INTO aibitsol.services (business_id, name, duration_minutes, is_active)
                VALUES ($1, $2, 60, TRUE)
                ON CONFLICT (business_id, name) DO UPDATE SET is_active = TRUE
                `,
                [context.businessId, svcName],
              );
            }
          }

          if (d.hours) {
            const dayNameToIndex: Record<string, number> = {
              sunday: 0,
              monday: 1,
              tuesday: 2,
              wednesday: 3,
              thursday: 4,
              friday: 5,
              saturday: 6,
            };
            for (const [dayKey, labelRaw] of Object.entries(d.hours)) {
              const dayIndex = dayNameToIndex[dayKey.toLowerCase()];
              if (dayIndex === undefined) continue;
              const label = labelRaw.trim();
              const isClosed = /^closed$/i.test(label);
              await pool.query(
                `
                UPDATE aibitsol.business_hours
                SET display_label = $3,
                    is_closed = $4
                WHERE business_id = $1 AND day_of_week = $2
                `,
                [context.businessId, dayIndex, label, isClosed],
              );
            }
          }

          businessService.invalidateProfileCache(context.businessId);
        }

        const updated = await businessService.getBusinessProfile(context);
        return { business: updated };
      },
    );

    protectedRoutes.get('/api/v1/appointments', async (req) => {
      const context = getBusinessContext(req);
      const appointments = appointmentRepository.listAppointments
        ? await appointmentRepository.listAppointments(context, 50)
        : [];
      return { appointments };
    });

    protectedRoutes.post(
      '/api/v1/appointments/:id/cancel',
      { preHandler: blockImpersonatedWrite },
      async (req, reply) => {
      const params = z.object({ id: z.string().min(1) }).safeParse(req.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'INVALID_APPOINTMENT_ID' });
      }
      const context = getBusinessContext(req);
      const cancelled = appointmentRepository.cancelAppointment
        ? await appointmentRepository.cancelAppointment(context, params.data.id)
        : null;
      if (!cancelled) {
        return reply.code(404).send({ error: 'APPOINTMENT_NOT_FOUND' });
      }
      return { appointment: cancelled };
    });

    protectedRoutes.post(
      '/api/v1/appointments/:id/reschedule',
      { preHandler: blockImpersonatedWrite },
      async (req, reply) => {
      const params = z.object({ id: z.string().min(1) }).safeParse(req.params);
      const body = z.object({ slotId: z.string().min(1) }).safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: 'INVALID_RESCHEDULE_INPUT' });
      }
      const context = getBusinessContext(req);
      if (!appointmentRepository.rescheduleAppointment) {
        return reply.code(501).send({ error: 'RESCHEDULE_UNSUPPORTED' });
      }
      const result = await appointmentRepository.rescheduleAppointment(
        context,
        params.data.id,
        body.data.slotId,
      );
      if (!result.success) {
        const status = result.error === 'APPOINTMENT_NOT_FOUND' ? 404 : 409;
        return reply.code(status).send({ error: result.error, message: result.message });
      }
      return { appointment: result.appointment };
    });

    // Workspace settings persistence (Channels & Outbound Campaigns) in PostgreSQL JSONB
    const memoryWorkspaceSettings = new Map<string, unknown>();
    let workspaceTableReady = false;
    const ensureWorkspaceTable = async () => {
      if (workspaceTableReady || !config.database.isPostgresConfigured) return;
      await getDbPool().query(`
        CREATE TABLE IF NOT EXISTS aibitsol.workspace_settings (
          business_id UUID NOT NULL,
          setting_key TEXT NOT NULL,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (business_id, setting_key)
        )
      `);
      workspaceTableReady = true;
    };

    const readWorkspaceSetting = async (businessId: string, key: string): Promise<unknown> => {
      if (!config.database.isPostgresConfigured) {
        return memoryWorkspaceSettings.get(`${businessId}:${key}`) ?? null;
      }
      await ensureWorkspaceTable();
      const res = await getDbPool().query<{ payload: unknown }>(
        `SELECT payload FROM aibitsol.workspace_settings WHERE business_id = $1 AND setting_key = $2`,
        [businessId, key],
      );
      return res.rows[0]?.payload ?? null;
    };

    const writeWorkspaceSetting = async (
      businessId: string,
      key: string,
      payload: unknown,
    ): Promise<void> => {
      if (!config.database.isPostgresConfigured) {
        memoryWorkspaceSettings.set(`${businessId}:${key}`, payload);
        return;
      }
      await ensureWorkspaceTable();
      await getDbPool().query(
        `
        INSERT INTO aibitsol.workspace_settings (business_id, setting_key, payload, updated_at)
        VALUES ($1, $2, $3::jsonb, NOW())
        ON CONFLICT (business_id, setting_key)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
        `,
        [businessId, key, JSON.stringify(payload)],
      );
    };

    protectedRoutes.get('/api/v1/knowledge/docs', async (req) => {
      const context = getBusinessContext(req);
      if (!isPostgres) return { docs: [] };
      const pool = getDbPool();
      const res = await pool.query<{
        id: string;
        title: string;
        source_type: 'text' | 'file' | 'url';
        content: string;
        created_at: Date;
      }>(
        `SELECT id, title, source_type, content, created_at
         FROM aibitsol.knowledge_documents
         WHERE business_id = $1
         ORDER BY created_at DESC
         LIMIT 25`,
        [context.businessId],
      );
      return {
        docs: res.rows.map((r) => ({
          id: r.id,
          title: r.title,
          sourceType: r.source_type,
          content: r.content,
          createdAt: r.created_at.toISOString(),
        })),
      };
    });

    protectedRoutes.post(
      '/api/v1/knowledge/docs',
      { preHandler: requireRole(['owner', 'admin'], { blockImpersonatedWrites: true }) },
      async (req, reply) => {
        const schema = z.object({
          title: z.string().trim().min(1).max(120).optional(),
          sourceType: z.enum(['text', 'file', 'url']).default('text'),
          content: z.string().trim().max(12000).optional(),
          url: z.string().trim().max(500).optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'INVALID_KNOWLEDGE_DOC' });
        }

        let finalTitle = parsed.data.title || 'Knowledge Note';
        let finalContent = parsed.data.content || '';
        let finalType = parsed.data.sourceType;

        if (parsed.data.url) {
          if (!isSafePublicHttpUrl(parsed.data.url)) {
            return reply.code(400).send({
              error: 'INVALID_URL',
              message: 'Please enter a valid public http(s) website URL.',
            });
          }
          try {
            const resp = await fetch(parsed.data.url, {
              signal: AbortSignal.timeout(6000),
              headers: { 'User-Agent': 'VoxDeskAI-KnowledgeBot/1.0' },
            });
            if (!resp.ok) {
              return reply.code(400).send({
                error: 'URL_FETCH_FAILED',
                message: `Website returned HTTP ${resp.status}.`,
              });
            }
            const html = await resp.text();
            finalContent = htmlToPlainText(html).slice(0, 12000);
            if (!finalContent) {
              return reply.code(400).send({
                error: 'EMPTY_URL_CONTENT',
                message: 'Could not extract readable text from that URL.',
              });
            }
            finalTitle = parsed.data.title || new URL(parsed.data.url).hostname;
            finalType = 'url';
          } catch {
            return reply.code(400).send({
              error: 'URL_FETCH_FAILED',
              message: 'Could not reach that website URL.',
            });
          }
        }

        if (!finalContent.trim()) {
          return reply.code(400).send({
            error: 'EMPTY_CONTENT',
            message: 'Please provide document text or a website URL.',
          });
        }

        const context = getBusinessContext(req);
        const docId = randomUUID();
        if (isPostgres) {
          const pool = getDbPool();
          await pool.query(
            `INSERT INTO aibitsol.knowledge_documents (id, business_id, title, source_type, content)
             VALUES ($1, $2, $3, $4, $5)`,
            [docId, context.businessId, finalTitle, finalType, finalContent.slice(0, 12000)],
          );
        }
        return reply.code(201).send({
          doc: {
            id: docId,
            title: finalTitle,
            sourceType: finalType,
            content: finalContent.slice(0, 12000),
            createdAt: new Date().toISOString(),
          },
        });
      },
    );

    protectedRoutes.delete(
      '/api/v1/knowledge/docs/:id',
      { preHandler: requireRole(['owner', 'admin'], { blockImpersonatedWrites: true }) },
      async (req, reply) => {
        const { id } = req.params as { id: string };
        const context = getBusinessContext(req);
        if (isPostgres) {
          const pool = getDbPool();
          const del = await pool.query(
            `DELETE FROM aibitsol.knowledge_documents WHERE id = $1 AND business_id = $2`,
            [id, context.businessId],
          );
          if ((del.rowCount ?? 0) === 0) {
            return reply.code(404).send({ error: 'DOC_NOT_FOUND' });
          }
        }
        return { ok: true };
      },
    );

    protectedRoutes.get('/api/v1/workspace/channels', async (req) => {
      const context = getBusinessContext(req);
      const channels = await readWorkspaceSetting(context.businessId, 'channels');
      return { channels };
    });

    protectedRoutes.put(
      '/api/v1/workspace/channels',
      { preHandler: blockImpersonatedWrite },
      async (req, reply) => {
      const schema = z.object({
        inboundPhone: z.string(),
        outboundCallerId: z.string(),
        transferPhone: z.string(),
        whatsappNumber: z.string(),
        autoWhatsappConfirm: z.boolean(),
        autoWhatsappReminder: z.boolean(),
        whatsappTemplate: z.string(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_CHANNELS_PAYLOAD' });
      }
      const context = getBusinessContext(req);
      await writeWorkspaceSetting(context.businessId, 'channels', parsed.data);
      return { channels: parsed.data };
    });

    protectedRoutes.get('/api/v1/workspace/campaigns', async (req) => {
      const context = getBusinessContext(req);
      const campaigns = await readWorkspaceSetting(context.businessId, 'campaigns');
      return { campaigns: Array.isArray(campaigns) ? campaigns : null };
    });

    protectedRoutes.put(
      '/api/v1/workspace/campaigns',
      { preHandler: blockImpersonatedWrite },
      async (req, reply) => {
      const schema = z.object({
        campaigns: z.array(
          z.object({
            id: z.string().min(1),
            name: z.string().min(1),
            type: z.enum([
              'Appointment Reminder',
              'Lead Follow-up',
              'Missed Call Callback',
              'Patient Feedback',
            ]),
            status: z.enum(['active', 'paused', 'scheduled']),
            totalTargets: z.number().int().min(0),
            completedCalls: z.number().int().min(0),
            connectedRate: z.number().min(0).max(100),
            scheduleWindow: z.string(),
            scriptPreview: z.string(),
          }),
        ),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_CAMPAIGNS_PAYLOAD' });
      }
      const context = getBusinessContext(req);
      await writeWorkspaceSetting(context.businessId, 'campaigns', parsed.data.campaigns);
      return { campaigns: parsed.data.campaigns };
    });

    protectedRoutes.get('/api/v1/calls', async (req) => {
      const context = getBusinessContext(req);
      if (!config.database.isPostgresConfigured) {
        return { calls: [] };
      }
      const res = await getDbPool().query<{
        id: string;
        livekit_room_name: string;
        status: string;
        started_at: Date;
        ended_at: Date | null;
        duration_seconds: number | null;
      }>(
        `
        SELECT id, livekit_room_name, status, started_at, ended_at, duration_seconds
        FROM aibitsol.calls
        WHERE business_id = $1
        ORDER BY started_at DESC
        LIMIT 30
        `,
        [context.businessId],
      );
      return {
        calls: res.rows.map((r) => ({
          id: r.id,
          roomName: r.livekit_room_name,
          status: r.status,
          startedAt: r.started_at.toISOString(),
          endedAt: r.ended_at ? r.ended_at.toISOString() : null,
          durationSeconds: r.duration_seconds,
        })),
      };
    });

    protectedRoutes.get('/api/v1/appointments/availability', async (req, reply) => {
      const parsed = availabilityQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_QUERY' });
      }
      const context = getBusinessContext(req);
      const startedAt = performance.now();
      try {
        const result = await availabilityService.getAvailableSlots(context, {
          ...(parsed.data.requestedDate ? { requestedDate: parsed.data.requestedDate } : {}),
          ...(parsed.data.requestedDay ? { requestedDay: parsed.data.requestedDay } : {}),
          ...(parsed.data.serviceName ? { serviceName: parsed.data.serviceName } : {}),
          ...(parsed.data.timePreference ? { timePreference: parsed.data.timePreference } : {}),
        });
        recordToolMetric('api.availability', performance.now() - startedAt, true);
        return result;
      } catch (err) {
        recordToolMetric('api.availability', performance.now() - startedAt, false);
        throw err;
      }
    });

    protectedRoutes.get('/api/v1/metrics/performance', async () => {
      return { metrics: getPerformanceMetrics() };
    });

    protectedRoutes.post('/api/v1/appointments', async (req, reply) => {
      const parsed = bookBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_BOOKING_REQUEST' });
      }
      const context = getBusinessContext(req);
      const { address, ...rest } = parsed.data;
      const result = await bookingService.bookAppointment(context, {
        ...rest,
        address: address ?? null,
      });
      if (!result.success) {
        const status = result.error === 'SLOT_NOT_FOUND' ? 404 : 409;
        return reply.code(status).send(result);
      }
      return reply.code(201).send(result);
    });

    protectedRoutes.get('/api/v1/leads', async (req) => {
      const context = getBusinessContext(req);
      const leads = await leadRepository.listLeads(context);
      return { leads };
    });

    protectedRoutes.post('/api/v1/leads', async (req, reply) => {
      const schema = z.object({
        name: z.string().min(1),
        phone: z.string().min(7),
        reason: z.string().min(1),
        location: z.string().optional(),
        preferredTime: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_LEAD_REQUEST' });
      }
      const context = getBusinessContext(req);
      const result = await leadService.captureLead(context, {
        name: parsed.data.name,
        phone: parsed.data.phone,
        reason: parsed.data.reason,
        ...(parsed.data.location ? { location: parsed.data.location } : {}),
        ...(parsed.data.preferredTime ? { preferredTime: parsed.data.preferredTime } : {}),
      });
      if (!result.success) {
        return reply.code(400).send(result);
      }
      return reply.code(201).send(result);
    });

    protectedRoutes.get(
      '/api/v1/team',
      { preHandler: requireRole(['owner', 'admin']) },
      async (req) => {
        const context = getBusinessContext(req);
        const members = await userRepository.listByBusiness(context.businessId);
        return { members };
      },
    );

    protectedRoutes.post(
      '/api/v1/team/invite',
      { preHandler: requireRole(['owner', 'admin'], { blockImpersonatedWrites: true }) },
      async (req, reply) => {
        const parsed = inviteTeamSchema.safeParse(req.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'INVALID_TEAM_MEMBER',
            message: 'Please provide full name, valid email, role (admin/staff), and strong password.',
          });
        }
        const strengthError = validatePasswordStrength(parsed.data.password);
        if (strengthError) {
          return reply.code(400).send({ error: 'WEAK_PASSWORD', message: strengthError });
        }

        const context = getBusinessContext(req);
        try {
          const member = await userRepository.createTeamMember({
            businessId: context.businessId,
            fullName: parsed.data.fullName,
            email: parsed.data.email,
            role: parsed.data.role,
            passwordHash: hashPassword(parsed.data.password),
          });
          return reply.code(201).send({ member });
        } catch (err) {
          const pgErr = err as { code?: string } | null;
          if (pgErr?.code === '23505') {
            return reply.code(409).send({
              error: 'EMAIL_ALREADY_EXISTS',
              message: 'A user with this email already exists.',
            });
          }
          throw err;
        }
      },
    );

    protectedRoutes.patch(
      '/api/v1/team/:id',
      { preHandler: requireRole(['owner', 'admin'], { blockImpersonatedWrites: true }) },
      async (req, reply) => {
        const { id } = req.params as { id: string };
        const body = z.object({ isActive: z.boolean() }).safeParse(req.body);
        if (!body.success) {
          return reply.code(400).send({ error: 'INVALID_TEAM_UPDATE' });
        }
        if (req.auth?.sub === id && !body.data.isActive) {
          return reply.code(400).send({
            error: 'CANNOT_DEACTIVATE_SELF',
            message: 'You cannot deactivate your own account.',
          });
        }
        const context = getBusinessContext(req);
        const updated = await userRepository.setUserActive(
          context.businessId,
          id,
          body.data.isActive,
        );
        if (!updated) {
          return reply.code(404).send({ error: 'TEAM_MEMBER_NOT_FOUND' });
        }
        return { member: updated };
      },
    );

    // =========================================================
    // SUPER ADMIN CONSOLE ROUTES (strictly super_admin only)
    // =========================================================
    const superAdminOnly = { preHandler: requireRole(['super_admin']) };

    protectedRoutes.get('/api/v1/super-admin/overview', superAdminOnly, async () => {
      const overview = await superAdminService.getOverview();
      return { overview };
    });

    protectedRoutes.get('/api/v1/super-admin/businesses', superAdminOnly, async (req) => {
      const q = (req.query ?? {}) as Record<string, string | undefined>;
      const businesses = await superAdminService.listBusinesses({
        q: q.q,
        status: q.status,
        planTier: q.planTier,
      });
      return { businesses };
    });

    protectedRoutes.post('/api/v1/super-admin/businesses', superAdminOnly, async (req, reply) => {
      const schema = z.object({
        businessName: z.string().trim().min(2).max(120),
        ownerFullName: z.string().trim().min(2).max(100),
        ownerEmail: z.string().trim().email().max(180),
        ownerPassword: z.string().min(10).max(128),
        location: z.string().trim().min(2).max(160).optional(),
        timezone: z.string().trim().min(2).max(80).optional(),
        planTier: z.enum(['free', 'starter', 'growth', 'pro', 'scale', 'enterprise']).optional(),
        monthlyMinuteLimit: z.number().int().positive().max(1_000_000).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_SUPER_ADMIN_BUSINESS_INPUT' });
      }
      const strengthErr = validatePasswordStrength(parsed.data.ownerPassword);
      if (strengthErr) {
        return reply.code(400).send({ error: 'WEAK_PASSWORD', message: strengthErr });
      }
      try {
        const business = await superAdminService.createBusiness({
          ...parsed.data,
          actorUserId: req.auth!.sub,
          ipAddress: req.ip,
        });
        return reply.code(201).send({ business });
      } catch (err) {
        const pgErr = err as { code?: string } | null;
        if (pgErr?.code === '23505') {
          return reply.code(409).send({
            error: 'ACCOUNT_ALREADY_EXISTS',
            message: 'A business or owner email with these details already exists.',
          });
        }
        throw err;
      }
    });

    protectedRoutes.patch(
      '/api/v1/super-admin/businesses/:id',
      superAdminOnly,
      async (req, reply) => {
        const { id } = req.params as { id: string };
        const schema = z.object({
          businessName: z.string().trim().min(2).max(120).optional(),
          location: z.string().trim().min(2).max(120).optional(),
          timezone: z.string().trim().min(3).max(80).optional(),
          aiVoice: z.string().trim().min(1).max(60).optional(),
          ownerFullName: z.string().trim().min(2).max(120).optional(),
          ownerEmail: z.string().trim().email().optional(),
          status: z.enum(['active', 'trial', 'suspended']).optional(),
          planTier: z.enum(['free', 'starter', 'growth', 'pro', 'scale', 'enterprise']).optional(),
          monthlyMinuteLimit: z.number().int().positive().max(1_000_000).optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'INVALID_SUPER_ADMIN_UPDATE' });
        }
        try {
          const updated = await superAdminService.updateBusiness(id, {
            ...parsed.data,
            actorUserId: req.auth!.sub,
            ipAddress: req.ip,
          });
          if (!updated) {
            return reply.code(404).send({ error: 'BUSINESS_NOT_FOUND' });
          }
          return { business: updated };
        } catch (err) {
          const pgErr = err as { code?: string } | null;
          if (pgErr?.code === '23505') {
            return reply.code(409).send({
              error: 'EMAIL_ALREADY_EXISTS',
              message: 'Another user already uses this email address.',
            });
          }
          throw err;
        }
      },
    );

    protectedRoutes.post(
      '/api/v1/super-admin/impersonate/:businessId',
      superAdminOnly,
      async (req, reply) => {
        const { businessId } = req.params as { businessId: string };
        const all = await superAdminService.listBusinesses();
        const target = all.find((b) => b.id === businessId);
        if (!target) {
          return reply.code(404).send({ error: 'BUSINESS_NOT_FOUND' });
        }
        await superAdminService.recordAuditLog({
          actorUserId: req.auth!.sub,
          targetBusinessId: businessId,
          action: 'business.impersonated',
          details: { businessName: target.name },
          ipAddress: req.ip,
        });
        const supportToken = signJwt(
          {
            sub: req.auth!.sub,
            businessId,
            email: req.auth!.email,
            role: 'owner',
            impersonatedBy: req.auth!.sub,
          },
          jwtSecret,
          900, // 15-minute short-lived support token
        );
        return {
          accessToken: supportToken,
          user: {
            id: req.auth!.sub,
            businessId,
            email: req.auth!.email,
            fullName: `${target.name} (Support Inspect)`,
            role: 'owner' as UserRole,
            impersonatedBy: req.auth!.sub,
          },
          businessName: target.name,
        };
      },
    );

    protectedRoutes.get('/api/v1/super-admin/audit-logs', superAdminOnly, async (req) => {
      const q = (req.query ?? {}) as Record<string, string | undefined>;
      const limit = q.limit ? Number.parseInt(q.limit, 10) : 50;
      const logs = await superAdminService.listAuditLogs(Number.isFinite(limit) ? limit : 50);
      return { logs };
    });

    protectedRoutes.get('/api/v1/super-admin/calls', superAdminOnly, async (req) => {
      const q = (req.query ?? {}) as Record<string, string | undefined>;
      const limit = q.limit ? Number.parseInt(q.limit, 10) : 50;
      const calls = await superAdminService.listRecentCalls(Number.isFinite(limit) ? limit : 50);
      return {
        calls,
        metrics: getPerformanceMetrics(),
      };
    });

    protectedRoutes.post(
      '/api/v1/super-admin/businesses/:id/reset-password',
      superAdminOnly,
      async (req, reply) => {
        const { id } = req.params as { id: string };
        const parsed = z.object({ newPassword: z.string().min(10).max(128) }).safeParse(req.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'INVALID_PASSWORD_RESET_REQUEST',
            message:
              'Password must be at least 10 characters and include uppercase, lowercase, and a number.',
          });
        }
        const strengthErr = validatePasswordStrength(parsed.data.newPassword);
        if (strengthErr) {
          return reply.code(400).send({ error: 'WEAK_PASSWORD', message: strengthErr });
        }
        const ok = await superAdminService.resetOwnerPassword({
          businessId: id,
          newPassword: parsed.data.newPassword,
          actorUserId: req.auth!.sub,
          ipAddress: req.ip,
        });
        if (!ok) {
          return reply.code(404).send({ error: 'BUSINESS_OR_OWNER_NOT_FOUND' });
        }

        let emailSent = false;
        const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
        if (!isTestEnv) {
          try {
            const all = await superAdminService.listBusinesses();
            const targetBiz = all.find((b) => b.id === id);
            if (targetBiz?.ownerEmail) {
              const frontendUrl = (
                process.env.FRONTEND_URL || 'https://voxdesk.abdulrehmanai.tech'
              ).replace(/\/+$/, '');
              const mailRes = await sendPasswordChangedNotificationEmail({
                toEmail: targetBiz.ownerEmail,
                ...(targetBiz.ownerName ? { fullName: targetBiz.ownerName } : {}),
                businessName: targetBiz.name,
                resetByAdmin: true,
                loginUrl: frontendUrl,
              });
              emailSent = mailRes.sent;
            }
          } catch {
            // Do not fail password reset if confirmation email delivery fails
          }
        }

        return { ok: true, emailSent };
      },
    );
  });

  return app;
}

const isEntryPoint = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntryPoint) {
  loadEnvironmentFiles();
  const app = await buildApiServer();
  const port = Number(process.env['PORT'] ?? process.env['API_PORT'] ?? 3001);
  await app.listen({ port, host: '0.0.0.0' });

  const cfg = getAppConfig();
  if (cfg.database.isPostgresConfigured) {
    const repo = new PostgresAppointmentRepository();
    const syncBookingService = new BookingService({
      businessService: createDefaultBusinessService(),
      appointmentRepository: repo,
      calendarAdapter: new GoogleCalendarAdapter(),
    });
    const worker = new BackgroundSyncWorker({
      bookingService: syncBookingService,
      appointmentRepository: repo,
      context: { businessId: NORTHSTAR_BUSINESS_ID },
      intervalMs: 15_000,
    });
    worker.start();
  }

  logger.info('api.server.started', { port });
}
