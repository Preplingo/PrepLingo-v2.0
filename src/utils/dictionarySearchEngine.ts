import { WordEntry } from '../types';
import {
  toEnglishLower,
  toTurkishLower,
  hasTurkishSpecificChars,
  hasStrictTurkishChar,
  normalizeForSearch,
  extractTurkishTokens,
  getWordSearchIndex,
} from './turkishSearch';
import { offlineDictionary, PREP_CARD_WORD_SET } from '../data/offlineDictionaryLoader';

export type SearchDirection = 'en-tr' | 'tr-en';

export interface TurkishGroupedRow {
  key: string;
  displayTr: string;
  words: WordEntry[];
  matchTier: 1 | 2 | 3; // 1 = exact, 2 = direct startsWith, 3 = secondary word-start
  isExactDiacritic: boolean;
  hasAcademic: boolean;
  isPatched?: boolean;
}

/**
 * Strips leading parenthetical hints like "(bir şeyi) " for direct prefix evaluation
 * while keeping the original Turkish display text intact.
 */
function stripLeadingParenthetical(text: string): string {
  return text.replace(/^\([^)]*\)\s*/, '').trim();
}

/**
 * Fast, low-allocation check: does `meaningRaw` contain a comma/semicolon-separated
 * Turkish sense (outside parentheses) that EXACTLY matches `queryTrLower` (===)?
 * Mirrors splitTurkishSensesOutsideParens + stripLeadingParenthetical + toTurkishLower
 * without allocating intermediate arrays or running regexes on non-matching pieces.
 */
function hasExactTurkishPieceMatch(
  meaningRaw: string,
  queryTrLower: string,
  hasSpaceInQuery: boolean
): boolean {
  if (!meaningRaw || !queryTrLower) return false;
  const qLen = queryTrLower.length;
  const len = meaningRaw.length;
  let start = 0;
  let depth = 0;

  for (let i = 0; i <= len; i++) {
    const isEnd = i === len;
    if (!isEnd) {
      const ch = meaningRaw.charCodeAt(i);
      if (ch === 40) {
        // '('
        depth++;
        continue;
      }
      if (ch === 41) {
        // ')'
        if (depth > 0) depth--;
        continue;
      }
      if (depth !== 0 || (ch !== 44 && ch !== 59)) {
        // ',' = 44, ';' = 59
        continue;
      }
    }

    let s = start;
    let e = i;
    while (s < e && meaningRaw.charCodeAt(s) <= 32) s++;
    while (e > s && meaningRaw.charCodeAt(e - 1) <= 32) e--;

    if (e > s) {
      const pieceLen = e - s;
      const startsWithParen = meaningRaw.charCodeAt(s) === 40;
      if (
        pieceLen >= qLen &&
        (startsWithParen || hasSpaceInQuery || pieceLen <= qLen + 2)
      ) {
        const rawSlice = meaningRaw.slice(s, e);
        const normalizedPiece = hasSpaceInQuery
          ? rawSlice.replace(/\s+/g, ' ')
          : rawSlice;
        const pieceLower = toTurkishLower(normalizedPiece);
        if (pieceLower === queryTrLower) {
          return true;
        }
        if (startsWithParen && stripLeadingParenthetical(pieceLower) === queryTrLower) {
          return true;
        }
      }
    }

    start = i + 1;
  }

  return false;
}

const TR_PRIORITY_HOMOGRAPHS = new Set<string>(['defter']);

/**
 * Auto-detects search direction according to rules:
 * (a) Contains Turkish-specific characters (ç, ğ, ı, İ, ö, ş, ü) -> 'tr-en'
 * (b) Tier 1 (prepCardWords) exact English headword match (===, en-US lowercase) -> 'en-tr'
 * (c) Query length >= 2: Tier 1 exact Turkish meaning piece (===, outside parens) OR
 *     query in TR_PRIORITY_HOMOGRAPHS (e.g. "defter") -> 'tr-en'
 * (d) Tier 2 (offlineDictionary) exact English headword match (===, en-US lowercase) -> 'en-tr'
 * (e) Query length >= 2: Tier 2 exact Turkish meaning piece (===, outside parens) -> 'tr-en'
 * (f) Otherwise: English prefix match -> 'en-tr', else Turkish match -> 'tr-en', else 'en-tr'
 */
