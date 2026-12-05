import {
  Activity,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Pencil,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  api,
  type AuthUser,
  type PerformanceMetrics,
  type SuperAdminAuditLogItem,
  type SuperAdminBusinessSummary,
  type SuperAdminCallItem,
  type SuperAdminOverview,
} from '../services/api';

type SuperAdminPanelProps = {
  token: string;
  user: AuthUser;
  onInspectBusiness: (
    supportToken: string,
    supportUser: AuthUser,
    initialSection?: 'overview' | 'playground',
  ) => void;
  onLogout: () => void;
};

export function SuperAdminPanel({
  token,
  user,
  onInspectBusiness,
  onLogout,
}: SuperAdminPanelProps) {
  const [tab, setTab] = useState<'overview' | 'businesses' | 'calls' | 'audit'>('businesses');
  const [overview, setOverview] = useState<SuperAdminOverview | null>(null);
  const [businesses, setBusinesses] = useState<SuperAdminBusinessSummary[]>([]);
  const [recentCalls, setRecentCalls] = useState<SuperAdminCallItem[]>([]);
  const [perfMetrics, setPerfMetrics] = useState<PerformanceMetrics | null>(null);
  const [auditLogs, setAuditLogs] = useState<SuperAdminAuditLogItem[]>([]);
  const [resetTarget, setResetTarget] = useState<SuperAdminBusinessSummary | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetModalError, setResetModalError] = useState<string | null>(null);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [editTarget, setEditTarget] = useState<SuperAdminBusinessSummary | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    businessName: '',
    location: '',
    timezone: 'America/Chicago',
    aiVoice: 'Aoede',
    ownerFullName: '',
    ownerEmail: '',
    status: 'active' as SuperAdminBusinessSummary['status'],
    planTier: 'growth' as SuperAdminBusinessSummary['planTier'],
    monthlyMinuteLimit: 750,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');

  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({
    businessName: '',
    ownerFullName: '',
    ownerEmail: '',
    ownerPassword: '',
    location: 'Austin, TX',
    timezone: 'America/Chicago',
    planTier: 'growth' as SuperAdminBusinessSummary['planTier'],
    monthlyMinuteLimit: 750,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, bizRes, callsRes, logRes] = await Promise.all([
        api.getSuperAdminOverview(token),
        api.listSuperAdminBusinesses(token, {
          q: search.trim() || undefined,
          status: statusFilter,
          planTier: planFilter,
        }),
        api.getSuperAdminCalls(token, 50),
        api.getSuperAdminAuditLogs(token, 50),
      ]);
      setOverview(ovRes.overview);
      setBusinesses(bizRes.businesses);
      setRecentCalls(callsRes.calls);
      setPerfMetrics(callsRes.metrics);
      setAuditLogs(logRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Super Admin data');
    } finally {
      setLoading(false);
    }
  }, [token, search, statusFilter, planFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateClient(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createSuperAdminBusiness(token, createForm);
      setBusinesses((prev) => [res.business, ...prev]);
      setShowCreate(false);
      setCreateForm({
        businessName: '',
        ownerFullName: '',
        ownerEmail: '',
        ownerPassword: '',
        location: 'Austin, TX',
        timezone: 'America/Chicago',
        planTier: 'growth',
        monthlyMinuteLimit: 750,
      });
      setNotice(`Created client workspace "${res.business.name}" (${res.business.ownerEmail}).`);
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create client');
    } finally {
      setCreating(false);
    }
  }

  async function handleUpdateTenant(
    biz: SuperAdminBusinessSummary,
    updates: {
      status?: SuperAdminBusinessSummary['status'];
      planTier?: SuperAdminBusinessSummary['planTier'];
      monthlyMinuteLimit?: number;
    },
  ) {
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateSuperAdminBusiness(token, biz.id, updates);
      setBusinesses((prev) => prev.map((b) => (b.id === biz.id ? res.business : b)));
      setNotice(`Updated "${biz.name}".`);
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function handleSaveBusinessEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateSuperAdminBusiness(token, editTarget.id, {
        businessName: editForm.businessName.trim(),
        location: editForm.location.trim(),
        timezone: editForm.timezone.trim(),
        aiVoice: editForm.aiVoice.trim(),
        ownerFullName: editForm.ownerFullName.trim(),
        ownerEmail: editForm.ownerEmail.trim(),
        status: editForm.status,
        planTier: editForm.planTier,
        monthlyMinuteLimit: Number(editForm.monthlyMinuteLimit) || 250,
      });
      setBusinesses((prev) => prev.map((b) => (b.id === editTarget.id ? res.business : b)));
      setNotice(`Updated details for ${res.business.name}.`);
      setEditTarget(null);
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update business details');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleInspect(
    biz: SuperAdminBusinessSummary,
    initialSection: 'overview' | 'playground' = 'overview',
  ) {
    setError(null);
    try {
      const res = await api.impersonateBusiness(token, biz.id);
      onInspectBusiness(res.accessToken, res.user, initialSection);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open inspect mode');
    }
  }

  async function handleResetOwnerPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setResetModalError(null);
    if (resetPasswordValue.length < 10) {
      setResetModalError(
        'Password must be at least 10 characters and include uppercase, lowercase, and a number.',
      );
      return;
    }
    setResettingPassword(true);
    setError(null);
    setNotice(null);
    try {
      await api.resetSuperAdminBusinessPassword(token, resetTarget.id, resetPasswordValue);
      setNotice(`Owner password reset for "${resetTarget.name}".`);
      setResetTarget(null);
      setResetPasswordValue('');
      setShowResetPassword(false);
      void loadData();
    } catch (err) {
      setResetModalError(err instanceof Error ? err.message : 'Could not reset owner password');
    } finally {
      setResettingPassword(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', padding: '20px 24px', maxWidth: 1320, margin: '0 auto' }}>
      {/* Top Header */}
      <div
        className="card"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="brand-mark">
            <Sparkles size={18} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 17 }}>VoxDesk Super Admin Console</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              Platform Control Center · Signed in as {user.email}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'businesses' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('businesses')}
          >
            <Building2 size={14} /> Businesses ({overview?.totalBusinesses ?? businesses.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'calls' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('calls')}
          >
            <PhoneCall size={14} /> Live Calls &amp; Diagnostics
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'overview' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('overview')}
          >
            <Activity size={14} /> Platform Metrics
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'audit' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('audit')}
          >
            <ShieldCheck size={14} /> Audit Logs
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onLogout}>
            <LogOut size={14} /> Sign Out
          </button>
        </div>
      </div>

      {error && <div className="error-box">{error}</div>}
      {notice && <div className="success-box">{notice}</div>}

      {/* Top KPI Summary Cards */}
      {overview && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div className="card">
            <div className="muted" style={{ fontSize: 12 }}>TOTAL ORGANIZATIONS</div>
            <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{overview.totalBusinesses}</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              {overview.activeBusinesses} active · {overview.trialBusinesses} trial ·{' '}
              {overview.suspendedBusinesses} suspended
            </div>
          </div>

          <div className="card">
            <div className="muted" style={{ fontSize: 12 }}>PLATFORM CALLS & MINUTES</div>
            <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>
              {overview.totalMinutes.toLocaleString()} min
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              {overview.totalCalls.toLocaleString()} calls · {overview.totalAppointments.toLocaleString()} bookings
            </div>
          </div>

          <div className="card">
            <div className="muted" style={{ fontSize: 12 }}>ESTIMATED MONTHLY REVENUE (MRR)</div>
            <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4, color: '#10b981' }}>
              ${overview.estimatedMrrUsd.toLocaleString()}
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              Active & trial subscription plans
            </div>
          </div>

          <div className="card">
            <div className="muted" style={{ fontSize: 12 }}>ESTIMATED INFRA COST (AI+LK+SIP)</div>
            <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>
              ${overview.estimatedMonthlyCostUsd.toFixed(2)}
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              Calculated at $0.0384 / min
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: BUSINESSES DIRECTORY */}
      {tab === 'businesses' && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Client Organizations</h3>
              <div className="muted">
                Monitor usage, manage subscription plans, suspend/activate, or inspect any workspace
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowCreate((v) => !v)}
            >
              <Plus size={14} /> {showCreate ? 'Close Form' : 'Create Client Business'}
            </button>
          </div>

          {showCreate && (
            <form
              onSubmit={handleCreateClient}
              style={{
                padding: 14,
                marginBottom: 16,
                borderRadius: 10,
                border: '1px solid rgba(59, 130, 246, 0.35)',
                background: 'rgba(59, 130, 246, 0.04)',
              }}
            >
              <h4 style={{ marginTop: 0, marginBottom: 10 }}>Provision New Client Workspace</h4>
              <div className="form-grid">
                <div>
                  <label className="field-label">Business Name</label>
                  <input
                    className="input"
                    value={createForm.businessName}
                    onChange={(e) => setCreateForm({ ...createForm, businessName: e.target.value })}
                    placeholder="e.g. North Texas HVAC"
                    required
                  />
                </div>
                <div>
                  <label className="field-label">Owner Full Name</label>
                  <input
                    className="input"
                    value={createForm.ownerFullName}
                    onChange={(e) => setCreateForm({ ...createForm, ownerFullName: e.target.value })}
                    placeholder="e.g. Mark Miller"
                    required
                  />
                </div>
                <div>
                  <label className="field-label">Owner Email</label>
                  <input
                    className="input"
                    type="email"
                    value={createForm.ownerEmail}
                    onChange={(e) => setCreateForm({ ...createForm, ownerEmail: e.target.value })}
                    placeholder="owner@northtxhvac.com"
                    required
                  />
                </div>
                <div>
                  <label className="field-label">Owner Password (10+ chars)</label>
                  <input
                    className="input"
                    type="password"
                    value={createForm.ownerPassword}
                    onChange={(e) => setCreateForm({ ...createForm, ownerPassword: e.target.value })}
                    placeholder="Strong password"
                    required
                  />
                </div>
                <div>
                  <label className="field-label">Location</label>
                  <input
                    className="input"
                    value={createForm.location}
                    onChange={(e) => setCreateForm({ ...createForm, location: e.target.value })}
                  />
                </div>
                <div>
                  <label className="field-label">Plan & Monthly Minute Limit</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <select
                      className="select"
                      value={createForm.planTier}
                      onChange={(e) => {
                        const tier = e.target.value as SuperAdminBusinessSummary['planTier'];
                        const limits: Record<SuperAdminBusinessSummary['planTier'], number> = {
                          free: 30,
                          starter: 250,
                          growth: 750,
                          pro: 2000,
                          scale: 5000,
                          enterprise: 15000,
                        };
                        setCreateForm({
                          ...createForm,
                          planTier: tier,
                          monthlyMinuteLimit: limits[tier],
                        });
                      }}
                    >
                      <option value="free">Free (30m)</option>
                      <option value="starter">Starter ($19 · 250m)</option>
                      <option value="growth">Growth ($59 · 750m)</option>
                      <option value="pro">Pro ($149 · 2,000m)</option>
                      <option value="scale">Scale ($349 · 5,000m)</option>
                      <option value="enterprise">Enterprise ($899 · 15,000m)</option>
                    </select>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={createForm.monthlyMinuteLimit}
                      onChange={(e) =>
                        setCreateForm({
                          ...createForm,
                          monthlyMinuteLimit: Number.parseInt(e.target.value || '750', 10),
                        })
                      }
                      style={{ width: 110 }}
                    />
                  </div>
                </div>
              </div>
              <button className="btn btn-sm" type="submit" disabled={creating}>
                {creating ? 'Creating...' : 'Create Client & Owner Login'}
              </button>
            </form>
          )}

          {/* Filters */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(200px, 2fr) repeat(2, minmax(140px, 1fr))',
              gap: 8,
              marginBottom: 12,
            }}
          >
            <div style={{ position: 'relative' }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  opacity: 0.55,
                }}
              />
              <input
                className="input"
                style={{ paddingLeft: 30, margin: 0 }}
                placeholder="Search business, owner email, or city..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              className="select"
              style={{ margin: 0 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
              <option value="suspended">Suspended</option>
            </select>

            <select
              className="select"
              style={{ margin: 0 }}
              value={planFilter}
              onChange={(e) => setPlanFilter(e.target.value)}
            >
              <option value="all">All Plans</option>
              <option value="free">Free</option>
              <option value="starter">Starter</option>
              <option value="growth">Growth</option>
              <option value="pro">Pro</option>
              <option value="scale">Scale</option>
              <option value="enterprise">Enterprise</option>
            </select>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Owner</th>
                  <th>Plan</th>
                  <th>Minutes (This Mo)</th>
                  <th>Calls / Bookings</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {businesses.map((biz) => (
                  <tr key={biz.id}>
                    <td>
                      <strong>{biz.name}</strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {biz.location} · Voice: {biz.aiVoice}
                      </div>
                    </td>
                    <td>
                      <div>{biz.ownerName ?? '—'}</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>{biz.ownerEmail ?? '—'}</div>
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ margin: 0, padding: '4px 8px', fontSize: 12 }}
                        value={biz.planTier}
                        onChange={(e) =>
                          void handleUpdateTenant(biz, {
                            planTier: e.target.value as SuperAdminBusinessSummary['planTier'],
                          })
                        }
                      >
                        <option value="free">Free</option>
                        <option value="starter">Starter ($19)</option>
                        <option value="growth">Growth ($59)</option>
                        <option value="pro">Pro ($149)</option>
                        <option value="scale">Scale ($349)</option>
                        <option value="enterprise">Enterprise ($899)</option>
                      </select>
                    </td>
                    <td>
                      <strong>{biz.minutesUsedThisMonth}</strong> / {biz.monthlyMinuteLimit} min
                      {biz.monthlyMinuteLimit > 0 &&
                      biz.minutesUsedThisMonth >= biz.monthlyMinuteLimit ? (
                        <div style={{ marginTop: 3 }}>
                          <span className="badge badge-warn">Quota Reached</span>
                        </div>
                      ) : biz.monthlyMinuteLimit > 0 &&
                        biz.minutesUsedThisMonth / biz.monthlyMinuteLimit >= 0.8 ? (
                        <div style={{ marginTop: 3 }}>
                          <span className="badge badge-info">Near Limit</span>
                        </div>
                      ) : null}
                    </td>
                    <td>
                      {biz.totalCalls} calls · {biz.totalAppointments} booked
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          biz.status === 'active'
                            ? 'badge-ok'
                            : biz.status === 'trial'
                              ? 'badge-info'
                              : 'badge-warn'
                        }`}
                        style={{ textTransform: 'capitalize' }}
                      >
                        {biz.status}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleInspect(biz, 'playground')}
                          title="Launch Voice Playground for this business"
                        >
                          <PhoneCall size={13} /> Test Call
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleInspect(biz, 'overview')}
                          title="Inspect this client's admin workspace"
                        >
                          <Eye size={13} /> Inspect
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setEditTarget(biz);
                            setEditForm({
                              businessName: biz.name,
                              location: biz.location,
                              timezone: biz.timezone,
                              aiVoice: biz.aiVoice,
                              ownerFullName: biz.ownerName ?? '',
                              ownerEmail: biz.ownerEmail ?? '',
                              status: biz.status,
                              planTier: biz.planTier,
                              monthlyMinuteLimit: biz.monthlyMinuteLimit,
                            });
                          }}
                          title="Edit business & owner details"
                        >
                          <Pencil size={13} /> Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setResetTarget(biz);
                            setResetPasswordValue('');
                            setShowResetPassword(false);
                            setResetModalError(null);
                          }}
                          title="Reset owner password"
                        >
                          <KeyRound size={13} /> Reset PW
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            void handleUpdateTenant(biz, {
                              status: biz.status === 'suspended' ? 'active' : 'suspended',
                            })
                          }
                        >
                          <ShieldAlert size={13} />{' '}
                          {biz.status === 'suspended' ? 'Activate' : 'Suspend'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: LIVE CALLS & DIAGNOSTICS */}
      {tab === 'calls' && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Live Calls &amp; Developer Diagnostics</h3>
              <div className="muted">
                Platform-wide call sessions, tool execution latency, and Neon DB pool health
              </div>
            </div>
          </div>

          {perfMetrics && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: 10,
                marginBottom: 16,
              }}
            >
              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11.5 }}>AVG TOOL LATENCY</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>
                  {perfMetrics.avgToolDurationMs != null ? `${perfMetrics.avgToolDurationMs}ms` : '—'}
                </div>
              </div>
              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11.5 }}>P95 TOOL LATENCY</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>
                  {perfMetrics.p95ToolDurationMs != null ? `${perfMetrics.p95ToolDurationMs}ms` : '—'}
                </div>
              </div>
              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11.5 }}>TOOL SUCCESS RATE</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>
                  {perfMetrics.toolSuccessRate != null
                    ? `${Math.round(perfMetrics.toolSuccessRate * 100)}%`
                    : '—'}
                </div>
              </div>
              <div className="card" style={{ padding: 12 }}>
                <div className="muted" style={{ fontSize: 11.5 }}>NEON DB POOL</div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>
                  {perfMetrics.dbPool
                    ? `${perfMetrics.dbPool.total} total · ${perfMetrics.dbPool.idle} idle`
                    : '—'}
                </div>
              </div>
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Room Name</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Started At</th>
                </tr>
              </thead>
              <tbody>
                {recentCalls.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted">No call sessions recorded yet.</td>
                  </tr>
                ) : (
                  recentCalls.map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.businessName}</strong></td>
                      <td className="muted" style={{ fontSize: 12 }}>{c.roomName}</td>
                      <td>
                        <span
                          className={`badge ${
                            c.status === 'completed'
                              ? 'badge-ok'
                              : c.status === 'active'
                                ? 'badge-info'
                                : 'badge-warn'
                          }`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td>{c.durationSeconds != null ? `${c.durationSeconds}s` : '—'}</td>
                      <td>{new Date(c.startedAt).toLocaleString()}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PLATFORM METRICS */}
      {tab === 'overview' && overview && (
        <div className="card">
          <h3>Platform Economics & Health Summary</h3>
          <p className="muted">
            Live snapshot across all tenants on VoxDesk AI (Gemini 4 Live + LiveKit Cloud).
          </p>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <td><strong>Total Onboarded Businesses</strong></td>
                  <td>{overview.totalBusinesses} ({overview.activeBusinesses} active, {overview.trialBusinesses} trial, {overview.suspendedBusinesses} suspended)</td>
                </tr>
                <tr>
                  <td><strong>Cumulative Call Sessions & Minutes</strong></td>
                  <td>{overview.totalCalls} calls · {overview.totalMinutes} minutes</td>
                </tr>
                <tr>
                  <td><strong>Total Appointments Booked</strong></td>
                  <td>{overview.totalAppointments} bookings</td>
                </tr>
                <tr>
                  <td><strong>Estimated Monthly Subscription Revenue (MRR)</strong></td>
                  <td><strong>${overview.estimatedMrrUsd.toLocaleString()} / mo</strong></td>
                </tr>
                <tr>
                  <td><strong>Estimated Underlying AI + LiveKit + SIP Cost</strong></td>
                  <td>${overview.estimatedMonthlyCostUsd.toFixed(2)} / mo</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="card">
          <h3>Super Admin Audit Trail</h3>
          <p className="muted">
            Every workspace creation, plan/status update, and support inspect session is logged.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target Business</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted">No audit events recorded yet.</td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td>{new Date(log.createdAt).toLocaleString()}</td>
                      <td>{log.actorEmail ?? log.actorUserId}</td>
                      <td><span className="badge badge-info">{log.action}</span></td>
                      <td>{log.targetBusinessName ?? log.targetBusinessId ?? '—'}</td>
                      <td className="muted" style={{ fontSize: 12 }}>
                        {JSON.stringify(log.details)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Business & Owner Details Modal */}
      {editTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 50,
          }}
        >
          <form
            className="card"
            onSubmit={handleSaveBusinessEdit}
            style={{ width: '100%', maxWidth: 640, maxHeight: '90vh', overflowY: 'auto' }}
          >
            <h3 style={{ marginTop: 0 }}>Edit Client Business Details</h3>
            <p className="muted" style={{ fontSize: 13 }}>
              Update onboarding, owner contact, voice, and plan settings for{' '}
              <strong>{editTarget.name}</strong>.
            </p>
            <div className="form-grid">
              <div>
                <label className="field-label">Business Name</label>
                <input
                  className="input"
                  value={editForm.businessName}
                  onChange={(e) => setEditForm({ ...editForm, businessName: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="field-label">Location</label>
                <input
                  className="input"
                  value={editForm.location}
                  onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="field-label">Owner Full Name</label>
                <input
                  className="input"
                  value={editForm.ownerFullName}
                  onChange={(e) => setEditForm({ ...editForm, ownerFullName: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="field-label">Owner Email</label>
                <input
                  className="input"
                  type="email"
                  value={editForm.ownerEmail}
                  onChange={(e) => setEditForm({ ...editForm, ownerEmail: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="field-label">Timezone</label>
                <select
                  className="select"
                  value={editForm.timezone}
                  onChange={(e) => setEditForm({ ...editForm, timezone: e.target.value })}
                >
                  {[
                    'America/Chicago',
                    'America/New_York',
                    'America/Denver',
                    'America/Los_Angeles',
                    'Asia/Karachi',
                    'Europe/London',
                    'Asia/Dubai',
                  ].includes(editForm.timezone) ? null : (
                    <option value={editForm.timezone}>{editForm.timezone}</option>
                  )}
                  <option value="America/Chicago">America/Chicago (US Central)</option>
                  <option value="America/New_York">America/New_York (US Eastern)</option>
                  <option value="America/Denver">America/Denver (US Mountain)</option>
                  <option value="America/Los_Angeles">America/Los_Angeles (US Pacific)</option>
                  <option value="Asia/Karachi">Asia/Karachi (Pakistan)</option>
                  <option value="Europe/London">Europe/London (UK)</option>
                  <option value="Asia/Dubai">Asia/Dubai (UAE)</option>
                </select>
              </div>
              <div>
                <label className="field-label">AI Voice</label>
                <select
                  className="select"
                  value={editForm.aiVoice}
                  onChange={(e) => setEditForm({ ...editForm, aiVoice: e.target.value })}
                >
                  {[
                    'Aoede',
                    'Puck',
                    'Fola',
                    'Hali',
                    'Daro',
                    'Cleo',
                    'Arlo',
                    'Finn',
                    'Enya',
                    'Jett',
                    'Knox',
                    'Neno',
                  ].includes(editForm.aiVoice) ? null : (
                    <option value={editForm.aiVoice}>{editForm.aiVoice}</option>
                  )}
                  <option value="Aoede">Aoede · Bilingual Classic (Female)</option>
                  <option value="Puck">Puck · Warm Conversational</option>
                  <option value="Fola">Fola · Modern Reception (Female)</option>
                  <option value="Hali">Hali · Calm &amp; Comforting (Female)</option>
                  <option value="Daro">Daro · Confident Male</option>
                  <option value="Cleo">Cleo · Concierge (Female)</option>
                  <option value="Arlo">Arlo · Concierge (Male)</option>
                  <option value="Finn">Finn · Friendly Front-Desk (Male)</option>
                  <option value="Enya">Enya · Tech Support (Female)</option>
                  <option value="Jett">Jett · Calm Advisor (Male)</option>
                  <option value="Knox">Knox · Helpful Support (Male)</option>
                  <option value="Neno">Neno · Digital Assistant</option>
                </select>
              </div>
              <div>
                <label className="field-label">Status</label>
                <select
                  className="select"
                  value={editForm.status}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      status: e.target.value as SuperAdminBusinessSummary['status'],
                    })
                  }
                >
                  <option value="active">Active</option>
                  <option value="trial">Trial</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
              <div>
                <label className="field-label">Plan Tier</label>
                <select
                  className="select"
                  value={editForm.planTier}
                  onChange={(e) => {
                    const nextTier = e.target.value as SuperAdminBusinessSummary['planTier'];
                    const planLimitMap: Record<SuperAdminBusinessSummary['planTier'], number> = {
                      free: 60,
                      starter: 250,
                      growth: 750,
                      pro: 2000,
                      scale: 5000,
                      enterprise: 15000,
                    };
                    setEditForm({
                      ...editForm,
                      planTier: nextTier,
                      monthlyMinuteLimit: planLimitMap[nextTier] ?? editForm.monthlyMinuteLimit,
                    });
                  }}
                >
                  <option value="free">Free</option>
                  <option value="starter">Starter ($19)</option>
                  <option value="growth">Growth ($59)</option>
                  <option value="pro">Pro ($129)</option>
                  <option value="scale">Scale ($299)</option>
                  <option value="enterprise">Enterprise ($599)</option>
                </select>
              </div>
              <div>
                <label className="field-label">Monthly Minute Limit</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={1000000}
                  value={editForm.monthlyMinuteLimit}
                  onChange={(e) =>
                    setEditForm({ ...editForm, monthlyMinuteLimit: Number(e.target.value) })
                  }
                  required
                />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditTarget(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-sm" disabled={savingEdit}>
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Owner Password Modal */}
      {resetTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 50,
          }}
        >
          <form
            className="card"
            onSubmit={handleResetOwnerPassword}
            style={{ width: '100%', maxWidth: 420 }}
          >
            <h3 style={{ marginTop: 0 }}>Reset Owner Password</h3>
            <p className="muted" style={{ fontSize: 13 }}>
              Set a new temporary password for <strong>{resetTarget.name}</strong> (
              {resetTarget.ownerEmail ?? 'owner'}).
            </p>
            {resetModalError && <div className="error-box">{resetModalError}</div>}
            <label className="field-label">New Password (10+ chars, upper, lower, number)</label>
            <div style={{ position: 'relative' }}>
              <input
                className="input"
                type={showResetPassword ? 'text' : 'password'}
                style={{ paddingRight: 40 }}
                autoComplete="new-password"
                value={resetPasswordValue}
                onChange={(e) => setResetPasswordValue(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowResetPassword((v) => !v)}
                aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-65%)',
                  background: 'none',
                  border: 'none',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                  padding: 4,
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {showResetPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setResetTarget(null);
                  setResetModalError(null);
                  setShowResetPassword(false);
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-sm" disabled={resettingPassword}>
                {resettingPassword ? 'Resetting...' : 'Confirm Reset'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
