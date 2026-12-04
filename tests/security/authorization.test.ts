import { describe, expect, it } from 'vitest';
import { createDemoUsers, hashPassword, InMemoryUserRepository } from '../../src/api/auth.ts';
import { buildApiServer } from '../../src/api/server.ts';
import { demoBusiness } from '../../src/business/demo-business.ts';
import { NORTHSTAR_BUSINESS_ID } from '../../src/db/seed.ts';
import { InMemoryAppointmentRepository } from '../../src/repositories/appointment-repository.ts';
import { InMemoryBusinessRepository } from '../../src/repositories/business-repository.ts';
import { InMemoryLeadRepository } from '../../src/repositories/lead-repository.ts';
import { BusinessService } from '../../src/services/business-service.ts';
import { NoopCalendarAdapter } from '../../src/services/google-calendar-adapter.ts';
import { InMemorySuperAdminService } from '../../src/services/super-admin-service.ts';

describe('Phase 6 — Single-business authentication, RBAC, and LiveKit token security', () => {
  async function createServer() {
    return buildApiServer({
      jwtSecret: 'test-jwt-secret',
      livekitUrl: 'wss://test.livekit.cloud',
      livekitApiKey: 'test-lk-key',
      livekitApiSecret: 'test-lk-secret-that-is-long-enough-32chars',
      userRepository: new InMemoryUserRepository(createDemoUsers()),
      businessService: new BusinessService(new InMemoryBusinessRepository([demoBusiness])),
      appointmentRepository: new InMemoryAppointmentRepository(),
      leadRepository: new InMemoryLeadRepository(),
      calendarAdapter: new NoopCalendarAdapter(),
    });
  }

  it('rejects unauthenticated and invalid-token requests with 401', async () => {
    const app = await createServer();

    const noAuth = await app.inject({ method: 'GET', url: '/api/v1/business' });
    expect(noAuth.statusCode).toBe(401);

    const badToken = await app.inject({
      method: 'GET',
      url: '/api/v1/business',
      headers: { authorization: 'Bearer invalid.jwt.token' },
    });
    expect(badToken.statusCode).toBe(401);

    await app.close();
  });

  it('enforces RBAC on admin-only team endpoints and mints LiveKit room tokens server-side', async () => {
    const app = await createServer();

    const staffLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'staff@northstar.example', password: 'NorthStarStaff123!' },
    });
    expect(staffLogin.statusCode).toBe(200);
    const staffToken = (staffLogin.json() as { accessToken: string }).accessToken;

    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@northstar.example', password: 'NorthStarAdmin123!' },
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminToken = (adminLogin.json() as { accessToken: string }).accessToken;

    // Staff is blocked from /api/v1/team
    const staffTeam = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { authorization: `Bearer ${staffToken}` },
    });
    expect(staffTeam.statusCode).toBe(403);

    // Admin succeeds
    const adminTeam = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminTeam.statusCode).toBe(200);
    const members = (adminTeam.json() as { members: Array<{ email: string }> }).members;
    expect(members.map((m) => m.email)).toEqual([
      'admin@northstar.example',
      'staff@northstar.example',
    ]);

    // LiveKit token minting binds the configured businessId
    const tokenRes = await app.inject({
      method: 'POST',
      url: '/api/v1/livekit/token',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { participantName: 'Admin Tester' },
    });
    expect(tokenRes.statusCode).toBe(200);
    const tokenBody = tokenRes.json() as { token: string; roomMetadata: string };
    expect(tokenBody.token.length).toBeGreaterThan(20);
    expect(JSON.parse(tokenBody.roomMetadata)).toEqual({ businessId: NORTHSTAR_BUSINESS_ID });

    await app.close();
  });

  it('registers new business owners with forced owner role, strong password, and security headers', async () => {
    const app = await createServer();

    // Weak password rejected
    const weakRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        businessName: 'Austin Cooling Co',
        fullName: 'Ali Khan',
        email: 'ali@austincooling.com',
        password: 'weak',
      },
    });
    expect(weakRes.statusCode).toBe(400);

    // Attempted privilege escalation (injecting role: 'super_admin') must still yield 'owner'
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        businessName: 'Austin Cooling Co',
        fullName: 'Ali Khan',
        email: 'ali@austincooling.com',
        password: 'StrongPassword123',
        role: 'super_admin',
      },
    });
    expect(regRes.statusCode).toBe(201);
    expect(regRes.headers['x-frame-options']).toBe('DENY');
    expect(regRes.headers['x-content-type-options']).toBe('nosniff');
    const body = regRes.json() as { accessToken: string; user: { role: string; businessId: string } };
    expect(body.user.role).toBe('owner');
    expect(body.user.businessId).not.toBe(NORTHSTAR_BUSINESS_ID);

    // Duplicate email rejected
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        businessName: 'Austin Cooling 2',
        fullName: 'Ali Khan',
        email: 'ali@austincooling.com',
        password: 'StrongPassword123',
      },
    });
    expect(dupRes.statusCode).toBe(409);

    await app.close();
  });

  it('enforces cross-tenant isolation on team invite/deactivation and blocks suspended tenants', async () => {
    const userRepo = new InMemoryUserRepository(createDemoUsers());
    const app = await buildApiServer({
      jwtSecret: 'test-jwt-secret',
      livekitUrl: 'wss://test.livekit.cloud',
      livekitApiKey: 'test-lk-key',
      livekitApiSecret: 'test-lk-secret-that-is-long-enough-32chars',
      userRepository: userRepo,
      businessService: new BusinessService(new InMemoryBusinessRepository([demoBusiness])),
      appointmentRepository: new InMemoryAppointmentRepository(),
      leadRepository: new InMemoryLeadRepository(),
      calendarAdapter: new NoopCalendarAdapter(),
    });

    // Register Tenant B
    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        businessName: 'Dallas Plumbing',
        fullName: 'Sara Ahmed',
        email: 'sara@dallasplumbing.com',
        password: 'StrongPassword123',
      },
    });
    expect(regB.statusCode).toBe(201);
    const { accessToken: tokenB, user: userB } = regB.json() as {
      accessToken: string;
      user: { businessId: string };
    };

    // Tenant B cannot invite super_admin
    const badRoleInvite = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { authorization: `Bearer ${tokenB}` },
      payload: {
        fullName: 'Hacker',
        email: 'hack@dallasplumbing.com',
        role: 'super_admin',
        password: 'StrongPassword123',
      },
    });
    expect(badRoleInvite.statusCode).toBe(400);

    // Tenant B cannot deactivate Tenant A's user (IDOR check -> 404)
    const idorDeactivate = await app.inject({
      method: 'PATCH',
      url: '/api/v1/team/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      headers: { authorization: `Bearer ${tokenB}` },
      payload: { isActive: false },
    });
    expect(idorDeactivate.statusCode).toBe(404);

    // Suspended Tenant B is blocked from protected routes and login
    userRepo.setBusinessSuspended(userB.businessId, true);
    const blockedReq = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(blockedReq.statusCode).toBe(403);

    const blockedLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'sara@dallasplumbing.com', password: 'StrongPassword123' },
    });
    expect(blockedLogin.statusCode).toBe(403);

    await app.close();
  });

  it('locks /api/v1/super-admin/* to super_admin only and logs impersonation/updates', async () => {
    const users = [
      ...createDemoUsers(),
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0',
        businessId: NORTHSTAR_BUSINESS_ID,
        email: 'super@voxdesk.ai',
        fullName: 'VoxDesk Super Admin',
        role: 'super_admin' as const,
        isActive: true,
        passwordHash: hashPassword('SuperSecure123!'),
      },
    ];
    const superAdminService = new InMemorySuperAdminService([
      {
        id: NORTHSTAR_BUSINESS_ID,
        name: demoBusiness.name,
        location: demoBusiness.location,
        timezone: demoBusiness.timezone,
        aiVoice: 'Aoede',
        status: 'active',
        planTier: 'growth',
        monthlyMinuteLimit: 750,
        minutesUsedThisMonth: 120,
        totalCalls: 40,
        totalAppointments: 18,
        ownerEmail: 'admin@northstar.example',
        ownerName: 'NorthStar Admin',
        createdAt: new Date().toISOString(),
      },
    ]);

    const app = await buildApiServer({
      jwtSecret: 'test-jwt-secret',
      livekitUrl: 'wss://test.livekit.cloud',
      livekitApiKey: 'test-lk-key',
      livekitApiSecret: 'test-lk-secret-that-is-long-enough-32chars',
      userRepository: new InMemoryUserRepository(users),
      businessService: new BusinessService(new InMemoryBusinessRepository([demoBusiness])),
      appointmentRepository: new InMemoryAppointmentRepository(),
      leadRepository: new InMemoryLeadRepository(),
      calendarAdapter: new NoopCalendarAdapter(),
      superAdminService,
    });

    // Normal admin must get 403 on super-admin routes
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@northstar.example', password: 'NorthStarAdmin123!' },
    });
    const adminToken = (adminLogin.json() as { accessToken: string }).accessToken;

    const adminBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/super-admin/overview',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminBlocked.statusCode).toBe(403);

    // Super Admin succeeds
    const superLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'super@voxdesk.ai', password: 'SuperSecure123!' },
    });
    expect(superLogin.statusCode).toBe(200);
    const superToken = (superLogin.json() as { accessToken: string }).accessToken;

    const ovRes = await app.inject({
      method: 'GET',
      url: '/api/v1/super-admin/overview',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(ovRes.statusCode).toBe(200);
    expect((ovRes.json() as { overview: { totalBusinesses: number } }).overview.totalBusinesses).toBe(1);

    // Create client business via Super Admin
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/super-admin/businesses',
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        businessName: 'North Texas HVAC',
        ownerFullName: 'Mark Miller',
        ownerEmail: 'mark@northtxhvac.com',
        ownerPassword: 'StrongPassword123',
        planTier: 'pro',
        monthlyMinuteLimit: 2000,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBiz = (createRes.json() as { business: { id: string } }).business;

    // Impersonate & verify audit log entry
    const impRes = await app.inject({
      method: 'POST',
      url: `/api/v1/super-admin/impersonate/${createdBiz.id}`,
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(impRes.statusCode).toBe(200);
    expect((impRes.json() as { user: { impersonatedBy?: string } }).user.impersonatedBy).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0',
    );

    const logsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/super-admin/audit-logs',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(logsRes.statusCode).toBe(200);
    const actions = (logsRes.json() as { logs: Array<{ action: string }> }).logs.map((l) => l.action);
    expect(actions).toContain('business.impersonated');
    expect(actions).toContain('business.created');

    // Calls & Diagnostics endpoint is super_admin only
    const adminCallsBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/super-admin/calls',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminCallsBlocked.statusCode).toBe(403);

    const superCallsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/super-admin/calls',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(superCallsRes.statusCode).toBe(200);
    expect((superCallsRes.json() as { calls: unknown[] }).calls.length).toBeGreaterThanOrEqual(1);

    // Super Admin can reset client owner password (audited)
    const resetRes = await app.inject({
      method: 'POST',
      url: `/api/v1/super-admin/businesses/${createdBiz.id}/reset-password`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { newPassword: 'NewStrongPassword123' },
    });
    expect(resetRes.statusCode).toBe(200);
    expect((resetRes.json() as { ok: boolean }).ok).toBe(true);

    await app.close();
  });
});