export function detectSearchDirection(
  rawQuery: string,
  prepCardWords: WordEntry[],
  prepCardWordSet: Set<string>
): SearchDirection {
  const trimmed = rawQuery.trim();
  if (!trimmed) return 'en-tr';

  // Rule (a): Any strictly Turkish character (excluding capital 'İ') immediately selects TR->EN
  if (hasStrictTurkishChar(trimmed)) {
    return 'tr-en';
  }

  const queryEnLower = toEnglishLower(trimmed);
  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);
  if (!normQuery && !queryEnLower) return 'en-tr';

  // Rule (b): Exact English headword match (===, English lowercase) in Tier 1 (prepCardWords) -> 'en-tr'
  // Also tracks Tier 1 English prefix match in the same pass to avoid scanning prepCardWords twice.
  let hasEnPrefix = false;
  for (let i = 0; i < prepCardWords.length; i++) {
    const entry = prepCardWords[i];
    const itemEnLower = toEnglishLower((entry.word || '').trim());
    if (itemEnLower === queryEnLower) {
      return 'en-tr';
    }
    if (Array.isArray(entry.variants) && entry.variants.length > 0) {
      for (let v = 0; v < entry.variants.length; v++) {
        if (toEnglishLower((entry.variants[v] || '').trim()) === queryEnLower) {
          return 'en-tr';
        }
      }
    }
    if (!hasEnPrefix) {
      const idx = getWordSearchIndex(entry);
      if (
        (queryEnLower && itemEnLower.startsWith(queryEnLower)) ||
        (normQuery && idx.wordNorm.startsWith(normQuery)) ||
        (queryEnLower && idx.variantLowers.some((vl) => vl.startsWith(queryEnLower))) ||
        (normQuery && idx.variantNorms.some((vn) => vn.startsWith(normQuery)))
      ) {
        hasEnPrefix = true;
      }
    }
  }

  const hasSpaceInQuery = queryTrLower.includes(' ');

  // Rule (c): Query length >= 2 -> TR_PRIORITY_HOMOGRAPHS (e.g. "defter") OR Tier 1 exact Turkish sense (===) -> 'tr-en'
  if (trimmed.length >= 2 && queryTrLower) {
    if (TR_PRIORITY_HOMOGRAPHS.has(queryTrLower)) {
      return 'tr-en';
    }

    for (let i = 0; i < prepCardWords.length; i++) {
      const entry = prepCardWords[i];
      const idx = getWordSearchIndex(entry);
      if (!idx.meaningLower.includes(queryTrLower)) continue;
      const meaningRaw = (entry.trMeaning || entry.meaning || '').trim();
      if (hasExactTurkishPieceMatch(meaningRaw, queryTrLower, hasSpaceInQuery)) {
        return 'tr-en';
      }
    }
  }

  // Rule (d): Exact English headword match (===, en-US lowercase) in Tier 2 (offlineDictionary) -> 'en-tr'
  const exactOfflineEn = offlineDictionary.findExactInMemory(trimmed, prepCardWordSet);
  if (
    exactOfflineEn &&
    toEnglishLower((exactOfflineEn.word || '').trim()) === queryEnLower
  ) {
    return 'en-tr';
  }

  // Rule (e): Query length >= 2 -> Tier 2 exact Turkish sense (===) -> 'tr-en'
  if (trimmed.length >= 2 && queryTrLower) {
    const offlineEntries = offlineDictionary.getEntriesForExport();
    for (let i = 0; i < offlineEntries.length; i++) {
      const entry = offlineEntries[i];
      if (PREP_CARD_WORD_SET.has(entry.wLower) || prepCardWordSet.has(entry.wLower)) continue;
      if (hasExactTurkishPieceMatch(entry.t, queryTrLower, hasSpaceInQuery)) {
        return 'tr-en';
      }
    }
  }

  // Rule (f): Fallback to existing English prefix ('en-tr') and Turkish match ('tr-en') rules
  if (!hasEnPrefix && offlineDictionary.hasEnglishPrefixMatch(trimmed, prepCardWordSet)) {
    hasEnPrefix = true;
  }

  if (hasEnPrefix) {
    return 'en-tr';
  }

  // No English headword starts with query -> check if Turkish meanings match
  const isMultiWord = queryTrLower.includes(' ');
  const queryTokens = normQuery.split(' ').filter(Boolean);

  for (let i = 0; i < prepCardWords.length; i++) {
    const idx = getWordSearchIndex(prepCardWords[i]);
    const matchedTr = !isMultiWord
      ? idx.meaningRawTokens.some((t) => t.startsWith(queryTrLower)) ||
        idx.meaningNormTokens.some((t) => t.startsWith(normQuery))
      : idx.meaningSensesLower.some((s) => s.startsWith(queryTrLower)) ||
        idx.meaningSensesNorm.some((s) => s.startsWith(normQuery)) ||
        queryTokens.every((qt) => idx.meaningNormTokens.some((mt) => mt.startsWith(qt)));
    if (matchedTr) {
      return 'tr-en';
    }
  }

  if (offlineDictionary.hasTurkishMatch(trimmed, prepCardWordSet)) {
    return 'tr-en';
  }

  // If no English match exists and the query contains capital 'İ', fall back to TR->EN
  if (hasTurkishSpecificChars(trimmed)) {
    return 'tr-en';
  }

  return 'en-tr';
}

