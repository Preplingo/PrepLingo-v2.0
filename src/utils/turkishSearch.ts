import { WordEntry } from '../types';

/**
 * Fast LRU-style cache for string normalization to avoid re-running regexes on 1000+ words.
 */
const normCache = new Map<string, string>();
const MAX_CACHE_SIZE = 4000;

const TURKISH_SPECIFIC_CHAR_REGEX = /[çğıİöşüÇĞÖŞÜ]/;
const STRICT_TURKISH_CHAR_REGEX = /[çğıöşüÇĞÖŞÜ]/;

/**
 * English-safe lowercase conversion that handles Turkish capital 'İ' (\u0130),
 * decomposed 'I\u0307', and ASCII 'I' cleanly into 'i' without combining dot corruption.
 */
export function toEnglishLower(text: string): string {
  if (!text) return '';
  return text
    .replace(/\u0130/g, 'i')
    .replace(/I/g, 'i')
    .toLocaleLowerCase('en-US')
    .replace(/\u0307/g, '');
}

/**
 * Turkish-locale lowercase conversion that cleanly handles İ -> i and I -> ı
 * without combining dot (\u0307) corruption.
 */
export function toTurkishLower(text: string): string {
  if (!text) return '';
  return text.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
}

/**
 * Returns true if the input contains any Turkish-specific character (ç, ğ, ı, İ, ö, ş, ü).
 */
export function hasTurkishSpecificChars(text: string): boolean {
  if (!text) return false;
  return TURKISH_SPECIFIC_CHAR_REGEX.test(text);
}

/**
 * Returns true if the input contains a strictly Turkish character excluding capital 'İ'
 * (ç, ğ, ı, ö, ş, ü, Ç, Ğ, Ö, Ş, Ü) so mobile auto-capitalized 'İ' does not block EN->TR search.
 */
export function hasStrictTurkishChar(text: string): boolean {
  if (!text) return false;
  return STRICT_TURKISH_CHAR_REGEX.test(text);
}

/**
 * Utility to normalize Turkish and English strings for diacritic-tolerant prefix search.
 * Converts characters like ç, ğ, ı, ö, ş, ü to basic latin counterparts
 * and properly lowercases Turkish 'İ' and 'I'.
 */
export function normalizeForSearch(text: string): string {
  if (!text) return '';
  const cached = normCache.get(text);
  if (cached !== undefined) return cached;

  const normalized = toTurkishLower(text)
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[àáâãäå]/g, 'a')
    .replace(/[èéêë]/g, 'e')
    .replace(/[ìíîï]/g, 'i')
    .replace(/[òóôõ]/g, 'o')
    .replace(/[ùúû]/g, 'u')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (normCache.size > MAX_CACHE_SIZE) {
    normCache.clear();
  }
  normCache.set(text, normalized);
  return normalized;
}

/**
 * Splits a string into Turkish-lowercase word tokens for word-boundary prefix matching.
 */
export function extractTurkishTokens(text: string): string[] {
  if (!text) return [];
  return toTurkishLower(text)
    .split(/[^a-z0-9çğıöşüâîû]+/i)
    .filter(Boolean);
}

/**
 * Checks if search query matches any word start in target text (no mid-word .includes()).
 */
export function matchesQuery(target: string, query: string): boolean {
  if (!query) return true;
  if (!target) return false;

  const trimmedQuery = query.trim();
  const cleanQuery = toTurkishLower(trimmedQuery);
  const normQuery = normalizeForSearch(trimmedQuery);
  if (!cleanQuery && !normQuery) return true;

  const rawTokens = extractTurkishTokens(target);
  if (rawTokens.some((t) => t.startsWith(cleanQuery))) {
    return true;
  }

  if (hasTurkishSpecificChars(trimmedQuery)) {
    return false;
  }

  const normTokens = normalizeForSearch(target).split(' ').filter(Boolean);
  return normTokens.some((t) => t.startsWith(normQuery));
}

/**
 * High-performance precomputed index for a WordEntry focusing STRICTLY on
 * the English headword and short Turkish meaning (no example sentences or long definitions).
 */
export interface WordSearchIndex {
  id: string;
  wordLower: string;
  wordNorm: string;
  wordTokens: string[];
  variantLowers: string[];
  variantNorms: string[];
  meaningLower: string;
  meaningNorm: string;
  meaningRawTokens: string[];
  meaningNormTokens: string[];
  meaningSensesRaw: string[];
  meaningSensesLower: string[];
  meaningSensesNorm: string[];
}

const wordIndexCache = new WeakMap<WordEntry, WordSearchIndex>();

