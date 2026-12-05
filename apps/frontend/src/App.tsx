import {
  Activity,
  AudioLines,
  BarChart3,
  BookOpen,
  Bot,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  PhoneOutgoing,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AnalyticsTab } from './components/AnalyticsTab';
import { CallDetailDrawer } from './components/CallDetailDrawer';
import { ChannelsTab } from './components/ChannelsTab';
import {
  AudioWaveform,
  FloatingVoiceOrb,
  formatTimer,
  type LiveCallSnapshot,
  type OrbController,
  VoiceOrbSphere,
} from './components/FloatingVoiceOrb';
import { OutboundTab } from './components/OutboundTab';
import { RescheduleModal } from './components/RescheduleModal';
import { SuperAdminPanel } from './components/SuperAdminPanel';
import { FALLBACK_CURATED_VOICES, VoicePicker } from './components/VoicePicker';
import {
  api,
  type AuthUser,
  type AvailableSlot,
  type BookedAppointmentItem,
  type BusinessProfile,
  type BusinessSubscription,
  type CallLogItem,
  type ChannelSettings,
  type KnowledgeDocumentItem,
  type LeadItem,
  type OutboundCampaign,
  type PerformanceMetrics,
} from './services/api';

type Section =
  | 'overview'
  | 'agents'
  | 'appointments'
  | 'leads'
  | 'knowledge'
  | 'playground'
  | 'outbound'
  | 'calls'
  | 'analytics'
  | 'channels'
  | 'policies'
  | 'team';

const LANGUAGE_PRESETS: { value: string; label: string; languages: string[] }[] = [
  { value: 'english', label: 'English (US)', languages: ['English'] },
  {
    value: 'english-urdu',
    label: 'English + Urdu (Bilingual)',
    languages: ['English', 'Urdu'],
  },
  {
    value: 'multilingual',
    label: 'All languages (Multilingual)',
    languages: ['Multilingual'],
  },
  { value: 'french', label: 'French', languages: ['French'] },
  { value: 'german', label: 'German', languages: ['German'] },
  { value: 'italian', label: 'Italian', languages: ['Italian'] },
  { value: 'korean', label: 'Korean', languages: ['Korean'] },
  { value: 'spanish', label: 'Spanish', languages: ['Spanish'] },
  { value: 'japanese', label: 'Japanese', languages: ['Japanese'] },
  { value: 'hindi', label: 'Hindi', languages: ['Hindi'] },
  { value: 'portuguese', label: 'Portuguese', languages: ['Portuguese'] },
  { value: 'chinese', label: 'Chinese', languages: ['Chinese'] },
];

function languagePresetValue(languages: string[] | undefined): string {
  const normalized = (languages?.length ? languages : ['English'])
    .map((language) => {
      const value = language.trim().toLowerCase();
      return value === 'all languages' || value === 'all' ? 'multilingual' : value;
    })
    .sort();
  return (
    LANGUAGE_PRESETS.find(
      (preset) =>
        preset.languages.length === normalized.length &&
        [...preset.languages]
          .map((language) => language.toLowerCase())
          .sort()
          .every((language, index) => language === normalized[index]),
    )?.value ?? 'custom'
  );
}

function supportedLanguagesLabel(languages: string[] | undefined): string {
  const value = languagePresetValue(languages);
  const preset = LANGUAGE_PRESETS.find((option) => option.value === value);
  return (
    preset?.label ??
    (languages?.filter((language) => language.trim()).join(' + ') || 'English (US)')
  );
}

function languagePolicySummary(languages: string[] | undefined): string {
  const value = languagePresetValue(languages);
  if (value === 'english') return 'English-only polite enforcement';
  if (value === 'english-urdu') return 'Bilingual English & Pakistani Urdu enforcement';
  if (value === 'multilingual') return 'Multilingual (all supported languages)';
  return `Active language policy: ${supportedLanguagesLabel(languages)}`;
}

const DEFAULT_CHANNEL_SETTINGS: ChannelSettings = {
  inboundPhone: '',
  outboundCallerId: '',
  transferPhone: '',
  whatsappNumber: '',
  autoWhatsappConfirm: false,
  autoWhatsappReminder: false,
  whatsappTemplate:
    'Hi {{customer_name}}, your appointment ({{booking_code}}) with {{business_name}} at {{location}} is confirmed for {{date}} at {{time}}. Call anytime with {{booking_code}} to check, update, reschedule, or cancel.',
};

const DEFAULT_CAMPAIGNS: OutboundCampaign[] = [];