type TurkishMatchKind = 'exact' | 'startsWith' | 'tokenStart' | 'substring';

const TURKISH_MATCH_KIND_RANK: Record<TurkishMatchKind, number> = {
  exact: 0,
  startsWith: 1,
  tokenStart: 2,
  substring: 3,
};

interface SenseMatchEvaluation {
  tier: 1 | 2 | 3;
  kind: TurkishMatchKind;
  isExactDiacritic: boolean;
}

/**
 * Splits a Turkish meaning string by comma/semicolon ONLY outside parentheses
 * so parenthetical explanations like "(yönelme, amaç, sınır)" are never broken.
 */
export function splitTurkishSensesOutsideParens(text: string): string[] {
  if (!text) return [];
  const results: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (depth > 0) depth--;
    } else if (depth === 0 && (ch === ',' || ch === ';')) {
      const part = text.slice(start, i).trim().replace(/\s+/g, ' ');
      if (part) results.push(part);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim().replace(/\s+/g, ' ');
  if (tail) results.push(tail);
  return results;
}

const MAX_ENGLISH_EQUIVALENTS_PER_ROW = 16;
const MAX_TURKISH_TOKEN_START_ROWS = 8;
const MAX_TURKISH_SIMILAR_FALLBACK_ROWS = 4;

/**
 * Evaluates a single parenthesis-safe Turkish meaning piece against the query.
 * - exact (tier 1): Exact Turkish match (===)
 * - startsWith (tier 2): Direct startsWith match (letter-by-letter live filtering)
 * - tokenStart (tier 3): 2nd+ word start inside a multi-word Turkish sense (e.g. "defter" in "not defteri")
 * - substring (tier 3): Mid-word .includes fallback (ONLY surfaced when both direct and tokenStart are empty)
 */
