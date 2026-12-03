import { Check, Search, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, type VoiceCatalogItem } from '../services/api';

export const FALLBACK_CURATED_VOICES: VoiceCatalogItem[] = [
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

const USE_CASES = [
  'all',
  'Call Center',
  'Bilingual Classic',
  'Concierge',
  'Tech Support',
  'Professional',
  'Digital Assistant',
  'Media & Podcast',
  'General',
];

type VoicePickerProps = {
  token: string;
  value: string;
  disabled?: boolean;
  onChange: (voiceId: string) => void;
};

export function VoicePicker({ token, value, disabled, onChange }: VoicePickerProps) {
  const [voices, setVoices] = useState<VoiceCatalogItem[]>(FALLBACK_CURATED_VOICES);
  const [totalAvailable, setTotalAvailable] = useState<number>(FALLBACK_CURATED_VOICES.length);
  const [search, setSearch] = useState('');
  const [useCase, setUseCase] = useState('all');
  const [gender, setGender] = useState('all');
  const [pitch, setPitch] = useState('all');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.getVoices(token, {
          q: search.trim() || undefined,
          useCase,
          gender,
          pitch,
          limit: 120,
        });
        if (!active) return;
        setVoices(res.voices);
        setTotalAvailable(res.totalAvailable);
      } catch {
        // Keep curated fallback silently if API not updated yet
        if (!active) return;
        const q = search.trim().toLowerCase();
        setVoices(
          FALLBACK_CURATED_VOICES.filter((v) => {
            if (useCase !== 'all' && v.useCase !== useCase) return false;
            if (gender !== 'all' && v.gender !== gender) return false;
            if (pitch !== 'all' && v.pitch !== pitch) return false;
            if (
              q &&
              !`${v.displayName} ${v.id} ${v.useCase} ${v.description}`.toLowerCase().includes(q)
            ) {
              return false;
            }
            return true;
          }),
        );
      } finally {
        if (active) setLoading(false);
      }
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [token, search, useCase, gender, pitch]);

  const selectedMeta = useMemo(() => {
    const lower = value.trim().toLowerCase();
    return (
      voices.find((v) => v.id.toLowerCase() === lower || v.displayName.toLowerCase() === lower) ??
      FALLBACK_CURATED_VOICES.find(
        (v) => v.id.toLowerCase() === lower || v.displayName.toLowerCase() === lower,
      )
    );
  }, [voices, value]);

  return (
    <div style={{ marginTop: 14 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 10,
        }}
      >
        <label className="field-label" style={{ margin: 0 }}>
          Voice Library (Gemini 4 Live · {totalAvailable.toLocaleString()} Voices)
        </label>
        <span className="badge badge-info" style={{ fontSize: 12 }}>
          Selected: {selectedMeta ? `${selectedMeta.displayName} (${selectedMeta.useCase})` : value}
        </span>
      </div>

      {/* Search + 3 Clean Filters (Use Case, Gender, Pitch) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(180px, 1.6fr) repeat(3, minmax(115px, 1fr))',
          gap: 8,
          marginBottom: 10,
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
              pointerEvents: 'none',
            }}
          />
          <input
            type="text"
            className="input"
            style={{ paddingLeft: 30, margin: 0 }}
            placeholder="Search voices (Fola, Aoede, Cleo...)"
            value={search}
            disabled={disabled}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          className="select"
          style={{ margin: 0 }}
          value={useCase}
          disabled={disabled}
          onChange={(e) => setUseCase(e.target.value)}
          aria-label="Filter by Use Case"
        >
          {USE_CASES.map((uc) => (
            <option key={uc} value={uc}>
              {uc === 'all' ? 'All Use Cases' : uc}
            </option>
          ))}
        </select>

        <select
          className="select"
          style={{ margin: 0 }}
          value={gender}
          disabled={disabled}
          onChange={(e) => setGender(e.target.value)}
          aria-label="Filter by Gender"
        >
          <option value="all">All Genders</option>
          <option value="female">Feminine</option>
          <option value="male">Masculine</option>
          <option value="neutral">Neutral</option>
        </select>

        <select
          className="select"
          style={{ margin: 0 }}
          value={pitch}
          disabled={disabled}
          onChange={(e) => setPitch(e.target.value)}
          aria-label="Filter by Pitch"
        >
          <option value="all">All Pitches</option>
          <option value="low">Low Pitch</option>
          <option value="medium">Medium Pitch</option>
          <option value="high">High Pitch</option>
        </select>
      </div>

      {/* Scrollable Voice List */}
      <div
        style={{
          maxHeight: 260,
          overflowY: 'auto',
          border: '1px solid rgba(148, 163, 184, 0.25)',
          borderRadius: 10,
          padding: 6,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
          gap: 6,
          background: 'rgba(15, 23, 42, 0.02)',
        }}
      >
        {loading && voices.length === 0 ? (
          <div className="muted" style={{ padding: 12, fontSize: 13 }}>
            Loading Gemini 4 Live voices...
          </div>
        ) : voices.length === 0 ? (
          <div className="muted" style={{ padding: 12, fontSize: 13 }}>
            No voices match these filters. Try clearing a filter.
          </div>
        ) : (
          voices.map((v) => {
            const isSelected =
              v.id.toLowerCase() === value.trim().toLowerCase() ||
              v.displayName.toLowerCase() === value.trim().toLowerCase();
            return (
              <button
                key={v.id}
                type="button"
                disabled={disabled}
                onClick={() => onChange(v.id)}
                style={{
                  textAlign: 'left',
                  padding: '9px 11px',
                  borderRadius: 8,
                  border: isSelected
                    ? '1.5px solid #2563eb'
                    : '1px solid rgba(148, 163, 184, 0.22)',
                  background: isSelected ? 'rgba(37, 99, 235, 0.08)' : 'transparent',
                  cursor: disabled ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  color: 'inherit',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <span style={{ fontWeight: 600, fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {isSelected && <Check size={14} style={{ color: '#2563eb' }} />}
                    {v.displayName}
                    {v.recommended && (
                      <Sparkles size={12} style={{ color: '#2563eb' }} />
                    )}
                  </span>
                  <span
                    style={{
                      fontSize: 11,
                      opacity: 0.78,
                      padding: '1px 6px',
                      borderRadius: 999,
                      border: '1px solid rgba(148, 163, 184, 0.3)',
                    }}
                  >
                    {v.useCase}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, opacity: 0.72, textTransform: 'capitalize' }}>
                  {v.gender} · {v.pitch} pitch · {v.languageCode}
                </div>
                <div
                  style={{
                    fontSize: 11.5,
                    opacity: 0.82,
                    lineHeight: 1.35,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {v.description}
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
        Tip: <strong>Aoede</strong> is proven for English + Pakistani Urdu bilingual calls;{' '}
        <strong>Fola</strong> is ideal for English Call Center reception. Custom brand voice
        cloning is available on Enterprise plans.
      </div>
    </div>
  );
}