function formatDateTime(iso: string, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timeZone || undefined,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatDuration(seconds: number | null): string {
  if (seconds == null || Number.isNaN(seconds)) return '—';
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function readStoredAuth(): { token: string | null; user: AuthUser | null } {
  try {
    const token = sessionStorage.getItem('voxdesk_token') ?? sessionStorage.getItem('aibitsol_token');
    const rawUser =
      sessionStorage.getItem('voxdesk_user') ?? sessionStorage.getItem('aibitsol_user');
    if (token && rawUser) {
      return { token, user: JSON.parse(rawUser) as AuthUser };
    }
  } catch {
    // Ignore malformed sessionStorage
  }
  return { token: null, user: null };
}

export function App() {
  const initialAuth = readStoredAuth();
  const [token, setToken] = useState<string | null>(initialAuth.token);
  const [user, setUser] = useState<AuthUser | null>(initialAuth.user);
  const [section, setSection] = useState<Section>(() =>
    typeof window !== 'undefined' && window.innerWidth <= 900 ? 'playground' : 'overview',
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const selectSection = useCallback((next: Section) => {
    setSection(next);
    setMobileNavOpen(false);
  }, []);
  const [resetToken, setResetToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('resetToken') ?? '';
  });
  const [authMode, setAuthMode] = useState<'signin' | 'forgot' | 'reset'>(() => {
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('resetToken')
    ) {
      return 'reset';
    }
    return 'signin';
  });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [inviteForm, setInviteForm] = useState({
    fullName: '',
    email: '',
    role: 'staff' as 'admin' | 'staff',
    password: '',
  });
  const [invitingMember, setInvitingMember] = useState(false);
  const [teamMessage, setTeamMessage] = useState<string | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);

  const [business, setBusiness] = useState<BusinessProfile | null>(null);
  const [subscription, setSubscription] = useState<BusinessSubscription | null>(null);
  const [appointments, setAppointments] = useState<BookedAppointmentItem[]>([]);
  const [calls, setCalls] = useState<CallLogItem[]>([]);
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [team, setTeam] = useState<AuthUser[]>([]);
  const [healthStatus, setHealthStatus] = useState<string>('checking');
  const [calendarConfigured, setCalendarConfigured] = useState<boolean>(false);
  const [perfMetrics, setPerfMetrics] = useState<PerformanceMetrics | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [apptSearch, setApptSearch] = useState('');
  const [apptStatusFilter, setApptStatusFilter] = useState<'all' | 'confirmed' | 'cancelled'>('all');
  const [cancellingApptId, setCancellingApptId] = useState<string | null>(null);
  const prevCallStatusRef = useRef<LiveCallSnapshot['status']>('idle');

  // Phase 2: Call Detail Drawer, Appointment Reschedule Modal, and Services Editor state
  const [selectedCall, setSelectedCall] = useState<CallLogItem | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<BookedAppointmentItem | null>(null);
  const [rescheduleDay, setRescheduleDay] = useState<string>('');
  const [rescheduleSlots, setRescheduleSlots] = useState<AvailableSlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');
  const [loadingRescheduleSlots, setLoadingRescheduleSlots] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [newServiceName, setNewServiceName] = useState('');
  const [knowledgeDocs, setKnowledgeDocs] = useState<KnowledgeDocumentItem[]>([]);
  const [selectedIndustryTemplate, setSelectedIndustryTemplate] = useState('clinic');
  const [docTitle, setDocTitle] = useState('');
  const [docContent, setDocContent] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const [savingDoc, setSavingDoc] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  // Voice Playground & Orb state
  const orbControllerRef = useRef<OrbController | null>(null);
  const [callMode, setCallMode] = useState<'inbound' | 'outbound'>('inbound');
  const [outboundTestNumber, setOutboundTestNumber] = useState('+1 (555) 019-2834');
  const [showDebug, setShowDebug] = useState(false);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('default');
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micRafRef = useRef<number | null>(null);

  const [callSnap, setCallSnap] = useState<LiveCallSnapshot>({
    status: 'idle',
    muted: false,
    agentJoined: false,
    agentSpeaking: false,
    userSpeaking: false,
    elapsedSec: 0,
    error: null,
    sessionLogs: ['[--:--:--] Waiting for call...'],
  });

  // Editable Knowledge Base / Profile / Policies state
  const [profileForm, setProfileForm] = useState<{
    name: string;
    receptionistName: string;
    location: string;
    timezone: string;
    description: string;
    serviceAreasText: string;
    pricingPolicy: string;
    emergencyPolicy: string;
    greetingMessage: string;
    industry: string;
    customInstructions: string;
    aiVoice: string;
    appointmentDurationMinutes: number;
    enforceServiceArea: boolean;
    askCallerAddress: boolean;
    supportedLanguages: string[];
    faqs: Array<{ question: string; answer: string }>;
    services: string[];
    hours: Record<string, string>;
  } | null>(null);
  const [newFaqQuestion, setNewFaqQuestion] = useState('');
  const [newFaqAnswer, setNewFaqAnswer] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Channels & Outbound Campaigns local workspace config
  const [channelSettings, setChannelSettings] = useState<ChannelSettings>(DEFAULT_CHANNEL_SETTINGS);
  const [channelSaved, setChannelSaved] = useState(false);
  const [campaigns, setCampaigns] = useState<OutboundCampaign[]>(DEFAULT_CAMPAIGNS);
  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignType, setNewCampaignType] =
    useState<OutboundCampaign['type']>('Appointment Reminder');
  const [callFilter, setCallFilter] = useState<'all' | 'inbound' | 'outbound'>('all');

  useEffect(() => {
    if (!token || !user || user.role === 'super_admin') return;
    let cancelled = false;
    void Promise.allSettled([api.getChannels(token), api.getCampaigns(token)]).then(
      ([chRes, cmpRes]) => {
        if (cancelled) return;
        if (chRes.status === 'fulfilled' && chRes.value.channels) {
          setChannelSettings({ ...DEFAULT_CHANNEL_SETTINGS, ...chRes.value.channels });
        }
        if (cmpRes.status === 'fulfilled' && Array.isArray(cmpRes.value.campaigns)) {
          setCampaigns(cmpRes.value.campaigns);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [token, user]);

  const stopMicTest = useCallback(() => {
    if (micRafRef.current != null) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setMicTesting(false);
    setMicLevel(0);
  }, []);

  useEffect(() => {
    return () => stopMicTest();
  }, [stopMicTest]);

  async function handleToggleMicTest() {
    if (micTesting) {
      stopMicTest();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: selectedMicId !== 'default' ? { deviceId: { exact: selectedMicId } } : true,
      });
      micStreamRef.current = stream;
      setMicTesting(true);

      const devices = await navigator.mediaDevices.enumerateDevices();
      setMicDevices(devices.filter((d) => d.kind === 'audioinput'));

      const audioCtx = new AudioContext();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        if (!micStreamRef.current) {
          void audioCtx.close();
          return;
        }
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setMicLevel(Math.min(100, Math.round(avg * 2.2)));
        micRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      setMicTesting(false);
    }
  }

  const syncProfileForm = useCallback((biz: BusinessProfile) => {
    setProfileForm({
      name: biz.name,
      receptionistName: biz.receptionistName,
      location: biz.location,
      timezone: biz.timezone,
      description: biz.description,
      serviceAreasText: biz.serviceAreas.join(', '),
      pricingPolicy: biz.pricingPolicy,
      emergencyPolicy: biz.emergencyPolicy,
      greetingMessage: biz.greetingMessage ?? '',
      industry: biz.industry ?? '',
      customInstructions: biz.customInstructions ?? '',
      aiVoice: biz.aiVoice ?? 'Aoede',
      appointmentDurationMinutes: biz.appointmentDurationMinutes ?? 60,
      enforceServiceArea: Boolean(biz.enforceServiceArea ?? false),
      askCallerAddress: biz.askCallerAddress ?? true,
      supportedLanguages: biz.supportedLanguages?.length
        ? [...biz.supportedLanguages]
        : ['English'],
      faqs: biz.faqs ? [...biz.faqs] : [],
      services: [...biz.services],
      hours: { ...biz.hours },
    });
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!token || user?.role === 'super_admin') return;
    setRefreshing(true);
    try {
      const [bizRes, apptsRes, callsRes, availRes, leadsRes, healthRes, metricsRes] =
        await Promise.allSettled([
          api.getBusiness(token),
          api.getAppointments(token),
          api.getCalls(token),
          api.getAvailability(token),
          api.getLeads(token),
          api.getHealth(),
          api.getPerformanceMetrics(token),
        ]);

      if (bizRes.status === 'fulfilled' && bizRes.value.business) {
        setBusiness(bizRes.value.business);
        setSubscription(bizRes.value.subscription ?? null);
        syncProfileForm(bizRes.value.business);
      }
      if (apptsRes.status === 'fulfilled') {
        setAppointments(
          Array.isArray(apptsRes.value.appointments) ? apptsRes.value.appointments : [],
        );
      }
      if (callsRes.status === 'fulfilled') {
        setCalls(Array.isArray(callsRes.value.calls) ? callsRes.value.calls : []);
      }
      if (availRes.status === 'fulfilled') {
        setSlots(Array.isArray(availRes.value.availableSlots) ? availRes.value.availableSlots : []);
      }
      if (leadsRes.status === 'fulfilled') {
        setLeads(Array.isArray(leadsRes.value.leads) ? leadsRes.value.leads : []);
      }
      if (healthRes.status === 'fulfilled') {
        setHealthStatus(healthRes.value.status ?? 'ok');
        setCalendarConfigured(Boolean(healthRes.value.calendarConfigured));
      } else if (bizRes.status === 'fulfilled' && apptsRes.status === 'fulfilled') {
        setHealthStatus('ok');
      } else {
        setHealthStatus('degraded');
      }
      if (metricsRes.status === 'fulfilled') {
        setPerfMetrics(metricsRes.value.metrics ?? null);
      }

      try {
        const docsRes = await api.listKnowledgeDocs(token);
        setKnowledgeDocs(Array.isArray(docsRes.docs) ? docsRes.docs : []);
      } catch {
        // Ignore docs fetch error
      }

      if (user?.role === 'owner' || user?.role === 'admin') {
        try {
          const teamRes = await api.getTeam(token);
          setTeam(Array.isArray(teamRes.members) ? teamRes.members : []);
        } catch {
          // Ignore team fetch errors
        }
      }
    } finally {
      setRefreshing(false);
    }
  }, [token, user?.role, syncProfileForm]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Auto-refresh immediately when a live voice call finishes
  useEffect(() => {
    const prev = prevCallStatusRef.current;
    prevCallStatusRef.current = callSnap.status;
    if ((prev === 'connected' || prev === 'connecting') && callSnap.status === 'idle') {
      const timer = window.setTimeout(() => {
        void loadDashboard();
      }, 1500);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [callSnap.status, loadDashboard]);

  // Gentle 30s background refresh on read-only dashboard tabs while no call is active
  useEffect(() => {
    if (!token || callSnap.status !== 'idle') return undefined;
    if (section === 'knowledge' || section === 'policies' || section === 'agents') {
      return undefined;
    }
    const interval = window.setInterval(() => {
      void loadDashboard();
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [token, callSnap.status, section, loadDashboard]);

  async function loadRescheduleSlots(day?: string) {
    if (!token) return;
    setLoadingRescheduleSlots(true);
    setRescheduleError(null);
    try {
      const res = await api.getAvailability(token, day || undefined);
      const nextSlots = Array.isArray(res.availableSlots) ? res.availableSlots : [];
      setRescheduleSlots(nextSlots);
      setSelectedSlotId(nextSlots[0]?.slotId ?? '');
    } catch (err) {
      setRescheduleError(err instanceof Error ? err.message : 'Failed to load open slots');
      setRescheduleSlots([]);
      setSelectedSlotId('');
    } finally {
      setLoadingRescheduleSlots(false);
    }
  }

  function openRescheduleModal(appt: BookedAppointmentItem) {
    setRescheduleTarget(appt);
    setRescheduleDay('');
    setRescheduleError(null);
    void loadRescheduleSlots('');
  }

  async function handleConfirmReschedule() {
    if (!token || !rescheduleTarget || !selectedSlotId) return;
    setRescheduling(true);
    setRescheduleError(null);
    try {
      await api.rescheduleAppointment(token, rescheduleTarget.id, selectedSlotId);
      setRescheduleTarget(null);
      await loadDashboard();
    } catch (err) {
      setRescheduleError(err instanceof Error ? err.message : 'Failed to reschedule appointment');
    } finally {
      setRescheduling(false);
    }
  }

  function handleAddService() {
    if (!profileForm) return;
    const trimmed = newServiceName.trim();
    if (!trimmed) return;
    if (profileForm.services.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
      setNewServiceName('');
      return;
    }
    setProfileForm({ ...profileForm, services: [...profileForm.services, trimmed] });
    setNewServiceName('');
  }

  function handleRemoveService(name: string) {
    if (!profileForm) return;
    setProfileForm({
      ...profileForm,
      services: profileForm.services.filter((s) => s !== name),
    });
  }

  async function handleCancelAppointment(appt: BookedAppointmentItem) {
    if (!token) return;
    const code = appt.bookingCode || `BK${appt.id.slice(0, 6).toUpperCase()}`;
    const ok = window.confirm(`Cancel appointment ${code} for ${appt.customerName}?`);
    if (!ok) return;
    setCancellingApptId(appt.id);
    try {
      await api.cancelAppointment(token, appt.id);
      setAppointments((prev) =>
        prev.map((item) => (item.id === appt.id ? { ...item, status: 'cancelled' } : item)),
      );
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to cancel appointment');
    } finally {
      setCancellingApptId(null);
    }
  }

  function handleExportLeadsCsv(rows: LeadItem[]) {
    const headers = ['Customer', 'Phone', 'Location', 'Preferred Time', 'Reason', 'Status'];
    const escapeCsv = (val: string) => `"${String(val).replace(/"/g, '""')}"`;
    const lines = [
      headers.join(','),
      ...rows.map((l) =>
        [
          l.customerName,
          l.phoneE164,
          l.location ?? '',
          l.preferredTime ?? '',
          l.reason,
          l.status,
        ]
          .map(escapeCsv)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `voxdesk-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handleExportAppointmentsCsv(rows: BookedAppointmentItem[]) {
    const escapeCsv = (val: string | null | undefined) => {
      const s = String(val ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = [
      'Booking ID',
      'Customer',
      'Email',
      'Phone',
      'Location / Address',
      'Scheduled Time',
      'Reason',
      'Status',
      'Calendar Sync',
    ];
    const lines = [
      header.join(','),
      ...rows.map((a) =>
        [
          a.bookingCode || `BK${a.id.slice(0, 6).toUpperCase()}`,
          a.customerName,
          a.customerEmail ?? '',
          a.phoneE164,
          a.address ?? '',
          formatDateTime(a.startsAt, a.timezone),
          a.reason,
          a.status,
          a.googleEventId ? 'Synced' : 'Local DB',
        ]
          .map(escapeCsv)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `voxdesk-appointments-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setAuthNotice(null);
    setAuthSubmitting(true);
    try {
      const result = await api.login(email, password);
      sessionStorage.setItem('voxdesk_token', result.accessToken);
      sessionStorage.setItem('voxdesk_user', JSON.stringify(result.user));
      setToken(result.accessToken);
      setUser(result.user);
      if (typeof window !== 'undefined' && window.innerWidth <= 900) {
        setSection('playground');
      }
      setMobileNavOpen(false);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setAuthNotice(null);
    setAuthSubmitting(true);
    try {
      const res = await api.forgotPassword(email);
      setAuthNotice(res.message);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Could not send reset email');
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetToken) {
      setLoginError('Missing or invalid password reset token.');
      return;
    }
    setLoginError(null);
    setAuthNotice(null);
    setAuthSubmitting(true);
    try {
      await api.resetPassword(resetToken, password);
      setResetToken('');
      setPassword('');
      setAuthMode('signin');
      setAuthNotice('Password updated! You can now sign in.');
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.delete('resetToken');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Could not reset password');
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleInviteMember(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setTeamMessage(null);
    setTeamError(null);
    setInvitingMember(true);
    try {
      const res = await api.inviteTeamMember(token, inviteForm);
      setTeam((prev) => [...prev, res.member]);
      setInviteForm({ fullName: '', email: '', role: 'staff', password: '' });
      setTeamMessage(`Added ${res.member.fullName} (${res.member.role}) to your workspace.`);
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Failed to invite member');
    } finally {
      setInvitingMember(false);
    }
  }

  async function handleToggleMemberActive(member: AuthUser) {
    if (!token) return;
    setTeamMessage(null);
    setTeamError(null);
    try {
      const nextActive = !(member.isActive ?? true);
      const res = await api.setTeamMemberActive(token, member.id, nextActive);
      setTeam((prev) => prev.map((m) => (m.id === member.id ? res.member : m)));
      setTeamMessage(`${res.member.fullName} is now ${nextActive ? 'active' : 'deactivated'}.`);
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Failed to update member status');
    }
  }

  function handleLogout() {
    sessionStorage.removeItem('voxdesk_token');
    sessionStorage.removeItem('voxdesk_user');
    sessionStorage.removeItem('voxdesk_super_token');
    sessionStorage.removeItem('voxdesk_super_user');
    sessionStorage.removeItem('aibitsol_token');
    sessionStorage.removeItem('aibitsol_user');
    setToken(null);
    setUser(null);
  }

  function handleInspectBusiness(
    supportToken: string,
    supportUser: AuthUser,
    initialSection: 'overview' | 'playground' = 'overview',
  ) {
    if (token && user && user.role === 'super_admin') {
      sessionStorage.setItem('voxdesk_super_token', token);
      sessionStorage.setItem('voxdesk_super_user', JSON.stringify(user));
    }
    sessionStorage.setItem('voxdesk_token', supportToken);
    sessionStorage.setItem('voxdesk_user', JSON.stringify(supportUser));
    setToken(supportToken);
    setUser(supportUser);
    setSection(initialSection);
  }

  function handleExitInspectMode() {
    const superToken = sessionStorage.getItem('voxdesk_super_token');
    const superUserRaw = sessionStorage.getItem('voxdesk_super_user');
    if (superToken && superUserRaw) {
      const superUser = JSON.parse(superUserRaw) as AuthUser;
      sessionStorage.setItem('voxdesk_token', superToken);
      sessionStorage.setItem('voxdesk_user', superUserRaw);
      sessionStorage.removeItem('voxdesk_super_token');
      sessionStorage.removeItem('voxdesk_super_user');
      setToken(superToken);
      setUser(superUser);
      return;
    }
    handleLogout();
  }

  async function handleSaveBusiness(e: FormEvent) {
    e.preventDefault();
    if (!token || !profileForm) return;
    setSavingProfile(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      const res = await api.updateBusiness(token, {
        name: profileForm.name.trim(),
        receptionistName: profileForm.receptionistName.trim(),
        location: profileForm.location.trim(),
        timezone: profileForm.timezone.trim(),
        description: profileForm.description.trim(),
        serviceAreas: profileForm.serviceAreasText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        pricingPolicy: profileForm.pricingPolicy.trim(),
        emergencyPolicy: profileForm.emergencyPolicy.trim(),
        greetingMessage: profileForm.greetingMessage.trim(),
        industry: profileForm.industry.trim(),
        customInstructions: profileForm.customInstructions.trim(),
        aiVoice: profileForm.aiVoice,
        appointmentDurationMinutes: profileForm.appointmentDurationMinutes,
        enforceServiceArea: profileForm.enforceServiceArea,
        askCallerAddress: profileForm.askCallerAddress,
        supportedLanguages: profileForm.supportedLanguages,
        faqs: profileForm.faqs,
        services: profileForm.services,
        hours: profileForm.hours,
      });
      setBusiness(res.business);
      syncProfileForm(res.business);
      setSaveMessage('Changes saved and synced to your live AI Voice Agent.');
      window.setTimeout(() => setSaveMessage(null), 4000);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save changes');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveChannels(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    try {
      await api.saveChannels(token, channelSettings);
      setChannelSaved(true);
      window.setTimeout(() => setChannelSaved(false), 3500);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to save channel settings');
    }
  }

  function updateCampaigns(next: OutboundCampaign[]) {
    setCampaigns(next);
    if (token) {
      void api.saveCampaigns(token, next).catch(() => {
        // Keep optimistic UI state; server will sync on next update
      });
    }
  }

  function handleCreateCampaign(e: FormEvent) {
    e.preventDefault();
    if (!newCampaignName.trim()) return;
    const created: OutboundCampaign = {
      id: `cmp-${Date.now()}`,
      name: newCampaignName.trim(),
      type: newCampaignType,
      status: 'scheduled',
      totalTargets: Math.max(leads.length, appointments.length, 5),
      completedCalls: 0,
      connectedRate: 0,
      scheduleWindow: 'Business Hours · Auto-Dial',
      scriptPreview: `Hi, this is ${business?.receptionistName ?? 'Sarah'} calling from ${business?.name ?? 'your team'} regarding your ${newCampaignType.toLowerCase()}.`,
    };
    updateCampaigns([created, ...campaigns]);
    setNewCampaignName('');
  }

  function toggleCampaignStatus(id: string) {
    updateCampaigns(
      campaigns.map((c) =>
        c.id === id ? { ...c, status: c.status === 'active' ? 'paused' : 'active' } : c,
      ),
    );
  }

  const isInspectMode = Boolean(user?.impersonatedBy);
  const canEdit = !isInspectMode && (user?.role === 'owner' || user?.role === 'admin');

  if (!token || !user) {
    const onSubmitAuth =
      authMode === 'forgot'
        ? handleForgotPassword
        : authMode === 'reset'
          ? handleResetPassword
          : handleLogin;

    return (
      <div className="login-shell">
        <form
          className="login-card"
          onSubmit={onSubmitAuth}
          autoComplete={authMode === 'reset' ? 'off' : 'on'}
        >
          <div className="login-brand">
            <div className="brand-mark">
              <Sparkles size={18} />
            </div>
            <div>
              <div className="brand-title">VoxDesk AI</div>
              <div className="brand-sub">Enterprise Voice Calling Command Center</div>
            </div>
          </div>

          <p className="muted" style={{ marginTop: 0, marginBottom: 16 }}>
            {authMode === 'forgot'
              ? 'Enter your account email and we will send you a password reset link.'
              : authMode === 'reset'
                ? 'Enter a new password for your VoxDesk AI account.'
                : 'Sign in with your organization credentials to manage your AI agent and bookings.'}
          </p>

          {loginError && <div className="error-box">{loginError}</div>}
          {authNotice && <div className="success-box">{authNotice}</div>}

          {authMode !== 'reset' && (
            <>
              <label className="field-label">Work Email</label>
              <input
                className="input"
                type="email"
                autoComplete="email"
                placeholder="owner@yourbusiness.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </>
          )}

          {authMode !== 'forgot' && (
            <>
              <label className="field-label">
                {authMode === 'reset' ? 'New Password' : 'Password'}
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  className="input"
                  type={showAuthPassword ? 'text' : 'password'}
                  style={{ paddingRight: 40 }}
                  autoComplete={authMode === 'reset' ? 'new-password' : 'current-password'}
                  placeholder={
                    authMode === 'reset'
                      ? 'Min 10 chars (upper, lower & number)'
                      : 'Enter your password'
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowAuthPassword((v) => !v)}
                  aria-label={showAuthPassword ? 'Hide password' : 'Show password'}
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
                  {showAuthPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </>
          )}

          <button
            className="btn"
            style={{ width: '100%', marginTop: 6 }}
            type="submit"
            disabled={authSubmitting}
          >
            {authSubmitting
              ? 'Please wait...'
              : authMode === 'forgot'
                ? 'Send Reset Link'
                : authMode === 'reset'
                  ? 'Set New Password'
                  : 'Sign In to VoxDesk AI'}
          </button>

          <div style={{ textAlign: 'center', marginTop: 12 }}>
            {authMode === 'signin' ? (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('forgot');
                  setLoginError(null);
                  setAuthNotice(null);
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'inherit',
                  opacity: 0.72,
                  fontSize: 12.5,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Forgot your password?
              </button>
            ) : authMode === 'forgot' ? (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setLoginError(null);
                  setAuthNotice(null);
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'inherit',
                  opacity: 0.72,
                  fontSize: 12.5,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Back to Sign In
              </button>
            ) : null}
          </div>
        </form>
      </div>
    );
  }

  if (user.role === 'super_admin') {
    return (
      <SuperAdminPanel
        token={token}
        user={user}
        onInspectBusiness={handleInspectBusiness}
        onLogout={handleLogout}
      />
    );
  }

  const brandPrefix = (business?.name?.split(' ')[0] || 'VoxDesk').trim();
  const formatDisplayName = (name: string) =>
    name.replace(/^NorthStar\b/i, brandPrefix);
  const displayUserName = formatDisplayName(user.fullName);

  const initials = displayUserName
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const orbStateClass =
    callSnap.status === 'connecting'
      ? 'orb-connecting'
      : callSnap.agentSpeaking
        ? 'orb-speaking'
        : callSnap.userSpeaking && !callSnap.muted
          ? 'orb-listening'
          : callSnap.status === 'connected'
            ? 'orb-connected'
            : 'orb-idle';

  const waveMode = callSnap.agentSpeaking
    ? 'agent'
    : callSnap.userSpeaking && !callSnap.muted
      ? 'user'
      : 'idle';

  const activeCampaignsCount = campaigns.filter((c) => c.status === 'active').length;
  const filteredCalls = calls.filter((c) => {
    if (callFilter === 'all') return true;
    const isOutbound = c.roomName.toLowerCase().includes('outbound');
    return callFilter === 'outbound' ? isOutbound : !isOutbound;
  });

  const sectionTitleMap: Record<Section, string> = {
    overview: business?.name ?? 'Command Center',
    agents: 'Voice Agents & Personas',
    appointments: 'Appointments & Schedule',
    leads: 'Leads & Contacts',
    knowledge: 'Knowledge Base & Hours',
    playground: 'Voice Playground',
    outbound: 'Outbound Campaigns',
    calls: 'Call Logs & Replay',
    analytics: 'Voice Analytics',
    channels: 'Channel Activation',
    policies: 'Policies & Guardrails',
    team: 'Team & Permissions',
  };

  return (
    <div className="dashboard-shell">
      <div className="mobile-topbar">
        <div className="mobile-topbar-brand">
          <div className="brand-mark">
            <Sparkles size={16} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              className="brand-title"
              style={{
                fontSize: 15,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {section === 'playground' ? (business?.name ?? 'VoxDesk AI') : sectionTitleMap[section]}
            </div>
            <div className="brand-sub" style={{ fontSize: 11 }}>
              VoxDesk AI
            </div>
          </div>
        </div>
        <button
          type="button"
          className="mobile-menu-btn"
          aria-label="Open navigation menu"
          aria-expanded={mobileNavOpen}
          onClick={() => setMobileNavOpen(true)}
        >
          <Menu size={20} />
        </button>
      </div>

      <div
        className={`mobile-drawer-backdrop ${mobileNavOpen ? 'open' : ''}`}
        onClick={() => setMobileNavOpen(false)}
      />

      <aside className={`sidebar ${mobileNavOpen ? 'mobile-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={18} />
          </div>
          <div>
            <div className="brand-title">VoxDesk AI</div>
            <div className="brand-sub">Voice Calling Platform</div>
          </div>
          <button
            type="button"
            className="mobile-drawer-close"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className="nav-group-label">Workspace</div>
        <button
          className={`nav-btn ${section === 'overview' ? 'active' : ''}`}
          onClick={() => selectSection('overview')}
        >
          <LayoutDashboard size={16} /> Dashboard
        </button>
        <button
          className={`nav-btn ${section === 'agents' ? 'active' : ''}`}
          onClick={() => selectSection('agents')}
        >
          <Bot size={16} /> Voice Agents
          <span className="nav-count">2</span>
        </button>
        <button
          className={`nav-btn ${section === 'appointments' ? 'active' : ''}`}
          onClick={() => selectSection('appointments')}
        >
          <Calendar size={16} /> Appointments
          <span className="nav-count">{appointments.length}</span>
        </button>
        <button
          className={`nav-btn ${section === 'leads' ? 'active' : ''}`}
          onClick={() => selectSection('leads')}
        >
          <UserCheck size={16} /> Leads & Contacts
          <span className="nav-count">{leads.length}</span>
        </button>
        <button
          className={`nav-btn ${section === 'knowledge' ? 'active' : ''}`}
          onClick={() => selectSection('knowledge')}
        >
          <BookOpen size={16} /> Knowledge Base
        </button>

        <div className="nav-group-label">Runtime</div>
        <button
          className={`nav-btn ${section === 'playground' ? 'active' : ''}`}
          onClick={() => selectSection('playground')}
        >
          <AudioLines size={16} /> Voice Playground
        </button>
        <button
          className={`nav-btn ${section === 'outbound' ? 'active' : ''}`}
          onClick={() => selectSection('outbound')}
        >
          <PhoneOutgoing size={16} /> Outbound Campaigns
          <span className="nav-count">{activeCampaignsCount}</span>
        </button>
        <button
          className={`nav-btn ${section === 'calls' ? 'active' : ''}`}
          onClick={() => selectSection('calls')}
        >
          <History size={16} /> Call Logs & Replay
          <span className="nav-count">{calls.length}</span>
        </button>
        <button
          className={`nav-btn ${section === 'analytics' ? 'active' : ''}`}
          onClick={() => selectSection('analytics')}
        >
          <BarChart3 size={16} /> Voice Analytics
        </button>

        <div className="nav-group-label">Governance</div>
        <button
          className={`nav-btn ${section === 'channels' ? 'active' : ''}`}
          onClick={() => selectSection('channels')}
        >
          <MessageSquare size={16} /> Channel Activation
        </button>
        <button
          className={`nav-btn ${section === 'policies' ? 'active' : ''}`}
          onClick={() => selectSection('policies')}
        >
          <ShieldCheck size={16} /> Policies & Guardrails
        </button>
        <button
          className={`nav-btn ${section === 'team' ? 'active' : ''}`}
          onClick={() => selectSection('team')}
        >
          <Users size={16} /> Team & Permissions
        </button>

        <div className="sidebar-footer">
          <div className="sidebar-status-card">
            <span className={`status-dot ${healthStatus === 'ok' ? '' : 'danger'}`} />
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>Voice AI Active</div>
              <div className="muted" style={{ fontSize: 11 }}>
                Inbound & Outbound · 24/7
              </div>
            </div>
          </div>

          <div className="user-pill">
            <div className="user-avatar">{initials}</div>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {displayUserName}
              </div>
              <div className="muted" style={{ fontSize: 11.5, textTransform: 'capitalize' }}>
                {user.role}
              </div>
            </div>
          </div>
          <button
            className="nav-btn"
            onClick={() => {
              setMobileNavOpen(false);
              handleLogout();
            }}
          >
            <LogOut size={16} /> Sign Out
          </button>
        </div>
      </aside>

      <main className={`main ${section === 'playground' ? 'main-playground' : ''}`}>
        {user.impersonatedBy && (
          <div
            className="card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginBottom: 14,
              padding: '10px 14px',
              borderColor: 'rgba(59, 130, 246, 0.45)',
              background: 'rgba(59, 130, 246, 0.08)',
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              Read-Only Support Inspect Mode: Viewing{' '}
              <strong>{business?.name ?? 'Client Workspace'}</strong>{' '}
              <span className="muted" style={{ fontSize: 12 }}>
                (Data edits disabled — use Super Admin Edit for account details; Test Call is enabled)
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleExitInspectMode}
            >
              Exit Inspect Mode
            </button>
          </div>
        )}
        <header className={`topbar ${section === 'playground' ? 'topbar-hide-mobile' : ''}`}>
          <div>
            <h1 className="topbar-title">{sectionTitleMap[section]}</h1>
            <div className="muted" style={{ marginTop: 4 }}>
              {business?.name ?? 'Organization Workspace'} · {business?.location ?? 'Global'} ·{' '}
              {business?.timezone ?? 'UTC'}
            </div>
          </div>
          <div className="topbar-actions">
            <span
              className={`badge ${healthStatus === 'degraded' ? 'badge-danger' : 'badge-ok'}`}
            >
              <span className={`status-dot ${healthStatus === 'degraded' ? 'danger' : ''}`} />
              {healthStatus === 'degraded'
                ? 'Degraded'
                : healthStatus === 'checking'
                  ? 'Connecting...'
                  : 'Live · Today'}
            </span>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => void loadDashboard()}
              disabled={refreshing}
            >
              <RefreshCw size={14} /> {refreshing ? 'Syncing...' : 'Refresh'}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setSection('playground');
                if (callSnap.status === 'idle') {
                  orbControllerRef.current?.startCall();
                }
              }}
            >
              <PhoneCall size={14} />
              {callSnap.status === 'idle'
                ? 'Start Call'
                : callSnap.status === 'connecting'
                  ? 'Connecting...'
                  : `Live · ${formatTimer(callSnap.elapsedSec)}`}
            </button>
          </div>
        </header>

        {/* =======================================================
            1. DASHBOARD OVERVIEW (COMMAND CENTER)
           ======================================================= */}
        {section === 'overview' && (
          <>
            {business &&
              business.services.length <= 1 &&
              (business.faqs?.length ?? 0) === 0 &&
              business.serviceAreas.length === 0 && (
                <div
                  className="card"
                  style={{
                    marginBottom: 16,
                    border: '1px solid rgba(56, 189, 248, 0.35)',
                    background: 'rgba(14, 165, 233, 0.08)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                      Complete Your AI Receptionist Setup
                    </div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      Add your real services, service areas, and FAQs in Knowledge Base so your AI
                      agent stops giving generic answers.
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => setSection('knowledge')}
                    >
                      Setup Knowledge Base
                    </button>
                    <button
                      className="btn btn-secondary btn-sm"
                      type="button"
                      onClick={() => setSection('playground')}
                    >
                      Test Voice Agent
                    </button>
                  </div>
                </div>
              )}

            <div className="kpi-grid">
              <div className="card card-hover">
                <div className="kpi-top">
                  <span className="kpi-icon">
                    <Phone size={16} />
                  </span>
                  <span className="badge badge-ok">Inbound + Outbound</span>
                </div>
                <div className="kpi-label">TOTAL CALL SESSIONS</div>
                <div className="kpi-value">{calls.length}</div>
                <div className="muted">{activeCampaignsCount} outbound campaigns active</div>
              </div>

              <div className="card card-hover">
                <div className="kpi-top">
                  <span className="kpi-icon">
                    <CalendarCheck2 size={16} />
                  </span>
                  <span className="badge badge-ok">Synced</span>
                </div>
                <div className="kpi-label">BOOKED APPOINTMENTS</div>
                <div className="kpi-value">{appointments.length}</div>
                <div className="muted">PostgreSQL + Calendar outbox</div>
              </div>

              <div className="card card-hover">
                <div className="kpi-top">
                  <span className="kpi-icon">
                    <UserCheck size={16} />
                  </span>
                  <span className="badge badge-accent">
                    {perfMetrics?.toolSuccessRate != null
                      ? `${perfMetrics.toolSuccessRate}%`
                      : '100%'}
                  </span>
                </div>
                <div className="kpi-label">CAPTURED LEADS</div>
                <div className="kpi-value">{leads.length}</div>
                <div className="muted">{slots.length} upcoming open slots</div>
              </div>

              <div className="card card-hover">
                <div className="kpi-top">
                  <span className="kpi-icon">
                    <Activity size={16} />
                  </span>
                  <span className="badge badge-ok">Low Latency</span>
                </div>
                <div className="kpi-label">AVG TOOL RESPONSE</div>
                <div className="kpi-value">
                  {perfMetrics?.avgToolDurationMs != null
                    ? `${(perfMetrics.avgToolDurationMs / 1000).toFixed(2)}s`
                    : '—'}
                </div>
                <div className="muted">
                  P95:{' '}
                  {perfMetrics?.p95ToolDurationMs != null
                    ? `${(perfMetrics.p95ToolDurationMs / 1000).toFixed(2)}s`
                    : '—'}
                </div>
              </div>
            </div>

            <div className="two-col-grid">
              <div className="card monitor-card">
                <div className="card-header">
                  <div>
                    <h3>Active Call Monitor</h3>
                    <div className="muted">
                      {business?.receptionistName ?? 'Sarah'} · Voice: {business?.aiVoice ?? 'Puck'}
                    </div>
                  </div>
                  <span
                    className={`badge ${callSnap.status === 'connected' ? 'badge-danger' : 'badge-accent'
                      }`}
                  >
                    <span
                      className={`status-dot ${callSnap.status === 'connected' ? 'danger' : 'accent'
                        }`}
                    />
                    {callSnap.status === 'connected' ? 'Live' : 'Ready'}
                  </span>
                </div>

                <div className="monitor-wave-box">
                  <AudioWaveform
                    active={
                      callSnap.status === 'connected' &&
                      (callSnap.agentSpeaking || (callSnap.userSpeaking && !callSnap.muted))
                    }
                    mode={waveMode}
                  />
                </div>

                <div className="monitor-footer">
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {callSnap.status === 'connected'
                        ? `${business?.receptionistName ?? 'Sarah'} · ${callMode === 'inbound' ? 'Inbound' : 'Outbound'} Live`
                        : `${business?.receptionistName ?? 'Sarah'} is standing by`}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {callSnap.status === 'connected'
                        ? `Duration ${formatTimer(callSnap.elapsedSec)}`
                        : 'Click Start Call to launch Voice Playground'}
                    </div>
                  </div>
                  <button
                    className="btn btn-bright"
                    onClick={() => {
                      setSection('playground');
                      if (callSnap.status === 'idle') {
                        orbControllerRef.current?.startCall();
                      }
                    }}
                  >
                    <PhoneCall size={15} />
                    {callSnap.status === 'idle' ? 'Start Call' : 'Open Playground'}
                  </button>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <div>
                    <h3>AI Line & Pipeline Status</h3>
                    <div className="muted">Inbound reception & outbound automation</div>
                  </div>
                  <span className="badge badge-ok">
                    {channelSettings.inboundPhone ? 'Operational' : 'Web Voice Ready'}
                  </span>
                </div>

                <div className="status-lines">
                  <div className="status-line-row">
                    <div className="status-line-left">
                      <span className="status-dot" />
                      <span>Inbound Receptionist Line</span>
                    </div>
                    <span className="muted">
                      {channelSettings.inboundPhone || 'Not configured'}
                    </span>
                  </div>
                  <div className="status-line-row">
                    <div className="status-line-left">
                      <span className="status-dot" />
                      <span>Outbound Follow-up Dialer</span>
                    </div>
                    <span className="muted">
                      {activeCampaignsCount > 0
                        ? `${activeCampaignsCount} active campaigns`
                        : 'No active campaigns'}
                    </span>
                  </div>
                  <div className="status-line-row">
                    <div className="status-line-left">
                      <span className="status-dot accent" />
                      <span>Google Calendar Outbox</span>
                    </div>
                    <span className="muted">
                      {calendarConfigured ? '15s background sync' : 'Local DB only'}
                    </span>
                  </div>
                  <div className="status-line-row">
                    <div className="status-line-left">
                      <span className="status-dot accent" />
                      <span>WhatsApp Confirmations</span>
                    </div>
                    <span className="muted">
                      {channelSettings.whatsappNumber
                        ? channelSettings.autoWhatsappConfirm
                          ? 'Enabled'
                          : 'Paused'
                        : 'Not configured'}
                    </span>
                  </div>
                  {subscription && (
                    <div className="status-line-row">
                      <div className="status-line-left">
                        <span className="status-dot" />
                        <span>
                          Plan Quota (
                          <span style={{ textTransform: 'capitalize' }}>
                            {subscription.planTier}
                          </span>
                          )
                        </span>
                      </div>
                      <span
                        className={
                          subscription.monthlyMinuteLimit > 0 &&
                            subscription.minutesUsedThisMonth >= subscription.monthlyMinuteLimit * 0.8
                            ? 'badge badge-danger'
                            : 'muted'
                        }
                      >
                        {subscription.minutesUsedThisMonth} / {subscription.monthlyMinuteLimit} min
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h3>Recent Booked Appointments</h3>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => setSection('appointments')}
                >
                  View All
                </button>
              </div>
              {appointments.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  No appointments booked yet. Click Start Call to test a live booking!
                </p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Booking ID</th>
                        <th>Customer</th>
                        <th>Phone</th>
                        <th>Date & Time</th>
                        <th>Reason</th>
                        <th>Calendar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {appointments.slice(0, 5).map((appt) => (
                        <tr key={appt.id}>
                          <td>
                            <span className="badge badge-accent" style={{ fontFamily: 'monospace' }}>
                              {appt.bookingCode || `BK${appt.id.slice(0, 6).toUpperCase()}`}
                            </span>
                          </td>
                          <td>
                            <strong>{appt.customerName}</strong>
                            {appt.address && (
                              <div className="muted" style={{ fontSize: 12 }}>
                                {appt.address}
                              </div>
                            )}
                          </td>
                          <td>{appt.phoneE164}</td>
                          <td>{formatDateTime(appt.startsAt, appt.timezone)}</td>
                          <td>{appt.reason}</td>
                          <td>
                            <span
                              className={`badge ${appt.googleEventId ? 'badge-ok' : 'badge-accent'}`}
                            >
                              {appt.googleEventId ? 'Synced' : 'Local DB'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* =======================================================
            2. VOICE AGENTS & PERSONAS
           ======================================================= */}
        {section === 'agents' && (
          <>
            <div className="agent-cards-grid">
              <div className="card card-hover">
                <div className="agent-card-top">
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <div className="agent-avatar">
                      <PhoneIncoming size={18} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>
                        {business?.receptionistName ?? 'Sarah'} · Inbound Receptionist
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        Answers 24/7 calls · Books slots · Captures leads
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-ok">Active</span>
                </div>
                <div className="pill-list" style={{ marginBottom: 14 }}>
                  <span className="badge">Voice: {business?.aiVoice ?? 'Puck'}</span>
                  <span className="badge">
                    {supportedLanguagesLabel(business?.supportedLanguages)}
                  </span>
                  <span className="badge">Gemini Native Audio</span>
                </div>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setCallMode('inbound');
                    setSection('playground');
                  }}
                >
                  <AudioLines size={14} /> Test in Playground
                </button>
              </div>

              <div className="card card-hover">
                <div className="agent-card-top">
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <div className="agent-avatar">
                      <PhoneOutgoing size={18} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>
                        {business?.receptionistName ?? 'Sarah'} · Outbound Follow-Up
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        Appointment reminders · Missed-call & lead callbacks
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-accent">{activeCampaignsCount} Campaigns</span>
                </div>
                <div className="pill-list" style={{ marginBottom: 14 }}>
                  <span className="badge">Voice: {business?.aiVoice ?? 'Puck'}</span>
                  <span className="badge">
                    {channelSettings.outboundCallerId ? 'SIP Outbound Ready' : 'SIP Not Configured'}
                  </span>
                  <span className="badge">Auto-Retry</span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setCallMode('outbound');
                      setSection('playground');
                    }}
                  >
                    <PhoneOutgoing size={14} /> Test Outbound
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSection('outbound')}
                  >
                    Manage Campaigns
                  </button>
                </div>
              </div>
            </div>

            {profileForm && (
              <form className="card" onSubmit={handleSaveBusiness}>
                <div className="card-header">
                  <div>
                    <h3>Voice & Persona Settings</h3>
                    <div className="muted">
                      Updates sync directly to your live LiveKit AI agent worker
                    </div>
                  </div>
                  {canEdit && (
                    <button className="btn btn-sm" type="submit" disabled={savingProfile}>
                      <Save size={14} /> {savingProfile ? 'Saving...' : 'Save Agent Settings'}
                    </button>
                  )}
                </div>
                {saveMessage && <div className="success-box">{saveMessage}</div>}
                {saveError && <div className="error-box">{saveError}</div>}

                <div className="form-grid">
                  <div>
                    <label className="field-label">Agent Persona Name</label>
                    <input
                      className="input"
                      value={profileForm.receptionistName}
                      disabled={!canEdit}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, receptionistName: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="field-label">Supported Languages</label>
                    <select
                      className="select"
                      value={languagePresetValue(profileForm.supportedLanguages)}
                      disabled={!canEdit}
                      onChange={(e) =>
                        setProfileForm((current) => {
                          const selected = LANGUAGE_PRESETS.find(
                            (preset) => preset.value === e.target.value,
                          );
                          return current && selected
                            ? { ...current, supportedLanguages: [...selected.languages] }
                            : current;
                        })
                      }
                    >
                      {languagePresetValue(profileForm.supportedLanguages) === 'custom' && (
                        <option value="custom">
                          Custom: {supportedLanguagesLabel(profileForm.supportedLanguages)}
                        </option>
                      )}
                      {LANGUAGE_PRESETS.map((preset) => (
                        <option key={preset.value} value={preset.value}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {token && (
                  <VoicePicker
                    token={token}
                    value={profileForm.aiVoice}
                    disabled={!canEdit}
                    onChange={(voiceId) => setProfileForm({ ...profileForm, aiVoice: voiceId })}
                  />
                )}
              </form>
            )}
          </>
        )}

        {/* =======================================================
            3. VOICE PLAYGROUND (EXACT SPLIT STUDIO LIKE IMAGE)
           ======================================================= */}
        {section === 'playground' && (
          <div className="playground-grid">
            <div className="playground-config-card">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 8,
                }}
              >
                <h3 style={{ margin: 0 }}>Voice Agent</h3>
                <div className="seg-tabs">
                  <button
                    type="button"
                    className={`seg-tab ${callMode === 'inbound' ? 'active' : ''}`}
                    onClick={() => setCallMode('inbound')}
                  >
                    Inbound
                  </button>
                  <button
                    type="button"
                    className={`seg-tab ${callMode === 'outbound' ? 'active' : ''}`}
                    onClick={() => setCallMode('outbound')}
                  >
                    Outbound
                  </button>
                </div>
              </div>
              <div className="muted" style={{ marginBottom: 16 }}>
                Real-time voice — wired to LiveKit WebRTC & Gemini Native Audio
              </div>

              {callSnap.error && <div className="error-box">{callSnap.error}</div>}
              {saveMessage && <div className="success-box">{saveMessage}</div>}

              {callMode === 'outbound' && (
                <>
                  <label className="field-label">Target Phone Number (Outbound Test)</label>
                  <input
                    className="input"
                    value={outboundTestNumber}
                    onChange={(e) => setOutboundTestNumber(e.target.value)}
                    placeholder="+1 (555) 019-2834"
                  />
                </>
              )}

              <label className="field-label">Agent</label>
              <input
                className="input"
                value={profileForm?.receptionistName ?? business?.receptionistName ?? 'Sarah'}
                disabled={!canEdit || !profileForm}
                onChange={(e) =>
                  profileForm &&
                  setProfileForm({ ...profileForm, receptionistName: e.target.value })
                }
              />

              <label className="field-label">Language</label>
              <select
                className="select"
                value={languagePresetValue(
                  profileForm?.supportedLanguages ?? business?.supportedLanguages,
                )}
                disabled={!canEdit || !profileForm}
                onChange={(e) =>
                  setProfileForm((current) => {
                    const selected = LANGUAGE_PRESETS.find(
                      (preset) => preset.value === e.target.value,
                    );
                    return current && selected
                      ? { ...current, supportedLanguages: [...selected.languages] }
                      : current;
                  })
                }
              >
                {profileForm &&
                  languagePresetValue(profileForm.supportedLanguages) === 'custom' && (
                    <option value="custom">
                      Custom: {supportedLanguagesLabel(profileForm.supportedLanguages)}
                    </option>
                  )}
                {LANGUAGE_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
              </select>

              <label className="field-label">Voice</label>
              <select
                className="select"
                value={profileForm?.aiVoice ?? business?.aiVoice ?? 'Aoede'}
                disabled={!canEdit || !profileForm}
                onChange={(e) =>
                  profileForm && setProfileForm({ ...profileForm, aiVoice: e.target.value })
                }
              >
                {(() => {
                  const currentVoice = profileForm?.aiVoice ?? business?.aiVoice ?? 'Aoede';
                  const hasCurrent = FALLBACK_CURATED_VOICES.some(
                    (v) => v.id.toLowerCase() === currentVoice.toLowerCase(),
                  );
                  return (
                    <>
                      {!hasCurrent && (
                        <option value={currentVoice}>{currentVoice} (Gemini 4 Live)</option>
                      )}
                      {FALLBACK_CURATED_VOICES.map((voice) => (
                        <option key={voice.id} value={voice.id}>
                          {voice.displayName} · {voice.useCase} ({voice.gender})
                        </option>
                      ))}
                    </>
                  );
                })()}
              </select>

              <label className="field-label">Microphone</label>
              <select
                className="select"
                value={selectedMicId}
                onChange={(e) => setSelectedMicId(e.target.value)}
              >
                <option value="default">System default</option>
                {micDevices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Microphone ${i + 1}`}
                  </option>
                ))}
              </select>

              <div className="mic-test-row">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleToggleMicTest()}
                >
                  <Mic size={13} /> {micTesting ? 'Stop Test' : 'Test Mic'}
                </button>
                <div className="mic-meter-track">
                  <div className="mic-meter-fill" style={{ width: `${micLevel}%` }} />
                </div>
              </div>

              <label className="field-label">Experience Mode</label>
              <div className="input" style={{ marginBottom: 14, color: 'var(--muted)' }}>
                Voice Only — Gemini Native Audio
              </div>

              {canEdit && profileForm && (
                <button
                  className="btn btn-secondary btn-sm"
                  style={{ width: '100%', marginBottom: 14 }}
                  disabled={savingProfile}
                  onClick={(e) => void handleSaveBusiness(e)}
                >
                  <Save size={14} /> {savingProfile ? 'Saving...' : 'Save Voice Settings'}
                </button>
              )}

              <div className="session-log-box">
                <div className="session-log-title">SESSION LOG</div>
                <div className="session-log-lines">
                  {callSnap.sessionLogs.slice(-6).map((line, idx) => (
                    <div key={idx}>{line}</div>
                  ))}
                </div>
              </div>

              <button
                type="button"
                className="debug-toggle"
                onClick={() => setShowDebug((prev) => !prev)}
              >
                <span>VOICE SESSION DEBUG</span>
                {showDebug ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {showDebug && (
                <div className="session-log-box" style={{ marginTop: 8 }}>
                  <div className="session-log-lines">
                    <div>Mode: {callMode}</div>
                    <div>Model: {business?.aiModel ?? 'gemini-2.5-flash-native-audio'}</div>
                    <div>Agent Joined: {callSnap.agentJoined ? 'Yes' : 'No'}</div>
                    <div>Muted: {callSnap.muted ? 'Yes' : 'No'}</div>
                  </div>
                </div>
              )}
            </div>

            <div className="playground-stage-card">
              <div className="playground-stage-top">
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>
                    {business?.receptionistName ?? 'Sarah'} ·{' '}
                    {callMode === 'inbound' ? 'Inbound Receptionist' : 'Outbound Caller'}
                  </div>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    {callMode === 'outbound'
                      ? `Dialing ${outboundTestNumber} · `
                      : `${supportedLanguagesLabel(profileForm?.supportedLanguages ?? business?.supportedLanguages)} · `}
                    Voice: {business?.aiVoice ?? 'Puck'}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {callSnap.status === 'connected' ? 'Active session' : 'No active session'}
                  </div>
                  <div
                    style={{
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: 13.5,
                      fontWeight: 600,
                      color: 'var(--accent)',
                    }}
                  >
                    {formatTimer(callSnap.elapsedSec)}
                  </div>
                </div>
              </div>

              <div className="playground-stage-center">
                <span className={`badge ${callSnap.status === 'connected' ? 'badge-ok' : ''}`}>
                  <span
                    className={`status-dot ${callSnap.status === 'connected' ? '' : 'accent'}`}
                  />
                  {callSnap.status === 'idle'
                    ? 'Ready'
                    : callSnap.status === 'connecting'
                      ? 'Connecting...'
                      : callSnap.muted
                        ? 'Microphone Muted'
                        : callSnap.agentSpeaking
                          ? `${business?.receptionistName ?? 'Sarah'} Speaking`
                          : callSnap.userSpeaking
                            ? 'Listening to you...'
                            : 'Listening'}
                </span>

                <VoiceOrbSphere size="lg" stateClass={orbStateClass} />

                <div style={{ width: '100%', maxWidth: 260 }}>
                  <AudioWaveform
                    active={
                      callSnap.status === 'connected' &&
                      (callSnap.agentSpeaking || (callSnap.userSpeaking && !callSnap.muted))
                    }
                    mode={waveMode}
                  />
                </div>
              </div>

              <div>
                <div className="playground-stage-controls">
                  <button
                    className={`orb-action-btn ${callSnap.muted ? 'muted-active' : ''}`}
                    disabled={callSnap.status !== 'connected'}
                    onClick={() => orbControllerRef.current?.toggleMute()}
                    title={callSnap.muted ? 'Unmute' : 'Mute'}
                  >
                    {callSnap.muted ? <MicOff size={16} /> : <Mic size={16} />}
                  </button>

                  {callSnap.status === 'idle' ? (
                    <button
                      className="btn-start-call-pill"
                      onClick={() => {
                        stopMicTest();
                        orbControllerRef.current?.startCall();
                      }}
                    >
                      <Mic size={16} /> Start Call
                    </button>
                  ) : (
                    <button
                      className="btn-end-call-pill"
                      onClick={() => orbControllerRef.current?.endCall()}
                    >
                      <PhoneOff size={16} /> End Call
                    </button>
                  )}
                </div>

                <div className="playground-stage-footer">
                  State: <strong>{callSnap.status}</strong> · Session{' '}
                  <strong>{formatTimer(callSnap.elapsedSec)}</strong>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =======================================================
            4. OUTBOUND CAMPAIGNS (ONGOING / OUTGOING CALLING)
           ======================================================= */}
        {section === 'outbound' && (
          <OutboundTab
            campaigns={campaigns}
            activeCampaignsCount={activeCampaignsCount}
            outboundCallerId={channelSettings.outboundCallerId}
            newCampaignName={newCampaignName}
            newCampaignType={newCampaignType}
            onChangeName={setNewCampaignName}
            onChangeType={setNewCampaignType}
            onCreateCampaign={handleCreateCampaign}
            onToggleStatus={toggleCampaignStatus}
            onTestCall={() => {
              setCallMode('outbound');
              setSection('playground');
            }}
          />
        )}

        {/* =======================================================
            5. APPOINTMENTS
           ======================================================= */}
        {section === 'appointments' && (
          <>
            {(() => {
              const filteredAppointments = appointments.filter((appt) => {
                if (apptStatusFilter !== 'all' && appt.status !== apptStatusFilter) {
                  return false;
                }
                const q = apptSearch.trim().toLowerCase();
                if (!q) return true;
                const code = (
                  appt.bookingCode || `BK${appt.id.slice(0, 6).toUpperCase()}`
                ).toLowerCase();
                return (
                  code.includes(q) ||
                  appt.customerName.toLowerCase().includes(q) ||
                  appt.phoneE164.toLowerCase().includes(q) ||
                  (appt.customerEmail ?? '').toLowerCase().includes(q)
                );
              });
              return (
                <div className="card" style={{ marginBottom: 20 }}>
                  <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <h3>Booked Appointments</h3>
                      <div className="muted">
                        Confirmed bookings stored in PostgreSQL and synced via Google Calendar
                        outbox.
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
                      <input
                        type="text"
                        value={apptSearch}
                        onChange={(e) => setApptSearch(e.target.value)}
                        className="input"
                        placeholder="Search by booking ref, name, or phone..."
                        style={{ maxWidth: 240 }}
                      />
                      <select
                        className="select"
                        style={{ width: 'auto', marginBottom: 0, padding: '6px 10px' }}
                        value={apptStatusFilter}
                        onChange={(e) =>
                          setApptStatusFilter(
                            e.target.value as 'all' | 'confirmed' | 'cancelled',
                          )
                        }
                      >
                        <option value="all">All Statuses</option>
                        <option value="confirmed">Confirmed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      {filteredAppointments.length > 0 && (
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleExportAppointmentsCsv(filteredAppointments)}
                        >
                          <Download size={14} /> Export CSV
                        </button>
                      )}
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => void loadDashboard()}
                        disabled={refreshing}
                      >
                        <RefreshCw size={14} /> Refresh
                      </button>
                    </div>
                  </div>
                  {filteredAppointments.length === 0 ? (
                    <p className="muted">No matching appointments found.</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Booking ID</th>
                            <th>Customer</th>
                            <th>Phone</th>
                            <th>Location / Address</th>
                            <th>Scheduled Time</th>
                            <th>Reason</th>
                            <th>Status</th>
                            <th>Calendar</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAppointments.map((appt) => (
                            <tr key={appt.id}>
                              <td>
                                <span
                                  className="badge badge-accent"
                                  style={{ fontFamily: 'monospace' }}
                                >
                                  {appt.bookingCode || `BK${appt.id.slice(0, 6).toUpperCase()}`}
                                </span>
                              </td>
                              <td>
                                <strong>{appt.customerName}</strong>
                                {appt.customerEmail && (
                                  <div className="muted" style={{ fontSize: 12 }}>
                                    {appt.customerEmail}
                                  </div>
                                )}
                              </td>
                              <td>{appt.phoneE164}</td>
                              <td>{appt.address || <span className="muted">—</span>}</td>
                              <td>{formatDateTime(appt.startsAt, appt.timezone)}</td>
                              <td>{appt.reason}</td>
                              <td>
                                <span
                                  className={`badge ${appt.status === 'cancelled' || appt.status === 'failed'
                                    ? 'badge-danger'
                                    : appt.status === 'confirmed'
                                      ? 'badge-ok'
                                      : 'badge-accent'
                                    }`}
                                >
                                  {appt.status}
                                </span>
                              </td>
                              <td>
                                <span
                                  className={`badge ${appt.googleEventId ? 'badge-ok' : 'badge-accent'}`}
                                >
                                  {appt.googleEventId ? 'Synced' : 'Queued / Local'}
                                </span>
                              </td>
                              <td>
                                {appt.status === 'confirmed' ? (
                                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                    <button
                                      className="btn btn-secondary btn-sm"
                                      onClick={() => openRescheduleModal(appt)}
                                      title="Reschedule appointment"
                                    >
                                      <CalendarClock size={13} /> Reschedule
                                    </button>
                                    <button
                                      className="btn btn-secondary btn-sm"
                                      disabled={cancellingApptId === appt.id}
                                      onClick={() => void handleCancelAppointment(appt)}
                                      title="Cancel appointment"
                                    >
                                      <XCircle size={13} />{' '}
                                      {cancellingApptId === appt.id ? 'Cancelling...' : 'Cancel'}
                                    </button>
                                  </div>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="card">
              <div className="card-header">
                <div>
                  <h3>Upcoming Open Slots</h3>
                  <div className="muted">
                    Live availability window for {business?.timezone ?? 'UTC'}
                  </div>
                </div>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Day</th>
                      <th>Window</th>
                      <th>Timezone</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slots.map((slot) => (
                      <tr key={slot.slotId}>
                        <td>{slot.date}</td>
                        <td>{slot.day}</td>
                        <td>
                          {slot.startTime} – {slot.endTime}
                        </td>
                        <td>{slot.timezone}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* =======================================================
            6. LEADS & CONTACTS
           ======================================================= */}
        {section === 'leads' && (
          <div className="card">
            <div className="card-header">
              <div>
                <h3>Captured Leads & Contacts</h3>
                <div className="muted">
                  Trigger instant outbound follow-up calls directly from captured leads
                </div>
              </div>
              {leads.length > 0 && (
                <button
                  className="btn btn-secondary btn-sm"
                  type="button"
                  onClick={() => handleExportLeadsCsv(leads)}
                >
                  <Download size={14} /> Export CSV
                </button>
              )}
            </div>
            {leads.length === 0 ? (
              <p className="muted">No leads captured yet for this business.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Phone</th>
                      <th>Location</th>
                      <th>Preferred Time</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leads.map((lead) => (
                      <tr key={lead.id}>
                        <td>
                          <strong>{lead.customerName}</strong>
                        </td>
                        <td>{lead.phoneE164}</td>
                        <td>{lead.location || <span className="muted">—</span>}</td>
                        <td>{lead.preferredTime || <span className="muted">—</span>}</td>
                        <td>{lead.reason}</td>
                        <td>
                          <span className="badge badge-accent">{lead.status}</span>
                        </td>
                        <td>
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setOutboundTestNumber(lead.phoneE164);
                              setCallMode('outbound');
                              setSection('playground');
                            }}
                          >
                            <PhoneOutgoing size={13} /> Call Back
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* =======================================================
            7. CALL LOGS & REPLAY
           ======================================================= */}
        {section === 'calls' && (
          <div className="card">
            <div className="card-header">
              <div>
                <h3>Call Logs & Session History</h3>
                <div className="muted">Filter inbound and outbound voice sessions</div>
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <div className="seg-tabs">
                  <button
                    type="button"
                    className={`seg-tab ${callFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setCallFilter('all')}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    className={`seg-tab ${callFilter === 'inbound' ? 'active' : ''}`}
                    onClick={() => setCallFilter('inbound')}
                  >
                    Inbound
                  </button>
                  <button
                    type="button"
                    className={`seg-tab ${callFilter === 'outbound' ? 'active' : ''}`}
                    onClick={() => setCallFilter('outbound')}
                  >
                    Outbound
                  </button>
                </div>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => void loadDashboard()}
                  disabled={refreshing}
                >
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>
            </div>
            {filteredCalls.length === 0 ? (
              <p className="muted">No call sessions match this filter yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Direction</th>
                      <th>Session</th>
                      <th>Outcome</th>
                      <th>Status</th>
                      <th>Started At</th>
                      <th>Duration</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCalls.map((call) => {
                      const isOutbound = call.roomName.toLowerCase().includes('outbound');
                      const linkedAppt = appointments.find((a) => a.callId === call.id);
                      return (
                        <tr
                          key={call.id}
                          onClick={() => setSelectedCall(call)}
                          style={{ cursor: 'pointer' }}
                        >
                          <td>
                            <span className="badge">
                              {isOutbound ? (
                                <>
                                  <PhoneOutgoing size={12} /> Outbound
                                </>
                              ) : (
                                <>
                                  <PhoneIncoming size={12} /> Inbound
                                </>
                              )}
                            </span>
                          </td>
                          <td>
                            <span
                              title={call.roomName}
                              style={{ color: 'var(--accent)', fontWeight: 600, fontSize: 13 }}
                            >
                              Session {(call.roomName.split('-').pop() || call.id.slice(0, 8)).toUpperCase()}
                            </span>
                          </td>
                          <td>
                            {linkedAppt ? (
                              <span className="badge badge-ok">
                                Booked · {linkedAppt.customerName}
                              </span>
                            ) : (
                              <span className="muted">General Inquiry</span>
                            )}
                          </td>
                          <td>
                            <span
                              className={`badge ${call.status === 'completed' || call.status === 'active'
                                ? 'badge-ok'
                                : ''
                                }`}
                            >
                              {call.status}
                            </span>
                          </td>
                          <td>{formatDateTime(call.startedAt, business?.timezone)}</td>
                          <td>{formatDuration(call.durationSeconds)}</td>
                          <td>
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedCall(call);
                              }}
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* =======================================================
            8. VOICE ANALYTICS
           ======================================================= */}
        {section === 'analytics' && (
          <AnalyticsTab
            perfMetrics={perfMetrics}
            appointments={appointments}
            calls={calls}
            leads={leads}
          />
        )}

        {/* =======================================================
            9. KNOWLEDGE BASE (PROFILE, HOURS & SERVICES)
           ======================================================= */}
        {section === 'knowledge' && profileForm && business && (
          <>
          <form className="card" onSubmit={handleSaveBusiness}>
            <div className="card-header">
              <div>
                <h3>Business Knowledge Base & Operating Hours</h3>
                <div className="muted">
                  Everything your AI voice agent knows — synced live to PostgreSQL
                </div>
              </div>
              {canEdit && (
                <button className="btn btn-sm" type="submit" disabled={savingProfile}>
                  <Save size={14} /> {savingProfile ? 'Saving...' : 'Save Knowledge Base'}
                </button>
              )}
            </div>

            {saveMessage && <div className="success-box">{saveMessage}</div>}
            {saveError && <div className="error-box">{saveError}</div>}

            {canEdit && (
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  marginBottom: 14,
                  borderRadius: 10,
                  border: '1px solid rgba(56, 189, 248, 0.28)',
                  background: 'rgba(14, 165, 233, 0.06)',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600 }}>1-Click Industry Template:</span>
                <select
                  className="select"
                  style={{ width: 'auto', margin: 0, padding: '6px 10px' }}
                  value={selectedIndustryTemplate}
                  onChange={(e) => setSelectedIndustryTemplate(e.target.value)}
                >
                  <option value="clinic">Medical / Dental Clinic</option>
                  <option value="home_services">Home Services (HVAC / Plumbing / Electrical)</option>
                  <option value="salon">Salon &amp; Spa</option>
                  <option value="real_estate">Real Estate Agency</option>
                  <option value="legal">Legal / Tax / Consulting</option>
                  <option value="agency">IT / Digital Agency</option>
                </select>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    const templates: Record<
                      string,
                      {
                        industry: string;
                        services: string[];
                        askCallerAddress: boolean;
                        description: string;
                        pricingPolicy: string;
                        emergencyPolicy: string;
                      }
                    > = {
                      clinic: {
                        industry: 'Medical Clinic',
                        services: [
                          'General Consultation',
                          'Follow-Up Visit',
                          'Routine Checkup',
                          'Lab Review',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Patient-focused medical clinic offering consultations, preventive care, and follow-up visits.`,
                        pricingPolicy:
                          'Share verified consultation fees only; insurance coverage is confirmed at the front desk.',
                        emergencyPolicy:
                          'If the caller reports chest pain, severe bleeding, or difficulty breathing, instruct them to hang up and call emergency services immediately.',
                      },
                      home_services: {
                        industry: 'Home Services',
                        services: [
                          'Diagnostic & Inspection',
                          'Repair Service',
                          'Preventive Maintenance',
                          'New Installation Estimate',
                        ],
                        askCallerAddress: true,
                        description: `${profileForm.name} — Licensed residential and commercial repair, maintenance, and installation specialists.`,
                        pricingPolicy:
                          'Standard diagnostic fee applies; final quote is provided on-site after inspection.',
                        emergencyPolicy:
                          'For active flooding, electrical sparking, or gas smell, instruct the caller to evacuate/shut off mains and call emergency services.',
                      },
                      salon: {
                        industry: 'Salon & Spa',
                        services: [
                          'Haircut & Styling',
                          'Color & Highlights',
                          'Facial & Skincare',
                          'Manicure & Pedicure',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Full-service beauty salon and wellness spa offering personalized styling and skincare treatments.`,
                        pricingPolicy:
                          'Share starting service prices only; exact pricing depends on hair length and treatment selection.',
                        emergencyPolicy:
                          'For any medical emergency, instruct the caller to contact local emergency services immediately.',
                      },
                      real_estate: {
                        industry: 'Real Estate',
                        services: [
                          'Property Viewing',
                          'Buyer Consultation',
                          'Seller Valuation',
                          'Rental Inquiry',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Residential and commercial real estate brokerage helping clients buy, sell, and lease properties.`,
                        pricingPolicy:
                          'Never quote unverified property prices or commission rates; offer to schedule an agent consultation.',
                        emergencyPolicy:
                          'For urgent property safety hazards, instruct the caller to contact emergency services immediately.',
                      },
                      legal: {
                        industry: 'Legal & Consulting',
                        services: [
                          'Initial Case Consultation',
                          'Document Review',
                          'Tax & Advisory Session',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Professional advisory and consultation firm.`,
                        pricingPolicy:
                          'Initial consultation terms are confirmed during intake; never give legal or tax advice on the call.',
                        emergencyPolicy:
                          'For immediate safety emergencies, instruct the caller to contact local emergency services.',
                      },
                      agency: {
                        industry: 'IT & Digital Agency',
                        services: [
                          'Discovery Call',
                          'AI & Software Consultation',
                          'Project Scoping',
                          'Support Review',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Technology and digital solutions agency delivering custom software, AI automation, and consulting.`,
                        pricingPolicy:
                          'Project pricing depends on scope and requirements; offer to book a discovery call for a tailored estimate.',
                        emergencyPolicy:
                          'For critical production outages, capture caller details and mark as urgent for the engineering team.',
                      },
                    };
                    const tpl = templates[selectedIndustryTemplate];
                    if (!tpl) return;
                    setProfileForm({
                      ...profileForm,
                      industry: tpl.industry,
                      services: tpl.services,
                      askCallerAddress: tpl.askCallerAddress,
                      description: tpl.description,
                      pricingPolicy: tpl.pricingPolicy,
                      emergencyPolicy: tpl.emergencyPolicy,
                    });
                    setSaveMessage(
                      `Applied ${tpl.industry} template — click "Save Knowledge Base" to sync.`,
                    );
                  }}
                >
                  Apply Template
                </button>
              </div>
            )}

            <div className="form-grid">
              <div>
                <label className="field-label">Organization Name</label>
                <input
                  className="input"
                  value={profileForm.name}
                  disabled={!canEdit}
                  onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Location</label>
                <input
                  className="input"
                  value={profileForm.location}
                  disabled={!canEdit}
                  onChange={(e) => setProfileForm({ ...profileForm, location: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Timezone</label>
                <select
                  className="select"
                  value={profileForm.timezone}
                  disabled={!canEdit}
                  onChange={(e) => setProfileForm({ ...profileForm, timezone: e.target.value })}
                >
                  {[
                    'America/Chicago',
                    'America/New_York',
                    'America/Denver',
                    'America/Los_Angeles',
                    'Asia/Karachi',
                    'Europe/London',
                    'Asia/Dubai',
                  ].includes(profileForm.timezone) ? null : (
                    <option value={profileForm.timezone}>{profileForm.timezone}</option>
                  )}
                  <option value="America/Chicago">US Central (Austin / Dallas / Chicago)</option>
                  <option value="America/New_York">US Eastern (New York / Miami)</option>
                  <option value="America/Denver">US Mountain (Denver / Phoenix)</option>
                  <option value="America/Los_Angeles">US Pacific (Los Angeles / Seattle)</option>
                  <option value="Asia/Karachi">Pakistan (Asia/Karachi)</option>
                  <option value="Europe/London">UK (Europe/London)</option>
                  <option value="Asia/Dubai">UAE (Asia/Dubai)</option>
                </select>
              </div>
              <div>
                <label className="field-label">Service Areas (comma-separated)</label>
                <input
                  className="input"
                  value={profileForm.serviceAreasText}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, serviceAreasText: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="field-label">Default Appointment Duration</label>
                <select
                  className="select"
                  value={profileForm.appointmentDurationMinutes}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      appointmentDurationMinutes: Number.parseInt(e.target.value, 10),
                    })
                  }
                >
                  <option value={30}>30 minutes</option>
                  <option value={45}>45 minutes</option>
                  <option value={60}>60 minutes (1 hour)</option>
                  <option value={90}>90 minutes</option>
                </select>
              </div>
              <div>
                <label className="field-label">Service Mode (Address Collection)</label>
                <select
                  className="select"
                  value={profileForm.askCallerAddress ? 'onsite' : 'walkin'}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      askCallerAddress: e.target.value === 'onsite',
                    })
                  }
                >
                  <option value="onsite">On-Site Visit (Ask caller service address)</option>
                  <option value="walkin">Walk-In / Clinic / Office (No address needed)</option>
                </select>
              </div>
              <div>
                <label className="field-label">Service Area Enforcement</label>
                <select
                  className="select"
                  value={profileForm.enforceServiceArea ? 'strict' : 'open'}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      enforceServiceArea: e.target.value === 'strict',
                    })
                  }
                >
                  <option value="open">Accept Any Address (Testing / Global)</option>
                  <option value="strict">Listed Service Areas Only (Strict Production)</option>
                </select>
              </div>
            </div>

            <label className="field-label">Business Description</label>
            <textarea
              className="textarea"
              value={profileForm.description}
              disabled={!canEdit}
              onChange={(e) => setProfileForm({ ...profileForm, description: e.target.value })}
            />

            <label className="field-label">Custom Opening Greeting (Optional)</label>
            <input
              className="input"
              placeholder={`e.g. Thank you for calling ${profileForm.name || 'our office'}! This is ${profileForm.receptionistName || 'Sarah'}, how can I help you today?`}
              value={profileForm.greetingMessage}
              disabled={!canEdit}
              onChange={(e) =>
                setProfileForm({ ...profileForm, greetingMessage: e.target.value })
              }
            />

            <label className="field-label">
              Custom AI Instructions (Optional — Plain-Language Rules)
            </label>
            <textarea
              className="textarea"
              placeholder="e.g. Always ask if the caller is a new or returning customer. Mention our weekend discount when asked about pricing."
              value={profileForm.customInstructions}
              disabled={!canEdit}
              onChange={(e) =>
                setProfileForm({ ...profileForm, customInstructions: e.target.value })
              }
            />

            <div className="field-label">Active Services (click × to remove, Save Knowledge Base to sync)</div>
            <div className="pill-list" style={{ marginBottom: 10 }}>
              {profileForm.services.map((svc) => (
                <span
                  className="service-pill"
                  key={svc}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  {svc}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleRemoveService(svc)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'inherit',
                        cursor: 'pointer',
                        padding: 0,
                        display: 'inline-flex',
                      }}
                      title={`Remove ${svc}`}
                    >
                      <X size={12} />
                    </button>
                  )}
                </span>
              ))}
            </div>
            {canEdit && (
              <div style={{ display: 'flex', gap: 8, marginBottom: 16, maxWidth: 420 }}>
                <input
                  className="input"
                  style={{ marginBottom: 0 }}
                  value={newServiceName}
                  onChange={(e) => setNewServiceName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddService();
                    }
                  }}
                  placeholder="Add new service (e.g. Standard Consultation or Repair)"
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleAddService}
                >
                  <Plus size={14} /> Add
                </button>
              </div>
            )}

            <h4 style={{ margin: '12px 0 10px' }}>Weekly Operating Hours</h4>
            <div className="form-grid">
              {Object.entries(profileForm.hours).map(([day, value]) => (
                <div key={day}>
                  <label className="field-label" style={{ textTransform: 'capitalize' }}>
                    {day}
                  </label>
                  <input
                    className="input"
                    value={value}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setProfileForm({
                        ...profileForm,
                        hours: { ...profileForm.hours, [day]: e.target.value },
                      })
                    }
                  />
                </div>
              ))}
            </div>

            <h4 style={{ margin: '16px 0 8px' }}>Business FAQs (Custom Q&amp;A)</h4>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
              Add common caller questions and exact answers (synced to your AI receptionist).
            </div>
            {profileForm.faqs.map((faq, idx) => (
              <div
                key={`${faq.question}-${idx}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '8px 10px',
                  marginBottom: 8,
                  borderRadius: 8,
                  border: '1px solid rgba(148, 163, 184, 0.22)',
                }}
              >
                <div style={{ fontSize: 13 }}>
                  <div><strong>Q: {faq.question}</strong></div>
                  <div className="muted">A: {faq.answer}</div>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setProfileForm({
                        ...profileForm,
                        faqs: profileForm.faqs.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            {canEdit && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1.4fr auto',
                  gap: 8,
                  marginTop: 8,
                }}
              >
                <input
                  className="input"
                  style={{ margin: 0 }}
                  placeholder="Question (e.g. Do you offer warranty?)"
                  value={newFaqQuestion}
                  onChange={(e) => setNewFaqQuestion(e.target.value)}
                />
                <input
                  className="input"
                  style={{ margin: 0 }}
                  placeholder="Answer (e.g. Yes, 1-year parts & labor warranty.)"
                  value={newFaqAnswer}
                  onChange={(e) => setNewFaqAnswer(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    const q = newFaqQuestion.trim();
                    const a = newFaqAnswer.trim();
                    if (!q || !a) return;
                    setProfileForm({
                      ...profileForm,
                      faqs: [...profileForm.faqs, { question: q, answer: a }],
                    });
                    setNewFaqQuestion('');
                    setNewFaqAnswer('');
                  }}
                >
                  <Plus size={14} /> Add FAQ
                </button>
              </div>
            )}
          </form>

          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-header">
              <div>
                <h3>Knowledge Documents &amp; Website Import</h3>
                <div className="muted">
                  Upload text brochures, price lists, or import a website page so your AI answers
                  company-specific questions accurately.
                </div>
              </div>
            </div>

            {docError && <div className="error-box">{docError}</div>}

            {canEdit && (
              <div style={{ display: 'grid', gap: 12, marginBottom: 16 }}>
                <div className="form-grid">
                  <div>
                    <label className="field-label">Import From Website URL</label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input"
                        style={{ margin: 0 }}
                        placeholder="https://yourbusiness.com/services"
                        value={docUrl}
                        onChange={(e) => setDocUrl(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={savingDoc || !docUrl.trim()}
                        onClick={async () => {
                          if (!token || !docUrl.trim()) return;
                          setSavingDoc(true);
                          setDocError(null);
                          try {
                            const res = await api.addKnowledgeDoc(token, {
                              sourceType: 'url',
                              url: docUrl.trim(),
                            });
                            setKnowledgeDocs((prev) => [res.doc, ...prev]);
                            setDocUrl('');
                          } catch (err) {
                            setDocError(
                              err instanceof Error ? err.message : 'Failed to import URL',
                            );
                          } finally {
                            setSavingDoc(false);
                          }
                        }}
                      >
                        {savingDoc ? 'Importing...' : 'Import URL'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="field-label">Upload Text / Markdown / CSV File</label>
                    <input
                      className="input"
                      style={{ margin: 0 }}
                      type="file"
                      accept=".txt,.md,.csv,.json"
                      disabled={savingDoc}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file || !token) return;
                        setSavingDoc(true);
                        setDocError(null);
                        try {
                          const text = await file.text();
                          const res = await api.addKnowledgeDoc(token, {
                            title: file.name,
                            sourceType: 'file',
                            content: text.slice(0, 12000),
                          });
                          setKnowledgeDocs((prev) => [res.doc, ...prev]);
                        } catch (err) {
                          setDocError(err instanceof Error ? err.message : 'Failed to upload file');
                        } finally {
                          setSavingDoc(false);
                          e.target.value = '';
                        }
                      }}
                    />
                  </div>
                </div>

                <div>
                  <label className="field-label">Or Paste Business Notes / Price List</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr auto', gap: 8 }}>
                    <input
                      className="input"
                      style={{ margin: 0 }}
                      placeholder="Title (e.g. Pricing Sheet)"
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                    />
                    <input
                      className="input"
                      style={{ margin: 0 }}
                      placeholder="Paste key details, policies, or service pricing..."
                      value={docContent}
                      onChange={(e) => setDocContent(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={savingDoc || !docContent.trim()}
                      onClick={async () => {
                        if (!token || !docContent.trim()) return;
                        setSavingDoc(true);
                        setDocError(null);
                        try {
                          const res = await api.addKnowledgeDoc(token, {
                            title: docTitle.trim() || 'Business Note',
                            sourceType: 'text',
                            content: docContent.trim(),
                          });
                          setKnowledgeDocs((prev) => [res.doc, ...prev]);
                          setDocTitle('');
                          setDocContent('');
                        } catch (err) {
                          setDocError(err instanceof Error ? err.message : 'Failed to add note');
                        } finally {
                          setSavingDoc(false);
                        }
                      }}
                    >
                      <Plus size={14} /> Add Note
                    </button>
                  </div>
                </div>
              </div>
            )}

            {knowledgeDocs.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No documents imported yet. Add a website page, text file, or note above.
              </p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {knowledgeDocs.map((doc) => (
                  <div
                    key={doc.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: '1px solid rgba(148, 163, 184, 0.2)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                        {doc.title}{' '}
                        <span className="badge" style={{ marginLeft: 6, textTransform: 'uppercase' }}>
                          {doc.sourceType}
                        </span>
                      </div>
                      <div
                        className="muted"
                        style={{
                          fontSize: 12,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: 680,
                        }}
                      >
                        {doc.content}
                      </div>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={async () => {
                          if (!token) return;
                          try {
                            await api.deleteKnowledgeDoc(token, doc.id);
                            setKnowledgeDocs((prev) => prev.filter((d) => d.id !== doc.id));
                          } catch (err) {
                            setDocError(
                              err instanceof Error ? err.message : 'Failed to delete document',
                            );
                          }
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          </>
        )}

        {/* =======================================================
            10. CHANNEL ACTIVATION (PHONE SIP + WHATSAPP)
           ======================================================= */}
        {section === 'channels' && (
          <ChannelsTab
            channelSettings={channelSettings}
            channelSaved={channelSaved}
            onChange={setChannelSettings}
            onSubmit={handleSaveChannels}
          />
        )}

        {/* =======================================================
            11. POLICIES & GUARDRAILS
           ======================================================= */}
        {section === 'policies' && profileForm && (
          <form className="card" onSubmit={handleSaveBusiness}>
            <div className="card-header">
              <div>
                <h3>Policies & AI Guardrails</h3>
                <div className="muted">
                  Strict rules enforced on every inbound and outbound conversation
                </div>
              </div>
              {canEdit && (
                <button className="btn btn-sm" type="submit" disabled={savingProfile}>
                  <Save size={14} /> {savingProfile ? 'Saving...' : 'Save Policies'}
                </button>
              )}
            </div>

            {saveMessage && <div className="success-box">{saveMessage}</div>}
            {saveError && <div className="error-box">{saveError}</div>}

            {canEdit && (
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  marginBottom: 14,
                  borderRadius: 10,
                  border: '1px solid rgba(56, 189, 248, 0.28)',
                  background: 'rgba(14, 165, 233, 0.06)',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600 }}>1-Click Industry Template:</span>
                <select
                  className="select"
                  style={{ width: 'auto', margin: 0, padding: '6px 10px' }}
                  value={selectedIndustryTemplate}
                  onChange={(e) => setSelectedIndustryTemplate(e.target.value)}
                >
                  <option value="clinic">Medical / Dental Clinic</option>
                  <option value="home_services">Home Services (HVAC / Plumbing / Electrical)</option>
                  <option value="salon">Salon &amp; Spa</option>
                  <option value="real_estate">Real Estate Agency</option>
                  <option value="legal">Legal / Tax / Consulting</option>
                  <option value="agency">IT / Digital Agency</option>
                </select>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    const templates: Record<
                      string,
                      {
                        industry: string;
                        services: string[];
                        askCallerAddress: boolean;
                        description: string;
                        pricingPolicy: string;
                        emergencyPolicy: string;
                      }
                    > = {
                      clinic: {
                        industry: 'Medical Clinic',
                        services: [
                          'General Consultation',
                          'Follow-Up Visit',
                          'Routine Checkup',
                          'Lab Review',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Patient-focused medical clinic offering consultations, preventive care, and follow-up visits.`,
                        pricingPolicy:
                          'Share verified consultation fees only; insurance coverage is confirmed at the front desk.',
                        emergencyPolicy:
                          'If the caller reports chest pain, severe bleeding, or difficulty breathing, instruct them to hang up and call emergency services immediately.',
                      },
                      home_services: {
                        industry: 'Home Services',
                        services: [
                          'Diagnostic & Inspection',
                          'Repair Service',
                          'Preventive Maintenance',
                          'New Installation Estimate',
                        ],
                        askCallerAddress: true,
                        description: `${profileForm.name} — Licensed residential and commercial repair, maintenance, and installation specialists.`,
                        pricingPolicy:
                          'Standard diagnostic fee applies; final quote is provided on-site after inspection.',
                        emergencyPolicy:
                          'For active flooding, electrical sparking, or gas smell, instruct the caller to evacuate/shut off mains and call emergency services.',
                      },
                      salon: {
                        industry: 'Salon & Spa',
                        services: [
                          'Haircut & Styling',
                          'Color & Highlights',
                          'Facial & Skincare',
                          'Manicure & Pedicure',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Full-service beauty salon and wellness spa offering personalized styling and skincare treatments.`,
                        pricingPolicy:
                          'Share starting service prices only; exact pricing depends on hair length and treatment selection.',
                        emergencyPolicy:
                          'For any medical emergency, instruct the caller to contact local emergency services immediately.',
                      },
                      real_estate: {
                        industry: 'Real Estate',
                        services: [
                          'Property Viewing',
                          'Buyer Consultation',
                          'Seller Valuation',
                          'Rental Inquiry',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Residential and commercial real estate brokerage helping clients buy, sell, and lease properties.`,
                        pricingPolicy:
                          'Never quote unverified property prices or commission rates; offer to schedule an agent consultation.',
                        emergencyPolicy:
                          'For urgent property safety hazards, instruct the caller to contact emergency services immediately.',
                      },
                      legal: {
                        industry: 'Legal & Consulting',
                        services: [
                          'Initial Case Consultation',
                          'Document Review',
                          'Tax & Advisory Session',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Professional advisory and consultation firm.`,
                        pricingPolicy:
                          'Initial consultation terms are confirmed during intake; never give legal or tax advice on the call.',
                        emergencyPolicy:
                          'For immediate safety emergencies, instruct the caller to contact local emergency services.',
                      },
                      agency: {
                        industry: 'IT & Digital Agency',
                        services: [
                          'Discovery Call',
                          'AI & Software Consultation',
                          'Project Scoping',
                          'Support Review',
                        ],
                        askCallerAddress: false,
                        description: `${profileForm.name} — Technology and digital solutions agency delivering custom software, AI automation, and consulting.`,
                        pricingPolicy:
                          'Project pricing depends on scope and requirements; offer to book a discovery call for a tailored estimate.',
                        emergencyPolicy:
                          'For critical production outages, capture caller details and mark as urgent for the engineering team.',
                      },
                    };
                    const tpl = templates[selectedIndustryTemplate];
                    if (!tpl) return;
                    setProfileForm({
                      ...profileForm,
                      industry: tpl.industry,
                      services: tpl.services,
                      askCallerAddress: tpl.askCallerAddress,
                      description: tpl.description,
                      pricingPolicy: tpl.pricingPolicy,
                      emergencyPolicy: tpl.emergencyPolicy,
                    });
                    setSaveMessage(
                      `Applied ${tpl.industry} template — click "Save Knowledge Base" to sync.`,
                    );
                  }}
                >
                  Apply Template
                </button>
              </div>
            )}

            <div className="two-col-grid" style={{ marginBottom: 16 }}>
              <div className="toggle-row" style={{ marginBottom: 0 }}>
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>Double-Booking Prevention</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    PostgreSQL atomic slot locking enforced on every booking
                  </div>
                </div>
                <span className="badge badge-ok">Enforced</span>
              </div>
              <div className="toggle-row" style={{ marginBottom: 0 }}>
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>Language Guardrail</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {languagePolicySummary(profileForm.supportedLanguages)}
                  </div>
                </div>
                <span className="badge badge-accent">Strict</span>
              </div>
            </div>

            <label className="field-label">Pricing & Quoting Policy</label>
            <textarea
              className="textarea"
              value={profileForm.pricingPolicy}
              disabled={!canEdit}
              onChange={(e) => setProfileForm({ ...profileForm, pricingPolicy: e.target.value })}
            />

            <label className="field-label">Emergency & Escalation Policy</label>
            <textarea
              className="textarea"
              value={profileForm.emergencyPolicy}
              disabled={!canEdit}
              onChange={(e) => setProfileForm({ ...profileForm, emergencyPolicy: e.target.value })}
            />
          </form>
        )}

        {/* =======================================================
            12. TEAM & PERMISSIONS
           ======================================================= */}
        {section === 'team' && (
          <div className="card">
            <div className="card-header">
              <div>
                <h3>Team & Permissions</h3>
                <div className="muted">Role-based access control for your organization</div>
              </div>
            </div>
            {user.role === 'staff' || isInspectMode ? (
              <p className="muted">
                {isInspectMode
                  ? 'Team management is read-only in Support Inspect Mode.'
                  : 'Only organization owners and admins can view or manage team members.'}
              </p>
            ) : (
              <>
                {teamMessage && <div className="success-box">{teamMessage}</div>}
                {teamError && <div className="error-box">{teamError}</div>}

                <form
                  onSubmit={handleInviteMember}
                  autoComplete="off"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                    gap: 8,
                    marginBottom: 16,
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid rgba(148, 163, 184, 0.2)',
                  }}
                >
                  <input
                    className="input"
                    style={{ margin: 0 }}
                    name="invite_full_name"
                    autoComplete="off"
                    placeholder="Full Name"
                    value={inviteForm.fullName}
                    onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
                    required
                  />
                  <input
                    className="input"
                    style={{ margin: 0 }}
                    name="invite_member_email"
                    type="email"
                    autoComplete="off"
                    placeholder="staff@yourbusiness.com"
                    value={inviteForm.email}
                    onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                    required
                  />
                  <select
                    className="select"
                    style={{ margin: 0 }}
                    value={inviteForm.role}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, role: e.target.value as 'admin' | 'staff' })
                    }
                  >
                    <option value="staff">Staff (Bookings & Calls)</option>
                    <option value="admin">Admin (Full Settings)</option>
                  </select>
                  <input
                    className="input"
                    style={{ margin: 0 }}
                    name="invite_temp_password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Temp Password (10+ chars)"
                    value={inviteForm.password}
                    onChange={(e) => setInviteForm({ ...inviteForm, password: e.target.value })}
                    required
                  />
                  <button className="btn btn-sm" type="submit" disabled={invitingMember}>
                    <Plus size={14} /> {invitingMember ? 'Adding...' : 'Add Member'}
                  </button>
                </form>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {team.map((member) => {
                        const active = member.isActive ?? true;
                        const isSelf = member.id === user.id;
                        return (
                          <tr key={member.id}>
                            <td>
                              <strong>{formatDisplayName(member.fullName)}</strong>
                            </td>
                            <td>{member.email}</td>
                            <td>
                              <span className="badge badge-accent" style={{ textTransform: 'capitalize' }}>
                                {member.role}
                              </span>
                            </td>
                            <td>
                              <span className={`badge ${active ? 'badge-ok' : 'badge-warn'}`}>
                                {active ? 'Active' : 'Disabled'}
                              </span>
                            </td>
                            <td>
                              {!isSelf && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => void handleToggleMemberActive(member)}
                                >
                                  {active ? 'Deactivate' : 'Activate'}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {selectedCall && (
        <CallDetailDrawer
          call={selectedCall}
          linkedAppt={appointments.find((a) => a.callId === selectedCall.id)}
          timezone={business?.timezone}
          formatDateTime={formatDateTime}
          formatDuration={formatDuration}
          onClose={() => setSelectedCall(null)}
        />
      )}

      {rescheduleTarget && (
        <RescheduleModal
          target={rescheduleTarget}
          day={rescheduleDay}
          slots={rescheduleSlots}
          selectedSlotId={selectedSlotId}
          loadingSlots={loadingRescheduleSlots}
          rescheduling={rescheduling}
          error={rescheduleError}
          formatDateTime={formatDateTime}
          onChangeDay={(val) => {
            setRescheduleDay(val);
            void loadRescheduleSlots(val);
          }}
          onSelectSlot={setSelectedSlotId}
          onConfirm={() => void handleConfirmReschedule()}
          onClose={() => setRescheduleTarget(null)}
        />
      )}

      <FloatingVoiceOrb
        authToken={token}
        businessName={business?.name ?? 'Your Business'}
        receptionistName={business?.receptionistName ?? 'Sarah'}
        inPlayground={section === 'playground'}
        onOpenPlayground={() => setSection('playground')}
        controllerRef={orbControllerRef}
        onSnapshotChange={setCallSnap}
        onCallEnded={() => void loadDashboard()}
      />
    </div>
  );
}