function evaluateTurkishPiece(
  pieceRaw: string,
  queryTrLower: string,
  normQuery: string,
  queryHasTurkish: boolean,
  queryRawTokens: string[],
  queryNormTokens: string[]
): SenseMatchEvaluation | null {
  const pieceLower = toTurkishLower(pieceRaw);
  const pieceCleanLower = stripLeadingParenthetical(pieceLower);
  if (!pieceLower) return null;

  const isMultiWord = queryRawTokens.length > 1;

  // 1. Exact Turkish-locale match (İ/i and I/ı preserved)
  if (pieceLower === queryTrLower || pieceCleanLower === queryTrLower) {
    return { tier: 1, kind: 'exact', isExactDiacritic: true };
  }

  // 2. Direct startsWith match (Turkish-locale exact, letter-by-letter)
  if (pieceLower.startsWith(queryTrLower) || pieceCleanLower.startsWith(queryTrLower)) {
    return { tier: 2, kind: 'startsWith', isExactDiacritic: true };
  }

  // 3. Separate token-start (2nd+ word start) from random mid-word substring (.includes)
  const rawTokens = extractTurkishTokens(pieceLower);
  if (!isMultiWord) {
    if (rawTokens.some((tok) => tok.startsWith(queryTrLower))) {
      return { tier: 3, kind: 'tokenStart', isExactDiacritic: true };
    }
    if (queryTrLower.length >= 3 && pieceLower.includes(queryTrLower)) {
      return { tier: 3, kind: 'substring', isExactDiacritic: true };
    }
  } else {
    if (queryRawTokens.every((qt) => rawTokens.some((tok) => tok.startsWith(qt)))) {
      return { tier: 3, kind: 'tokenStart', isExactDiacritic: true };
    }
    if (pieceLower.includes(queryTrLower)) {
      return { tier: 3, kind: 'substring', isExactDiacritic: true };
    }
  }

  // If the user explicitly typed Turkish characters (ç, ğ, ı, İ, ö, ş, ü),
  // do NOT fall back to diacritic-stripped matching so "ırmak" never matches "irmek".
  if (queryHasTurkish) {
    return null;
  }

  // ASCII-typed fallback (e.g. user typed "cekirdek" on an English keyboard)
  const pieceNorm = normalizeForSearch(pieceRaw);
  const pieceCleanNorm = normalizeForSearch(stripLeadingParenthetical(pieceRaw));
  if (!pieceNorm || !normQuery) return null;

  if (pieceNorm === normQuery || pieceCleanNorm === normQuery) {
    return { tier: 1, kind: 'exact', isExactDiacritic: false };
  }
  if (pieceNorm.startsWith(normQuery) || pieceCleanNorm.startsWith(normQuery)) {
    return { tier: 2, kind: 'startsWith', isExactDiacritic: false };
  }

  const normTokens = pieceNorm.split(' ').filter(Boolean);
  if (queryNormTokens.length <= 1) {
    if (normTokens.some((tok) => tok.startsWith(normQuery))) {
      return { tier: 3, kind: 'tokenStart', isExactDiacritic: false };
    }
    if (normQuery.length >= 3 && pieceNorm.includes(normQuery)) {
      return { tier: 3, kind: 'substring', isExactDiacritic: false };
    }
  } else if (queryNormTokens.every((qt) => normTokens.some((tok) => tok.startsWith(qt)))) {
    return { tier: 3, kind: 'tokenStart', isExactDiacritic: false };
  }

  return null;
}

interface CandidateWordRecord {
  entry: WordEntry;
  isAcademic: boolean;
  isPatched: boolean;
  senseIndex: number;
  totalSenses: number;
}

/**
 * Splits Turkish meanings outside parentheses, filters by strict startsWith (exact === first),
 * deduplicates & groups up to 16 English equivalents under each unique Turkish row (exempting patched entries),
 * prioritizes patched and Tier 1 academic words over Tier 2 general offline dictionary words,
 * and falls back to at most 4 similar/containing rows ONLY when 0 direct startsWith matches exist.
 */