export function getWordSearchIndex(word: WordEntry): WordSearchIndex {
  let index = wordIndexCache.get(word);
  if (!index) {
    const wordLower = toEnglishLower((word.word || '').trim());
    const wordNorm = normalizeForSearch(word.word || '');
    const wordTokens = wordNorm ? wordNorm.split(' ').filter(Boolean) : [];
    const variantLowers = Array.isArray(word.variants)
      ? word.variants.map((v) => toEnglishLower(v.trim())).filter(Boolean)
      : [];
    const variantNorms = Array.isArray(word.variants)
      ? word.variants
          .map((v) => {
            const trimmed = v.trim();
            const norm = normalizeForSearch(trimmed);
            // Avoid turning single-letter abbreviations like "c." into bare "c"
            if (trimmed.endsWith('.') && norm.length < 2) return '';
            return norm;
          })
          .filter(Boolean)
      : [];

    const meaningRaw = (word.trMeaning || word.meaning || '').trim();
    const meaningLower = toTurkishLower(meaningRaw);
    const meaningNorm = normalizeForSearch(meaningRaw);
    const meaningRawTokens = extractTurkishTokens(meaningRaw);
    const meaningNormTokens = meaningNorm ? meaningNorm.split(' ').filter(Boolean) : [];

    const meaningSensesRaw = meaningRaw
      .split(/[,;]+/)
      .map((s) => s.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    const meaningSensesLower = meaningSensesRaw.map((s) => toTurkishLower(s));
    const meaningSensesNorm = meaningSensesRaw.map((s) => normalizeForSearch(s)).filter(Boolean);

    index = {
      id: word.id,
      wordLower,
      wordNorm,
      wordTokens,
      variantLowers,
      variantNorms,
      meaningLower,
      meaningNorm,
      meaningRawTokens,
      meaningNormTokens,
      meaningSensesRaw,
      meaningSensesLower,
      meaningSensesNorm,
    };
    wordIndexCache.set(word, index);
  }
  return index;
}

/**
 * Strict prefix / word-start matcher on English headword and short Turkish meaning ONLY.
 * Never performs mid-word substring (.includes()) matching and never searches inside
 * example sentences, collocations, or long academic notes.
 */
export function fastMatchWord(word: WordEntry, rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;

  const index = getWordSearchIndex(word);
  const queryEnLower = toEnglishLower(trimmed);
  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);
  const queryHasTurkish = hasTurkishSpecificChars(trimmed);
  const queryHasStrictTurkish = hasStrictTurkishChar(trimmed);

  if (!queryTrLower && !normQuery) return true;

  // Single-word query: must match the START of the English word or the START of a word in Turkish meaning
  if (!normQuery.includes(' ')) {
    if (
      !queryHasStrictTurkish &&
      (index.wordLower.startsWith(queryEnLower) ||
        index.wordNorm.startsWith(normQuery) ||
        index.variantLowers.some((vl) => vl.startsWith(queryEnLower)) ||
        index.variantNorms.some((vn) => vn.startsWith(normQuery)))
    ) {
      return true;
    }

    if (index.meaningRawTokens.some((token) => token.startsWith(queryTrLower))) {
      return true;
    }

    if (!queryHasTurkish && index.meaningNormTokens.some((token) => token.startsWith(normQuery))) {
      return true;
    }

    return false;
  }

  // Multi-word query (e.g. phrasal verb "carry out" or Turkish phrase "çeki düzen vermek")
  if (
    (!queryHasStrictTurkish &&
      (index.wordLower.startsWith(queryEnLower) ||
        index.wordNorm.startsWith(normQuery) ||
        index.variantLowers.some((vl) => vl.startsWith(queryEnLower)) ||
        index.variantNorms.some((vn) => vn.startsWith(normQuery)))) ||
    index.meaningSensesLower.some((s) => s.startsWith(queryTrLower)) ||
    (!queryHasTurkish && index.meaningSensesNorm.some((s) => s.startsWith(normQuery)))
  ) {
    return true;
  }

  const queryTokens = queryHasTurkish
    ? extractTurkishTokens(trimmed)
    : normQuery.split(' ').filter(Boolean);
  if (queryTokens.length === 0) return true;

  if (!queryHasStrictTurkish) {
    const enQueryTokens = normQuery.split(' ').filter(Boolean);
    const matchesAllEnglish =
      enQueryTokens.length > 0 &&
      enQueryTokens.every((qt) => index.wordTokens.some((wt) => wt.startsWith(qt)));
    if (matchesAllEnglish) return true;
  }

  const targetTrTokens = queryHasTurkish ? index.meaningRawTokens : index.meaningNormTokens;
  return queryTokens.every((qt) => targetTrTokens.some((mt) => mt.startsWith(qt)));
}
