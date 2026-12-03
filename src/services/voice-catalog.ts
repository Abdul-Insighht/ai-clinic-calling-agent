import { logger } from '../lib/logger.ts';

export type VoiceGender = 'female' | 'male' | 'neutral';
export type VoicePitch = 'low' | 'medium' | 'high';

export type VoiceCatalogItem = {
  id: string;
  displayName: string;
  useCase: string;
  gender: VoiceGender;
  pitch: VoicePitch;
  description: string;
  languageCode: string;
  curated: boolean;
  recommended?: boolean;
};

export const CURATED_GEMINI_4_VOICES: VoiceCatalogItem[] = [
  {
    id: 'Aoede',
    displayName: 'Aoede',
    useCase: 'Bilingual Classic',
    gender: 'female',
    pitch: 'medium',
    description: 'Warm, natural receptionist voice — proven for English & Pakistani Urdu.',
    languageCode: 'en-US',
    curated: true,
    recommended: true,
  },
  {
    id: 'en-us-fola',
    displayName: 'Fola',
    useCase: 'Call Center',
    gender: 'female',
    pitch: 'medium',
    description: 'Clear and friendly. Ideal modern voice for inbound reception & call centers.',
    languageCode: 'en-US',
    curated: true,
    recommended: true,
  },
  {
    id: 'en-us-hali',
    displayName: 'Hali',
    useCase: 'Call Center',
    gender: 'female',
    pitch: 'high',
    description: 'Calm and comforting. Great for clinics, healthcare, and empathetic support.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-daro',
    displayName: 'Daro',
    useCase: 'Call Center',
    gender: 'male',
    pitch: 'low',
    description: 'Confident and clear. Strong male voice for HVAC, trades, and service dispatch.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-cleo',
    displayName: 'Cleo',
    useCase: 'Concierge',
    gender: 'female',
    pitch: 'high',
    description: 'Warm and engaging. Ideal for salons, hospitality, and luxury reception.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-arlo',
    displayName: 'Arlo',
    useCase: 'Concierge',
    gender: 'male',
    pitch: 'low',
    description: 'Confident and clear. Polished male concierge tone.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-finn',
    displayName: 'Finn',
    useCase: 'Concierge',
    gender: 'male',
    pitch: 'low',
    description: 'Warm and approachable. Friendly front-desk hospitality voice.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-enya',
    displayName: 'Enya',
    useCase: 'Tech Support',
    gender: 'female',
    pitch: 'medium',
    description: 'Direct and professional. Crisp voice for IT, SaaS, and repair bookings.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-jett',
    displayName: 'Jett',
    useCase: 'Tech Support',
    gender: 'male',
    pitch: 'low',
    description: 'Warm and empathetic. Calm male support advisor.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-knox',
    displayName: 'Knox',
    useCase: 'Tech Support',
    gender: 'male',
    pitch: 'low',
    description: 'Warm and conversational. Helpful troubleshooting tone.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-elio',
    displayName: 'Elio',
    useCase: 'Professional',
    gender: 'male',
    pitch: 'medium',
    description: 'Calm and comforting. Trustworthy voice for legal, finance, and consulting.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-cruz',
    displayName: 'Cruz',
    useCase: 'Professional',
    gender: 'male',
    pitch: 'low',
    description: 'Poised and professional. Executive advisory presence.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-tova',
    displayName: 'Tova',
    useCase: 'Professional',
    gender: 'female',
    pitch: 'low',
    description: 'Resonant and soothing. Mature, composed female advisor.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-gero',
    displayName: 'Gero',
    useCase: 'Digital Assistant',
    gender: 'male',
    pitch: 'low',
    description: 'Clear and friendly. Natural everyday assistant voice.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-neno',
    displayName: 'Neno',
    useCase: 'Digital Assistant',
    gender: 'male',
    pitch: 'low',
    description: 'Deep and velvety. Rich conversational voice.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'en-us-olin',
    displayName: 'Olin',
    useCase: 'Digital Assistant',
    gender: 'male',
    pitch: 'low',
    description: 'Light and precise. Crisp scheduling and intake voice.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'Kore',
    displayName: 'Kore',
    useCase: 'Bilingual Classic',
    gender: 'female',
    pitch: 'medium',
    description: 'Polished and articulate classic Gemini voice.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'Puck',
    displayName: 'Puck',
    useCase: 'Bilingual Classic',
    gender: 'male',
    pitch: 'low',
    description: 'Upbeat and friendly classic male Gemini voice.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'Leda',
    displayName: 'Leda',
    useCase: 'Bilingual Classic',
    gender: 'female',
    pitch: 'high',
    description: 'Bright and warm classic female Gemini voice.',
    languageCode: 'en-US',
    curated: true,
  },
  {
    id: 'Zephyr',
    displayName: 'Zephyr',
    useCase: 'Bilingual Classic',
    gender: 'female',
    pitch: 'high',
    description: 'Energetic and smooth classic female Gemini voice.',
    languageCode: 'en-US',
    curated: true,
  },
];

type GooglePrebuiltVoice = {
  id?: string;
  display_name?: string;
  language_code?: string;
  persona?: string;
  context?: string;
  gender?: string;
  pitch?: string;
  description?: string;
};

