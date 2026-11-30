const EMAIL_REGEX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

const SPOKEN_TOKEN_MAP: Record<string, string> = {
  at: '@',
  dot: '.',
  period: '.',
  point: '.',
  underscore: '_',
  dash: '-',
  hyphen: '-',
  minus: '-',
  plus: '+',
  zero: '0',
  oh: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

function mapSpokenPart(raw: string, allowDomainWords: boolean): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';

  // Handle hyphen-delimited letter-by-letter spelling (e.g. "j-o-h-n-d-o-e" or "j - o - h - n")
  const hyphenParts = trimmed.split(/\s*-\s*/).filter(Boolean);
  const isLetterByLetterHyphenated =
    hyphenParts.length >= 3 &&
    hyphenParts.every((part) => part.length === 1 || part in SPOKEN_TOKEN_MAP);

  const tokens = isLetterByLetterHyphenated
    ? hyphenParts
    : trimmed
        .replace(/\s*-\s*/g, ' - ')
        .split(/[\s,/]+/)
        .filter(Boolean);

  const mapped: string[] = [];
  for (const token of tokens) {
    if (token === '-' && isLetterByLetterHyphenated) {
      continue;
    }
    if (token in SPOKEN_TOKEN_MAP) {
      const replacement = SPOKEN_TOKEN_MAP[token]!;
      // In domain segments, don't replace standalone "oh" unless clearly digit context
      if (allowDomainWords && token === 'oh') {
        mapped.push(token);
      } else {
        mapped.push(replacement);
      }
      continue;
    }
    mapped.push(token);
  }

  return mapped.join('').replace(/\s+/g, '');
}

/**
 * Deterministically reconstructs an email address from letter-by-letter spoken/spelled input.
 * Supports full spelled emails ("j o h n dot d o e at gmail dot com", "j-o-h-n@gmail.com")
 * as well as local-part-only spelling combined with the domain from fallbackEmail.
 * Uses zero hardcoded names or domain-specific overrides.
 */
export function parseSpelledEmail(
  spelledEmailLetters?: string,
  fallbackEmail?: string,
): string | null {
  if (!spelledEmailLetters) return null;
  const cleaned = spelledEmailLetters.trim().toLowerCase();
  if (!cleaned) return null;

  let localRaw = '';
  let domainRaw = '';

  if (cleaned.includes('@')) {
    const atIndex = cleaned.indexOf('@');
    localRaw = cleaned.slice(0, atIndex);
    domainRaw = cleaned.slice(atIndex + 1);
  } else if (/\bat\b/.test(cleaned)) {
    const parts = cleaned.split(/\bat\b/);
    if (parts.length === 2) {
      localRaw = parts[0] ?? '';
      domainRaw = parts[1] ?? '';
    } else {
      localRaw = cleaned;
    }
  } else {
    localRaw = cleaned;
  }

  const parsedLocal = mapSpokenPart(localRaw, false).replace(/[^a-z0-9._%+-]/g, '');
  if (!parsedLocal) return null;

  let parsedDomain = domainRaw
    ? mapSpokenPart(domainRaw, true).replace(/[^a-z0-9.-]/g, '')
    : '';

  // If the caller only spelled the username/handle, reuse the domain from fallbackEmail
  if (!parsedDomain && fallbackEmail) {
    const fallbackTrimmed = fallbackEmail.trim().toLowerCase();
    const fallbackAt = fallbackTrimmed.indexOf('@');
    if (fallbackAt > 0) {
      parsedDomain = fallbackTrimmed.slice(fallbackAt + 1).replace(/[^a-z0-9.-]/g, '');
    }
  }

  if (!parsedDomain) return null;

  const candidate = `${parsedLocal}@${parsedDomain}`;
  return EMAIL_REGEX.test(candidate) ? candidate : null;
}

export function spellEmailForVoice(email?: string): string | null {
  if (!email) return null;
  const cleaned = email.trim().toLowerCase();
  const atIndex = cleaned.indexOf('@');
  if (atIndex <= 0) return cleaned || null;

  const local = cleaned.slice(0, atIndex);
  const domain = cleaned.slice(atIndex + 1);
  if (!local || !domain) return cleaned;

  const spelledLocal = local
    .split('')
    .map((ch) =>
      ch === '.' ? 'dot' : ch === '_' ? 'underscore' : ch === '-' ? 'dash' : ch.toUpperCase(),
    )
    .join(' - ');

  return `${spelledLocal} at ${domain.replace(/\./g, ' dot ')}`;
}

export interface ResolvedEmailResult {
  email: string | undefined;
  source: 'spelled' | 'raw' | 'none';
  spelledMismatch: boolean;
  spelledForVoice: string | null;
}

/**
 * Deterministic email spell gate: when letter-by-letter spelling parses into a valid email,
 * it takes precedence over the raw customerEmail string so LLM autocorrection cannot alter
 * the caller's exact spelled characters.
 */
export function resolveVerifiedEmail(
  customerEmail?: string,
  spelledEmailLetters?: string,
): ResolvedEmailResult {
  const rawNormalized = customerEmail?.trim().toLowerCase() || undefined;
  const parsedFromSpelled = parseSpelledEmail(spelledEmailLetters, rawNormalized);

  if (parsedFromSpelled) {
    return {
      email: parsedFromSpelled,
      source: 'spelled',
      spelledMismatch: Boolean(rawNormalized && rawNormalized !== parsedFromSpelled),
      spelledForVoice: spellEmailForVoice(parsedFromSpelled),
    };
  }

  if (rawNormalized) {
    return {
      email: rawNormalized,
      source: 'raw',
      spelledMismatch: false,
      spelledForVoice: spellEmailForVoice(rawNormalized),
    };
  }

  return {
    email: undefined,
    source: 'none',
    spelledMismatch: false,
    spelledForVoice: null,
  };
}
