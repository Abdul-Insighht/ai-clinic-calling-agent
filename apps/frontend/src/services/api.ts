export type AuthUser = {
  id: string;
  businessId: string;
  email: string;
  fullName: string;
  role: 'super_admin' | 'owner' | 'admin' | 'staff';
  isActive?: boolean;
  impersonatedBy?: string;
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
  status: 'active' | 'trial' | 'suspended';
  planTier: 'free' | 'starter' | 'growth' | 'pro' | 'scale' | 'enterprise';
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

export type BusinessSubscription = {
  status: string;
  planTier: string;
  monthlyMinuteLimit: number;
  minutesUsedThisMonth: number;
};

export type KnowledgeDocumentItem = {
  id: string;
  title: string;
  sourceType: 'text' | 'file' | 'url';
  content: string;
  createdAt: string;
};

export type BusinessProfile = {
  name: string;
  receptionistName: string;
  description: string;
  location: string;
  timezone: string;
  serviceAreas: string[];
  hours: Record<string, string>;
  services: string[];
  emergencyPolicy: string;
  pricingPolicy: string;
  greetingMessage?: string;
  industry?: string;
  customInstructions?: string;
  knowledgeDocs?: KnowledgeDocumentItem[];
  appointmentDurationMinutes?: number;
  aiVoice?: string;
  aiModel?: string;
  supportedLanguages?: string[];
  enforceServiceArea?: boolean;
  askCallerAddress?: boolean;
  faqs?: Array<{ question: string; answer: string }>;
};

export type AvailableSlot = {
  slotId: string;
  date: string;
  day: string;
  startTime: string;
  endTime: string;
  label: string;
  timezone: string;
};

export type BookedAppointmentItem = {
  id: string;
  bookingCode?: string;
  callId?: string | null;
  customerName: string;
  phoneE164: string;
  customerEmail?: string | null;
  address?: string | null;
  reason: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: string;
  googleEventId: string | null;
  createdAt: string;
};

export type CallLogItem = {
  id: string;
  roomName: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
};

export type LeadItem = {
  id: string;
  customerName: string;
  phoneE164: string;
  reason: string;
  location: string | null;
  preferredTime: string | null;
  status: string;
  createdAt: string;
};

export type LiveKitTokenResponse = {
  token: string;
  roomName: string;
  livekitUrl: string;
};

export type PerformanceMetrics = {
  sampleCount: number;
  avgToolDurationMs: number | null;
  p50ToolDurationMs: number | null;
  p95ToolDurationMs: number | null;
  toolSuccessRate: number | null;
  dbPool: {
    total: number;
    idle: number;
    waiting: number;
  } | null;
};

export type ChannelSettings = {
  inboundPhone: string;
  outboundCallerId: string;
  transferPhone: string;
  whatsappNumber: string;
  autoWhatsappConfirm: boolean;
  autoWhatsappReminder: boolean;
  whatsappTemplate: string;
};

export type VoiceCatalogItem = {
  id: string;
  displayName: string;
  useCase: string;
  gender: 'female' | 'male' | 'neutral';
  pitch: 'low' | 'medium' | 'high';
  description: string;
  languageCode: string;
  curated: boolean;
  recommended?: boolean;
};

export type VoiceCatalogResponse = {
  voices: VoiceCatalogItem[];
  totalAvailable: number;
  source: 'google_live' | 'curated_fallback';
};

export type OutboundCampaign = {
  id: string;
  name: string;
  type: 'Appointment Reminder' | 'Lead Follow-up' | 'Missed Call Callback' | 'Patient Feedback';
  status: 'active' | 'paused' | 'scheduled';
  totalTargets: number;
  completedCalls: number;
  connectedRate: number;
  scheduleWindow: string;
  scriptPreview: string;
};

const API_BASE_URL = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '').replace(
  /\/+$/,
  '',
);

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    throw new Error(body.message ?? body.error ?? `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ accessToken: string; user: AuthUser }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (payload: {
    businessName: string;
    fullName: string;
    email: string;
    password: string;
    timezone?: string;
    location?: string;
  }) =>
    request<{ accessToken: string; user: AuthUser }>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string }>('/api/v1/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/v1/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),

  inviteTeamMember: (
    token: string,
    payload: { fullName: string; email: string; role: 'admin' | 'staff'; password: string },
  ) =>
    request<{ member: AuthUser }>(
      '/api/v1/team/invite',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token,
    ),

  setTeamMemberActive: (token: string, memberId: string, isActive: boolean) =>
    request<{ member: AuthUser }>(
      `/api/v1/team/${encodeURIComponent(memberId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      },
      token,
    ),

  getSuperAdminOverview: (token: string) =>
    request<{ overview: SuperAdminOverview }>('/api/v1/super-admin/overview', {}, token),

  listSuperAdminBusinesses: (
    token: string,
    filters?: { q?: string; status?: string; planTier?: string },
  ) => {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters?.planTier && filters.planTier !== 'all') params.set('planTier', filters.planTier);
    const qs = params.toString();
    return request<{ businesses: SuperAdminBusinessSummary[] }>(
      `/api/v1/super-admin/businesses${qs ? `?${qs}` : ''}`,
      {},
      token,
    );
  },

  createSuperAdminBusiness: (
    token: string,
    payload: {
      businessName: string;
      ownerFullName: string;
      ownerEmail: string;
      ownerPassword: string;
      location?: string;
      timezone?: string;
      planTier?: SuperAdminBusinessSummary['planTier'];
      monthlyMinuteLimit?: number;
    },
  ) =>
    request<{ business: SuperAdminBusinessSummary }>(
      '/api/v1/super-admin/businesses',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  updateSuperAdminBusiness: (
    token: string,
    businessId: string,
    payload: {
      businessName?: string;
      location?: string;
      timezone?: string;
      aiVoice?: string;
      ownerFullName?: string;
      ownerEmail?: string;
      status?: SuperAdminBusinessSummary['status'];
      planTier?: SuperAdminBusinessSummary['planTier'];
      monthlyMinuteLimit?: number;
    },
  ) =>
    request<{ business: SuperAdminBusinessSummary }>(
      `/api/v1/super-admin/businesses/${encodeURIComponent(businessId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token,
    ),

  impersonateBusiness: (token: string, businessId: string) =>
    request<{ accessToken: string; user: AuthUser; businessName: string }>(
      `/api/v1/super-admin/impersonate/${encodeURIComponent(businessId)}`,
      { method: 'POST' },
      token,
    ),

  getSuperAdminAuditLogs: (token: string, limit = 50) =>
    request<{ logs: SuperAdminAuditLogItem[] }>(
      `/api/v1/super-admin/audit-logs?limit=${limit}`,
      {},
      token,
    ),

  getSuperAdminCalls: (token: string, limit = 50) =>
    request<{ calls: SuperAdminCallItem[]; metrics: PerformanceMetrics }>(
      `/api/v1/super-admin/calls?limit=${limit}`,
      {},
      token,
    ),

  resetSuperAdminBusinessPassword: (token: string, businessId: string, newPassword: string) =>
    request<{ ok: boolean }>(
      `/api/v1/super-admin/businesses/${encodeURIComponent(businessId)}/reset-password`,
      { method: 'POST', body: JSON.stringify({ newPassword }) },
      token,
    ),

  getHealth: () =>
    request<{
      status: string;
      postgresConfigured?: boolean;
      redisConfigured?: boolean;
      calendarConfigured?: boolean;
    }>('/health/ready'),

  getBusiness: (token: string) =>
    request<{ business: BusinessProfile; subscription?: BusinessSubscription }>(
      '/api/v1/business',
      {},
      token,
    ),

  updateBusiness: (token: string, updates: Partial<BusinessProfile>) =>
    request<{ business: BusinessProfile }>(
      '/api/v1/business',
      {
        method: 'PATCH',
        body: JSON.stringify(updates),
      },
      token,
    ),

  listKnowledgeDocs: (token: string) =>
    request<{ docs: KnowledgeDocumentItem[] }>('/api/v1/knowledge/docs', {}, token),

  addKnowledgeDoc: (
    token: string,
    payload: { title?: string; sourceType: 'text' | 'file' | 'url'; content?: string; url?: string },
  ) =>
    request<{ doc: KnowledgeDocumentItem }>(
      '/api/v1/knowledge/docs',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  deleteKnowledgeDoc: (token: string, id: string) =>
    request<{ ok: boolean }>(
      `/api/v1/knowledge/docs/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token,
    ),

  getAppointments: (token: string) =>
    request<{ appointments: BookedAppointmentItem[] }>('/api/v1/appointments', {}, token),

  cancelAppointment: (token: string, appointmentId: string) =>
    request<{ appointment: BookedAppointmentItem }>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/cancel`,
      { method: 'POST' },
      token,
    ),

  rescheduleAppointment: (token: string, appointmentId: string, slotId: string) =>
    request<{ appointment: BookedAppointmentItem }>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/reschedule`,
      {
        method: 'POST',
        body: JSON.stringify({ slotId }),
      },
      token,
    ),

  getCalls: (token: string) => request<{ calls: CallLogItem[] }>('/api/v1/calls', {}, token),

  getAvailability: (token: string, requestedDay?: string) =>
    request<{ availableSlots: AvailableSlot[]; timeZone: string }>(
      `/api/v1/appointments/availability${requestedDay ? `?requestedDay=${encodeURIComponent(requestedDay)}` : ''}`,
      {},
      token,
    ),

  getLeads: (token: string) => request<{ leads: LeadItem[] }>('/api/v1/leads', {}, token),

  getTeam: (token: string) => request<{ members: AuthUser[] }>('/api/v1/team', {}, token),

  getVoices: (
    token: string,
    filters?: { q?: string; useCase?: string; gender?: string; pitch?: string; limit?: number },
  ) => {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.useCase && filters.useCase !== 'all') params.set('useCase', filters.useCase);
    if (filters?.gender && filters.gender !== 'all') params.set('gender', filters.gender);
    if (filters?.pitch && filters.pitch !== 'all') params.set('pitch', filters.pitch);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return request<VoiceCatalogResponse>(`/api/v1/voices${qs ? `?${qs}` : ''}`, {}, token);
  },

  getPerformanceMetrics: (token: string) =>
    request<{ metrics: PerformanceMetrics }>('/api/v1/metrics/performance', {}, token),

  createLiveKitToken: (token: string, participantName?: string) =>
    request<LiveKitTokenResponse>(
      '/api/v1/livekit/token',
      {
        method: 'POST',
        body: JSON.stringify({ participantName }),
      },
      token,
    ),

  getChannels: (token: string) =>
    request<{ channels: ChannelSettings | null }>('/api/v1/workspace/channels', {}, token),

  saveChannels: (token: string, channels: ChannelSettings) =>
    request<{ channels: ChannelSettings }>(
      '/api/v1/workspace/channels',
      {
        method: 'PUT',
        body: JSON.stringify(channels),
      },
      token,
    ),

  getCampaigns: (token: string) =>
    request<{ campaigns: OutboundCampaign[] | null }>('/api/v1/workspace/campaigns', {}, token),

  saveCampaigns: (token: string, campaigns: OutboundCampaign[]) =>
    request<{ campaigns: OutboundCampaign[] }>(
      '/api/v1/workspace/campaigns',
      {
        method: 'PUT',
        body: JSON.stringify({ campaigns }),
      },
      token,
    ),
};
