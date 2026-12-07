const EMAIL_REGEX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

const EMAIL_TOKEN_MAP: Record<string, string> = {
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

const DIGIT_WORD_MAP: Record<string, string> = {
  // English spoken digits
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  // Urdu spoken digits (Roman Urdu transliterations)
  sifar: '0',
  sifr: '0',
  aik: '1',
  ek: '1',
  do: '2',
  teen: '3',
  chaar: '4',
  char: '4',
  paanch: '5',
  panch: '5',
  chhay: '6',
  cheh: '6',
  che: '6',
  saat: '7',
  sat: '7',
  aath: '8',
  ath: '8',
  nau: '9',
};

const TEXT_WORD_BREAK_TOKENS = new Set(['space', 'blank', 'newword']);

export function levenshteinDistance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  if (s === t) return 0;
  if (s.length === 0) return t.length;
  if (t.length === 0) return s.length;

  const prev = new Array<number>(t.length + 1);
  const curr = new Array<number>(t.length + 1);
  for (let j = 0; j <= t.length; j += 1) prev[j] = j;

  for (let i = 1; i <= s.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= t.length; j += 1) prev[j] = curr[j]!;
  }
  return prev[t.length]!;
}

function titleCaseWord(word: string): string {
  if (!word) return word;
  // Preserve apostrophe/hyphen sub-parts (e.g. o'connor -> O'Connor, al-mansoor -> Al-Mansoor)
  return word.replace(/(^|[-'])([a-z])/gi, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

function parseSpelledTextChunk(chunk: string): string {
  const trimmed = chunk.trim();
  if (!trimmed) return '';

  // Case 1: Hyphen-separated single letters (e.g. "D-A-N-I-Y-A-L", "D - A - N - I - Y - A - L",
  // or occasional speech-merged 2-letter pairs like "M - U - H - A - M - M - A - Da - B - D - U - Lr")
  const hyphenParts = trimmed.split(/\s*-\s*/).filter(Boolean);
  const singleCharCount = hyphenParts.filter((p) => /^[a-z0-9']$/i.test(p)).length;
  if (
    hyphenParts.length >= 2 &&
    hyphenParts.every((p) => /^[a-z0-9']{1,2}$/i.test(p)) &&
    (singleCharCount === hyphenParts.length ||
      (hyphenParts.length >= 3 && singleCharCount >= Math.ceil(hyphenParts.length * 0.6)))
  ) {
    return titleCaseWord(hyphenParts.join('').toLowerCase());
  }

  // Case 2: Space-separated tokens (may mix normal words, hyphenated spelled words, or single letters)
  const rawTokens = trimmed.split(/\s+/).filter(Boolean);
  const words: string[] = [];
  let letterBuffer: string[] = [];

  const flushLetters = () => {
    if (letterBuffer.length > 0) {
      words.push(titleCaseWord(letterBuffer.join('').toLowerCase()));
      letterBuffer = [];
    }
  };

  for (const token of rawTokens) {
    const lower = token.toLowerCase();
    if (TEXT_WORD_BREAK_TOKENS.has(lower)) {
      flushLetters();
      continue;
    }
    if (lower === 'dash' || lower === 'hyphen') {
      letterBuffer.push('-');
      continue;
    }
    if (lower === 'apostrophe') {
      letterBuffer.push("'");
      continue;
    }

    // Individual hyphenated spelled word inside a phrase (e.g. "Muhammad D-A-N-I-Y-A-L")
    const subHyphen = token.split('-').filter(Boolean);
    if (subHyphen.length >= 2 && subHyphen.every((p) => /^[a-z0-9']$/i.test(p))) {
      flushLetters();
      words.push(titleCaseWord(subHyphen.join('').toLowerCase()));
      continue;
    }

    if (/^[a-z0-9']$/i.test(token)) {
      letterBuffer.push(token);
      continue;
    }

    flushLetters();
    words.push(token);
  }
  flushLetters();

  return words.join(' ').trim();
}

function alignJoinedSpelledWords(joined: string, fallbackWords: string[]): string | null {
  const n = joined.length;
  const k = fallbackWords.length;
  if (k < 2 || n < k) return null;

  const totalFallbackLen = fallbackWords.reduce((sum, w) => sum + w.length, 0);
  // Only align as a full multi-word name when joined length is reasonably close to total fallback length
  const maxLenDiff = Math.max(4, Math.ceil(totalFallbackLen * 0.35));
  if (Math.abs(n - totalFallbackLen) > maxLenDiff) return null;

  // dp[w][i] = min total Levenshtein distance to split joined[0..i) into w words
  const INF = 1e9;
  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(INF));
  const splitAt: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(-1));
  dp[0]![0] = 0;

  for (let w = 1; w <= k; w += 1) {
    const targetWord = fallbackWords[w - 1]!.toLowerCase();
    for (let end = w; end <= n - (k - w); end += 1) {
      for (let start = w - 1; start < end; start += 1) {
        const prevCost = dp[w - 1]![start]!;
        if (prevCost >= INF) continue;
        const slice = joined.slice(start, end);
        const cost = prevCost + levenshteinDistance(slice, targetWord);
        if (cost < dp[w]![end]!) {
          dp[w]![end] = cost;
          splitAt[w]![end] = start;
        }
      }
    }
  }

  const bestCost = dp[k]![n]!;
  const maxAllowedTotalCost = Math.max(3, Math.floor(totalFallbackLen * 0.45));
  if (bestCost > maxAllowedTotalCost) return null;

  const slices: string[] = [];
  let pos = n;
  for (let w = k; w >= 1; w -= 1) {
    const start = splitAt[w]![pos]!;
    if (start < 0) return null;
    slices.push(titleCaseWord(joined.slice(start, pos).toLowerCase()));
    pos = start;
  }
  slices.reverse();
  return slices.join(' ');
}

/**
 * Deterministically reconstructs any spelled name or text phrase from letter-by-letter input.
 * Supports "M-U-H-A-M-M-A-D, D-A-N-I-Y-A-L", "m u h a m m a d space d a n i y a l",
 * joined full-name spelling aligned to fallbackText word boundaries (no commas in output, only spaces),
 * and partial single-word spelling ("D-A-N-I-Y-A-L" merged into "Muhammad Danial").
 */
export function parseSpelledText(spelled?: string, fallbackText?: string): string | null {
  if (!spelled) return null;
  const cleaned = spelled.trim();
  if (!cleaned) return null;

  // Split explicit multi-word boundaries: commas, slashes, semicolons, or 2+ spaces
  const chunks = cleaned
    .split(/\s*[,;/]\s*|\s{2,}/)
    .map((c) => parseSpelledTextChunk(c))
    .filter(Boolean);

  if (chunks.length === 0) return null;
  const reconstructed = chunks.join(' ').trim();
  if (!reconstructed) return null;

  if (fallbackText) {
    const fallbackWords = fallbackText.trim().split(/\s+/).filter(Boolean);
    const spelledWords = reconstructed.split(/\s+/).filter(Boolean);
    if (spelledWords.length === 1 && fallbackWords.length >= 2) {
      const target = spelledWords[0]!;

      // First try full multi-word alignment (e.g. "muhammaddaniyalzafarmalik" -> "Muhammad Daniyal Zafar Malik")
      const alignedFull = alignJoinedSpelledWords(target.toLowerCase(), fallbackWords);
      if (alignedFull) {
        return alignedFull;
      }

      // Otherwise treat as single-word partial spelling and replace only the closest matching word
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < fallbackWords.length; i += 1) {
        const dist = levenshteinDistance(fallbackWords[i]!, target);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      const maxAllowedDist = Math.max(2, Math.floor(target.length * 0.4));
      if (bestIdx >= 0 && bestDist <= maxAllowedDist) {
        const merged = [...fallbackWords];
        merged[bestIdx] = target;
        return merged.join(' ');
      }
    }
  }

  return reconstructed;
}

/**
 * Deterministically reconstructs a phone number from spoken digits / spelled digits.
 * Supports "plus nine two three two eight...", "double three", "triple zero", "0 3 2 8 - 3 1 2 1 7 0 2".
 */
export function parseSpelledPhone(spelledDigits?: string): string | null {
  if (!spelledDigits) return null;
  const cleaned = spelledDigits.trim().toLowerCase();
  if (!cleaned) return null;

  const tokens = cleaned
    .replace(/\+/g, ' plus ')
    .split(/[\s,\-./()]+/)
    .filter(Boolean);

  let prefix = '';
  const digits: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token === 'plus' && digits.length === 0) {
      prefix = '+';
      continue;
    }
    if ((token === 'double' || token === 'triple') && i + 1 < tokens.length) {
      const next = tokens[i + 1]!;
      const mapped = DIGIT_WORD_MAP[next] ?? (/^\d$/.test(next) ? next : null);
      if (mapped) {
        digits.push(mapped.repeat(token === 'double' ? 2 : 3));
        i += 1;
        continue;
      }
    }
    if (token in DIGIT_WORD_MAP) {
      digits.push(DIGIT_WORD_MAP[token]!);
      continue;
    }
    if (/^\d+$/.test(token)) {
      digits.push(token);
    }
  }

  const joined = digits.join('');
  if (joined.length < 7) return null;
  return `${prefix}${joined}`;
}

function mapSpokenEmailPart(raw: string, allowDomainWords: boolean): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';

  const hyphenParts = trimmed.split(/\s*-\s*/).filter(Boolean);
  const isLetterByLetterHyphenated =
    hyphenParts.length >= 3 &&
    hyphenParts.every((part) => part.length === 1 || part in EMAIL_TOKEN_MAP);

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
    if (token in EMAIL_TOKEN_MAP) {
      const replacement = EMAIL_TOKEN_MAP[token]!;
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
 * Supports full spelled emails as well as local-part-only spelling combined with fallbackEmail's domain.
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

  const parsedLocal = mapSpokenEmailPart(localRaw, false).replace(/[^a-z0-9._%+-]/g, '');
  if (!parsedLocal) return null;

  let parsedDomain = domainRaw
    ? mapSpokenEmailPart(domainRaw, true).replace(/[^a-z0-9.-]/g, '')
    : '';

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

export function spellWordsForVoice(text?: string): string | null {
  if (!text) return null;
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return words.map((w) => w.split('').map((ch) => ch.toUpperCase()).join(' - ')).join('   ');
}

export function spellPhoneForVoice(phone?: string): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[^\d+]/g, '');
  if (!cleaned) return null;
  const hasPlus = cleaned.startsWith('+');
  const digits = hasPlus ? cleaned.slice(1) : cleaned;
  if (!digits) return null;
  const spelledDigits = digits.split('').join(' - ');
  return hasPlus ? `plus ${spelledDigits}` : spelledDigits;
}

export interface ResolvedEmailResult {
  email: string | undefined;
  source: 'spelled' | 'raw' | 'none';
  spelledMismatch: boolean;
  spelledForVoice: string | null;
}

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

export interface CallerDetailsGatewayInput {
  customerName?: string | undefined;
  spelledNameLetters?: string | undefined;
  phone?: string | undefined;
  spelledPhoneDigits?: string | undefined;
  customerEmail?: string | undefined;
  spelledEmailLetters?: string | undefined;
  address?: string | undefined;
  spelledAddressLetters?: string | undefined;
}

export interface SpellingCorrectionRecord {
  field: 'customerName' | 'phone' | 'customerEmail' | 'address';
  raw: string | null;
  verified: string;
}

export interface VerifiedCallerDetails {
  customerName: string | undefined;
  phone: string | undefined;
  customerEmail: string | undefined;
  address: string | undefined;
}

export interface CallerDetailsGatewayResult {
  verified: VerifiedCallerDetails;
  readback: {
    spelledNameForReadback: string | null;
    spelledPhoneForReadback: string | null;
    spelledEmailForReadback: string | null;
  };
  corrections: SpellingCorrectionRecord[];
}

function looksHyphenSpelled(value?: string): boolean {
  if (!value) return false;
  const parts = value.trim().split(/\s*-\s*/).filter(Boolean);
  if (parts.length < 3) return false;
  const singleCount = parts.filter((p) => /^[a-z0-9']$/i.test(p)).length;
  return parts.every((p) => /^[a-z0-9']{1,2}$/i.test(p)) && singleCount >= Math.ceil(parts.length * 0.6);
}

/**
 * Single Unified Spelling Verification Gateway for all caller details (name, phone, email, address).
 * Deterministically reconstructs any field the caller spelled out so the exact confirmed spelling
 * is both read back to the caller AND written to PostgreSQL, Google Calendar, Email, and WhatsApp.
 */
export function verifyCallerDetailsGateway(
  input: CallerDetailsGatewayInput,
): CallerDetailsGatewayResult {
  const corrections: SpellingCorrectionRecord[] = [];

  // 1) Name
  const rawNameInput = input.customerName?.trim() || undefined;
  const rawName =
    rawNameInput && looksHyphenSpelled(rawNameInput)
      ? (parseSpelledText(rawNameInput) ?? rawNameInput)
      : rawNameInput;
  const parsedName = parseSpelledText(input.spelledNameLetters, rawName);
  const verifiedName = parsedName ?? rawName;
  if (verifiedName && rawNameInput && rawNameInput.toLowerCase() !== verifiedName.toLowerCase()) {
    corrections.push({ field: 'customerName', raw: rawNameInput, verified: verifiedName });
  }

  // 2) Phone
  const rawPhone = input.phone?.trim() || undefined;
  const parsedPhone = parseSpelledPhone(input.spelledPhoneDigits);
  const verifiedPhone = parsedPhone ?? rawPhone;
  if (parsedPhone && rawPhone) {
    const rawDigits = rawPhone.replace(/[^\d+]/g, '');
    if (rawDigits !== parsedPhone) {
      corrections.push({ field: 'phone', raw: rawPhone, verified: parsedPhone });
    }
  }

  // 3) Email
  const resolvedEmail = resolveVerifiedEmail(input.customerEmail, input.spelledEmailLetters);
  if (resolvedEmail.spelledMismatch && resolvedEmail.email) {
    corrections.push({
      field: 'customerEmail',
      raw: input.customerEmail?.trim().toLowerCase() ?? null,
      verified: resolvedEmail.email,
    });
  }

  // 4) Address
  const rawAddress = input.address?.trim() || undefined;
  const parsedAddress = parseSpelledText(input.spelledAddressLetters, rawAddress);
  const verifiedAddress = parsedAddress ?? rawAddress;
  if (parsedAddress && rawAddress && rawAddress.toLowerCase() !== parsedAddress.toLowerCase()) {
    corrections.push({ field: 'address', raw: rawAddress, verified: parsedAddress });
  }

  return {
    verified: {
      customerName: verifiedName,
      phone: verifiedPhone,
      customerEmail: resolvedEmail.email,
      address: verifiedAddress,
    },
    readback: {
      spelledNameForReadback: spellWordsForVoice(verifiedName),
      spelledPhoneForReadback: spellPhoneForVoice(verifiedPhone),
      spelledEmailForReadback: resolvedEmail.spelledForVoice,
    },
    corrections,
  };
}

/**
 * Checks whether an incoming LLM value is just minor autocorrect drift (edit distance <= 2)
 * from a draft value that was ALREADY read back and confirmed by the caller.
 */
export function isMinorSpellingDrift(confirmedValue?: string, incomingValue?: string): boolean {
  if (!confirmedValue || !incomingValue) return false;
  const a = confirmedValue.trim().toLowerCase();
  const b = incomingValue.trim().toLowerCase();
  if (a === b) return true;

  // For emails, compare local parts only if domains match
  if (a.includes('@') && b.includes('@')) {
    const [aLocal, aDomain] = a.split('@');
    const [bLocal, bDomain] = b.split('@');
    if (aDomain !== bDomain || !aLocal || !bLocal) return false;
    return levenshteinDistance(aLocal, bLocal) <= 2;
  }

  // Normalize commas/punctuation/extra spaces so formatted addresses match spelled drafts
  const normA = a.replace(/[,.;:/-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const normB = b.replace(/[,.;:/-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (normA === normB) return true;

  return levenshteinDistance(normA, normB) <= 2;
}