let cachedLibrary: VoiceCatalogItem[] | null = null;
let cachedAt = 0;
const CACHE_TTL_MS = 60 * 60 * 1000;

function normalizeGender(raw?: string): VoiceGender {
  const g = (raw ?? '').toLowerCase();
  if (g === 'female' || g === 'feminine') return 'female';
  if (g === 'male' || g === 'masculine') return 'male';
  return 'neutral';
}

function normalizePitch(raw?: string): VoicePitch {
  const p = (raw ?? '').toLowerCase();
  if (p.includes('low') || p.includes('deep')) return 'low';
  if (p.includes('high')) return 'high';
  return 'medium';
}

function mapUseCase(persona?: string, context?: string): string {
  const combined = `${persona ?? ''} ${context ?? ''}`.toLowerCase();
  if (combined.includes('call center') || combined.includes('customer support')) return 'Call Center';
  if (combined.includes('concierge')) return 'Concierge';
  if (combined.includes('tech support') || combined.includes('tech advisor')) return 'Tech Support';
  if (combined.includes('advisor') || combined.includes('enterprise') || combined.includes('lawyer')) {
    return 'Professional';
  }
  if (combined.includes('assistant') || combined.includes('companion')) return 'Digital Assistant';
  if (combined.includes('podcast') || combined.includes('story') || combined.includes('narrator')) {
    return 'Media & Podcast';
  }
  return 'General';
}

async function fetchLiveGoogleVoices(apiKey: string): Promise<VoiceCatalogItem[]> {
  const all: VoiceCatalogItem[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 3; page += 1) {
    const url = new URL('https://generativelanguage.googleapis.com/v1beta/voices');
    url.searchParams.set('type', 'prebuilt');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('key', apiKey);
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      throw new Error(`Google voices API returned HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      voices?: GooglePrebuiltVoice[];
      next_page_token?: string;
    };
    for (const v of payload.voices ?? []) {
      if (!v.id || !v.display_name) continue;
      all.push({
        id: v.id,
        displayName: v.display_name,
        useCase: mapUseCase(v.persona, v.context),
        gender: normalizeGender(v.gender),
        pitch: normalizePitch(v.pitch),
        description: v.description || `${v.persona ?? 'Preset voice'} (${v.language_code ?? 'en-US'})`,
        languageCode: v.language_code || 'en-US',
        curated: false,
      });
    }
    pageToken = payload.next_page_token;
    if (!pageToken) break;
  }

  return all;
}

export async function getAllGemini4Voices(): Promise<{
  voices: VoiceCatalogItem[];
  source: 'google_live' | 'curated_fallback';
}> {
  if (cachedLibrary && Date.now() - cachedAt < CACHE_TTL_MS) {
    return { voices: cachedLibrary, source: cachedLibrary.length > CURATED_GEMINI_4_VOICES.length ? 'google_live' : 'curated_fallback' };
  }

  const apiKey = process.env.GOOGLE_API_KEY?.trim();
  if (!apiKey) {
    return { voices: CURATED_GEMINI_4_VOICES, source: 'curated_fallback' };
  }

  try {
    const liveVoices = await fetchLiveGoogleVoices(apiKey);
    const curatedIds = new Set(CURATED_GEMINI_4_VOICES.map((v) => v.id.toLowerCase()));
    const merged = [
      ...CURATED_GEMINI_4_VOICES,
      ...liveVoices.filter((v) => !curatedIds.has(v.id.toLowerCase())),
    ];
    cachedLibrary = merged;
    cachedAt = Date.now();
    return { voices: merged, source: 'google_live' };
  } catch (error) {
    logger.warn('voices.google_fetch_failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return { voices: CURATED_GEMINI_4_VOICES, source: 'curated_fallback' };
  }
}

export async function listGemini4Voices(filters?: {
  q?: string | undefined;
  useCase?: string | undefined;
  gender?: string | undefined;
  pitch?: string | undefined;
  curatedOnly?: boolean | undefined;
  limit?: number | undefined;
}): Promise<{
  voices: VoiceCatalogItem[];
  totalAvailable: number;
  source: 'google_live' | 'curated_fallback';
}> {
  const { voices: all, source } = await getAllGemini4Voices();
  const q = filters?.q?.trim().toLowerCase() ?? '';
  const useCase = filters?.useCase?.trim().toLowerCase() ?? '';
  const gender = filters?.gender?.trim().toLowerCase() ?? '';
  const pitch = filters?.pitch?.trim().toLowerCase() ?? '';

  const filtered = all.filter((v) => {
    if (filters?.curatedOnly && !v.curated) return false;
    if (useCase && useCase !== 'all' && v.useCase.toLowerCase() !== useCase) return false;
    if (gender && gender !== 'all' && v.gender !== gender) return false;
    if (pitch && pitch !== 'all' && v.pitch !== pitch) return false;
    if (q) {
      const hay = `${v.displayName} ${v.id} ${v.useCase} ${v.description} ${v.languageCode}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const limit = Math.min(Math.max(filters?.limit ?? 120, 1), 300);
  return {
    voices: filtered.slice(0, limit),
    totalAvailable: all.length,
    source,
  };
}