export function buildTurkishGroupedResults(
  rawQuery: string,
  prepCandidates: WordEntry[],
  offlineCandidates: WordEntry[],
  prepCardWordSet: Set<string>
): TurkishGroupedRow[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);
  const queryHasTurkish = hasTurkishSpecificChars(trimmed);
  const queryRawTokens = extractTurkishTokens(trimmed);
  const queryNormTokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];

  if (!queryTrLower && !normQuery) return [];

  interface GroupAccumulator {
    key: string;
    displayTr: string;
    hasAcademicDisplay: boolean;
    bestTier: 1 | 2 | 3;
    bestKind: TurkishMatchKind;
    isExactDiacritic: boolean;
    hasAcademic: boolean;
    hasPatched: boolean;
    wordsByEnKey: Map<string, CandidateWordRecord>;
  }

  const groups = new Map<string, GroupAccumulator>();

  const processEntries = (entries: WordEntry[], sourceIsAcademic: boolean) => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const meaningRaw = (entry.trMeaning || entry.meaning || '').trim();
      if (!meaningRaw) continue;

      const enKey = toEnglishLower((entry.word || '').trim());
      if (!enKey) continue;

      const isAcademic =
        sourceIsAcademic ||
        (!entry.isOfflineDict &&
          !entry.id.startsWith('offline_') &&
          !entry.isOnlineDict &&
          prepCardWordSet.has(enKey));
      const isPatched = Boolean(entry.isPatched);

      const pieces = splitTurkishSensesOutsideParens(meaningRaw);

      for (let sIdx = 0; sIdx < pieces.length; sIdx++) {
        const piece = pieces[sIdx];
        const evaluation = evaluateTurkishPiece(
          piece,
          queryTrLower,
          normQuery,
          queryHasTurkish,
          queryRawTokens,
          queryNormTokens
        );
        if (!evaluation) continue;

        const groupKey = toTurkishLower(piece);
        if (!groupKey) continue;

        let group = groups.get(groupKey);
        if (!group) {
          group = {
            key: groupKey,
            displayTr: piece,
            hasAcademicDisplay: isAcademic,
            bestTier: evaluation.tier,
            bestKind: evaluation.kind,
            isExactDiacritic: evaluation.isExactDiacritic,
            hasAcademic: isAcademic,
            hasPatched: isPatched,
            wordsByEnKey: new Map(),
          };
          groups.set(groupKey, group);
        } else {
          if (evaluation.tier < group.bestTier) {
            group.bestTier = evaluation.tier;
          }
          if (TURKISH_MATCH_KIND_RANK[evaluation.kind] < TURKISH_MATCH_KIND_RANK[group.bestKind]) {
            group.bestKind = evaluation.kind;
          }
          if (evaluation.isExactDiacritic && !group.isExactDiacritic) {
            group.isExactDiacritic = true;
          }
          if (isPatched) {
            group.hasPatched = true;
          }
          if (isAcademic) {
            group.hasAcademic = true;
            if (!group.hasAcademicDisplay) {
              group.displayTr = piece;
              group.hasAcademicDisplay = true;
            }
          }
        }

        const existingRec = group.wordsByEnKey.get(enKey);
        if (!existingRec) {
          group.wordsByEnKey.set(enKey, {
            entry,
            isAcademic,
            isPatched,
            senseIndex: sIdx,
            totalSenses: pieces.length,
          });
        } else if (
          (isPatched && !existingRec.isPatched) ||
          (isPatched === existingRec.isPatched &&
            ((isAcademic && !existingRec.isAcademic) ||
              (isAcademic === existingRec.isAcademic && sIdx < existingRec.senseIndex)))
        ) {
          group.wordsByEnKey.set(enKey, {
            entry,
            isAcademic,
            isPatched,
            senseIndex: sIdx,
            totalSenses: pieces.length,
          });
        }
      }
    }
  };

  // Process Tier 1 Academic Prep Cards first, then in-memory Tier 2 Offline General Dictionary
  processEntries(prepCandidates, true);
  processEntries(offlineCandidates, false);

  const exactRows: TurkishGroupedRow[] = [];
  const tier1StartsWithRows: TurkishGroupedRow[] = [];
  const tier2StartsWithRows: TurkishGroupedRow[] = [];
  const tier1TokenStartRows: TurkishGroupedRow[] = [];
  const tier2TokenStartRows: TurkishGroupedRow[] = [];
  const substringRows: TurkishGroupedRow[] = [];

  for (const acc of groups.values()) {
    const sortedRecords = Array.from(acc.wordsByEnKey.values()).sort((a, b) => {
      // 0. Patched entries (Google Sheets add/update) always come first
      if (a.isPatched !== b.isPatched) {
        return a.isPatched ? -1 : 1;
      }

      // 1. Academic (Tier 1) ahead of general offline dictionary (Tier 2)
      if (a.isAcademic !== b.isAcademic) {
        return a.isAcademic ? -1 : 1;
      }

      // 2. Primary sense (1st/2nd sense of the word) ahead of secondary/obscure senses
      const aPrimaryBucket = a.senseIndex === 0 ? 0 : a.senseIndex === 1 ? 1 : 2;
      const bPrimaryBucket = b.senseIndex === 0 ? 0 : b.senseIndex === 1 ? 1 : 2;
      if (aPrimaryBucket !== bPrimaryBucket) {
        return aPrimaryBucket - bPrimaryBucket;
      }

      // 3. Single words before multi-word phrases
      const aIsSingle = !a.entry.word.trim().includes(' ');
      const bIsSingle = !b.entry.word.trim().includes(' ');
      if (aIsSingle !== bIsSingle) {
        return aIsSingle ? -1 : 1;
      }

      // 4. Shorter / more common word length first, then alphabetical
      const lenDiff = a.entry.word.trim().length - b.entry.word.trim().length;
      if (lenDiff !== 0) return lenDiff;

      if (a.senseIndex !== b.senseIndex) {
        return a.senseIndex - b.senseIndex;
      }

      return a.entry.word.trim().localeCompare(b.entry.word.trim(), 'en', { sensitivity: 'base' });
    });

    // Exempt patched records from the 16-item truncation cap while keeping total <= 16 when patched <= 16
    const patchedRecords = sortedRecords.filter((r) => r.isPatched);
    const regularRecords = sortedRecords.filter((r) => !r.isPatched);
    const regularQuota = Math.max(0, MAX_ENGLISH_EQUIVALENTS_PER_ROW - patchedRecords.length);
    const finalRecords = [...patchedRecords, ...regularRecords.slice(0, regularQuota)];

    const row: TurkishGroupedRow = {
      key: acc.key,
      displayTr: acc.displayTr,
      words: finalRecords.map((r) => r.entry),
      matchTier: acc.bestTier,
      isExactDiacritic: acc.isExactDiacritic,
      hasAcademic: acc.hasAcademic,
      isPatched: acc.hasPatched,
    };

    if (acc.bestKind === 'exact') {
      exactRows.push(row);
    } else if (acc.bestKind === 'startsWith') {
      if (acc.hasAcademic) {
        tier1StartsWithRows.push(row);
      } else {
        tier2StartsWithRows.push(row);
      }
    } else if (acc.bestKind === 'tokenStart') {
      if (acc.hasAcademic) {
        tier1TokenStartRows.push(row);
      } else {
        tier2TokenStartRows.push(row);
      }
    } else {
      substringRows.push(row);
    }
  }

  const sortDirectBucket = (list: TurkishGroupedRow[]) => {
    list.sort((a, b) => {
      if (a.matchTier !== b.matchTier) return a.matchTier - b.matchTier;
      if (Boolean(a.isPatched) !== Boolean(b.isPatched)) return a.isPatched ? -1 : 1;
      if (a.isExactDiacritic !== b.isExactDiacritic) return a.isExactDiacritic ? -1 : 1;
      const lenDiff = a.displayTr.length - b.displayTr.length;
      if (lenDiff !== 0) return lenDiff;
      if (a.hasAcademic !== b.hasAcademic) return a.hasAcademic ? -1 : 1;
      return a.displayTr.localeCompare(b.displayTr, 'tr', { sensitivity: 'base' });
    });
  };

  const sortSecondaryBucket = (list: TurkishGroupedRow[]) => {
    list.sort((a, b) => {
      if (Boolean(a.isPatched) !== Boolean(b.isPatched)) return a.isPatched ? -1 : 1;
      if (a.isExactDiacritic !== b.isExactDiacritic) return a.isExactDiacritic ? -1 : 1;
      if (a.hasAcademic !== b.hasAcademic) return a.hasAcademic ? -1 : 1;
      const lenDiff = a.displayTr.length - b.displayTr.length;
      if (lenDiff !== 0) return lenDiff;
      return a.displayTr.localeCompare(b.displayTr, 'tr', { sensitivity: 'base' });
    });
  };

  sortDirectBucket(exactRows);
  sortDirectBucket(tier1StartsWithRows);
  sortDirectBucket(tier2StartsWithRows);
  sortSecondaryBucket(tier1TokenStartRows);
  sortSecondaryBucket(tier2TokenStartRows);

  const hasDirectMatches =
    exactRows.length > 0 || tier1StartsWithRows.length > 0 || tier2StartsWithRows.length > 0;
  const allowTokenStartAugment = trimmed.length >= 2;
  const limitedTier1TokenStart = allowTokenStartAugment
    ? tier1TokenStartRows.slice(0, MAX_TURKISH_TOKEN_START_ROWS)
    : [];
  const remainingTokenSlots = Math.max(
    0,
    MAX_TURKISH_TOKEN_START_ROWS - limitedTier1TokenStart.length
  );
  const limitedTier2TokenStart = allowTokenStartAugment
    ? tier2TokenStartRows.slice(0, remainingTokenSlots)
    : [];

  // Exact (Tier 1 & 2) -> Layer 1 startsWith -> Layer 1 token-start (queries >= 2 chars)
  // -> Layer 2 startsWith -> Layer 2 token-start (capped at max 8 token-start rows total)
  if (hasDirectMatches) {
    return [
      ...exactRows,
      ...tier1StartsWithRows,
      ...limitedTier1TokenStart,
      ...tier2StartsWithRows,
      ...limitedTier2TokenStart,
    ];
  }

  // If no direct exact/startsWith hits exist, return token-start matches before mid-word substring fallback
  if (tier1TokenStartRows.length > 0 || tier2TokenStartRows.length > 0) {
    const fallbackTokenStarts = [...tier1TokenStartRows, ...tier2TokenStartRows];
    return fallbackTokenStarts.slice(
      0,
      allowTokenStartAugment ? MAX_TURKISH_TOKEN_START_ROWS : MAX_TURKISH_SIMILAR_FALLBACK_ROWS
    );
  }

  // Fallback ONLY when BOTH direct and token-start matches are empty: return at most 4 mid-word substring rows
  sortSecondaryBucket(substringRows);
  return substringRows.slice(0, MAX_TURKISH_SIMILAR_FALLBACK_ROWS);
}

