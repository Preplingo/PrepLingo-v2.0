import { WordEntry } from '../types';
import {
  toTurkishLower,
  hasTurkishSpecificChars,
  normalizeForSearch,
  extractTurkishTokens,
  getWordSearchIndex,
} from './turkishSearch';
import { offlineDictionary } from '../data/offlineDictionaryLoader';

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
 * Auto-detects search direction according to rules:
 * (a) Contains Turkish-specific characters (ç, ğ, ı, İ, ö, ş, ü) -> 'tr-en'
 * (b) No English headword starts with query, while at least one Turkish meaning starts with query -> 'tr-en'
 * (c) Otherwise -> 'en-tr'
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

  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);
  if (!normQuery) return 'en-tr';

  // Rule (b): Check if any English headword starts with query in Prep Cards or Offline Dictionary
  let hasEnPrefix = false;
  for (let i = 0; i < prepCardWords.length; i++) {
    const idx = getWordSearchIndex(prepCardWords[i]);
    if (idx.wordNorm.startsWith(normQuery)) {
      hasEnPrefix = true;
      break;
    }
  }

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
 * Evaluates a single comma/semicolon-separated Turkish meaning piece against the query.
 * Returns null if the piece does NOT match (excluding unrelated side meanings).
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

  // 2. Direct startsWith match (Turkish-locale exact)
  if (pieceLower.startsWith(queryTrLower) || pieceCleanLower.startsWith(queryTrLower)) {
    return { tier: 2, isExactDiacritic: true };
  }

  // 3. Secondary word-start match (Turkish-locale exact)
  const rawTokens = extractTurkishTokens(pieceLower);
  if (!isMultiWord) {
    // Any subsequent word in the Turkish sense starts with queryTrLower
    if (rawTokens.some((tok) => tok.startsWith(queryTrLower))) {
      return { tier: 3, isExactDiacritic: true };
    }
  } else {
    // Multi-word phrase: check if every query word starts a word in this piece
    if (
      pieceLower.includes(queryTrLower) ||
      queryRawTokens.every((qt) => rawTokens.some((tok) => tok.startsWith(qt)))
    ) {
      // Check if it starts at a word boundary
      const startsAtWordBoundary = rawTokens.some((tok) => tok.startsWith(queryRawTokens[0]));
      if (startsAtWordBoundary) {
        return { tier: 3, isExactDiacritic: true };
      }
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
    return { tier: 1, isExactDiacritic: false };
  }
  if (pieceNorm.startsWith(normQuery) || pieceCleanNorm.startsWith(normQuery)) {
    return { tier: 2, isExactDiacritic: false };
  }

  const normTokens = pieceNorm.split(' ').filter(Boolean);
  if (queryNormTokens.length <= 1) {
    if (normTokens.some((tok) => tok.startsWith(normQuery))) {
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
 * Splits Turkish meanings by comma/semicolon, filters ONLY matching pieces,
 * deduplicates & groups English equivalents under a single Turkish row,
 * prioritizes 2,500+ academic words over 85,000+ general offline dictionary words,
 * and appends secondary word-start phrases only when direct matches < 5.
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

      const enKey = toTurkishLower((entry.word || '').trim());
      if (!enKey) continue;

      const isAcademic =
        sourceIsAcademic ||
        (!entry.isOfflineDict &&
          !entry.id.startsWith('offline_') &&
          !entry.isOnlineDict &&
          prepCardWordSet.has(entry.word.trim().toLocaleLowerCase('en-US')));

      const pieces = meaningRaw
        .split(/[,;]+/)
        .map((p) => p.trim().replace(/\s+/g, ' '))
        .filter(Boolean);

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

  // Process Academic Prep Cards first, then Offline General Dictionary
  processEntries(prepCandidates, true);
  processEntries(offlineCandidates, false);

  const directRows: TurkishGroupedRow[] = [];
  const secondaryRows: TurkishGroupedRow[] = [];

  for (const acc of groups.values()) {
    const sortedRecords = Array.from(acc.wordsByEnKey.values()).sort((a, b) => {
      // 1. Academic (2,500+ fundamental pool) ALWAYS ahead of 85,000+ general offline dictionary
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

      // 4. Shorter / more common word length first, then fewer noisy senses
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
      words: sortedRecords.map((r) => r.entry),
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

  // Sort direct rows: exact first, exact Turkish diacritic first, shortest & closest Turkish meaning first, academic first
  directRows.sort((a, b) => {
    if (a.matchTier !== b.matchTier) return a.matchTier - b.matchTier;
    if (a.isExactDiacritic !== b.isExactDiacritic) return a.isExactDiacritic ? -1 : 1;
    const lenDiff = a.displayTr.length - b.displayTr.length;
    if (lenDiff !== 0) return lenDiff;
    if (a.hasAcademic !== b.hasAcademic) return a.hasAcademic ? -1 : 1;
    return a.displayTr.localeCompare(b.displayTr, 'tr', { sensitivity: 'base' });
  });

  // Rule 4.1: Only include secondary word-start expressions if direct matches < 5
  if (directRows.length >= 5) {
    return directRows;
  }

  secondaryRows.sort((a, b) => {
    if (a.isExactDiacritic !== b.isExactDiacritic) return a.isExactDiacritic ? -1 : 1;
    if (a.hasAcademic !== b.hasAcademic) return a.hasAcademic ? -1 : 1;
    const lenDiff = a.displayTr.length - b.displayTr.length;
    if (lenDiff !== 0) return lenDiff;
    return a.displayTr.localeCompare(b.displayTr, 'tr', { sensitivity: 'base' });
  });

  return [...directRows, ...secondaryRows];
}

/**
 * Ranks EN->TR results:
 * Exact English match first, Academic (2,500+ pool) ahead of 85,000+ general offline dictionary,
 * shortest prefix matches first, alphabetical tie-breaker.
 */
export function rankEnglishResults(
  rawQuery: string,
  candidates: WordEntry[]
): WordEntry[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);

  // Deduplicate by normalized English word, preferring non-offline academic entries
  const byWord = new Map<string, WordEntry>();
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const key = normalizeForSearch(item.word || '') || toTurkishLower((item.word || '').trim());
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
    const idxA = getWordSearchIndex(a);
    const idxB = getWordSearchIndex(b);

    const aExact = idxA.wordLower === queryTrLower || idxA.wordNorm === normQuery;
    const bExact = idxB.wordLower === queryTrLower || idxB.wordNorm === normQuery;
    if (aExact !== bExact) return aExact ? -1 : 1;

    const aIsAcademic = !a.isOfflineDict && !a.id.startsWith('offline_') && !a.isOnlineDict;
    const bIsAcademic = !b.isOfflineDict && !b.id.startsWith('offline_') && !b.isOnlineDict;
    if (aIsAcademic !== bIsAcademic) return aIsAcademic ? -1 : 1;

    const aPrefix = idxA.wordLower.startsWith(queryTrLower) || idxA.wordNorm.startsWith(normQuery);
    const bPrefix = idxB.wordLower.startsWith(queryTrLower) || idxB.wordNorm.startsWith(normQuery);
    if (aPrefix !== bPrefix) return aPrefix ? -1 : 1;

    const lenDiff = a.word.trim().length - b.word.trim().length;
    if (lenDiff !== 0) return lenDiff;

    return a.word.trim().localeCompare(b.word.trim(), 'en', { sensitivity: 'base' });
  });
}
