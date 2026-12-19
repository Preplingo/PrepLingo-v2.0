import { WordEntry } from '../types';
import {
  toTurkishLower,
  hasTurkishSpecificChars,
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

/**
 * Auto-detects search direction according to rules:
 * (a) Contains Turkish-specific characters (ç, ğ, ı, İ, ö, ş, ü) -> 'tr-en'
 * (b) Exact English headword match (===, en-US lowercase) in Tier 1 or Tier 2 -> 'en-tr'
 * (c) Query length >= 2 and NO exact English match: exact Turkish meaning piece (===, outside parens)
 *     in Tier 1 or Tier 2 -> 'tr-en' (evaluated BEFORE English prefix early return)
 * (d) Otherwise: English prefix match -> 'en-tr', else Turkish match -> 'tr-en', else 'en-tr'
 */
export function detectSearchDirection(
  rawQuery: string,
  prepCardWords: WordEntry[],
  prepCardWordSet: Set<string>
): SearchDirection {
  const trimmed = rawQuery.trim();
  if (!trimmed) return 'en-tr';

  // Rule (a): Any Turkish-specific character immediately selects TR->EN
  if (hasTurkishSpecificChars(trimmed)) {
    return 'tr-en';
  }

  const queryEnLower = trimmed.toLocaleLowerCase('en-US');
  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);
  if (!normQuery) return 'en-tr';

  // Rule (b): Exact English headword match (===, en-US lowercase) in Tier 1 or Tier 2 -> 'en-tr'
  // Also tracks Tier 1 English prefix match in the same pass to avoid scanning prepCardWords twice.
  let hasEnPrefix = false;
  for (let i = 0; i < prepCardWords.length; i++) {
    const entry = prepCardWords[i];
    const itemEnLower = (entry.word || '').trim().toLocaleLowerCase('en-US');
    if (itemEnLower === queryEnLower) {
      return 'en-tr';
    }
    if (Array.isArray(entry.variants) && entry.variants.length > 0) {
      for (let v = 0; v < entry.variants.length; v++) {
        if ((entry.variants[v] || '').trim().toLocaleLowerCase('en-US') === queryEnLower) {
          return 'en-tr';
        }
      }
    }
    if (!hasEnPrefix) {
      const idx = getWordSearchIndex(entry);
      if (
        idx.wordNorm.startsWith(normQuery) ||
        idx.variantNorms.some((vn) => vn.startsWith(normQuery))
      ) {
        hasEnPrefix = true;
      }
    }
  }

  const exactOfflineEn = offlineDictionary.findExactInMemory(trimmed, prepCardWordSet);
  if (
    exactOfflineEn &&
    (exactOfflineEn.word || '').trim().toLocaleLowerCase('en-US') === queryEnLower
  ) {
    return 'en-tr';
  }

  // Rule (c): No exact English match & query length >= 2 -> check exact Turkish meaning piece (===)
  // before falling into English prefix early return (handles e.g. "et" -> "meat" instead of "ethical")
  if (trimmed.length >= 2 && queryTrLower) {
    const hasSpaceInQuery = queryTrLower.includes(' ');

    // 1. Scan Tier 1 (prepCardWords) first for instant hits on common words
    for (let i = 0; i < prepCardWords.length; i++) {
      const entry = prepCardWords[i];
      const idx = getWordSearchIndex(entry);
      if (!idx.meaningLower.includes(queryTrLower)) continue;
      const meaningRaw = (entry.trMeaning || entry.meaning || '').trim();
      if (hasExactTurkishPieceMatch(meaningRaw, queryTrLower, hasSpaceInQuery)) {
        return 'tr-en';
      }
    }

    // 2. Scan in-memory Tier 2 (offlineDictionary) with early exit on first exact match
    const offlineEntries = offlineDictionary.getEntriesForExport();
    for (let i = 0; i < offlineEntries.length; i++) {
      const entry = offlineEntries[i];
      if (PREP_CARD_WORD_SET.has(entry.wLower) || prepCardWordSet.has(entry.wLower)) continue;
      if (hasExactTurkishPieceMatch(entry.t, queryTrLower, hasSpaceInQuery)) {
        return 'tr-en';
      }
    }
  }

  // Rule (d): Fallback to existing English prefix ('en-tr') and Turkish match ('tr-en') rules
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

  return 'en-tr';
}