/**
 * Scores EN->TR matches deterministically:
 * - Exact case-insensitive match = 100 points (always #1)
 * - startsWith prefix match = 80 points
 * - Secondary multi-word token prefix match = 60 points
 */
function scoreEnglishMatch(
  item: WordEntry,
  queryEnLower: string,
  normQuery: string
): number {
  const idx = getWordSearchIndex(item);
  const wordEnLower = toEnglishLower((item.word || '').trim());

  if (
    wordEnLower === queryEnLower ||
    idx.wordLower === queryEnLower ||
    (normQuery !== '' && idx.wordNorm === normQuery) ||
    idx.variantLowers.some((vl) => vl === queryEnLower) ||
    (normQuery !== '' && idx.variantNorms.some((vn) => vn === normQuery))
  ) {
    return 100;
  }

  if (
    wordEnLower.startsWith(queryEnLower) ||
    idx.wordLower.startsWith(queryEnLower) ||
    (normQuery !== '' && idx.wordNorm.startsWith(normQuery)) ||
    idx.variantLowers.some((vl) => vl.startsWith(queryEnLower)) ||
    (normQuery !== '' && idx.variantNorms.some((vn) => vn.startsWith(normQuery)))
  ) {
    return 80;
  }

  return 60;
}

/**
 * Ranks EN->TR results:
 * Exact English match (100 pts) ALWAYS first, startsWith (80 pts) next,
 * Academic (2,500+ pool) ahead of 85,000+ general offline dictionary on equal score,
 * shortest matches first, alphabetical tie-breaker.
 */
