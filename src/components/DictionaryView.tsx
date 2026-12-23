import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  X,
  Sparkles,
  BookOpen,
  CheckCircle2,
  Clock,
  Filter,
  ArrowRight,
  Globe,
  Loader2,
  WifiOff,
  Volume2,
  Mic
} from 'lucide-react';
import { WordEntry, CefrFilter, PosFilter, WordStatus, PartOfSpeech, CefrLevel } from '../types';
import {
  getWordSearchIndex,
  normalizeForSearch,
  toEnglishLower,
  toTurkishLower,
  hasTurkishSpecificChars,
  hasStrictTurkishChar,
} from '../utils/turkishSearch';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';
import { getCefrBadgeClass, getPosBadgeClass, getPosTurkishLabel } from '../utils/themeBadges';
import { speakText } from '../utils/textToSpeech';
import { VerbConjugationBadge } from '../utils/verbConjugation';
import {
  offlineDictionary,
  searchOfflineDictionaryEnglish,
  searchOfflineDictionaryTurkish,
  findExactOfflineWordInMemory,
  findExactOfflineTurkishInMemory,
  ensureOfflineDictionaryLoaded,
  PREP_CARD_WORD_SET,
} from '../data/offlineDictionaryLoader';
import { lookupOnlineDictionary, getCachedOnlineWord } from '../utils/onlineDictionary';
import { findDidYouMeanSuggestions } from '../utils/didYouMean';
import {
  detectSearchDirection,
  buildTurkishGroupedResults,
  rankEnglishResults,
  splitTurkishSensesOutsideParens,
  SearchDirection,
  TurkishGroupedRow,
} from '../utils/dictionarySearchEngine';
import {
  applyPatchToWordEntry,
  getWordPatchesVersion,
  isWordHiddenByPatch,
  subscribeWordPatches,
  WORD_PATCHES_UPDATED_EVENT,
} from '../services/wordPatches';
import { ReportFlagButton, buildReportWordPayload } from './ReportWordModal';
import { DailyDiscoveryCards } from './DailyDiscoveryCards';
import { DictionaryWordDetailModal } from './DictionaryWordDetailModal';
import { FavoriteHeartButton } from './FavoriteHeartButton';

// Isolated SpeechRecognition types strictly for DictionaryView voice search (never shared with SpeakingPractice)
type SearchVoiceLang = 'en-US' | 'tr-TR';

interface SearchSpeechRecognitionAlternative {
  transcript?: string;
}

interface SearchSpeechRecognitionResult {
  isFinal?: boolean;
  length: number;
  [index: number]: SearchSpeechRecognitionAlternative | undefined;
}

interface SearchSpeechRecognitionEvent {
  results: {
    length: number;
    [index: number]: SearchSpeechRecognitionResult | undefined;
  };
}

interface SearchSpeechRecognitionErrorEvent {
  error?: string;
}

interface SearchSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SearchSpeechRecognitionEvent) => void) | null;
  onerror: ((event: SearchSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SearchSpeechRecognitionConstructor = new () => SearchSpeechRecognitionInstance;

const MAX_SUGGESTIONS = 8;

// 87 EN/TR homographs (42 in-memory sozluk.json + 45 manual TR->EN cards)
const EN_TR_HOMOGRAPHS = new Set<string>([
  'in', 'on', 'at', 'as', 'but', 'bar', 'of',
  'ad', 'an', 'ant', 'ark', 'art', 'bale', 'bank', 'bay', 'bin', 'bit', 'boy',
  'cam', 'can', 'cop', 'dam', 'din', 'dip', 'don', 'fail', 'far', 'fare',
  'file', 'fire', 'gel', 'had', 'hale', 'ham', 'has', 'hat', 'her', 'his',
  'hop', 'it', 'kale', 'karma', 'kin', 'mama', 'mat', 'meal', 'men', 'mine',
  'moral', 'nadir', 'net', 'nice', 'not', 'ok', 'papa', 'pare', 'pasta', 'pay',
  'post', 'pot', 'put', 'ram', 'ray', 'rest', 'roman', 'rot', 'salt', 'sap',
  'sat', 'set', 'site', 'size', 'sofa', 'son', 'soy', 'sure', 'tan', 'tar',
  'ten', 'tip', 'tire', 'ton', 'top', 'toy', 'us', 'yap', 'yay',
]);

interface ManualHomographEntry {
  trWord: string;
  enMeanings: string;
  description: string;
}

const MANUAL_EN_TR_HOMOGRAPH_ENTRIES: Record<string, ManualHomographEntry> = {
  pare: {
    trWord: 'pare',
    enMeanings: 'piece, bit, slice',
    description: 'parça, dilim (eski/edebi Türkçe)',
  },
  sat: {
    trWord: 'sat',
    enMeanings: 'sell',
    description: '"satmak" fiilinin emir kipi',
  },
  sofa: {
    trWord: 'sofa',
    enMeanings: 'hall, central hall, vestibule',
    description: 'sofa, geleneksel evlerde orta hol',
  },
  tar: {
    trWord: 'tar',
    enMeanings: 'tar (stringed instrument)',
    description: 'telli halk müziği aleti',
  },
  hop: {
    trWord: 'hop',
    enMeanings: 'whoa!, hey!, hold on!',
    description: '"hop!" ünlemi',
  },
  nice: {
    trWord: 'nice',
    enMeanings: 'many, numerous, so many',
    description: 'birçok, pek çok (ör. nice yıllara)',
  },
  men: {
    trWord: 'men',
    enMeanings: 'ban, forbid, prohibit',
    description: 'yasaklama, men etme',
  },
  rot: {
    trWord: 'rot',
    enMeanings: 'tie rod, steering rod',
    description: 'araçta rot (tekerlek bağlantısı)',
  },
  ray: {
    trWord: 'ray',
    enMeanings: 'rail, track',
    description: 'ray, demiryolu/tramvay rayı',
  },
  at: {
    trWord: 'at',
    enMeanings: 'horse',
    description: 'at (hayvan)',
  },
  son: {
    trWord: 'son',
    enMeanings: 'end, last, final',
    description: 'son, bitiş',
  },
  it: {
    trWord: 'it',
    enMeanings: 'dog, hound',
    description: 'köpek, it',
  },
  can: {
    trWord: 'can',
    enMeanings: 'soul, life, spirit; dear',
    description: 'can, yaşam; sevgili',
  },
  bin: {
    trWord: 'bin',
    enMeanings: 'thousand',
    description: 'bin (1000 sayısı)',
  },
  on: {
    trWord: 'on',
    enMeanings: 'ten',
    description: 'on (10 sayısı)',
  },
  but: {
    trWord: 'but',
    enMeanings: 'thigh, leg, drumstick',
    description: 'but (bacak / tavuk budu)',
  },
  pot: {
    trWord: 'pot',
    enMeanings: 'gaffe, blunder',
    description: 'pot (pot kırmak)',
  },
  an: {
    trWord: 'an',
    enMeanings: 'moment, instant',
    description: 'an, kısa zaman',
  },
  art: {
    trWord: 'art',
    enMeanings: 'back, rear',
    description: 'art, arka taraf',
  },
  has: {
    trWord: 'has',
    enMeanings: 'pure, genuine; specific to',
    description: 'has (saf, özgü)',
  },
  put: {
    trWord: 'put',
    enMeanings: 'idol',
    description: 'put',
  },
  ram: {
    trWord: 'ram',
    enMeanings: 'submissive, obedient',
    description: 'ram (itaatkâr, boyun eğen)',
  },
  size: {
    trWord: 'size',
    enMeanings: 'to you, for you',
    description: 'size (çoğul/resmi)',
  },
  tip: {
    trWord: 'tip',
    enMeanings: 'type, kind, appearance',
    description: 'tip, çeşit, dış görünüş',
  },
  us: {
    trWord: 'us',
    enMeanings: 'mind, reason, intellect',
    description: 'us, akıl',
  },
  site: {
    trWord: 'site',
    enMeanings: 'housing complex, website',
    description: 'site (konut / web sitesi)',
  },
  gel: {
    trWord: 'gel',
    enMeanings: 'come',
    description: "'gelmek' fiilinin emir kipi",
  },
  yap: {
    trWord: 'yap',
    enMeanings: 'do, make',
    description: "'yapmak' fiilinin emir kipi",
  },
  rest: {
    trWord: 'rest',
    enMeanings: 'all-in, bluff',
    description: 'rest çekmek, meydan okuma',
  },
  of: {
    trWord: 'of',
    enMeanings: 'ugh!, oh dear!, sigh',
    description: 'of! ünlemi (bıkkınlık, bezginlik)',
  },
  not: {
    trWord: 'not',
    enMeanings: 'note, memo, grade',
    description: 'not (yazılı not, sınav notu)',
  },
  sap: {
    trWord: 'sap',
    enMeanings: 'handle, stem, stalk',
    description: 'sap (alet sapı, bitki sapı)',
  },
  set: {
    trWord: 'set',
    enMeanings: 'barrier, embankment, wall',
    description: 'set (engel, toprak set/baraj)',
  },
  post: {
    trWord: 'post',
    enMeanings: 'animal hide, pelt, fur',
    description: 'post (hayvan postu, kürk)',
  },
  bar: {
    trWord: 'bar',
    enMeanings: 'bar, pub',
    description: 'bar (içkili mekân)',
  },
  bay: {
    trWord: 'bay',
    enMeanings: 'Mr., sir, gentleman',
    description: 'bay (beyefendi, hitap)',
  },
  dip: {
    trWord: 'dip',
    enMeanings: 'bottom, base, depth',
    description: 'dip (en alt kısım, taban)',
  },
  file: {
    trWord: 'file',
    enMeanings: 'net, mesh, hairnet',
    description: 'file (ağ, saç/alışveriş filesi)',
  },
  fire: {
    trWord: 'fire',
    enMeanings: 'loss, wastage, shrinkage',
    description: 'fire (eksilme, kayıp)',
  },
  hat: {
    trWord: 'hat',
    enMeanings: 'line, route; calligraphy',
    description: 'hat (otobüs/telefon hattı; hat sanatı)',
  },
  karma: {
    trWord: 'karma',
    enMeanings: 'mixed, combined, co-ed',
    description: 'karma (karışık, karma eğitim)',
  },
  mama: {
    trWord: 'mama',
    enMeanings: 'baby food, formula',
    description: 'mama (bebek maması)',
  },
  nadir: {
    trWord: 'nadir',
    enMeanings: 'rare, uncommon, scarce',
    description: 'nadir (seyrek, az bulunan)',
  },
  toy: {
    trWord: 'toy',
    enMeanings: 'inexperienced, green, immature',
    description: 'toy (acemi, deneyimsiz)',
  },
  tan: {
    trWord: 'tan',
    enMeanings: 'dawn, daybreak',
    description: 'tan (gün ağarması, şafak)',
  },
};

// Explicit Turkish token boundary delimiters (never uses JS \b)
const TR_HOMOGRAPH_BOUNDARY_SPLIT = /[\s,;()[\]{}/"'“”‘’!?:.]+/;

function toHomographTrLower(raw: string): string {
  return (raw || '').trim().toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
}

function stripOuterParenthetical(text: string): string {
  return text.replace(/^\([^)]*\)\s*/, '').replace(/\s*\([^)]*\)$/, '').trim();
}

function evaluateHomographTurkishSense(
  pieceRaw: string,
  queryTrLower: string
): { tier: 'exact' | 'token'; startsWithToken: boolean } | null {
  const pieceLower = pieceRaw.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
  if (!pieceLower) return null;
  const pieceClean = stripOuterParenthetical(pieceLower);
  if (pieceLower === queryTrLower || pieceClean === queryTrLower) {
    return { tier: 'exact', startsWithToken: true };
  }
  const tokens = pieceLower.split(TR_HOMOGRAPH_BOUNDARY_SPLIT).filter(Boolean);
  if (tokens.some((tok) => tok === queryTrLower)) {
    const cleanTokens = pieceClean.split(TR_HOMOGRAPH_BOUNDARY_SPLIT).filter(Boolean);
    return {
      tier: 'token',
      startsWithToken: tokens[0] === queryTrLower || cleanTokens[0] === queryTrLower,
    };
  }
  return null;
}

function hasAnyHomographTurkishMatchInMemory(
  queryTrLower: string,
  prepWords: WordEntry[],
  offlineItems: ReadonlyArray<{ w: string; wLower: string; pLabel: string; pos: PartOfSpeech; t: string }>
): boolean {
  if (!queryTrLower) return false;
  for (let i = 0; i < offlineItems.length; i++) {
    const t = offlineItems[i].t;
    if (!t) continue;
    const tLower = t.toLocaleLowerCase('tr-TR');
    if (!tLower.includes(queryTrLower)) continue;
    const pieces = t.split(/[,;]+/);
    for (let s = 0; s < pieces.length; s++) {
      if (evaluateHomographTurkishSense(pieces[s], queryTrLower)) {
        return true;
      }
    }
  }
  for (let i = 0; i < prepWords.length; i++) {
    const t = prepWords[i].trMeaning || prepWords[i].meaning || '';
    if (!t) continue;
    const tLower = t.toLocaleLowerCase('tr-TR');
    if (!tLower.includes(queryTrLower)) continue;
    const pieces = t.split(/[,;]+/);
    for (let s = 0; s < pieces.length; s++) {
      if (evaluateHomographTurkishSense(pieces[s], queryTrLower)) {
        return true;
      }
    }
  }
  return false;
}

function buildHomographOfflineWordEntry(item: {
  w: string;
  wLower: string;
  pLabel: string;
  pos: PartOfSpeech;
  t: string;
  isPatched?: boolean;
}): WordEntry {
  const shortType: PartOfSpeech =
    item.pos === 'adjective' ? 'adj' : item.pos === 'adverb' ? 'adv' : item.pos;
  return {
    id: `offline_${item.wLower.replace(/[^a-z0-9]/g, '_')}`,
    word: item.w,
    phonetic: undefined,
    partOfSpeech: item.pos,
    type: shortType,
    cefrLevel: 'Genel' as CefrLevel,
    level: 'Genel' as CefrLevel,
    trMeaning: item.t,
    meaning: item.t,
    enExample: '',
    exampleEn: '',
    trExample: '',
    exampleTr: '',
    academicNote: undefined,
    prepExamTip: undefined,
    collocations: undefined,
    isCustom: false,
    isFavorite: false,
    isGeneralDict: false,
    isOfflineDict: true,
    offlinePosLabel: item.pLabel,
    isOnlineDict: false,
    isPatched: Boolean(item.isPatched),
    status: 'calisiliyor',
  };
}

function buildHomographTurkishRows(
  queryTrLower: string,
  prepWords: WordEntry[],
  offlineItems: ReadonlyArray<{
    w: string;
    wLower: string;
    pLabel: string;
    pos: PartOfSpeech;
    t: string;
    isPatched?: boolean;
  }>,
  hydrate: (entry: WordEntry) => WordEntry
): TurkishGroupedRow[] {
  if (!queryTrLower) return [];

  interface HomographCandidate {
    entry: WordEntry;
    isAcademic: boolean;
    isPatched: boolean;
    senseIndex: number;
    startsWithToken: boolean;
  }

  interface HomographGroupAcc {
    key: string;
    displayTr: string;
    hasAcademic: boolean;
    hasPatched: boolean;
    startsWithToken: boolean;
    wordsByEnKey: Map<string, HomographCandidate>;
  }

  const exactGroups = new Map<string, HomographGroupAcc>();
  const tokenGroups = new Map<string, HomographGroupAcc>();

  const addToBucket = (
    bucket: Map<string, HomographGroupAcc>,
    piece: string,
    entry: WordEntry,
    isAcademic: boolean,
    senseIndex: number,
    startsWithToken: boolean
  ) => {
    const groupKey = toHomographTrLower(piece);
    const enKey = toEnglishLower((entry.word || '').trim());
    if (!groupKey || !enKey) return;
    const isPatched = Boolean(entry.isPatched);

    let acc = bucket.get(groupKey);
    if (!acc) {
      acc = {
        key: groupKey,
        displayTr: piece,
        hasAcademic: isAcademic,
        hasPatched: isPatched,
        startsWithToken,
        wordsByEnKey: new Map(),
      };
      bucket.set(groupKey, acc);
    } else {
      if (isAcademic) acc.hasAcademic = true;
      if (isPatched) acc.hasPatched = true;
      if (startsWithToken) acc.startsWithToken = true;
    }

    const existing = acc.wordsByEnKey.get(enKey);
    if (
      !existing ||
      (isPatched && !existing.isPatched) ||
      (isPatched === existing.isPatched &&
        ((isAcademic && !existing.isAcademic) ||
          (isAcademic === existing.isAcademic && senseIndex < existing.senseIndex)))
    ) {
      acc.wordsByEnKey.set(enKey, {
        entry,
        isAcademic,
        isPatched,
        senseIndex,
        startsWithToken,
      });
    }
  };

  const processRecord = (
    rawMeaning: string,
    getEntry: () => WordEntry,
    isAcademic: boolean
  ) => {
    if (!rawMeaning) return;
    const rawLower = rawMeaning.toLocaleLowerCase('tr-TR');
    if (!rawLower.includes(queryTrLower)) return;

    const pieces = rawMeaning.split(/[,;]+/);
    let entryCache: WordEntry | null = null;
    for (let sIdx = 0; sIdx < pieces.length; sIdx++) {
      const piece = pieces[sIdx].trim().replace(/\s+/g, ' ');
      if (!piece) continue;
      const evalRes = evaluateHomographTurkishSense(piece, queryTrLower);
      if (!evalRes) continue;
      if (!entryCache) entryCache = getEntry();
      if (evalRes.tier === 'exact') {
        addToBucket(exactGroups, piece, entryCache, isAcademic, sIdx, true);
      } else {
        addToBucket(tokenGroups, piece, entryCache, isAcademic, sIdx, evalRes.startsWithToken);
      }
    }
  };

  for (let i = 0; i < prepWords.length; i++) {
    const w = prepWords[i];
    processRecord(w.trMeaning || w.meaning || '', () => w, true);
  }

  for (let i = 0; i < offlineItems.length; i++) {
    const item = offlineItems[i];
    processRecord(item.t, () => hydrate(buildHomographOfflineWordEntry(item)), false);
  }

  // Strict priority: (a) standalone exact Turkish meanings first; (b) independent token/phrase matches ONLY if (a) is empty
  const chosenBucket = exactGroups.size > 0 ? exactGroups : tokenGroups;
  const matchTier: 1 | 2 = exactGroups.size > 0 ? 1 : 2;

  const rows: (TurkishGroupedRow & { _startsWithToken: boolean })[] = [];
  for (const acc of chosenBucket.values()) {
    const sortedWords = Array.from(acc.wordsByEnKey.values()).sort((a, b) => {
      if (a.isPatched !== b.isPatched) return a.isPatched ? -1 : 1;
      if (a.isAcademic !== b.isAcademic) return a.isAcademic ? -1 : 1;
      const aPrimary = a.senseIndex === 0 ? 0 : a.senseIndex === 1 ? 1 : 2;
      const bPrimary = b.senseIndex === 0 ? 0 : b.senseIndex === 1 ? 1 : 2;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      const aIsCleanWord = !a.entry.word.trim().includes(' ') && !a.entry.word.trim().endsWith('-');
      const bIsCleanWord = !b.entry.word.trim().includes(' ') && !b.entry.word.trim().endsWith('-');
      if (aIsCleanWord !== bIsCleanWord) return aIsCleanWord ? -1 : 1;
      const lenDiff = a.entry.word.trim().length - b.entry.word.trim().length;
      if (lenDiff !== 0) return lenDiff;
      return a.entry.word.trim().localeCompare(b.entry.word.trim(), 'en', { sensitivity: 'base' });
    });

    rows.push({
      key: `homograph_${acc.key}`,
      displayTr: acc.displayTr,
      words: sortedWords.map((r) => r.entry),
      matchTier,
      isExactDiacritic: true,
      hasAcademic: acc.hasAcademic,
      isPatched: acc.hasPatched,
      _startsWithToken: acc.startsWithToken,
    });
  }

  rows.sort((a, b) => {
    if (Boolean(a.isPatched) !== Boolean(b.isPatched)) return a.isPatched ? -1 : 1;
    if (a._startsWithToken !== b._startsWithToken) return a._startsWithToken ? -1 : 1;
    if (a.hasAcademic !== b.hasAcademic) return a.hasAcademic ? -1 : 1;
    const lenDiff = a.displayTr.length - b.displayTr.length;
    if (lenDiff !== 0) return lenDiff;
    return a.displayTr.localeCompare(b.displayTr, 'tr', { sensitivity: 'base' });
  });

  return rows.map(({ _startsWithToken: _, ...row }) => row);
}

const extractBulletItems = (text: string): string[] | null => {
  if (!text || !text.includes('•')) return null;
  const items = text
    .split('•')
    .map((part) => part.trim())
    .filter(Boolean);
  return items.length > 0 ? items : null;
};

const matchesPartOfSpeechFilter = (item: WordEntry, filter: PosFilter): boolean => {
  if (filter === 'all') return true;
  const pos = item.partOfSpeech;
  const type = item.type;
  if (pos === filter || type === filter) return true;
  if (filter === 'adjective') return pos === 'adj' || type === 'adj';
  if (filter === 'adverb') return pos === 'adv' || type === 'adv';
  return false;
};

const MAX_OFFLINE_TR_RAW_SCAN_RECORDS = 300;
const MAX_OFFLINE_TR_SECONDARY_CANDIDATES = 32;

/**
 * Pure synchronous in-memory Tier 2 (sozluk.json) TR->EN candidate collector.
 * Zero fetch() calls, zero useEffect loops, strict 300-record cap.
 * Splits Turkish meanings outside parentheses, prioritizes exact === and direct startsWith
 * matches using Turkish-locale normalization (İ/i, I/ı preserved), and only returns secondary
 * containing matches when 0 direct matches exist.
 */
function collectInMemoryOfflineTurkishCandidates(
  rawQuery: string,
  offlineItems: ReadonlyArray<{
    w: string;
    wLower: string;
    pLabel: string;
    pos: PartOfSpeech;
    t: string;
    isPatched?: boolean;
  }>,
  posFilter: PosFilter,
  excludeWordSet: Set<string>,
  hydrate: (entry: WordEntry) => WordEntry,
  maxRawRecords: number = MAX_OFFLINE_TR_RAW_SCAN_RECORDS,
  patchedItems: ReadonlyArray<{
    w: string;
    wLower: string;
    pLabel: string;
    pos: PartOfSpeech;
    t: string;
    isPatched?: boolean;
  }> = []
): WordEntry[] {
  const trimmed = rawQuery.trim();
  if (!trimmed || (offlineItems.length === 0 && patchedItems.length === 0)) return [];

  const queryTrLower = toTurkishLower(trimmed);
  const normQuery = normalizeForSearch(trimmed);
  if (!queryTrLower && !normQuery) return [];

  const queryHasTurkish = hasTurkishSpecificChars(trimmed);

  type OfflineItemLike = {
    w: string;
    wLower: string;
    pLabel: string;
    pos: PartOfSpeech;
    t: string;
    isPatched?: boolean;
  };

  const evaluateItemTier = (item: OfflineItemLike): 0 | 1 | 2 | 3 => {
    if (!item.t) return 0;
    if (excludeWordSet.has(item.wLower)) return 0;

    if (posFilter !== 'all') {
      const itemPos = item.pos;
      const matchesPos =
        itemPos === posFilter ||
        (posFilter === 'adjective' && itemPos === 'adj') ||
        (posFilter === 'adverb' && itemPos === 'adv');
      if (!matchesPos) return 0;
    }

    const tTrLower = toTurkishLower(item.t);
    if (queryHasTurkish) {
      if (!tTrLower.includes(queryTrLower)) return 0;
    } else if (!tTrLower.includes(queryTrLower)) {
      const tNorm = normalizeForSearch(item.t);
      if (!normQuery || !tNorm.includes(normQuery)) return 0;
    }

    const pieces = splitTurkishSensesOutsideParens(item.t);
    let bestTier: 0 | 1 | 2 | 3 = 0;

    for (let s = 0; s < pieces.length; s++) {
      const piece = pieces[s];
      const pieceLower = toTurkishLower(piece);
      if (!pieceLower) continue;
      const pieceCleanLower = pieceLower.replace(/^\([^)]*\)\s*/, '').trim();

      if (pieceLower === queryTrLower || pieceCleanLower === queryTrLower) {
        return 1;
      }

      if (pieceLower.startsWith(queryTrLower) || pieceCleanLower.startsWith(queryTrLower)) {
        if (bestTier === 0 || bestTier > 2) bestTier = 2;
        continue;
      }

      if (!queryHasTurkish && normQuery) {
        const pieceNorm = normalizeForSearch(piece);
        const pieceCleanNorm = normalizeForSearch(piece.replace(/^\([^)]*\)\s*/, '').trim());
        if (pieceNorm === normQuery || pieceCleanNorm === normQuery) {
          return 1;
        }
        if (pieceNorm.startsWith(normQuery) || pieceCleanNorm.startsWith(normQuery)) {
          if (bestTier === 0 || bestTier > 2) bestTier = 2;
          continue;
        }
        if (bestTier === 0 && (pieceNorm.includes(normQuery) || pieceLower.includes(queryTrLower))) {
          bestTier = 3;
        }
      } else if (bestTier === 0 && pieceLower.includes(queryTrLower)) {
        bestTier = 3;
      }
    }

    return bestTier;
  };

  // Always collect patched items first (exempt from the 300-record scan cap)
  const patchedExactItems: OfflineItemLike[] = [];
  const patchedStartsWithItems: OfflineItemLike[] = [];
  const patchedSecondaryItems: OfflineItemLike[] = [];
  const patchedSeen = new Set<string>();

  for (let i = 0; i < patchedItems.length; i++) {
    const item = patchedItems[i];
    const bestTier = evaluateItemTier(item);
    if (bestTier === 0) continue;
    patchedSeen.add(item.wLower);
    if (bestTier === 1) {
      patchedExactItems.push(item);
    } else if (bestTier === 2) {
      patchedStartsWithItems.push(item);
    } else {
      patchedSecondaryItems.push(item);
    }
  }

  const exactItems: OfflineItemLike[] = [];
  const startsWithItems: OfflineItemLike[] = [];
  const secondaryItems: OfflineItemLike[] = [];

  for (let i = 0; i < offlineItems.length; i++) {
    const item = offlineItems[i];
    if (patchedSeen.has(item.wLower)) continue;
    const bestTier = evaluateItemTier(item);
    if (bestTier === 0) continue;

    if (bestTier === 1) {
      if (exactItems.length < maxRawRecords) {
        exactItems.push(item);
      }
      if (exactItems.length >= maxRawRecords) {
        break;
      }
    } else if (bestTier === 2) {
      if (startsWithItems.length < maxRawRecords) {
        startsWithItems.push(item);
      }
    } else if (
      bestTier === 3 &&
      patchedExactItems.length === 0 &&
      patchedStartsWithItems.length === 0 &&
      exactItems.length === 0 &&
      startsWithItems.length === 0 &&
      secondaryItems.length < MAX_OFFLINE_TR_SECONDARY_CANDIDATES
    ) {
      secondaryItems.push(item);
    }
  }

  const hasDirect =
    patchedExactItems.length > 0 ||
    patchedStartsWithItems.length > 0 ||
    exactItems.length > 0 ||
    startsWithItems.length > 0;

  const selectedRaw = hasDirect
    ? [
        ...patchedExactItems,
        ...patchedStartsWithItems,
        ...[...exactItems, ...startsWithItems].slice(0, maxRawRecords),
      ]
    : [...patchedSecondaryItems, ...secondaryItems.slice(0, MAX_OFFLINE_TR_SECONDARY_CANDIDATES)];

  return selectedRaw.map((item) => hydrate(buildHomographOfflineWordEntry(item)));
}