interface SenseMatchEvaluation {
  tier: 1 | 2 | 3;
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
const MAX_TURKISH_SIMILAR_FALLBACK_ROWS = 4;

/**
 * Evaluates a single parenthesis-safe Turkish meaning piece against the query.
 * - Tier 1: Exact Turkish match (===)
 * - Tier 2: Direct startsWith match (letter-by-letter live filtering)
 * - Tier 3: Secondary containing / inner word-start match (ONLY used when 0 direct matches exist)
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
    return { tier: 1, isExactDiacritic: true };
  }

  // 2. Direct startsWith match (Turkish-locale exact, letter-by-letter)
  if (pieceLower.startsWith(queryTrLower) || pieceCleanLower.startsWith(queryTrLower)) {
    return { tier: 2, isExactDiacritic: true };
  }

  // 3. Secondary word-start / containing fallback (ONLY surfaced when 0 direct matches exist)
  const rawTokens = extractTurkishTokens(pieceLower);
  if (!isMultiWord) {
    if (
      rawTokens.some((tok) => tok.startsWith(queryTrLower)) ||
      (queryTrLower.length >= 3 && pieceLower.includes(queryTrLower))
    ) {
      return { tier: 3, isExactDiacritic: true };
    }
  } else if (
    pieceLower.includes(queryTrLower) ||
    queryRawTokens.every((qt) => rawTokens.some((tok) => tok.startsWith(qt)))
  ) {
    return { tier: 3, isExactDiacritic: true };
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
    return { tier: 1, isExactDiacritic: false };
  }
  if (pieceNorm.startsWith(normQuery) || pieceCleanNorm.startsWith(normQuery)) {
    return { tier: 2, isExactDiacritic: false };
  }

  const normTokens = pieceNorm.split(' ').filter(Boolean);
  if (queryNormTokens.length <= 1) {
    if (
      normTokens.some((tok) => tok.startsWith(normQuery)) ||
      (normQuery.length >= 3 && pieceNorm.includes(normQuery))
    ) {
      return { tier: 3, isExactDiacritic: false };
    }
  } else if (queryNormTokens.every((qt) => normTokens.some((tok) => tok.startsWith(qt)))) {
    return { tier: 3, isExactDiacritic: false };
  }

  return null;
}

interface CandidateWordRecord {
  entry: WordEntry;
  isAcademic: boolean;
  senseIndex: number;
  totalSenses: number;
}

/**
 * Splits Turkish meanings outside parentheses, filters by strict startsWith (exact === first),
 * deduplicates & groups up to 16 English equivalents under each unique Turkish row,
 * prioritizes Tier 1 academic words over Tier 2 general offline dictionary words,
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
    isExactDiacritic: boolean;
    hasAcademic: boolean;
    wordsByEnKey: Map<string, CandidateWordRecord>;
  }

  const groups = new Map<string, GroupAccumulator>();

  const processEntries = (entries: WordEntry[], sourceIsAcademic: boolean) => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const meaningRaw = (entry.trMeaning || entry.meaning || '').trim();
      if (!meaningRaw) continue;

      const enKey = (entry.word || '').trim().toLocaleLowerCase('en-US');
      if (!enKey) continue;

      const isAcademic =
        sourceIsAcademic ||
        (!entry.isOfflineDict &&
          !entry.id.startsWith('offline_') &&
          !entry.isOnlineDict &&
          prepCardWordSet.has(enKey));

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
            isExactDiacritic: evaluation.isExactDiacritic,
            hasAcademic: isAcademic,
            wordsByEnKey: new Map(),
          };
          groups.set(groupKey, group);
        } else {
          if (evaluation.tier < group.bestTier) {
            group.bestTier = evaluation.tier;
          }
          if (evaluation.isExactDiacritic && !group.isExactDiacritic) {
            group.isExactDiacritic = true;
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
            senseIndex: sIdx,
            totalSenses: pieces.length,
          });
        } else if (
          (isAcademic && !existingRec.isAcademic) ||
          (isAcademic === existingRec.isAcademic && sIdx < existingRec.senseIndex)
        ) {
          group.wordsByEnKey.set(enKey, {
            entry,
            isAcademic,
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

  const directRows: TurkishGroupedRow[] = [];
  const secondaryRows: TurkishGroupedRow[] = [];

  for (const acc of groups.values()) {
    const sortedRecords = Array.from(acc.wordsByEnKey.values()).sort((a, b) => {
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

    const row: TurkishGroupedRow = {
      key: acc.key,
      displayTr: acc.displayTr,
      words: sortedRecords.slice(0, MAX_ENGLISH_EQUIVALENTS_PER_ROW).map((r) => r.entry),
      matchTier: acc.bestTier,
      isExactDiacritic: acc.isExactDiacritic,
      hasAcademic: acc.hasAcademic,
    };

    if (acc.bestTier === 1 || acc.bestTier === 2) {
      directRows.push(row);
    } else {
      secondaryRows.push(row);
    }
  }

  // Sort direct rows: exact (===) first, exact Turkish diacritic first, shortest & Turkish alphabetical
  directRows.sort((a, b) => {
    if (a.matchTier !== b.matchTier) return a.matchTier - b.matchTier;
    if (a.isExactDiacritic !== b.isExactDiacritic) return a.isExactDiacritic ? -1 : 1;
    const lenDiff = a.displayTr.length - b.displayTr.length;
    if (lenDiff !== 0) return lenDiff;
    if (a.hasAcademic !== b.hasAcademic) return a.hasAcademic ? -1 : 1;
    return a.displayTr.localeCompare(b.displayTr, 'tr', { sensitivity: 'base' });
  });

  // Strict startsWith rule: never mix secondary/containing matches when direct matches exist
  if (directRows.length > 0) {
    return directRows;
  }

  // Fallback ONLY when 0 direct startsWith matches exist: return at most 4 similar rows
  secondaryRows.sort((a, b) => {
    if (a.isExactDiacritic !== b.isExactDiacritic) return a.isExactDiacritic ? -1 : 1;
    if (a.hasAcademic !== b.hasAcademic) return a.hasAcademic ? -1 : 1;
    const lenDiff = a.displayTr.length - b.displayTr.length;
    if (lenDiff !== 0) return lenDiff;
    return a.displayTr.localeCompare(b.displayTr, 'tr', { sensitivity: 'base' });
  });

  return secondaryRows.slice(0, MAX_TURKISH_SIMILAR_FALLBACK_ROWS);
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
  queryTrLower: string,
  normQuery: string
): number {
  const idx = getWordSearchIndex(item);
  const wordEnLower = (item.word || '').trim().toLocaleLowerCase('en-US');

  if (
    wordEnLower === queryEnLower ||
    idx.wordLower === queryTrLower ||
    (normQuery !== '' && idx.wordNorm === normQuery) ||
    idx.variantLowers.some((vl) => vl === queryEnLower) ||
    (normQuery !== '' && idx.variantNorms.some((vn) => vn === normQuery))
  ) {
    return 100;
  }

  if (
    wordEnLower.startsWith(queryEnLower) ||
    idx.wordLower.startsWith(queryTrLower) ||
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

  const queryEnLower = trimmed.toLocaleLowerCase('en-US');
  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);

  // Deduplicate by normalized English word, preferring non-offline academic entries
  const byWord = new Map<string, WordEntry>();
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const key =
      (item.word || '').trim().toLocaleLowerCase('en-US') ||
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
    const scoreA = scoreEnglishMatch(a, queryEnLower, queryTrLower, normQuery);
    const scoreB = scoreEnglishMatch(b, queryEnLower, queryTrLower, normQuery);
    if (scoreA !== scoreB) return scoreB - scoreA;

    const aIsAcademic = !a.isOfflineDict && !a.id.startsWith('offline_') && !a.isOnlineDict;
    const bIsAcademic = !b.isOfflineDict && !b.id.startsWith('offline_') && !b.isOnlineDict;
    if (aIsAcademic !== bIsAcademic) return aIsAcademic ? -1 : 1;

    const lenDiff = a.word.trim().length - b.word.trim().length;
    if (lenDiff !== 0) return lenDiff;

    return a.word.trim().localeCompare(b.word.trim(), 'en', { sensitivity: 'base' });
  });
}