export function rankEnglishResults(
  rawQuery: string,
  candidates: WordEntry[]
): WordEntry[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const queryEnLower = toEnglishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);

  // Deduplicate by normalized English word, preferring non-offline academic entries
  const byWord = new Map<string, WordEntry>();
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const key =
      toEnglishLower((item.word || '').trim()) ||
      normalizeForSearch(item.word || '') ||
      toTurkishLower((item.word || '').trim());
    if (!key) continue;
    const existing = byWord.get(key);
    if (!existing) {
      byWord.set(key, item);
    } else {
      const existingOffline = Boolean(existing.isOfflineDict || existing.id.startsWith('offline_'));
      const itemOffline = Boolean(item.isOfflineDict || item.id.startsWith('offline_'));
      if (existingOffline && !itemOffline) {
        byWord.set(key, item);
      }
    }
  }

  const uniqueList = Array.from(byWord.values());

  return uniqueList.sort((a, b) => {
    const scoreA = scoreEnglishMatch(a, queryEnLower, normQuery);
    const scoreB = scoreEnglishMatch(b, queryEnLower, normQuery);
    if (scoreA !== scoreB) return scoreB - scoreA;

    const aIsAcademic = !a.isOfflineDict && !a.id.startsWith('offline_') && !a.isOnlineDict;
    const bIsAcademic = !b.isOfflineDict && !b.id.startsWith('offline_') && !b.isOnlineDict;
    if (aIsAcademic !== bIsAcademic) return aIsAcademic ? -1 : 1;

    const lenDiff = a.word.trim().length - b.word.trim().length;
    if (lenDiff !== 0) return lenDiff;

    return a.word.trim().localeCompare(b.word.trim(), 'en', { sensitivity: 'base' });
  });
}