interface DictionaryViewProps {
  words: WordEntry[];
  onToggleFavorite: (id: string, fallbackEntry?: WordEntry) => void;
  onAddWordsToFavorites?: (wordIds: string[], fallbackEntries?: WordEntry[]) => void;
  onUpdateStatus?: (id: string, status: WordStatus) => void;
  onPracticeWord?: (word: WordEntry) => void;
}

export const DictionaryView: React.FC<DictionaryViewProps> = ({
  words,
  onToggleFavorite,
  onAddWordsToFavorites,
  onUpdateStatus,
  onPracticeWord,
}) => {
  // Track background async load state of external public/sozluk.json offline dictionary
  const [isOfflineDictLoaded, setIsOfflineDictLoaded] = useState(() =>
    offlineDictionary.getIsLoaded()
  );
  const [wordPatchVersion, setWordPatchVersion] = useState(() => getWordPatchesVersion());

  useEffect(() => {
    ensureOfflineDictionaryLoaded();
    return offlineDictionary.subscribe(() => {
      setIsOfflineDictLoaded(offlineDictionary.getIsLoaded());
    });
  }, []);

  useEffect(() => {
    const syncPatchState = () => {
      setWordPatchVersion(getWordPatchesVersion());
    };

    const unsubscribe = subscribeWordPatches(syncPatchState);

    const handlePatchesUpdated = () => {
      syncPatchState();
      // Silently refresh any currently focused dropdown card or open detail modal without touching searchQuery/cursor
      setSelectedDropdownItem((prev) => {
        if (!prev) return prev;
        const patchedWord = applyPatchToWordEntry(prev.word);
        if (!patchedWord) return null;
        const patchedSiblings = prev.siblingWords
          ? prev.siblingWords
              .map((sib) => applyPatchToWordEntry(sib))
              .filter((sib): sib is WordEntry => sib !== null)
          : undefined;
        return {
          ...prev,
          word: patchedWord,
          siblingWords: patchedSiblings,
        };
      });
      setDetailModalState((prev) => {
        if (!prev) return prev;
        const patchedWord = applyPatchToWordEntry(prev.word);
        if (!patchedWord) return null;
        const patchedSiblings = prev.siblingWords
          ? prev.siblingWords
              .map((sib) => applyPatchToWordEntry(sib))
              .filter((sib): sib is WordEntry => sib !== null)
          : undefined;
        return {
          ...prev,
          word: patchedWord,
          siblingWords: patchedSiblings,
        };
      });
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(WORD_PATCHES_UPDATED_EVENT, handlePatchesUpdated);
    }

    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener(WORD_PATCHES_UPDATED_EVENT, handlePatchesUpdated);
      }
    };
  }, []);

  // Live Prep Card words (excluding any bookmarked offline/online entries) with live word patches applied
  const prepCardWords = useMemo(() => {
    const out: WordEntry[] = [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (
        w.isOfflineDict ||
        w.id.startsWith('offline_') ||
        w.isOnlineDict ||
        w.id.startsWith('online_')
      ) {
        continue;
      }
      const patched = applyPatchToWordEntry(w);
      if (patched) {
        out.push(patched);
      }
    }
    return out;
  }, [words, wordPatchVersion]);

  const prepCardWordSet = useMemo(() => {
    const set = new Set<string>(PREP_CARD_WORD_SET);
    for (const w of prepCardWords) {
      if (w.word) set.add(toEnglishLower(w.word.trim()));
      if (Array.isArray(w.variants)) {
        for (const v of w.variants) {
          if (v) set.add(toEnglishLower(v.trim()));
        }
      }
    }
    return set;
  }, [prepCardWords]);

  const [searchQuery, setSearchQuery] = useState('');
  const [manualDirection, setManualDirection] = useState<SearchDirection | null>(null);
  const [homographTrModeWord, setHomographTrModeWord] = useState<string | null>(null);
  const [cefrFilter, setCefrFilter] = useState<CefrFilter>('Tümü');
  const [posFilter, setPosFilter] = useState<PosFilter>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ogrenildi' | 'calisiliyor'>('all');

  // Live dark/light mode tracking for high-contrast split table & modal rendering
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.classList.contains('dark');
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const rootEl = document.documentElement;
    const syncTheme = () => setIsDarkMode(rootEl.classList.contains('dark'));
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(rootEl, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  // Detail modal state (supports both EN->TR single words and TR->EN grouped English synonyms)
  const [detailModalState, setDetailModalState] = useState<{
    word: WordEntry;
    groupLabel?: string;
    siblingWords?: WordEntry[];
  } | null>(null);

  // Tier 3 Online Dictionary Fallback states (EN->TR only)
  const [onlineResults, setOnlineResults] = useState<WordEntry[]>([]);
  const [isOnlineLoading, setIsOnlineLoading] = useState(false);
  const [onlineErrorReason, setOnlineErrorReason] = useState<'offline' | 'not_found' | 'network_error' | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [searchSubmitCount, setSearchSubmitCount] = useState(0);
  const forceImmediateRef = useRef(false);

  // Progressive batch rendering, audio speaking state & floating live results overlay state
  const [visibleBatchCount, setVisibleBatchCount] = useState(30);
  const [activeRowIndex, setActiveRowIndex] = useState<number>(-1);
  const [isFloatingOpen, setIsFloatingOpen] = useState<boolean>(false);
  const [selectedDropdownItem, setSelectedDropdownItem] = useState<{
    word: WordEntry;
    groupLabel?: string;
    siblingWords?: WordEntry[];
  } | null>(null);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);

  const handleSpeakCardText = (text: string, key: string) => {
    setSpeakingKey(key);
    speakText(text, 'en-US', 0.95, () => {
      setSpeakingKey(null);
    });
  };

  const inputRef = useRef<HTMLInputElement>(null);
  const searchFormRef = useRef<HTMLFormElement>(null);
  const searchBoxContainerRef = useRef<HTMLDivElement>(null);
  const shouldClearOnNextTapRef = useRef<boolean>(false);

  // Completely isolated Dictionary Voice Search state & refs (never shared with SpeakingPractice)
  const [micLang, setMicLang] = useState<SearchVoiceLang>('en-US');
  const [isSearchListening, setIsSearchListening] = useState<boolean>(false);
  const [isRetryingTurkish, setIsRetryingTurkish] = useState<boolean>(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const searchRecognitionRef = useRef<SearchSpeechRecognitionInstance | null>(null);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchCancelledRef = useRef<boolean>(false);
  const hasRetriedTurkishRef = useRef<boolean>(false);
  const userSelectedMicLangRef = useRef<SearchVoiceLang>('en-US');
  const iosLatestTranscriptRef = useRef<string>('');
  const pendingTurkishRetryRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  const voiceLookupSnapshotRef = useRef({
    prepCardWords,
    prepCardWordSet,
    cefrFilter,
    posFilter,
    statusFilter,
  });
  voiceLookupSnapshotRef.current = {
    prepCardWords,
    prepCardWordSet,
    cefrFilter,
    posFilter,
    statusFilter,
  };

  const clearSearchTimeout = () => {
    if (searchTimeoutRef.current !== null) {
      clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = null;
    }
  };

  const showVoiceNotice = (message: string) => {
    if (!isMountedRef.current) return;
    if (voiceNoticeTimerRef.current !== null) {
      clearTimeout(voiceNoticeTimerRef.current);
      voiceNoticeTimerRef.current = null;
    }
    setVoiceNotice(message);
    voiceNoticeTimerRef.current = setTimeout(() => {
      voiceNoticeTimerRef.current = null;
      if (isMountedRef.current) {
        setVoiceNotice(null);
      }
    }, 4000);
  };

  const stopSearchRecognition = (markCancelled = true) => {
    if (markCancelled) {
      searchCancelledRef.current = true;
    }
    pendingTurkishRetryRef.current = false;
    iosLatestTranscriptRef.current = '';
    clearSearchTimeout();

    const activeRec = searchRecognitionRef.current;
    searchRecognitionRef.current = null;
    if (activeRec) {
      try {
        activeRec.onresult = null;
        activeRec.onerror = null;
        activeRec.onend = null;
        activeRec.abort();
      } catch {
        // ignore abort exceptions
      }
    }

    if (isMountedRef.current) {
      setIsSearchListening(false);
      setIsRetryingTurkish(false);
    }
  };

  // Unmount cleanup for isolated Dictionary Voice Search
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (voiceNoticeTimerRef.current !== null) {
        clearTimeout(voiceNoticeTimerRef.current);
        voiceNoticeTimerRef.current = null;
      }
      stopSearchRecognition(true);
    };
  }, []);

  // Restore default İNG label when search box is cleared and user did not manually pick TUR
  useEffect(() => {
    if (searchQuery === '' && !isSearchListening && !pendingTurkishRetryRef.current) {
      if (userSelectedMicLangRef.current !== 'tr-TR') {
        setMicLang('en-US');
      }
      hasRetriedTurkishRef.current = false;
      setIsRetryingTurkish(false);
    }
  }, [searchQuery, isSearchListening]);

  // Synchronous local dictionary match check (Tier 1 + Tier 2) for 1-time automatic Turkish fallback
  const hasLocalDictionaryMatches = (trimmedQuery: string): boolean => {
    if (!trimmedQuery) return false;
    const snap = voiceLookupSnapshotRef.current;
    const canUseOfflineDict = snap.cefrFilter === 'Tümü' && snap.statusFilter === 'all';
    const filteredPrep = snap.prepCardWords.filter((item) => {
      if (snap.cefrFilter !== 'Tümü') {
        if (snap.cefrFilter === 'A1-A2') {
          if (item.cefrLevel !== 'A1' && item.cefrLevel !== 'A2') return false;
        } else if (snap.cefrFilter === 'B1-B2') {
          if (item.cefrLevel !== 'B1' && item.cefrLevel !== 'B2') return false;
        } else if (item.cefrLevel !== snap.cefrFilter) {
          return false;
        }
      }
      if (!matchesPartOfSpeechFilter(item, snap.posFilter)) return false;
      if (snap.statusFilter !== 'all' && item.status !== snap.statusFilter) return false;
      return true;
    });

    const detectedDir = detectSearchDirection(trimmedQuery, snap.prepCardWords, snap.prepCardWordSet);

    if (detectedDir === 'tr-en') {
      const prepTr = buildTurkishGroupedResults(trimmedQuery, filteredPrep, [], snap.prepCardWordSet);
      if (prepTr.length > 0) return true;
      if (canUseOfflineDict) {
        const exactTr = findExactOfflineTurkishInMemory(trimmedQuery, snap.prepCardWordSet);
        if (exactTr && matchesPartOfSpeechFilter(exactTr, snap.posFilter)) return true;
        const offlineTr = searchOfflineDictionaryTurkish(trimmedQuery, 20, snap.prepCardWordSet).filter(
          (item) => matchesPartOfSpeechFilter(item, snap.posFilter)
        );
        if (offlineTr.length > 0) return true;
      }
      return false;
    }

    const queryEnLower = toEnglishLower(trimmedQuery);
    const normQuery = normalizeForSearch(trimmedQuery);
    const queryTokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];
    const isMultiWord = queryTokens.length > 1;

    const hasPrepEn = filteredPrep.some((item) => {
      const idx = getWordSearchIndex(item);
      const itemEnLower = toEnglishLower((item.word || '').trim());
      if (
        itemEnLower === queryEnLower ||
        itemEnLower.startsWith(queryEnLower) ||
        idx.wordLower.startsWith(queryEnLower) ||
        idx.wordNorm.startsWith(normQuery) ||
        idx.variantLowers.some((vl) => vl === queryEnLower || vl.startsWith(queryEnLower)) ||
        (normQuery !== '' && idx.variantNorms.some((vn) => vn.startsWith(normQuery)))
      ) {
        return true;
      }
      if (isMultiWord) {
        return queryTokens.every((qt) => idx.wordTokens.some((wt) => wt.startsWith(qt)));
      }
      return false;
    });
    if (hasPrepEn) return true;

    if (canUseOfflineDict) {
      const exactEn = findExactOfflineWordInMemory(trimmedQuery, snap.prepCardWordSet);
      if (exactEn && matchesPartOfSpeechFilter(exactEn, snap.posFilter)) return true;
      const offlineEn = searchOfflineDictionaryEnglish(trimmedQuery, 15, snap.prepCardWordSet).filter(
        (item) => matchesPartOfSpeechFilter(item, snap.posFilter)
      );
      if (offlineEn.length > 0) return true;
    }
    return false;
  };

  const startVoiceSearch = (langToUse: SearchVoiceLang, isRetryAttempt = false) => {
    const SpeechRecognitionCtor: SearchSpeechRecognitionConstructor | undefined =
      typeof window !== 'undefined'
        ? ((window as unknown as {
            SpeechRecognition?: SearchSpeechRecognitionConstructor;
            webkitSpeechRecognition?: SearchSpeechRecognitionConstructor;
          }).SpeechRecognition ||
          (window as unknown as {
            webkitSpeechRecognition?: SearchSpeechRecognitionConstructor;
          }).webkitSpeechRecognition)
        : undefined;

    if (!SpeechRecognitionCtor) {
      showVoiceNotice(
        "Bu tarayıcıda sesli arama desteklenmiyor. iPhone'da Safari veya Android'de Chrome kullanabilirsiniz."
      );
      return;
    }

    ensureOfflineDictionaryLoaded();

    // Safely detach any previous instance before creating a fresh one
    stopSearchRecognition(false);

    const isIOSDevice =
      typeof navigator !== 'undefined' &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

    searchCancelledRef.current = false;
    pendingTurkishRetryRef.current = false;
    iosLatestTranscriptRef.current = '';
    if (!isRetryAttempt) {
      hasRetriedTurkishRef.current = false;
    }

    let handledResult = false;
    const recognition = new SpeechRecognitionCtor();
    searchRecognitionRef.current = recognition;
    recognition.lang = langToUse;
    recognition.continuous = false;
    recognition.interimResults = isIOSDevice;
    recognition.maxAlternatives = 1;

    const commitTranscript = (rawTranscript: string) => {
      const cleaned = rawTranscript
        .trim()
        .replace(/[.,?!]+$/g, '')
        .trim();

      if (!cleaned) {
        if (isRetryAttempt) {
          setMicLang(userSelectedMicLangRef.current);
          hasRetriedTurkishRef.current = false;
        }
        return;
      }

      if (
        langToUse === 'en-US' &&
        !isRetryAttempt &&
        !hasRetriedTurkishRef.current &&
        !hasLocalDictionaryMatches(cleaned)
      ) {
        hasRetriedTurkishRef.current = true;
        pendingTurkishRetryRef.current = true;
        shouldClearOnNextTapRef.current = false;
        setSearchQuery('');
        setManualDirection(null);
        setIsFloatingOpen(false);
        setSelectedDropdownItem(null);
        setOnlineResults([]);
        setOnlineErrorReason(null);
        setMicLang('tr-TR');
        setIsRetryingTurkish(true);
        return;
      }

      shouldClearOnNextTapRef.current = false;
      setManualDirection(null);
      setSelectedDropdownItem(null);
      setOnlineResults([]);
      setOnlineErrorReason(null);
      setSearchQuery(cleaned);
      setIsFloatingOpen(true);
      setActiveRowIndex(-1);
      hasRetriedTurkishRef.current = false;
      setIsRetryingTurkish(false);
      if (userSelectedMicLangRef.current !== 'tr-TR') {
        setMicLang('en-US');
      }
    };

    recognition.onresult = (event: SearchSpeechRecognitionEvent) => {
      if (searchRecognitionRef.current !== recognition || searchCancelledRef.current) return;
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        const alt = event.results[i]?.[0];
        if (alt?.transcript) {
          transcript += (transcript ? ' ' : '') + alt.transcript;
        }
      }

      if (isIOSDevice) {
        iosLatestTranscriptRef.current = transcript;
        return;
      }

      if (handledResult) return;
      handledResult = true;
      commitTranscript(transcript);
    };

    recognition.onerror = (event: SearchSpeechRecognitionErrorEvent) => {
      if (searchRecognitionRef.current !== recognition) return;
      clearSearchTimeout();
      searchRecognitionRef.current = null;
      pendingTurkishRetryRef.current = false;
      iosLatestTranscriptRef.current = '';

      if (!isMountedRef.current) return;
      setIsSearchListening(false);
      setIsRetryingTurkish(false);

      const errCode = event?.error || '';

      if (isRetryAttempt) {
        setMicLang(userSelectedMicLangRef.current);
        hasRetriedTurkishRef.current = false;
        if (!searchCancelledRef.current) {
          showVoiceNotice(
            'Eşleşme bulunamadı. Türkçe aramak için TUR seçip mikrofona tekrar dokunun.'
          );
        }
        return;
      }

      if (errCode === 'aborted' || searchCancelledRef.current) {
        return;
      }

      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        showVoiceNotice(
          "Sesli arama için mikrofon izni verin. iPhone'da Safari kullanın ve Ayarlar > Genel > Klavye > Dikte seçeneğini açın."
        );
      }
    };

    recognition.onend = () => {
      if (searchRecognitionRef.current !== recognition) return;
      clearSearchTimeout();
      searchRecognitionRef.current = null;

      if (!isMountedRef.current) return;

      if (isIOSDevice && !searchCancelledRef.current && !handledResult) {
        const captured = iosLatestTranscriptRef.current.trim();
        iosLatestTranscriptRef.current = '';
        if (captured) {
          handledResult = true;
          commitTranscript(captured);
        }
      }

      if (pendingTurkishRetryRef.current && !searchCancelledRef.current) {
        pendingTurkishRetryRef.current = false;
        startVoiceSearch('tr-TR', true);
        return;
      }

      setIsSearchListening(false);
      setIsRetryingTurkish(false);

      if (isRetryAttempt) {
        setMicLang(userSelectedMicLangRef.current);
        hasRetriedTurkishRef.current = false;
        if (!handledResult && !searchCancelledRef.current) {
          showVoiceNotice(
            'Eşleşme bulunamadı. Türkçe aramak için TUR seçip mikrofona tekrar dokunun.'
          );
        }
      } else if (userSelectedMicLangRef.current !== 'tr-TR') {
        setMicLang('en-US');
      }
    };

    // 8-second safety timeout: abort and reset pulse if listening hangs
    clearSearchTimeout();
    searchTimeoutRef.current = setTimeout(() => {
      if (searchRecognitionRef.current !== recognition) return;
      clearSearchTimeout();
      try {
        recognition.abort();
      } catch {
        // ignore
      }
      if (searchRecognitionRef.current === recognition) {
        searchRecognitionRef.current = null;
      }
      pendingTurkishRetryRef.current = false;
      iosLatestTranscriptRef.current = '';
      if (isMountedRef.current) {
        setIsSearchListening(false);
        setIsRetryingTurkish(false);
        if (isRetryAttempt) {
          setMicLang(userSelectedMicLangRef.current);
          hasRetriedTurkishRef.current = false;
          showVoiceNotice(
            'Eşleşme bulunamadı. Türkçe aramak için TUR seçip mikrofona tekrar dokunun.'
          );
        }
      }
    }, 8000);

    try {
      setVoiceNotice(null);
      setIsSearchListening(true);
      setIsRetryingTurkish(isRetryAttempt);
      recognition.start();
    } catch {
      clearSearchTimeout();
      if (searchRecognitionRef.current === recognition) {
        searchRecognitionRef.current = null;
      }
      pendingTurkishRetryRef.current = false;
      iosLatestTranscriptRef.current = '';
      setIsSearchListening(false);
      setIsRetryingTurkish(false);
      if (isRetryAttempt) {
        setMicLang(userSelectedMicLangRef.current);
        hasRetriedTurkishRef.current = false;
        showVoiceNotice(
          'Eşleşme bulunamadı. Türkçe aramak için TUR seçip mikrofona tekrar dokunun.'
        );
      } else {
        showVoiceNotice(
          "Sesli arama için mikrofon izni verin. iPhone'da Safari kullanın ve Ayarlar > Genel > Klavye > Dikte seçeneğini açın."
        );
      }
    }
  };

  const handleMicButtonClick = () => {
    if (isSearchListening) {
      stopSearchRecognition(true);
      if (userSelectedMicLangRef.current !== 'tr-TR') {
        setMicLang('en-US');
      }
      hasRetriedTurkishRef.current = false;
      return;
    }
    startVoiceSearch(micLang, false);
  };

  const handleToggleMicLang = () => {
    if (isSearchListening) {
      stopSearchRecognition(true);
    }
    setMicLang((prev) => {
      const next: SearchVoiceLang = prev === 'en-US' ? 'tr-TR' : 'en-US';
      userSelectedMicLangRef.current = next;
      hasRetriedTurkishRef.current = false;
      return next;
    });
  };

  // Dismiss floating live results overlay when tapping/clicking outside search bar + floating list
  useEffect(() => {
    if (!isFloatingOpen) return;
    const handlePointerOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (searchFormRef.current && !searchFormRef.current.contains(target)) {
        setIsFloatingOpen(false);
        setActiveRowIndex(-1);
      }
    };
    document.addEventListener('mousedown', handlePointerOutside);
    document.addEventListener('touchstart', handlePointerOutside, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handlePointerOutside);
      document.removeEventListener('touchstart', handlePointerOutside);
    };
  }, [isFloatingOpen]);

  // Track live browser online/offline state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Live lookup of saved Defterim words & statuses so every offline/online/modal entry stays in sync
  const savedWordsLookup = useMemo(() => {
    const byId = new Map<string, WordEntry>();
    const byWordLower = new Map<string, WordEntry>();
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      byId.set(w.id, w);
      const key = toEnglishLower((w.word || '').trim());
      if (key) {
        const existing = byWordLower.get(key);
        if (!existing || (w.isFavorite && !existing.isFavorite)) {
          byWordLower.set(key, w);
        }
      }
    }
    return { byId, byWordLower };
  }, [words]);

  const hydrateEntry = (entry: WordEntry): WordEntry => {
    const byIdMatch = savedWordsLookup.byId.get(entry.id);
    if (byIdMatch) {
      if (entry.isOfflineDict || entry.isOnlineDict) {
        return {
          ...entry,
          id: byIdMatch.id,
          isFavorite: byIdMatch.isFavorite,
          status: byIdMatch.status || entry.status,
        };
      }
      return applyPatchToWordEntry(byIdMatch) ?? byIdMatch;
    }
    const key = toEnglishLower((entry.word || '').trim());
    const byWordMatch = key ? savedWordsLookup.byWordLower.get(key) : undefined;
    if (byWordMatch) {
      if (entry.isOfflineDict || entry.isOnlineDict) {
        return {
          ...entry,
          id: byWordMatch.id,
          isFavorite: byWordMatch.isFavorite,
          status: byWordMatch.status || entry.status,
        };
      }
      return applyPatchToWordEntry(byWordMatch) ?? byWordMatch;
    }
    return entry;
  };

  // Auto-detect search direction (EN->TR vs TR->EN) unless manually toggled
  const autoDirection = useMemo<SearchDirection>(
    () => detectSearchDirection(searchQuery, prepCardWords, prepCardWordSet),
    [searchQuery, prepCardWords, prepCardWordSet, isOfflineDictLoaded, wordPatchVersion]
  );

  const effectiveDirection: SearchDirection = manualDirection ?? autoDirection;

  // Homograph detection strictly via Turkish locale lowercase (keeps "iş" separate from "is")
  const homographQueryKey = toHomographTrLower(searchQuery);
  const isHomographInSet = Boolean(homographQueryKey && EN_TR_HOMOGRAPHS.has(homographQueryKey));
  const manualHomographEntry = isHomographInSet
    ? MANUAL_EN_TR_HOMOGRAPH_ENTRIES[homographQueryKey] || null
    : null;
  const isHomographTrModeActive = Boolean(
    isHomographInSet && homographTrModeWord !== null && homographTrModeWord === homographQueryKey
  );

  // Pure synchronous in-memory check (zero fetch / zero useEffect loop)
  const hasHomographTrMatch = useMemo(() => {
    if (!isHomographInSet) return false;
    if (manualHomographEntry) return true;
    return hasAnyHomographTurkishMatchInMemory(
      homographQueryKey,
      prepCardWords,
      offlineDictionary.getEntriesForExport()
    );
  }, [isHomographInSet, manualHomographEntry, homographQueryKey, prepCardWords, isOfflineDictLoaded, wordPatchVersion]);

  const shouldShowHomographBanner =
    !isHomographTrModeActive &&
    effectiveDirection === 'en-tr' &&
    isHomographInSet &&
    hasHomographTrMatch;

  // Reset pagination batch count and single dropdown selection when search, direction, or filters change
  useEffect(() => {
    setVisibleBatchCount(30);
    setActiveRowIndex(-1);
    setSelectedDropdownItem(null);
  }, [searchQuery, effectiveDirection, isHomographTrModeActive, cefrFilter, posFilter, statusFilter]);

  // Helper to apply CEFR / POS / Status filters on Prep Cards
  const filterPrepCardsByControls = (list: WordEntry[]): WordEntry[] =>
    list.filter((item) => {
      if (cefrFilter !== 'Tümü') {
        if (cefrFilter === 'A1-A2') {
          if (item.cefrLevel !== 'A1' && item.cefrLevel !== 'A2') return false;
        } else if (cefrFilter === 'B1-B2') {
          if (item.cefrLevel !== 'B1' && item.cefrLevel !== 'B2') return false;
        } else if (item.cefrLevel !== cefrFilter) {
          return false;
        }
      }
      if (!matchesPartOfSpeechFilter(item, posFilter)) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      return true;
    });

  // Tier 1 -> Tier 2 Exact-Match Recovery & Suppression Pipeline:
  // (a) If Tier 1 has a case-insensitive exact match: suppress Tier 2 for that word completely;
  //     exact match scores 100 pts (always #1), startsWith scores 80 pts.
  // (b) If Tier 1 has NO exact match: recover ONLY the single exact-matching record from in-memory
  //     Tier 2 (sozluk.json, zero fetch/useEffect loop) at index 0, without mixing partial Tier 2 results.
  //     Short words (including 2-letter prepositions like in, on, at, to, of, by, up) are never filtered out.
  const {
    activeTier,
    prepMatches,
    offlineEnglishRows,
    offlineTurkishRows,
    isFromOfflineDict,
    hasTier2ExactRecovery,
  } = useMemo(() => {
    const trimmedQuery = searchQuery.trim();
    if (!trimmedQuery) {
      return {
        activeTier: 0 as 0 | 1 | 2,
        prepMatches: [] as WordEntry[],
        offlineEnglishRows: [] as WordEntry[],
        offlineTurkishRows: [] as TurkishGroupedRow[],
        isFromOfflineDict: false,
        hasTier2ExactRecovery: false,
      };
    }

    const canUseOfflineDict = cefrFilter === 'Tümü' && statusFilter === 'all';
    const filteredPrepBase = filterPrepCardsByControls(prepCardWords);

    // Homograph TR->EN mode:
    // - 6 manual entries: render dedicated manual card only (never mix sozluk.json or Tier 1 startsWith)
    // - 81 in-memory entries: exact standalone Turkish meaning first, else independent Turkish token/phrase (never startsWith)
    if (isHomographTrModeActive) {
      if (manualHomographEntry) {
        return {
          activeTier: 2 as const,
          prepMatches: [] as WordEntry[],
          offlineEnglishRows: [] as WordEntry[],
          offlineTurkishRows: [] as TurkishGroupedRow[],
          isFromOfflineDict: false,
          hasTier2ExactRecovery: false,
        };
      }

      const homographRows = buildHomographTurkishRows(
        homographQueryKey,
        prepCardWords,
        offlineDictionary.getEntriesForExport(),
        hydrateEntry
      );

      return {
        activeTier: (homographRows.length > 0 ? 2 : 0) as 0 | 1 | 2,
        prepMatches: [] as WordEntry[],
        offlineEnglishRows: [] as WordEntry[],
        offlineTurkishRows: homographRows,
        isFromOfflineDict: false,
        hasTier2ExactRecovery: false,
      };
    }

    if (effectiveDirection === 'tr-en') {
      // TR -> EN unified grouped pipeline:
      // Combines Tier 1 (Hazırlık Kartları) and in-memory Tier 2 (sozluk.json, length >= 2, strict 300-record scan cap)
      // with parenthesis-safe Turkish splitting, letter-by-letter startsWith filtering,
      // deduplicated English equivalents (max 16 inline per row), and 4-row fallback only when 0 startsWith hits exist.
      const offlineCandidates =
        canUseOfflineDict && trimmedQuery.length >= 2
          ? collectInMemoryOfflineTurkishCandidates(
              trimmedQuery,
              offlineDictionary.getEntriesForExport(),
              posFilter,
              prepCardWordSet,
              hydrateEntry,
              MAX_OFFLINE_TR_RAW_SCAN_RECORDS,
              offlineDictionary.getPatchedEntriesForExport()
            )
          : [];

      const trGrouped = buildTurkishGroupedResults(
        trimmedQuery,
        filteredPrepBase,
        offlineCandidates,
        prepCardWordSet
      );

      return {
        activeTier: (trGrouped.length > 0 ? 2 : 0) as 0 | 1 | 2,
        prepMatches: [] as WordEntry[],
        offlineEnglishRows: [] as WordEntry[],
        offlineTurkishRows: trGrouped,
        isFromOfflineDict: false,
        hasTier2ExactRecovery: false,
      };
    }

    // EN -> TR mode
    const queryEnLower = toEnglishLower(trimmedQuery);
    const normQuery = normalizeForSearch(trimmedQuery);
    const queryTokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];
    const isMultiWord = queryTokens.length > 1;

    // STEP 1: Search Tier 1 (Hazırlık Kartları) for English headwords & variants (all word lengths supported)
    const prepEnMatches = filteredPrepBase.filter((item) => {
      const idx = getWordSearchIndex(item);
      const itemEnLower = toEnglishLower((item.word || '').trim());
      if (
        itemEnLower === queryEnLower ||
        itemEnLower.startsWith(queryEnLower) ||
        idx.wordLower.startsWith(queryEnLower) ||
        idx.wordNorm.startsWith(normQuery) ||
        idx.variantLowers.some((vl) => vl === queryEnLower || vl.startsWith(queryEnLower)) ||
        (normQuery !== '' && idx.variantNorms.some((vn) => vn.startsWith(normQuery)))
      ) {
        return true;
      }
      if (isMultiWord) {
        return queryTokens.every((qt) => idx.wordTokens.some((wt) => wt.startsWith(qt)));
      }
      return false;
    });

    const hasTier1ExactEn = prepEnMatches.some((item) => {
      const idx = getWordSearchIndex(item);
      const itemEnLower = toEnglishLower((item.word || '').trim());
      return (
        itemEnLower === queryEnLower ||
        idx.wordLower === queryEnLower ||
        (normQuery !== '' && idx.wordNorm === normQuery) ||
        idx.variantLowers.some((vl) => vl === queryEnLower) ||
        (normQuery !== '' && idx.variantNorms.some((vn) => vn === normQuery))
      );
    });

    // Helper: Collect deduplicated Tier 2 (offlineDictionary) EN->TR matches ONLY when query length >= 2
    const collectDeduplicatedOfflineEnglish = (existingEntries: WordEntry[]): WordEntry[] => {
      if (!canUseOfflineDict || trimmedQuery.length < 2) return [];
      const existingKeys = new Set<string>();
      for (let i = 0; i < existingEntries.length; i++) {
        const key = toEnglishLower((existingEntries[i].word || '').trim());
        if (key) existingKeys.add(key);
      }

      const rawMatches = searchOfflineDictionaryEnglish(trimmedQuery, 50, prepCardWordSet)
        .filter((item) => {
          if (!matchesPartOfSpeechFilter(item, posFilter)) return false;
          const key = toEnglishLower((item.word || '').trim());
          return key !== '' && !existingKeys.has(key);
        })
        .map((entry) => hydrateEntry(entry));

      return rawMatches.length > 0 ? rankEnglishResults(trimmedQuery, rawMatches) : [];
    };

    // Case (a): Tier 1 has a case-insensitive exact match -> keep Tier 1 at top & append deduplicated Tier 2 (length >= 2)
    if (hasTier1ExactEn) {
      const rankedPrepEn = rankEnglishResults(trimmedQuery, prepEnMatches);
      const extraOfflineEn = collectDeduplicatedOfflineEnglish(rankedPrepEn);
      return {
        activeTier: 1 as const,
        prepMatches: rankedPrepEn,
        offlineEnglishRows: extraOfflineEn,
        offlineTurkishRows: [] as TurkishGroupedRow[],
        isFromOfflineDict: false,
        hasTier2ExactRecovery: false,
      };
    }

    // Case (b): Tier 1 has NO exact match -> recover single exact-matching record from in-memory Tier 2 if available
    const recoveredEnExactRaw = canUseOfflineDict
      ? findExactOfflineWordInMemory(trimmedQuery, prepCardWordSet)
      : null;
    const recoveredEnExact =
      recoveredEnExactRaw && matchesPartOfSpeechFilter(recoveredEnExactRaw, posFilter)
        ? hydrateEntry(recoveredEnExactRaw)
        : null;

    if (prepEnMatches.length > 0) {
      const rankedPrepEn = rankEnglishResults(trimmedQuery, prepEnMatches);
      const combinedMatches = recoveredEnExact
        ? [recoveredEnExact, ...rankedPrepEn]
        : rankedPrepEn;
      const extraOfflineEn = collectDeduplicatedOfflineEnglish(combinedMatches);
      return {
        activeTier: 1 as const,
        prepMatches: combinedMatches,
        offlineEnglishRows: extraOfflineEn,
        offlineTurkishRows: [] as TurkishGroupedRow[],
        isFromOfflineDict: false,
        hasTier2ExactRecovery: Boolean(recoveredEnExact),
      };
    }

    // Tier 1 has 0 matches at all:
    // If Tier 2 has an exact in-memory match, put it at index 0 and append remaining deduplicated Tier 2 matches (length >= 2)
    if (recoveredEnExact) {
      const extraOfflineEn = collectDeduplicatedOfflineEnglish([recoveredEnExact]);
      return {
        activeTier: 2 as const,
        prepMatches: [] as WordEntry[],
        offlineEnglishRows: [recoveredEnExact, ...extraOfflineEn],
        offlineTurkishRows: [] as TurkishGroupedRow[],
        isFromOfflineDict: true,
        hasTier2ExactRecovery: false,
      };
    }

    // Otherwise (mid-typing a word absent from Tier 1): search Tier 2 prefix matches (length >= 2)
    const rankedOfflineEn = collectDeduplicatedOfflineEnglish([]);

    return {
      activeTier: (rankedOfflineEn.length > 0 ? 2 : 0) as 0 | 1 | 2,
      prepMatches: [] as WordEntry[],
      offlineEnglishRows: rankedOfflineEn,
      offlineTurkishRows: [] as TurkishGroupedRow[],
      isFromOfflineDict: rankedOfflineEn.length > 0,
      hasTier2ExactRecovery: false,
    };
  }, [
    words,
    prepCardWords,
    prepCardWordSet,
    savedWordsLookup,
    cefrFilter,
    posFilter,
    statusFilter,
    searchQuery,
    effectiveDirection,
    isHomographTrModeActive,
    manualHomographEntry,
    homographQueryKey,
    isOfflineDictLoaded,
    wordPatchVersion,
  ]);

  const isTier1Hit = activeTier === 1 && prepMatches.length > 0;
  const isTrSimilarFallback =
    !isHomographTrModeActive &&
    effectiveDirection === 'tr-en' &&
    offlineTurkishRows.length > 0 &&
    offlineTurkishRows.every((row) => row.matchTier === 3);

  // Exact local match check (used to skip unnecessary Tier 3 online lookup when Tier 1 didn't match)
  const hasExactLocalMatch = useMemo(() => {
    if (isTier1Hit) return true;
    const trimmed = searchQuery.trim();
    if (!trimmed) return false;
    const queryEnLower = toEnglishLower(trimmed);
    const normQuery = normalizeForSearch(trimmed);

    if (effectiveDirection === 'tr-en') {
      return offlineTurkishRows.some((row) => row.matchTier === 1);
    }

    return offlineEnglishRows.some((w) => {
      const idx = getWordSearchIndex(w);
      return idx.wordLower === queryEnLower || (normQuery !== '' && idx.wordNorm === normQuery);
    });
  }, [isTier1Hit, offlineEnglishRows, offlineTurkishRows, searchQuery, effectiveDirection]);

  // Tier 2 (+ optional Tier 3 Online fallback when Tier 1 has 0 hits) EN->TR rows
  const tier2EnglishFinalRows = useMemo(() => {
    if (effectiveDirection !== 'en-tr') return [];
    if (!isTier1Hit && onlineResults.length > 0 && !hasExactLocalMatch) {
      const hydratedOnline = onlineResults
        .map((entry) => applyPatchToWordEntry(hydrateEntry(entry)))
        .filter((entry): entry is WordEntry => entry !== null);
      if (hydratedOnline.length === 0) return offlineEnglishRows;
      const onlineKeySet = new Set(
        hydratedOnline.map((w) => toEnglishLower(w.word.trim()))
      );
      const remainingOffline = offlineEnglishRows.filter(
        (w) => !onlineKeySet.has(toEnglishLower(w.word.trim()))
      );
      return [...remainingOffline, ...hydratedOnline];
    }
    return offlineEnglishRows;
  }, [
    isTier1Hit,
    effectiveDirection,
    offlineEnglishRows,
    onlineResults,
    hasExactLocalMatch,
    savedWordsLookup,
    wordPatchVersion,
  ]);

  const totalResultCount = isHomographTrModeActive
    ? manualHomographEntry
      ? 1
      : offlineTurkishRows.length
    : effectiveDirection === 'tr-en'
    ? offlineTurkishRows.length
    : prepMatches.length + tier2EnglishFinalRows.length;

  // Offline Levenshtein "Bunu mu demek istediniz?" suggestions (EN->TR only when 0 matches)
  const didYouMeanSuggestions = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (effectiveDirection !== 'en-tr' || totalResultCount > 0 || trimmed.length < 3) return [];
    return findDidYouMeanSuggestions(
      trimmed,
      prepCardWords,
      offlineDictionary.getEntriesForSuggestions(),
      4
    );
  }, [searchQuery, effectiveDirection, totalResultCount, prepCardWords, isOfflineDictLoaded, wordPatchVersion]);

  const handleSelectDidYouMean = (suggestedWord: string) => {
    setSearchQuery(suggestedWord);
    setManualDirection('en-tr');
    setCefrFilter('Tümü');
    setPosFilter('all');
    setStatusFilter('all');
    setOnlineResults([]);
    setOnlineErrorReason(null);
    shouldClearOnNextTapRef.current = true;
    inputRef.current?.blur();
  };

  // Stage 3: Automatic Online Lookup (EN->TR only, strictly skipped whenever Tier 1 matches or exact local match exists)
  useEffect(() => {
    const trimmedQuery = searchQuery.trim();

    if (
      isHomographTrModeActive ||
      isTier1Hit ||
      effectiveDirection !== 'en-tr' ||
      hasStrictTurkishChar(trimmedQuery) ||
      trimmedQuery.length < 2 ||
      hasExactLocalMatch ||
      isWordHiddenByPatch(trimmedQuery)
    ) {
      forceImmediateRef.current = false;
      setOnlineResults([]);
      setIsOnlineLoading(false);
      setOnlineErrorReason(null);
      return;
    }

    if (!isOfflineDictLoaded) {
      ensureOfflineDictionaryLoaded();
      return;
    }

    const cached = getCachedOnlineWord(trimmedQuery);
    if (cached) {
      forceImmediateRef.current = false;
      setOnlineResults([cached]);
      setIsOnlineLoading(false);
      setOnlineErrorReason(null);
      return;
    }

    const currentlyOffline =
      !isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (currentlyOffline) {
      forceImmediateRef.current = false;
      setOnlineResults([]);
      setIsOnlineLoading(false);
      setOnlineErrorReason('offline');
      return;
    }

    const isImmediate = forceImmediateRef.current;
    forceImmediateRef.current = false;

    const controller = new AbortController();
    setIsOnlineLoading(true);
    setOnlineErrorReason(null);
    setOnlineResults([]);

    const debounceTimer = setTimeout(async () => {
      const response = await lookupOnlineDictionary(trimmedQuery, controller.signal);
      if (controller.signal.aborted) return;

      setIsOnlineLoading(false);
      if (response.result) {
        setOnlineResults([response.result]);
        setOnlineErrorReason(null);
      } else {
        setOnlineResults([]);
        setOnlineErrorReason(
          response.status === 'offline' || response.status === 'network_error'
            ? response.status
            : 'not_found'
        );
      }
    }, isImmediate ? 0 : 500);

    return () => {
      clearTimeout(debounceTimer);
      controller.abort();
    };
  }, [
    searchQuery,
    isHomographTrModeActive,
    isTier1Hit,
    effectiveDirection,
    hasExactLocalMatch,
    isOfflineDictLoaded,
    isOnline,
    searchSubmitCount,
    wordPatchVersion,
  ]);

  const isFromOnlineDict =
    !isTier1Hit && effectiveDirection === 'en-tr' && onlineResults.length > 0 && !hasExactLocalMatch;

  // Open focused Word Detail Modal (used when clicking a row in the main results list)
  const openWordDetail = (
    word: WordEntry,
    groupLabel?: string,
    siblingWords?: WordEntry[]
  ) => {
    setIsFloatingOpen(false);
    inputRef.current?.blur();
    shouldClearOnNextTapRef.current = true;
    setDetailModalState({
      word,
      groupLabel,
      siblingWords,
    });
  };

  // Select a single word from the floating suggestion dropdown: close dropdown and show ONLY that single word in the main area
  const selectWordFromDropdown = (
    word: WordEntry,
    groupLabel?: string,
    siblingWords?: WordEntry[]
  ) => {
    setIsFloatingOpen(false);
    setActiveRowIndex(-1);
    inputRef.current?.blur();
    shouldClearOnNextTapRef.current = true;
    setSelectedDropdownItem({
      word,
      groupLabel,
      siblingWords,
    });
  };

  // Layer 1 Back Button handler: close detail modal, floating live list, single selection, or active search query before exiting
  const backStateRef = useRef({
    hasDetailModal: false,
    isFloatingVisible: false,
    hasSelectedDropdownItem: false,
    hasSearchQuery: false,
  });

  useEffect(() => {
    const hasDetailModal = detailModalState !== null;
    const hasSearchQuery = searchQuery.trim().length > 0;
    const isFloatingVisible = isFloatingOpen && hasSearchQuery;
    const hasSelectedDropdownItem = selectedDropdownItem !== null;
    backStateRef.current = {
      hasDetailModal,
      isFloatingVisible,
      hasSelectedDropdownItem,
      hasSearchQuery,
    };
    if (hasDetailModal || isFloatingVisible || hasSelectedDropdownItem || hasSearchQuery) {
      notifyOverlayOpened();
    }
  }, [detailModalState, isFloatingOpen, selectedDropdownItem, searchQuery]);

  useEffect(() => {
    return registerBackHandler(() => {
      const state = backStateRef.current;
      if (state.hasDetailModal) {
        setDetailModalState(null);
        return true;
      }
      if (state.isFloatingVisible) {
        setIsFloatingOpen(false);
        setActiveRowIndex(-1);
        inputRef.current?.blur();
        return true;
      }
      if (state.hasSelectedDropdownItem) {
        setSelectedDropdownItem(null);
        return true;
      }
      if (state.hasSearchQuery) {
        setSearchQuery('');
        setManualDirection(null);
        setIsFloatingOpen(false);
        setSelectedDropdownItem(null);
        setOnlineResults([]);
        setOnlineErrorReason(null);
        shouldClearOnNextTapRef.current = false;
        inputRef.current?.blur();
        return true;
      }
      return false;
    });
  }, []);

  // Explicit Search Submit handler (Arrow button click or mobile/desktop Enter key)
  const handleExplicitSearch = () => {
    setIsFloatingOpen(false);
    setSelectedDropdownItem(null);
    setActiveRowIndex(-1);
    if (searchQuery.trim().length > 0) {
      shouldClearOnNextTapRef.current = true;
    }
    inputRef.current?.blur();
    ensureOfflineDictionaryLoaded();

    const trimmed = searchQuery.trim();
    if (
      effectiveDirection === 'en-tr' &&
      !hasStrictTurkishChar(trimmed) &&
      trimmed.length >= 2 &&
      !hasExactLocalMatch
    ) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsOnline(false);
        setOnlineResults([]);
        setIsOnlineLoading(false);
        setOnlineErrorReason('offline');
        return;
      }
      forceImmediateRef.current = true;
      setSearchSubmitCount((prev) => prev + 1);
    }
  };

  // Keyboard navigation across live split table rows
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setIsFloatingOpen(false);
      setActiveRowIndex(-1);
      inputRef.current?.blur();
      return;
    }

    const visibleCount = Math.min(
      totalResultCount,
      isFloatingOpen ? MAX_SUGGESTIONS : visibleBatchCount
    );

    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeRowIndex >= 0 && activeRowIndex < visibleCount) {
        if (effectiveDirection === 'tr-en' || isHomographTrModeActive) {
          const row = offlineTurkishRows[activeRowIndex];
          if (row && row.words[0]) {
            if (isFloatingOpen) {
              selectWordFromDropdown(row.words[0], row.displayTr, row.words);
            } else {
              openWordDetail(row.words[0], row.displayTr, row.words);
            }
            return;
          }
        } else if (activeRowIndex < prepMatches.length) {
          const card = prepMatches[activeRowIndex];
          if (card) {
            if (isFloatingOpen) {
              selectWordFromDropdown(card);
            } else {
              openWordDetail(card);
            }
            return;
          }
        } else {
          const row = tier2EnglishFinalRows[activeRowIndex - prepMatches.length];
          if (row) {
            if (isFloatingOpen) {
              selectWordFromDropdown(row);
            } else {
              openWordDetail(row);
            }
            return;
          }
        }
      }
      handleExplicitSearch();
      return;
    }

    if (visibleCount === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveRowIndex((prev) => (prev < visibleCount - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveRowIndex((prev) => (prev > 0 ? prev - 1 : visibleCount - 1));
    }
  };

  const hasSearchInput = searchQuery.trim().length > 0;
  const isDropdownVisible =
    isFloatingOpen &&
    hasSearchInput &&
    (totalResultCount > 0 || didYouMeanSuggestions.length > 0);

  const handleAddDailyWordToFavorites = (entry: WordEntry) => {
    if (onAddWordsToFavorites) {
      onAddWordsToFavorites([entry.id], [entry]);
    } else {
      onToggleFavorite(entry.id, entry);
    }
  };

  const activeDetailWord = detailModalState ? hydrateEntry(detailModalState.word) : null;
  const activeDetailSiblings = detailModalState?.siblingWords
    ? detailModalState.siblingWords.map((w) => hydrateEntry(w))
    : undefined;
  const focusedDropdownWord = selectedDropdownItem
    ? hydrateEntry(selectedDropdownItem.word)
    : null;
  const focusedDropdownSiblings = selectedDropdownItem?.siblingWords
    ? selectedDropdownItem.siblingWords.map((w) => hydrateEntry(w))
    : undefined;

  // Tier 1 (Hazırlık Kartları) Compact Two-Column Result List Renderer (used for both live preview & full list)
  const renderFloatingPrepCards = (maxCards: number, isFloating = true) => (
    <div
      className={
        isFloating
          ? `w-full divide-y ${
              isDarkMode
                ? 'bg-[#1e293b] divide-[#334155]'
                : 'bg-[#ffffff] divide-[#e2e8f0]'
            }`
          : `w-full rounded-3xl border overflow-hidden shadow-xs divide-y transition-colors ${
              isDarkMode
                ? 'bg-[#1e293b] border-[#334155] divide-[#334155]'
                : 'bg-[#ffffff] border-[#cbd5e1] divide-[#e2e8f0]'
            }`
      }
    >
      <div
        className={`${isFloating ? 'sticky top-0 z-10' : ''} px-3.5 sm:px-4 py-2 border-b flex items-center justify-between ${
          isDarkMode
            ? 'bg-[#0f172a] border-[#334155]'
            : 'bg-[#f3f9ef] border-[#cbd5e1]'
        }`}
      >
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider ${
            isDarkMode ? 'text-[#6ee7b7]' : 'text-[#15803d]'
          }`}
        >
          <Sparkles width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
          <span>{hasTier2ExactRecovery ? 'Sözlük & Hazırlık Kartları' : 'Hazırlık Kartları'}</span>
        </span>
        <span
          className={`text-[11px] font-semibold ${
            isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
          }`}
        >
          {hasTier2ExactRecovery ? `${prepMatches.length} sonuç` : `${prepMatches.length} kart`}
        </span>
      </div>

      {prepMatches.slice(0, maxCards).map((item, rowIdx) => {
        const isActiveRow = activeRowIndex === rowIdx;
        const speakId = `t1-en-${isFloating ? 'fl-' : ''}${item.id}`;
        const isSpeakingThis = speakingKey === speakId;

        return (
          <React.Fragment key={`${isFloating ? 'fl-prep-' : 'list-prep-'}${item.id}`}>
            <div
              id={isFloating ? undefined : `word-card-${item.id}`}
              role="button"
              tabIndex={0}
              onClick={() => {
                if (isFloating) {
                  selectWordFromDropdown(item);
                } else {
                  openWordDetail(item);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (isFloating) {
                    selectWordFromDropdown(item);
                  } else {
                    openWordDetail(item);
                  }
                }
              }}
              className={`grid grid-cols-[minmax(0,48%)_minmax(0,52%)] items-stretch transition-colors cursor-pointer ${
                isDarkMode
                  ? isActiveRow
                    ? 'bg-[#0f172a]'
                    : 'bg-[#1e293b] hover:bg-[#0f172a]'
                  : isActiveRow
                  ? 'bg-[#f1f5f9]'
                  : 'bg-[#ffffff] hover:bg-[#f8fafc]'
              }`}
            >
              {/* Left Column (~48%): English Word + Speaker + Heart (no level or POS badges) */}
              <div
                className={`min-w-0 border-r flex flex-wrap items-center content-center gap-x-1.5 gap-y-1 px-2.5 sm:px-3 ${
                  isFloating ? 'py-2.5' : 'py-3'
                } text-left ${isDarkMode ? 'border-[#334155]' : 'border-[#e2e8f0]'}`}
              >
                <span
                  className={`text-sm sm:text-base font-bold font-['Outfit'] leading-snug break-words ${
                    isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                  }`}
                >
                  {item.word}
                </span>
                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSpeakCardText(item.word, speakId);
                    }}
                    aria-label={`İngilizce telaffuz: ${item.word}`}
                    title="Telaffuzu dinle"
                    className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      isSpeakingThis
                        ? isDarkMode
                          ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                          : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                        : isDarkMode
                        ? 'bg-[#0f172a] text-[#94a3b8] border-[#334155] hover:text-[#ffffff] hover:border-[#34d399]'
                        : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1] hover:text-[#15803d] hover:border-[#86efac]'
                    }`}
                  >
                    <Volume2 width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                  </button>
                  <FavoriteHeartButton
                    isFavorite={Boolean(item.isFavorite)}
                    onToggle={() => onToggleFavorite(item.id, item)}
                  />
                </div>
              </div>

              {/* Right Column (~52%): Turkish Meaning + Compact Report Flag */}
              <div
                className={`min-w-0 flex items-center justify-between gap-1.5 px-2.5 sm:px-3 ${
                  isFloating ? 'py-2.5' : 'py-3'
                } text-left`}
              >
                <p
                  className={`flex-1 min-w-0 text-xs sm:text-sm font-medium leading-snug break-words ${
                    isDarkMode ? 'text-[#cbd5e1]' : 'text-[#334155]'
                  }`}
                >
                  {item.trMeaning || item.meaning}
                </p>
                <ReportFlagButton
                  payload={buildReportWordPayload(item)}
                  size="sm"
                />
              </div>
            </div>
            {rowIdx === 0 && shouldShowHomographBanner && renderHomographPromptBanner(isFloating)}
          </React.Fragment>
        );
      })}
    </div>
  );

  // Single-line EN/TR homograph prompt strip placed immediately below the 1st English result
  const renderHomographPromptBanner = (compact: boolean) => {
    if (!shouldShowHomographBanner) return null;
    return (
      <div
        onMouseDown={(e) => e.preventDefault()}
        className={`flex flex-wrap items-center justify-between gap-2 ${
          compact
            ? `px-3.5 py-2 border-y text-xs ${
                isDarkMode
                  ? 'bg-[#0f172a] border-[#334155] text-[#cbd5e1]'
                  : 'bg-[#f3f9ef] border-[#b4c6a6] text-[#0e2f0e]'
              }`
            : `px-4 py-2.5 rounded-2xl border text-xs sm:text-sm ${
                isDarkMode
                  ? 'bg-[#0f172a] border-[#334155] text-[#e2e8f0]'
                  : 'bg-[#f3f9ef] border-[#b4c6a6] text-[#0e2f0e]'
              }`
        }`}
      >
        <span className="font-medium leading-snug">
          Türkçe &ldquo;<strong className="font-bold">{homographQueryKey}</strong>&rdquo; kelimesini mi arıyorsunuz?
        </span>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            setHomographTrModeWord(homographQueryKey);
            setSelectedDropdownItem(null);
            setActiveRowIndex(-1);
          }}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold text-xs whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
            isDarkMode
              ? 'bg-[#064e3b] border-[#34d399] text-[#6ee7b7] hover:bg-[#047857] hover:text-[#ffffff]'
              : 'bg-[#ffffff] border-[#16a34a] text-[#15803d] hover:bg-[#16a34a] hover:text-[#ffffff]'
          }`}
        >
          <span>Türkçeden ara →</span>
        </button>
      </div>
    );
  };

  // Header strip shown in homograph TR->EN view with quick return to English meaning
  const renderHomographReturnBar = (compact: boolean) => {
    if (!isHomographTrModeActive) return null;
    return (
      <div
        onMouseDown={(e) => e.preventDefault()}
        className={`flex flex-wrap items-center justify-between gap-2 ${
          compact
            ? `px-3.5 py-2 border-b text-xs shrink-0 ${
                isDarkMode
                  ? 'bg-[#0f172a] border-[#334155] text-[#e2e8f0]'
                  : 'bg-[#f3f9ef] border-[#b4c6a6] text-[#0e2f0e]'
              }`
            : `px-4 py-2.5 rounded-2xl border text-xs sm:text-sm ${
                isDarkMode
                  ? 'bg-[#0f172a] border-[#334155] text-[#e2e8f0]'
                  : 'bg-[#f3f9ef] border-[#b4c6a6] text-[#0e2f0e]'
              }`
        }`}
      >
        <span className="font-semibold">
          Türkçe &ldquo;<strong className="font-bold">{homographQueryKey}</strong>&rdquo; (Türkçe → İngilizce)
        </span>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            setHomographTrModeWord(null);
            setManualDirection(null);
            setSelectedDropdownItem(null);
            setActiveRowIndex(-1);
          }}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold text-xs whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
            isDarkMode
              ? 'bg-[#1e293b] border-[#475569] text-[#6ee7b7] hover:bg-[#334155]'
              : 'bg-[#ffffff] border-[#b4c6a6] text-[#15803d] hover:bg-[#e2f0d9]'
          }`}
        >
          <span>← İngilizce anlamına dön</span>
        </button>
      </div>
    );
  };

  // Dedicated card for the 6 manual Turkish homographs (pare, sat, sofa, tar, hop, nice)
  const renderManualHomographCard = (entry: ManualHomographEntry, isFloating: boolean) => {
    const speakableEnglish = entry.enMeanings.replace(/\s*\([^)]*\)/g, '').trim();
    const speakId = `manual-homograph-${entry.trWord}`;
    const isSpeakingThis = speakingKey === speakId;

    return (
      <div
        onMouseDown={(e) => e.preventDefault()}
        className={
          isFloating
            ? `p-4 space-y-2.5 text-left ${isDarkMode ? 'bg-[#1e293b]' : 'bg-[#ffffff]'}`
            : `rounded-3xl p-4 sm:p-5 border shadow-xs space-y-2.5 text-left transition-colors ${
                isDarkMode
                  ? 'bg-[#1e293b] border-[#334155]'
                  : 'bg-[#ffffff] border-[#cbd5e1]'
              }`
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                className={`text-lg sm:text-xl font-extrabold font-['Outfit'] tracking-tight ${
                  isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                }`}
              >
                {entry.trWord}
              </h3>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border ${
                  isDarkMode
                    ? 'bg-[#0f172a] text-[#6ee7b7] border-[#334155]'
                    : 'bg-[#f3f9ef] text-[#15803d] border-[#b4c6a6]'
                }`}
              >
                Türkçe → İngilizce
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <p
                className={`text-base sm:text-lg font-bold font-['Outfit'] leading-snug break-words ${
                  isDarkMode ? 'text-[#6ee7b7]' : 'text-[#15803d]'
                }`}
              >
                {entry.enMeanings}
              </p>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSpeakCardText(speakableEnglish, speakId);
                }}
                aria-label={`İngilizce telaffuz: ${speakableEnglish}`}
                title="İngilizce telaffuzu dinle"
                className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isSpeakingThis
                    ? isDarkMode
                      ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                      : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                    : isDarkMode
                    ? 'bg-[#0f172a] text-[#94a3b8] border-[#334155] hover:text-[#ffffff] hover:border-[#34d399]'
                    : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1] hover:text-[#15803d] hover:border-[#86efac]'
                }`}
              >
                <Volume2 width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <ReportFlagButton
            payload={{
              word: entry.enMeanings,
              meaning: entry.trWord,
              source: 'Türkçe → İngilizce',
            }}
            size="sm"
          />
        </div>
        <p
          className={`text-xs sm:text-sm leading-relaxed pt-2 border-t ${
            isDarkMode
              ? 'border-[#334155] text-[#cbd5e1]'
              : 'border-[#e2e8f0] text-[#475569]'
          }`}
        >
          {entry.description}
        </p>
      </div>
    );
  };

  // Tier 1 (Hazırlık Kartları) Full Card List Renderer for the main screen (supports single focused card or full list)
  const renderPrepCardsList = (maxCards: number, customList?: WordEntry[]) => (
    <div className="space-y-3.5">
      {(customList || prepMatches).slice(0, maxCards).map((item, cardIdx) => {
        const isRecoveredOffline = Boolean(item.isOfflineDict || item.id.startsWith('offline_'));
        const isSpeakingWord = speakingKey === `prep-word-${item.id}`;
        const isSpeakingEx = speakingKey === `prep-ex-${item.id}`;
        const hasValidPhonetic = Boolean(
          item.phonetic &&
            item.phonetic !== '/-/' &&
            item.phonetic.trim().toLowerCase() !== `/${item.word.trim().toLowerCase()}/`
        );
        const enExample = (item.enExample || item.exampleEn || '').trim();
        const trExample = (item.trExample || item.exampleTr || '').trim();
        const tipText = (item.academicNote || item.prepExamTip || '').trim();
        const collocations = Array.isArray(item.collocations)
          ? item.collocations.filter((c) => typeof c === 'string' && c.trim().length > 0)
          : [];

        return (
          <React.Fragment key={`prep-card-${item.id}`}>
            <article
              id={`word-card-${item.id}`}
              onClick={() => openWordDetail(item)}
              className={`rounded-3xl p-4 sm:p-5 border shadow-xs hover:shadow-md transition-all cursor-pointer ${
              isDarkMode
                ? 'bg-[#1e293b] border-[#334155] hover:border-[#34d399]'
                : 'bg-[#ffffff] border-[#cbd5e1] hover:border-[#16a34a]'
            }`}
          >
            {/* Header Row: English Word + Speaker + Deftere Ekle */}
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3
                    className={`text-xl sm:text-2xl font-extrabold font-['Outfit'] tracking-tight break-words ${
                      isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                    }`}
                  >
                    {item.word}
                  </h3>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSpeakCardText(item.word, `prep-word-${item.id}`);
                    }}
                    aria-label={`İngilizce telaffuz: ${item.word}`}
                    title="İngilizce telaffuzu dinle"
                    className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                      isSpeakingWord
                        ? isDarkMode
                          ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                          : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                        : isDarkMode
                        ? 'bg-[#0f172a] text-[#cbd5e1] border-[#334155] hover:text-[#ffffff] hover:border-[#34d399]'
                        : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1] hover:text-[#15803d] hover:border-[#86efac]'
                    }`}
                  >
                    <Volume2 width={16} height={16} fill="none" stroke="currentColor" className="w-4 h-4" />
                  </button>
                  {hasValidPhonetic && (
                    <span
                      className={`text-xs font-mono ${
                        isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'
                      }`}
                    >
                      {item.phonetic}
                    </span>
                  )}
                  {Array.isArray(item.variants) && item.variants.length > 0 && (
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded-lg border shrink-0 ${
                        isDarkMode
                          ? 'bg-[#0f172a] text-[#94a3b8] border-[#334155]'
                          : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1]'
                      }`}
                    >
                      varyant: {item.variants.join(', ')}
                    </span>
                  )}
                </div>

                {/* Badges Row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {isRecoveredOffline ? (
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border inline-flex items-center gap-1 ${
                        isDarkMode
                          ? 'bg-[#0f172a] text-[#e2e8f0] border-[#334155]'
                          : 'bg-[#e2f0d9] text-[#0e2f0e] border-[#b4c6a6]'
                      }`}
                    >
                      <BookOpen width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      <span>Çevrimdışı Sözlük</span>
                    </span>
                  ) : (
                    <span
                      className={`text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-lg tracking-wide ${getCefrBadgeClass(
                        item.cefrLevel
                      )}`}
                    >
                      {item.cefrLevel}
                    </span>
                  )}
                  <span
                    className={`text-[11px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(
                      item.partOfSpeech
                    )}`}
                  >
                    {isRecoveredOffline && item.offlinePosLabel
                      ? item.offlinePosLabel
                      : item.posLabel || getPosTurkishLabel(item.partOfSpeech)}
                  </span>
                  {!isRecoveredOffline && onUpdateStatus && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateStatus(
                          item.id,
                          item.status === 'ogrenildi' ? 'calisiliyor' : 'ogrenildi'
                        );
                      }}
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border inline-flex items-center gap-1 transition-all cursor-pointer ${
                        item.status === 'ogrenildi'
                          ? isDarkMode
                            ? 'bg-[#022c22] text-[#6ee7b7] border-[#065f46]'
                            : 'bg-[#ecfdf5] text-[#15803d] border-[#a7f3d0]'
                          : isDarkMode
                          ? 'bg-[#451a03] text-[#fcd34d] border-[#92400e]'
                          : 'bg-[#fffbeb] text-[#b45309] border-[#fde68a]'
                      }`}
                      title="Öğrenme durumunu değiştir"
                    >
                      {item.status === 'ogrenildi' ? (
                        <>
                          <CheckCircle2 width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                          <span>Öğrenildi</span>
                        </>
                      ) : (
                        <>
                          <Clock width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                          <span>Çalışılıyor</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {!isRecoveredOffline && (
                  <VerbConjugationBadge
                    word={item.word}
                    type={item.type}
                    partOfSpeech={item.partOfSpeech}
                    className="pt-0.5"
                  />
                )}
              </div>

              {/* Favorite Heart & Report Flag Buttons */}
              <div className="flex items-center gap-1.5 shrink-0">
                <ReportFlagButton
                  payload={buildReportWordPayload(item)}
                  size="md"
                />
                <FavoriteHeartButton
                  isFavorite={Boolean(item.isFavorite)}
                  onToggle={() => onToggleFavorite(item.id, item)}
                />
              </div>
            </div>

            {/* Turkish Meaning */}
            <div
              className={`mt-3 pt-3 border-t ${
                isDarkMode ? 'border-[#334155]' : 'border-[#e2e8f0]'
              }`}
            >
              <p
                className={`text-base sm:text-lg font-bold leading-snug break-words ${
                  isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                }`}
              >
                {item.trMeaning || item.meaning}
              </p>
            </div>

            {/* Example Sentence */}
            {enExample.length > 0 && (
              <div
                className={`mt-3 rounded-2xl p-3.5 border space-y-1.5 ${
                  isDarkMode
                    ? 'bg-[#0f172a] border-[#334155]'
                    : 'bg-[#f3f9ef] border-[#b4c6a6]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p
                    className={`text-sm font-semibold leading-relaxed ${
                      isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                    }`}
                  >
                    &ldquo;{enExample}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSpeakCardText(enExample, `prep-ex-${item.id}`);
                    }}
                    aria-label="Örnek cümleyi dinle"
                    title="Örnek cümleyi dinle"
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      isSpeakingEx
                        ? isDarkMode
                          ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                          : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                        : isDarkMode
                        ? 'bg-[#1e293b] text-[#cbd5e1] border-[#334155] hover:text-[#ffffff]'
                        : 'bg-[#ffffff] text-[#475569] border-[#cbd5e1] hover:text-[#15803d]'
                    }`}
                  >
                    <Volume2 width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                  </button>
                </div>
                {trExample.length > 0 && (
                  <p
                    className={`text-xs sm:text-sm italic leading-relaxed ${
                      isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
                    }`}
                  >
                    {trExample}
                  </p>
                )}
              </div>
            )}

            {/* Prep Exam Tip / Usage Guide (renders each • bullet as its own <li> line) */}
            {tipText.length > 0 && (() => {
              const bulletItems = extractBulletItems(tipText);
              return (
                <div
                  className={`mt-3 flex items-start gap-2 text-xs p-3 rounded-2xl border ${
                    isDarkMode
                      ? 'bg-[#451a03] border-[#92400e] text-[#fef3c7]'
                      : 'bg-[#fffbeb] border-[#fde68a] text-[#451a03]'
                  }`}
                >
                  <Sparkles width={15} height={15} fill="none" stroke="#d97706" className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="leading-relaxed min-w-0 flex-1">
                    {bulletItems ? (
                      <>
                        <strong className="font-bold block mb-1">Kullanım ve Örnekler:</strong>
                        <ul className="space-y-1.5 list-none">
                          {bulletItems.map((line, idx) => (
                            <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                              <span aria-hidden="true" className="font-bold shrink-0">•</span>
                              <span className="min-w-0 break-words">{line}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <>
                        <strong className="font-bold mr-1">Hazırlık Sınavı İpucu:</strong>
                        <span>{tipText}</span>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Collocations & Practice Footer (Prep cards only) */}
            {!isRecoveredOffline && (collocations.length > 0 || onPracticeWord) && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {collocations.map((col, idx) => (
                    <span
                      key={idx}
                      className={`px-2 py-0.5 rounded-lg border font-mono text-[11px] ${
                        isDarkMode
                          ? 'bg-[#0f172a] border-[#334155] text-[#e2e8f0]'
                          : 'bg-[#f8fafc] border-[#e2e8f0] text-[#0f172a]'
                      }`}
                    >
                      {col}
                    </span>
                  ))}
                </div>
                {onPracticeWord && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPracticeWord(item);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ml-auto ${
                      isDarkMode
                        ? 'bg-[#1e1b4b] text-[#a5b4fc] hover:bg-[#312e81]'
                        : 'bg-[#eef2ff] text-[#4f46e5] hover:bg-[#e0e7ff]'
                    }`}
                  >
                    <Mic width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                    <span>Telaffuz Testi Yap</span>
                  </button>
                )}
              </div>
            )}
            </article>
            {cardIdx === 0 && shouldShowHomographBanner && renderHomographPromptBanner(false)}
          </React.Fragment>
        );
      })}
    </div>
  );

  // Tier 2 (85K Offline General Dictionary) Split Dictionary Table Renderer
  // Strictly rendered ONLY when Tier 1 (Hazırlık Kartları) returns 0 matches.
  // No redundant detail modal or chevron arrow: 1-tap pronunciation speaker beside English word,
  // generous right-column width for fluent 1-2 line Turkish meanings, and a single compact green + / ✓ button.
  const renderSplitResultsTable = (
    maxRows: number,
    isFloating: boolean,
    rowIndexOffset = 0,
    hideColumnHeader = false
  ) => {
    const isTrTable = effectiveDirection === 'tr-en' || isHomographTrModeActive;
    const gridColsClass = isTrTable
      ? 'grid grid-cols-2'
      : 'grid grid-cols-[minmax(0,48%)_minmax(0,52%)]';

    return (
      <div
        className={
          isFloating
            ? `w-full overflow-hidden ${
                isDarkMode ? 'bg-[#1e293b]' : 'bg-[#ffffff]'
              }`
            : `rounded-3xl border overflow-hidden shadow-xs transition-colors ${
                isDarkMode
                  ? 'bg-[#1e293b] border-[#334155]'
                  : 'bg-[#ffffff] border-[#cbd5e1]'
              }`
        }
      >
        {/* Similar-words fallback notice (ONLY shown when 0 direct startsWith TR->EN matches exist) */}
        {isTrSimilarFallback && (
          <div
            className={`px-3 sm:px-4 py-1.5 border-b text-left text-xs font-bold ${
              isDarkMode
                ? 'bg-[#0f172a] border-[#334155] text-[#cbd5e1]'
                : 'bg-[#f1f5f9] border-[#cbd5e1] text-[#334155]'
            }`}
          >
            Benzer kelimeler
          </div>
        )}

        {/* Table Column Header */}
        {!hideColumnHeader && (
        <div
          className={`${gridColsClass} border-b ${
            isFloating ? 'sticky top-0 z-10' : ''
          } ${
            isDarkMode
              ? 'bg-[#0f172a] border-[#334155]'
              : 'bg-[#f8fafc] border-[#cbd5e1]'
          }`}
        >
          <div
            className={`px-3 sm:px-4 py-2 border-r text-left text-[11px] font-extrabold ${
              isTrTable ? 'tracking-wide' : 'uppercase tracking-wider'
            } ${
              isDarkMode
                ? 'border-[#334155] text-[#94a3b8]'
                : 'border-[#cbd5e1] text-[#475569]'
            }`}
          >
            {isTrTable ? 'Türkçe' : 'İngilizce'}
          </div>
          <div
            className={`pl-3 sm:pl-4 pr-3 sm:pr-4 py-2 text-left text-[11px] font-extrabold ${
              isTrTable ? 'tracking-wide' : 'uppercase tracking-wider'
            } ${
              isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
            }`}
          >
            {isTrTable ? 'İngilizce Karşılıklar' : 'Türkçe Karşılık'}
          </div>
        </div>
        )}

        {/* Table Rows */}
        {isTrTable ? (
          <div>
            {offlineTurkishRows.slice(0, maxRows).map((group, rowIdx) => {
              const isActiveRow = activeRowIndex === rowIdx;
              const patchedInGroup = group.words.filter((w) => w.isPatched);
              const regularInGroup = group.words.filter((w) => !w.isPatched);
              const regularQuota = Math.max(0, 16 - patchedInGroup.length);
              const displayedWords = [...patchedInGroup, ...regularInGroup.slice(0, regularQuota)];
              const primaryWord = displayedWords[0];

              return (
                <div
                  key={`${isFloating ? 'fl-' : ''}${group.key}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (primaryWord) {
                      if (isFloating) {
                        selectWordFromDropdown(primaryWord, group.displayTr, displayedWords);
                      } else {
                        openWordDetail(primaryWord, group.displayTr, displayedWords);
                      }
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (primaryWord) {
                        if (isFloating) {
                          selectWordFromDropdown(primaryWord, group.displayTr, displayedWords);
                        } else {
                          openWordDetail(primaryWord, group.displayTr, displayedWords);
                        }
                      }
                    }
                  }}
                  className={`grid grid-cols-2 border-b last:border-b-0 transition-colors cursor-pointer ${
                    isDarkMode
                      ? `border-[#334155] ${
                          isActiveRow ? 'bg-[#0f172a]' : 'bg-[#1e293b] hover:bg-[#0f172a]'
                        }`
                      : `border-[#e2e8f0] ${
                          isActiveRow ? 'bg-[#f1f5f9]' : 'bg-[#ffffff] hover:bg-[#f8fafc]'
                        }`
                  }`}
                >
                  {/* Left Column (50%): Unique Matched Turkish Meaning (bold, left-aligned) */}
                  <div
                    className={`px-3 sm:px-4 ${
                      isFloating ? 'py-2.5' : 'py-3'
                    } border-r text-left min-w-0 flex items-center ${
                      isDarkMode ? 'border-[#334155]' : 'border-[#e2e8f0]'
                    }`}
                  >
                    <span
                      className={`text-sm sm:text-base font-bold leading-snug break-words text-left ${
                        isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                      }`}
                    >
                      {group.displayTr}
                    </span>
                  </div>

                  {/* Right Column (50%): Deduplicated English Equivalents inline separated by commas (max 16, no row speaker) + Report Flag */}
                  <div
                    className={`px-3 sm:px-4 ${
                      isFloating ? 'py-2.5' : 'py-3'
                    } text-left min-w-0 flex items-center justify-between gap-1.5`}
                  >
                    <div
                      className={`text-sm sm:text-[15px] leading-snug break-words min-w-0 flex-1 ${
                        isDarkMode ? 'text-[#e2e8f0]' : 'text-[#0f172a]'
                      }`}
                    >
                      {displayedWords.map((entry, idx) => (
                        <React.Fragment key={entry.id}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isFloating) {
                                selectWordFromDropdown(entry, group.displayTr, displayedWords);
                              } else {
                                openWordDetail(entry, group.displayTr, displayedWords);
                              }
                            }}
                            title={`${entry.word} detayını aç`}
                            className={`inline font-['Outfit'] font-semibold text-left cursor-pointer hover:underline ${
                              isDarkMode
                                ? 'text-[#f8fafc] hover:text-[#6ee7b7]'
                                : 'text-[#0f172a] hover:text-[#15803d]'
                            }`}
                          >
                            {entry.word}
                          </button>
                          {idx < displayedWords.length - 1 && (
                            <span
                              className={
                                isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'
                              }
                            >
                              ,{' '}
                            </span>
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                    <ReportFlagButton
                      payload={{
                        word: displayedWords.map((w) => w.word).join(', '),
                        meaning: group.displayTr,
                        partOfSpeech:
                          primaryWord?.posLabel ||
                          primaryWord?.offlinePosLabel ||
                          (primaryWord?.partOfSpeech
                            ? getPosTurkishLabel(primaryWord.partOfSpeech)
                            : undefined),
                        source: 'Türkçe → İngilizce Sözlük',
                      }}
                      size="sm"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
        <div>
          {tier2EnglishFinalRows.slice(0, maxRows).map((item, rowIdx) => {
            const isActiveRow = activeRowIndex === rowIndexOffset + rowIdx;
            const speakId = `t2-en-${isFloating ? 'fl-' : ''}${item.id}`;
            const isSpeakingThis = speakingKey === speakId;

            return (
              <React.Fragment key={`${isFloating ? 'fl-' : ''}${item.id}`}>
                <div
                  id={isFloating ? undefined : `word-card-${item.id}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (isFloating) {
                      selectWordFromDropdown(item);
                    } else {
                      openWordDetail(item);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isFloating) {
                        selectWordFromDropdown(item);
                      } else {
                        openWordDetail(item);
                      }
                    }
                  }}
                  className={`grid grid-cols-[minmax(0,48%)_minmax(0,52%)] items-stretch border-b last:border-b-0 transition-colors cursor-pointer ${
                    isDarkMode
                      ? `border-[#334155] ${
                          isActiveRow
                            ? 'bg-[#0f172a]'
                            : 'bg-[#1e293b] hover:bg-[#0f172a]'
                        }`
                      : `border-[#e2e8f0] ${
                          isActiveRow
                            ? 'bg-[#f1f5f9]'
                            : 'bg-[#ffffff] hover:bg-[#f8fafc]'
                        }`
                  }`}
                >
                  {/* Left Column (~48%): English Word + Speaker + Heart (no POS or level badges) */}
                  <div
                    className={`px-2.5 sm:px-3 ${
                      isFloating ? 'py-2.5' : 'py-3'
                    } border-r text-left min-w-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 content-center ${
                      isDarkMode ? 'border-[#334155]' : 'border-[#e2e8f0]'
                    }`}
                  >
                    <span
                      className={`text-sm sm:text-base font-bold font-['Outfit'] leading-snug break-words text-left ${
                        isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                      }`}
                    >
                      {item.word}
                    </span>
                    <div className="inline-flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSpeakCardText(item.word, speakId);
                        }}
                        aria-label={`İngilizce telaffuz: ${item.word}`}
                        title="Telaffuzu dinle"
                        className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          isSpeakingThis
                            ? isDarkMode
                              ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                              : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                            : isDarkMode
                            ? 'bg-[#0f172a] text-[#94a3b8] border-[#334155] hover:text-[#ffffff] hover:border-[#34d399]'
                            : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1] hover:text-[#15803d] hover:border-[#86efac]'
                        }`}
                      >
                        <Volume2 width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      </button>
                      <FavoriteHeartButton
                        isFavorite={Boolean(item.isFavorite)}
                        onToggle={() => onToggleFavorite(item.id, item)}
                      />
                    </div>
                  </div>

                  {/* Right Column (~52%): Turkish Meaning + Compact Report Flag */}
                  <div
                    className={`px-2.5 sm:px-3 ${
                      isFloating ? 'py-2.5' : 'py-3'
                    } text-left min-w-0 flex items-center justify-between gap-1.5`}
                  >
                    <span
                      className={`flex-1 min-w-0 text-xs sm:text-sm font-medium leading-snug break-words text-left ${
                        isDarkMode ? 'text-[#cbd5e1]' : 'text-[#334155]'
                      }`}
                    >
                      {item.trMeaning || item.meaning}
                    </span>
                    <ReportFlagButton
                      payload={buildReportWordPayload(item)}
                      size="sm"
                    />
                  </div>
                </div>
                {rowIdx === 0 && !isTier1Hit && shouldShowHomographBanner && renderHomographPromptBanner(isFloating)}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
    );
  };

  return (
    <div
      className={
        !hasSearchInput
          ? 'flex flex-col gap-3.5 sm:gap-4 min-h-[calc(100dvh-136px)] pb-24'
          : 'space-y-4 sm:space-y-5 pb-24'
      }
    >
      {/* Sticky Pure-White Search Bar pinned directly below the top App Header while scrolling */}
      <div
        ref={searchBoxContainerRef}
        style={{
          backgroundColor: isDarkMode ? '#0F172A' : '#E2F0D9',
        }}
        className="sticky top-[65px] z-30 -mx-4 sm:-mx-6 px-4 sm:px-6 -mt-3 pt-3 pb-2.5 transition-colors"
      >
        {/* Instant Pure-White Search Bar with EN->TR / TR->EN Auto-Detection & Floating Live Results Overlay */}
        <form
          ref={searchFormRef}
          onSubmit={(e) => {
            e.preventDefault();
            handleExplicitSearch();
          }}
          className="relative w-full"
        >
          <div className="relative flex items-center w-full">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#334155]">
              <Search width={20} height={20} fill="none" stroke="#334155" className="w-5 h-5" />
            </div>
            <input
              ref={inputRef}
              type="text"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => {
                const nextVal = e.target.value;
                if (nextVal.length > 0 && isSearchListening) {
                  stopSearchRecognition(true);
                }
                shouldClearOnNextTapRef.current = false;
                setSearchQuery(nextVal);
                setHomographTrModeWord(null);
                if (nextVal === '' || isHomographTrModeActive) {
                  setManualDirection(null);
                }
                setIsFloatingOpen(nextVal.trim().length >= 1);
                setActiveRowIndex(-1);
                ensureOfflineDictionaryLoaded();
              }}
              onFocus={() => {
                ensureOfflineDictionaryLoaded();
                if (shouldClearOnNextTapRef.current && searchQuery.length > 0) {
                  setSearchQuery('');
                  setManualDirection(null);
                  setHomographTrModeWord(null);
                  setIsFloatingOpen(false);
                  setOnlineResults([]);
                  setOnlineErrorReason(null);
                  shouldClearOnNextTapRef.current = false;
                } else if (searchQuery.trim().length >= 1) {
                  setIsFloatingOpen(true);
                }
              }}
              onClick={() => {
                if (shouldClearOnNextTapRef.current && searchQuery.length > 0) {
                  shouldClearOnNextTapRef.current = false;
                  setSearchQuery('');
                  setManualDirection(null);
                  setHomographTrModeWord(null);
                  setIsFloatingOpen(false);
                  setOnlineResults([]);
                  setOnlineErrorReason(null);
                  inputRef.current?.focus();
                } else if (searchQuery.trim().length >= 1) {
                  setIsFloatingOpen(true);
                }
              }}
              onBlur={() => {
                if (searchQuery.trim().length > 0) {
                  shouldClearOnNextTapRef.current = true;
                }
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                isSearchListening
                  ? isRetryingTurkish
                    ? 'Türkçe dinleniyor, tekrar söyleyin...'
                    : micLang === 'tr-TR'
                    ? 'Dinliyor (TUR)...'
                    : 'Dinliyor (İNG)...'
                  : 'Kelime ara...'
              }
              className={`preplingo-search-input w-full pl-11 py-3.5 rounded-2xl text-sm sm:text-base font-medium ${
                searchQuery.length > 0
                  ? 'pr-[88px] sm:pr-[92px]'
                  : 'pr-[134px] sm:pr-[140px]'
              }`}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />

            {/* Right-side Controls: When empty -> [ 🎤 | İNG/TUR ] + Green →; When typing -> Clear × + Green → */}
            <div className="absolute right-2 inset-y-0 flex items-center gap-1.5">
              {searchQuery.length === 0 ? (
                <div
                  className={`inline-flex items-center h-8 rounded-full border shrink-0 whitespace-nowrap overflow-hidden transition-colors ${
                    isSearchListening
                      ? 'border-[#fca5a5] bg-[#fef2f2]'
                      : 'border-[#cbd5e1] bg-[#f8fafc]'
                  }`}
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleMicButtonClick}
                    aria-label={
                      isSearchListening
                        ? 'Sesli aramayı durdur'
                        : `Sesli arama başlat (${micLang === 'tr-TR' ? 'TUR' : 'İNG'})`
                    }
                    title={
                      isSearchListening
                        ? 'Dinlemeyi durdur'
                        : `Sesli ara (${micLang === 'tr-TR' ? 'TUR' : 'İNG'})`
                    }
                    className={`px-2 h-full flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                      isSearchListening
                        ? 'text-[#dc2626] bg-[#fee2e2] animate-pulse'
                        : 'text-[#334155] hover:text-[#0f172a] hover:bg-[#e2e8f0]'
                    }`}
                  >
                    <Mic
                      width={15}
                      height={15}
                      fill="none"
                      stroke="currentColor"
                      className="w-[15px] h-[15px] shrink-0"
                    />
                  </button>
                  <span
                    aria-hidden="true"
                    className={`w-px h-4 shrink-0 ${
                      isSearchListening ? 'bg-[#fca5a5]' : 'bg-[#cbd5e1]'
                    }`}
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleToggleMicLang}
                    aria-label={`Sesli arama dili ${micLang === 'tr-TR' ? 'Türkçe' : 'İngilizce'}, değiştirmek için dokunun`}
                    title="Sesli arama dilini değiştir (İNG / TUR)"
                    className="px-2 h-full flex items-center justify-center text-[11px] font-extrabold tracking-tight leading-none whitespace-nowrap select-none cursor-pointer transition-colors shrink-0 text-[#0f172a] hover:bg-[#e2e8f0]"
                  >
                    {micLang === 'tr-TR' ? 'TUR' : 'İNG'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    shouldClearOnNextTapRef.current = false;
                    setSearchQuery('');
                    setManualDirection(null);
                    setHomographTrModeWord(null);
                    setIsFloatingOpen(false);
                    setOnlineResults([]);
                    setOnlineErrorReason(null);
                    inputRef.current?.focus();
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 text-[#334155] hover:text-[#0f172a] hover:bg-[#e2e8f0]"
                  aria-label="Aramayı temizle"
                  title="Temizle"
                >
                  <X width={16} height={16} fill="none" stroke="#334155" className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => handleExplicitSearch()}
                aria-label="Ara"
                title="Ara"
                style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
                className="legacy-btn-green flex items-center justify-center w-9 h-9 rounded-full bg-[#16a34a] hover:bg-[#15803d] active:scale-95 text-[#ffffff] shadow-sm transition cursor-pointer shrink-0"
              >
                <ArrowRight
                  width={18}
                  height={18}
                  fill="none"
                  stroke="#ffffff"
                  className="w-[18px] h-[18px]"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Non-blocking 4-second voice search notice directly below the search bar */}
          {voiceNotice && (
            <div
              role="status"
              aria-live="polite"
              className={`mt-2 px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 animate-in fade-in duration-150 ${
                isDarkMode
                  ? 'bg-[#1e293b] border-[#475569] text-[#f8fafc]'
                  : 'bg-[#ffffff] border-[#b4c6a6] text-[#0e2f0e]'
              }`}
            >
              <span className="leading-snug">{voiceNotice}</span>
              <button
                type="button"
                onClick={() => {
                  if (voiceNoticeTimerRef.current !== null) {
                    clearTimeout(voiceNoticeTimerRef.current);
                    voiceNoticeTimerRef.current = null;
                  }
                  setVoiceNotice(null);
                }}
                aria-label="Bildirimi kapat"
                className="p-0.5 rounded-md opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                <X width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Floating Live Search Results Dropdown (overlays filters directly below search bar while typing) */}
          {isFloatingOpen &&
            hasSearchInput &&
            (totalResultCount > 0 || didYouMeanSuggestions.length > 0) && (
            <div
              className={`absolute left-0 right-0 top-full mt-1.5 z-50 rounded-2xl border-2 shadow-2xl overflow-hidden flex flex-col max-h-[55dvh] animate-in fade-in slide-in-from-top-1 duration-150 ${
                isDarkMode
                  ? 'bg-[#1e293b] border-[#475569]'
                  : 'bg-[#ffffff] border-[#b4c6a6]'
              }`}
            >
              {totalResultCount > 0 ? (
                <>
                  {isHomographTrModeActive ? (
                    renderHomographReturnBar(true)
                  ) : (
                    !isTier1Hit && isFromOfflineDict && (
                      <div
                        className={`px-3.5 py-2 border-b flex items-center gap-1.5 text-[11px] font-semibold shrink-0 ${
                          isDarkMode
                            ? 'bg-[#022c22] border-[#065f46] text-[#6ee7b7]'
                            : 'bg-[#f3f9ef] border-[#b4c6a6] text-[#15803d]'
                        }`}
                      >
                        <BookOpen width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5 shrink-0" />
                        <span>Hazırlık kartlarında bulunamadı, Çevrimdışı Sözlük üzerinden sonuç gösteriliyor</span>
                      </div>
                    )
                  )}
                  <div className="overflow-y-auto overscroll-contain flex-1">
                    {isHomographTrModeActive && manualHomographEntry ? (
                      renderManualHomographCard(manualHomographEntry, true)
                    ) : isHomographTrModeActive || effectiveDirection === 'tr-en' ? (
                      renderSplitResultsTable(MAX_SUGGESTIONS, true)
                    ) : (
                      (() => {
                        const floatingPrepLimit = Math.min(prepMatches.length, MAX_SUGGESTIONS);
                        const floatingOfflineLimit = Math.max(
                          0,
                          MAX_SUGGESTIONS - floatingPrepLimit
                        );
                        const hasFloatingOffline =
                          floatingOfflineLimit > 0 && tier2EnglishFinalRows.length > 0;

                        return (
                          <>
                            {floatingPrepLimit > 0 && renderFloatingPrepCards(floatingPrepLimit)}
                            {hasFloatingOffline && (
                              <>
                                {floatingPrepLimit > 0 && (
                                  <div
                                    className={`px-3.5 sm:px-4 py-2 border-y flex items-center justify-between ${
                                      isDarkMode
                                        ? 'bg-[#0f172a] border-[#334155]'
                                        : 'bg-[#f8fafc] border-[#cbd5e1]'
                                    }`}
                                  >
                                    <span
                                      className={`inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide ${
                                        isDarkMode ? 'text-[#6ee7b7]' : 'text-[#15803d]'
                                      }`}
                                    >
                                      <BookOpen
                                        width={13}
                                        height={13}
                                        fill="none"
                                        stroke="currentColor"
                                        className="w-3.5 h-3.5"
                                      />
                                      <span>Çevrimdışı Sözlük</span>
                                    </span>
                                    <span
                                      className={`text-[11px] font-semibold ${
                                        isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
                                      }`}
                                    >
                                      {tier2EnglishFinalRows.length} sonuç
                                    </span>
                                  </div>
                                )}
                                {renderSplitResultsTable(
                                  floatingOfflineLimit,
                                  true,
                                  floatingPrepLimit,
                                  floatingPrepLimit > 0
                                )}
                              </>
                            )}
                          </>
                        );
                      })()
                    )}
                  </div>
                  <div
                    className={`px-3.5 py-2 border-t flex items-center justify-between gap-2 shrink-0 ${
                      isDarkMode
                        ? 'bg-[#0f172a] border-[#334155]'
                        : 'bg-[#f8fafc] border-[#e2e8f0]'
                    }`}
                  >
                    <span
                      className={`text-[11px] font-semibold ${
                        isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
                      }`}
                    >
                      {isTier1Hit && tier2EnglishFinalRows.length > 0
                        ? `${totalResultCount} sonuç (${prepMatches.length} kart + ${tier2EnglishFinalRows.length} çevrimdışı)`
                        : isTier1Hit && !hasTier2ExactRecovery
                        ? `${totalResultCount} hazırlık kartı bulundu`
                        : `${totalResultCount} sonuç bulundu`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsFloatingOpen(false);
                        setSelectedDropdownItem(null);
                        inputRef.current?.blur();
                      }}
                      className={`text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                        isDarkMode
                          ? 'text-[#6ee7b7] hover:bg-[#1e293b]'
                          : 'text-[#15803d] hover:bg-[#dcfce7]'
                      }`}
                    >
                      Filtreleri ve Tümünü Gör
                    </button>
                  </div>
                </>
              ) : (
                <div
                  className={`p-3.5 space-y-2.5 overflow-y-auto ${
                    isDarkMode ? 'bg-[#1e293b]' : 'bg-[#ffffff]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Sparkles
                      width={14}
                      height={14}
                      fill="none"
                      stroke="currentColor"
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDarkMode ? 'text-[#6ee7b7]' : 'text-[#15803d]'
                      }`}
                    />
                    <span className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      Bunu mu demek istediniz?
                    </span>
                  </div>
                  <div
                    className={`rounded-xl border overflow-hidden divide-y ${
                      isDarkMode
                        ? 'bg-[#0f172a] border-[#334155] divide-[#334155]'
                        : 'bg-[#f8fafc] border-[#cbd5e1] divide-[#e2e8f0]'
                    }`}
                  >
                    {didYouMeanSuggestions.map((item) => (
                      <button
                        key={item.word}
                        type="button"
                        onClick={() => {
                          setIsFloatingOpen(false);
                          handleSelectDidYouMean(item.word);
                        }}
                        className={`w-full grid grid-cols-2 text-left transition-colors cursor-pointer ${
                          isDarkMode
                            ? 'hover:bg-[#1e293b]'
                            : 'hover:bg-[#e2f0d9]/60'
                        }`}
                      >
                        <span
                          className={`px-3 py-2 border-r font-bold font-['Outfit'] text-sm break-words ${
                            isDarkMode
                              ? 'border-[#334155] text-[#f8fafc]'
                              : 'border-[#e2e8f0] text-[#0e2f0e]'
                          }`}
                        >
                          {item.word}
                        </span>
                        <span
                          className={`pl-3 pr-3 py-2 text-xs break-words ${
                            isDarkMode ? 'text-[#cbd5e1]' : 'text-[#475569]'
                          }`}
                        >
                          {item.trMeaning}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </form>
      </div>

      {/* Scrollable Search Feedback & Filter Controls Area (strictly hidden while floating dropdown is open or single word is focused) */}
      {hasSearchInput && !isDropdownVisible && !focusedDropdownWord && (
      <div className="space-y-3">
        {/* Immediate Feedback Card right below the Search Bar when 0 matches exist (>= 2 chars) */}
        {!hasExactLocalMatch &&
          totalResultCount === 0 &&
          searchQuery.trim().length >= 2 && (
          <div className="pt-1 space-y-2.5">
            {/* Offline Levenshtein "Bunu mu demek istediniz?" Interactive Suggestion Box (EN->TR) */}
            {didYouMeanSuggestions.length > 0 && (
              <div className="rounded-2xl p-4 sm:p-5 bg-[#E2F0D9] dark:bg-[#0F172A] border border-[#B4C6A6] dark:border-[#334155] space-y-2.5 animate-in fade-in duration-150">
                <div className="flex items-center gap-2">
                  <Sparkles
                    width={16}
                    height={16}
                    fill="none"
                    stroke="currentColor"
                    className="w-4 h-4 shrink-0 text-[#388E3C] dark:text-[#10B981]"
                  />
                  <span className="text-xs sm:text-sm font-bold text-[#0E2F0E] dark:text-[#F8FAFC]">
                    Bunu mu demek istediniz?
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {didYouMeanSuggestions.map((suggestion) => (
                    <button
                      key={suggestion.word}
                      type="button"
                      onClick={() => handleSelectDidYouMean(suggestion.word)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#FFFFFF] dark:bg-[#1E293B] border border-[#B4C6A6] dark:border-[#334155] text-xs sm:text-sm font-bold text-[#0E2F0E] dark:text-[#F8FAFC] hover:bg-[#388E3C] hover:text-[#FFFFFF] hover:border-[#388E3C] dark:hover:bg-[#4F46E5] dark:hover:text-[#FFFFFF] dark:hover:border-[#4F46E5] transition-colors cursor-pointer"
                    >
                      <span className="font-['Outfit']">{suggestion.word}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {effectiveDirection === 'tr-en' ? (
              !isOfflineDictLoaded ? (
                <div className="rounded-2xl p-4 sm:p-5 bg-[#eef2ff] dark:bg-[#1e1b4b] border border-[#c7d2fe] dark:border-[#3730a3] flex items-center gap-3 animate-in fade-in duration-150">
                  <Loader2 width={20} height={20} fill="none" stroke="#4f46e5" className="w-5 h-5 animate-spin shrink-0" />
                  <p className="text-sm font-bold text-[#0f172a] dark:text-[#ffffff]">
                    Genel sözlük yükleniyor...
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl p-4 sm:p-5 bg-[#f8fafc] dark:bg-[#0f172a] border border-[#e2e8f0] dark:border-[#334155] flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left animate-in fade-in duration-150">
                  <div className="flex items-center gap-3">
                    <BookOpen width={20} height={20} fill="none" stroke="#64748b" className="w-5 h-5 shrink-0" />
                    <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      &lsquo;{searchQuery.trim()}&rsquo; için Türkçe→İngilizce eşleşme bulunamadı.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setManualDirection('en-tr')}
                      className="px-3 py-2 rounded-xl text-xs font-bold border border-[#cbd5e1] dark:border-[#334155] bg-[#ffffff] dark:bg-[#1e293b] text-[#0f172a] dark:text-[#f8fafc] hover:bg-[#f1f5f9] dark:hover:bg-[#334155] transition-colors cursor-pointer"
                    >
                      İngilizce Ara
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setManualDirection(null);
                        setCefrFilter('Tümü');
                        setPosFilter('all');
                        setStatusFilter('all');
                      }}
                      style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
                      className="legacy-btn-green px-3.5 py-2 bg-[#16a34a] text-[#ffffff] rounded-xl text-xs font-semibold hover:bg-[#15803d] transition-colors cursor-pointer"
                    >
                      Temizle
                    </button>
                  </div>
                </div>
              )
            ) : !isOnline ||
            (typeof navigator !== 'undefined' && navigator.onLine === false) ||
            onlineErrorReason === 'offline' ||
            onlineErrorReason === 'network_error' ? (
              <div className="rounded-2xl p-4 sm:p-5 bg-[#fffbeb] dark:bg-[#451a03] border border-[#fde68a] dark:border-[#92400e] flex flex-col sm:flex-row items-center sm:items-start gap-3 text-center sm:text-left animate-in fade-in duration-150">
                <div className="w-10 h-10 rounded-full bg-[#fef3c7] dark:bg-[#78350f] flex items-center justify-center shrink-0">
                  <WifiOff width={20} height={20} fill="none" stroke="#d97706" className="w-5 h-5" />
                </div>
                <div className="flex-1 space-y-1">
                  <p className="text-sm font-semibold text-[#0f172a] dark:text-[#ffffff] leading-relaxed">
                    &lsquo;{searchQuery.trim()}&rsquo; yerel veritabanında bulunamadı. Çevrimiçi sözlükte aramak için internet bağlantınızı açın.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setManualDirection(null);
                    setOnlineResults([]);
                    setOnlineErrorReason(null);
                  }}
                  className="px-3.5 py-2 bg-[#ffffff] dark:bg-[#1e293b] border border-[#fde68a] dark:border-[#92400e] text-[#334155] dark:text-[#e2e8f0] rounded-xl text-xs font-semibold hover:bg-[#fef3c7] dark:hover:bg-[#334155] transition-colors shrink-0 cursor-pointer"
                >
                  Temizle
                </button>
              </div>
            ) : isOnlineLoading || !isOfflineDictLoaded || onlineErrorReason === null ? (
              <div className="rounded-2xl p-4 sm:p-5 bg-[#eef2ff] dark:bg-[#1e1b4b] border border-[#c7d2fe] dark:border-[#3730a3] flex items-center gap-3 animate-in fade-in duration-150">
                <Loader2 width={20} height={20} fill="none" stroke="#4f46e5" className="w-5 h-5 animate-spin shrink-0" />
                <div className="text-left">
                  <p className="text-sm font-bold text-[#0f172a] dark:text-[#ffffff]">
                    Çevrimiçi sözlükte aranıyor...
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#cbd5e1]">
                    &lsquo;{searchQuery.trim()}&rsquo; için anlam, telaffuz ve tanım getiriliyor.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl p-4 sm:p-5 bg-[#f8fafc] dark:bg-[#0f172a] border border-[#e2e8f0] dark:border-[#334155] flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left animate-in fade-in duration-150">
                <div className="flex items-center gap-3">
                  <BookOpen width={20} height={20} fill="none" stroke="#64748b" className="w-5 h-5 shrink-0" />
                  <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Bu kelime sözlüklerde bulunamadı.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setManualDirection(null);
                    setCefrFilter('Tümü');
                    setPosFilter('all');
                    setStatusFilter('all');
                  }}
                  style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
                  className="legacy-btn-green px-3.5 py-2 bg-[#16a34a] text-[#ffffff] rounded-xl text-xs font-semibold hover:bg-[#15803d] transition-colors shrink-0 cursor-pointer"
                >
                  Aramayı Temizle
                </button>
              </div>
            )}
          </div>
        )}

        {/* Filter Controls Card: CEFR Level, Part of Speech & Status (shown while searching; overlaid by floating results) */}
        <div className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-4 sm:p-5 border border-[#e2e8f0] dark:border-[#334155] space-y-3 transition-colors">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* CEFR Level Segmented Control Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-[#f1f5f9] dark:bg-[#0f172a] rounded-2xl w-full sm:w-auto">
            {(['Tümü', 'A1-A2', 'B1-B2'] as CefrFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCefrFilter(tab)}
                style={cefrFilter === tab ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
                className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  cefrFilter === tab
                    ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] shadow-sm'
                    : 'text-[#475569] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-[#f8fafc] font-medium'
                }`}
              >
                {tab === 'Tümü' ? 'Tüm Seviyeler' : tab}
              </button>
            ))}
          </div>

          {/* Part of Speech Filter - HIGH CONTRAST ACTIVE STATE */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none text-xs">
            <span className="text-[#475569] dark:text-[#94a3b8] font-bold shrink-0 mr-1 text-[11px] flex items-center gap-1">
              <Filter width={12} height={12} fill="none" stroke="#16a34a" className="w-3 h-3" />
              <span>Tür:</span>
            </span>
            {[
              { id: 'all', label: 'Tümü' },
              { id: 'noun', label: 'İsim' },
              { id: 'verb', label: 'Fiil' },
              { id: 'adjective', label: 'Sıfat' },
              { id: 'adverb', label: 'Zarf' },
            ].map((p) => {
              const isActive = posFilter === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPosFilter(p.id as PosFilter)}
                  style={isActive ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
                  className={`px-3 py-1.5 rounded-xl text-xs tracking-tight transition-all shrink-0 cursor-pointer ${
                    isActive
                      ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] font-bold shadow-md'
                      : 'bg-[#f1f5f9] dark:bg-[#0f172a] text-[#475569] dark:text-[#94a3b8] hover:bg-[#e2e8f0] dark:hover:bg-[#334155] font-medium'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Status Filters: All, Öğrenildi, Çalışılıyor */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#f1f5f9] dark:border-[#334155]">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[#475569] dark:text-[#94a3b8] font-semibold mr-1 text-[11px]">Durum:</span>
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              style={statusFilter === 'all' ? { backgroundColor: '#0f172a', color: '#ffffff' } : undefined}
              className={`px-3 py-1 rounded-xl font-semibold text-[11px] transition-all cursor-pointer ${
                statusFilter === 'all'
                  ? 'legacy-btn-dark bg-[#0f172a] text-[#ffffff] border border-[#334155] shadow-xs'
                  : 'bg-[#f1f5f9] dark:bg-[#0f172a] text-[#475569] dark:text-[#94a3b8] hover:bg-[#e2e8f0] dark:hover:bg-[#334155]'
              }`}
            >
              Tümü
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('ogrenildi')}
              style={statusFilter === 'ogrenildi' ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
              className={`px-3 py-1 rounded-xl font-bold text-[11px] flex items-center gap-1 transition-all cursor-pointer ${
                statusFilter === 'ogrenildi'
                  ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] shadow-xs'
                  : 'bg-[#ecfdf5] dark:bg-[#022c22] text-[#15803d] dark:text-[#6ee7b7] border border-[#a7f3d0] dark:border-[#065f46] hover:bg-[#d1fae5]'
              }`}
            >
              <CheckCircle2
                width={14}
                height={14}
                fill="none"
                stroke={statusFilter === 'ogrenildi' ? '#ffffff' : '#16a34a'}
                className="w-3.5 h-3.5"
              />
              <span>Öğrenildi</span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('calisiliyor')}
              style={statusFilter === 'calisiliyor' ? { backgroundColor: '#d97706', color: '#ffffff' } : undefined}
              className={`px-3 py-1 rounded-xl font-bold text-[11px] flex items-center gap-1 transition-all cursor-pointer ${
                statusFilter === 'calisiliyor'
                  ? 'bg-[#d97706] text-[#ffffff] shadow-xs'
                  : 'bg-[#fffbeb] dark:bg-[#451a03] text-[#b45309] dark:text-[#fcd34d] border border-[#fde68a] dark:border-[#92400e] hover:bg-[#fef3c7]'
              }`}
            >
              <Clock
                width={14}
                height={14}
                fill="none"
                stroke={statusFilter === 'calisiliyor' ? '#ffffff' : '#d97706'}
                className="w-3.5 h-3.5"
              />
              <span>Çalışılıyor</span>
            </button>
          </div>

          {/* Online Fallback Status Line (strictly hidden whenever Tier 1 Prep Cards match; Tier 2 banner renders directly above its table) */}
          {!isTier1Hit && (isOnlineLoading || isFromOnlineDict) && (
            <div className="text-xs text-[#475569] dark:text-[#94a3b8]">
              {isOnlineLoading ? (
                <span className="flex items-center gap-1.5 font-medium text-[#16a34a] dark:text-[#34d399]">
                  <Loader2 width={14} height={14} fill="none" stroke="#16a34a" className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Çevrimiçi sözlükte aranıyor...</span>
                </span>
              ) : (
                <span className="flex items-center gap-1.5 font-medium text-[#0f766e] dark:text-[#5eead4]">
                  <Globe width={14} height={14} fill="none" stroke="#14b8a6" className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Yerel sözlüklerde bulunamadı, <strong className="font-bold">Çevrimiçi Sözlük 🌐</strong> üzerinden sonuç gösteriliyor
                  </span>
                </span>
              )}
            </div>
          )}
        </div>
        </div>
      </div>
      )}

      {/* Empty Search Home State | Single List Rule: hide main list whenever floating dropdown is open */}
      {!hasSearchInput ? (
        <DailyDiscoveryCards
          words={words}
          onAddWordToFavorites={handleAddDailyWordToFavorites}
          onToggleFavorite={onToggleFavorite}
        />
      ) : isDropdownVisible ? null : focusedDropdownWord ? (
        <div className="space-y-3">
          {isHomographTrModeActive && renderHomographReturnBar(false)}
          {!focusedDropdownWord.isOfflineDict &&
          !focusedDropdownWord.id.startsWith('offline_') &&
          !focusedDropdownWord.isOnlineDict ? (
            renderPrepCardsList(1, [focusedDropdownWord])
          ) : (
            <>
              <article
                className={`rounded-3xl p-4 sm:p-5 border shadow-xs transition-colors ${
                isDarkMode
                  ? 'bg-[#1e293b] border-[#334155]'
                  : 'bg-[#ffffff] border-[#cbd5e1]'
              }`}
            >
              {focusedDropdownSiblings && focusedDropdownSiblings.length > 1 && (
                <div
                  className={`mb-3.5 rounded-2xl p-3 border space-y-2 ${
                    isDarkMode
                      ? 'bg-[#0f172a] border-[#334155]'
                      : 'bg-[#f8fafc] border-[#e2e8f0]'
                  }`}
                >
                  <span
                    className={`block text-[11px] font-bold ${
                      isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
                    }`}
                  >
                    {selectedDropdownItem?.groupLabel
                      ? `"${selectedDropdownItem.groupLabel}" için diğer karşılıklar:`
                      : 'Diğer İngilizce karşılıklar:'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {focusedDropdownSiblings.map((sib) => {
                      const isActive =
                        sib.id === focusedDropdownWord.id ||
                        toEnglishLower(sib.word.trim()) ===
                          toEnglishLower(focusedDropdownWord.word.trim());
                      return (
                        <button
                          key={sib.id}
                          type="button"
                          onClick={() =>
                            setSelectedDropdownItem((prev) =>
                              prev ? { ...prev, word: sib } : { word: sib }
                            )
                          }
                          className={`px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                            isActive
                              ? isDarkMode
                                ? 'bg-[#047857] text-[#ffffff] border-[#34d399]'
                                : 'bg-[#16a34a] text-[#ffffff] border-[#16a34a]'
                              : isDarkMode
                              ? 'bg-[#1e293b] text-[#e2e8f0] border-[#334155] hover:border-[#34d399]'
                              : 'bg-[#ffffff] text-[#0f172a] border-[#cbd5e1] hover:border-[#16a34a]'
                          }`}
                        >
                          {sib.word}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3
                      className={`text-xl sm:text-2xl font-extrabold font-['Outfit'] tracking-tight break-words ${
                        isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                      }`}
                    >
                      {focusedDropdownWord.word}
                    </h3>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSpeakCardText(
                          focusedDropdownWord.word,
                          `focused-word-${focusedDropdownWord.id}`
                        );
                      }}
                      aria-label={`İngilizce telaffuz: ${focusedDropdownWord.word}`}
                      title="İngilizce telaffuzu dinle"
                      className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                        speakingKey === `focused-word-${focusedDropdownWord.id}`
                          ? isDarkMode
                            ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                            : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                          : isDarkMode
                          ? 'bg-[#0f172a] text-[#cbd5e1] border-[#334155] hover:text-[#ffffff] hover:border-[#34d399]'
                          : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1] hover:text-[#15803d] hover:border-[#86efac]'
                      }`}
                    >
                      <Volume2 width={16} height={16} fill="none" stroke="currentColor" className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border inline-flex items-center gap-1 ${
                        isDarkMode
                          ? 'bg-[#0f172a] text-[#e2e8f0] border-[#334155]'
                          : 'bg-[#e2f0d9] text-[#0e2f0e] border-[#b4c6a6]'
                      }`}
                    >
                      <BookOpen width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      <span>Çevrimdışı Sözlük</span>
                    </span>
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(
                        focusedDropdownWord.partOfSpeech
                      )}`}
                    >
                      {focusedDropdownWord.offlinePosLabel ||
                        getPosTurkishLabel(focusedDropdownWord.partOfSpeech)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <ReportFlagButton
                    payload={buildReportWordPayload(focusedDropdownWord)}
                    size="md"
                  />
                  <FavoriteHeartButton
                    isFavorite={Boolean(focusedDropdownWord.isFavorite)}
                    onToggle={() =>
                      onToggleFavorite(focusedDropdownWord.id, focusedDropdownWord)
                    }
                  />
                </div>
              </div>

              <div
                className={`mt-3 pt-3 border-t ${
                  isDarkMode ? 'border-[#334155]' : 'border-[#e2e8f0]'
                }`}
              >
                <p
                  className={`text-base sm:text-lg font-bold leading-snug break-words ${
                    isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                  }`}
                >
                  {focusedDropdownWord.trMeaning || focusedDropdownWord.meaning}
                </p>
              </div>
            </article>
            {shouldShowHomographBanner && renderHomographPromptBanner(false)}
            </>
          )}

          {totalResultCount > 1 && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setSelectedDropdownItem(null)}
                className={`px-4 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-[#1e293b] border-[#334155] text-[#6ee7b7] hover:bg-[#0f172a]'
                    : 'bg-[#ffffff] border-[#b4c6a6] text-[#15803d] hover:bg-[#f3f9ef]'
                }`}
              >
                Tüm Sonuçları Gör ({totalResultCount})
              </button>
            </div>
          )}
        </div>
      ) : totalResultCount === 0 ? (
        searchQuery.trim().length >= 2 ? null : (
          <div className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-8 text-center border border-[#e2e8f0] dark:border-[#334155] transition-colors">
            <BookOpen width={48} height={48} fill="none" stroke="#94a3b8" className="w-12 h-12 mx-auto mb-3" />
            <h3 className="text-base font-bold text-[#0f172a] dark:text-[#f8fafc]">
              Kelime bulunamadı
            </h3>
            <p className="text-sm text-[#475569] dark:text-[#94a3b8] mt-1 max-w-sm mx-auto">
              Farklı harflerle aramayı deneyebilir veya arama yönünü değiştirebilirsiniz.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setManualDirection(null);
                setCefrFilter('Tümü');
                setPosFilter('all');
                setStatusFilter('all');
              }}
              style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
              className="legacy-btn-green mt-4 px-4 py-2 bg-[#16a34a] text-[#ffffff] rounded-xl text-xs font-semibold hover:bg-[#15803d] transition-colors cursor-pointer"
            >
              Tüm Filtreleri Temizle
            </button>
          </div>
        )
      ) : (
        <>
          {/* Combined Display: Homograph TR->EN | TR->EN Unified Table | EN->TR Tier 1 Prep Cards + Deduplicated Tier 2 Offline Table */}
          {isHomographTrModeActive ? (
            <div className="space-y-2.5">
              {renderHomographReturnBar(false)}
              {manualHomographEntry
                ? renderManualHomographCard(manualHomographEntry, false)
                : renderSplitResultsTable(visibleBatchCount, false)}
            </div>
          ) : effectiveDirection === 'tr-en' ? (
            renderSplitResultsTable(visibleBatchCount, false)
          ) : (
            (() => {
              const visiblePrepCount = Math.min(prepMatches.length, visibleBatchCount);
              const visibleOfflineCount = Math.max(0, visibleBatchCount - visiblePrepCount);

              return (
                <div className="space-y-4">
                  {visiblePrepCount > 0 && renderFloatingPrepCards(visiblePrepCount, false)}

                  {visibleOfflineCount > 0 && tier2EnglishFinalRows.length > 0 && (
                    <div
                      className={
                        prepMatches.length > 0
                          ? `pt-3 border-t space-y-2.5 ${
                              isDarkMode ? 'border-[#334155]' : 'border-[#cbd5e1]'
                            }`
                          : 'space-y-2.5'
                      }
                    >
                      {prepMatches.length === 0 && isFromOfflineDict ? (
                        <div
                          className={`rounded-2xl px-4 py-2.5 border flex items-center gap-2 text-xs sm:text-sm font-semibold ${
                            isDarkMode
                              ? 'bg-[#022c22] border-[#065f46] text-[#6ee7b7]'
                              : 'bg-[#f3f9ef] border-[#b4c6a6] text-[#15803d]'
                          }`}
                        >
                          <BookOpen
                            width={15}
                            height={15}
                            fill="none"
                            stroke="currentColor"
                            className="w-4 h-4 shrink-0"
                          />
                          <span>
                            Hazırlık kartlarında bulunamadı, Çevrimdışı Sözlük üzerinden sonuç gösteriliyor
                          </span>
                        </div>
                      ) : (
                        prepMatches.length > 0 && (
                          <div
                            className={`rounded-2xl px-4 py-2 border flex items-center justify-between gap-2 text-xs font-bold ${
                              isDarkMode
                                ? 'bg-[#0f172a] border-[#334155] text-[#6ee7b7]'
                                : 'bg-[#f8fafc] border-[#cbd5e1] text-[#15803d]'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5 tracking-wide">
                              <BookOpen
                                width={14}
                                height={14}
                                fill="none"
                                stroke="currentColor"
                                className="w-3.5 h-3.5 shrink-0"
                              />
                              <span>Çevrimdışı Sözlük</span>
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
                              }`}
                            >
                              {tier2EnglishFinalRows.length} sonuç
                            </span>
                          </div>
                        )
                      )}
                      {renderSplitResultsTable(visibleOfflineCount, false, visiblePrepCount)}
                    </div>
                  )}
                </div>
              );
            })()
          )}

          {totalResultCount > visibleBatchCount && (
            <div className="pt-2 pb-4 text-center">
              <button
                type="button"
                onClick={() => setVisibleBatchCount((prev) => prev + 30)}
                className="w-full sm:w-auto px-8 py-3.5 rounded-2xl bg-[#ffffff] dark:bg-[#1e293b] border border-[#e2e8f0] dark:border-[#334155] text-sm font-bold text-[#16a34a] dark:text-[#34d399] hover:bg-[#f8fafc] dark:hover:bg-[#334155] shadow-xs hover:shadow-md transition-all cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <span>Daha Fazla Sonuç Göster</span>
              </button>
            </div>
          )}
        </>
      )}

      {/* Word Detail Modal (opens on row click or individual English word click in TR->EN mode) */}
      {activeDetailWord && (
        <DictionaryWordDetailModal
          word={activeDetailWord}
          groupLabel={detailModalState?.groupLabel}
          siblingWords={activeDetailSiblings}
          onSelectSibling={(nextWord) =>
            setDetailModalState((prev) =>
              prev ? { ...prev, word: nextWord } : { word: nextWord }
            )
          }
          onClose={() => setDetailModalState(null)}
          onToggleFavorite={onToggleFavorite}
          onUpdateStatus={onUpdateStatus}
          onPracticeWord={onPracticeWord}
        />
      )}
    </div>
  );
};
