import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  X,
  Volume2,
  Bookmark,
  Heart,
  ChevronDown,
  ChevronUp,
  Sparkles,
  BookOpen,
  Mic,
  CheckCircle2,
  Clock,
  Filter,
  ArrowUpRight,
  ArrowRight,
  BookA,
  Globe,
  Loader2,
  WifiOff
} from 'lucide-react';
import { WordEntry, CefrFilter, PosFilter, WordStatus } from '../types';
import {
  getWordSearchIndex,
  normalizeForSearch,
  toTurkishLower,
  hasTurkishSpecificChars,
} from '../utils/turkishSearch';
import { speakText } from '../utils/textToSpeech';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';
import { getCefrBadgeClass, getPosBadgeClass, getPosTurkishLabel } from '../utils/themeBadges';
import { VerbConjugationBadge } from '../utils/verbConjugation';
import {
  offlineDictionary,
  searchOfflineDictionaryEnglish,
  searchOfflineDictionaryTurkish,
  ensureOfflineDictionaryLoaded,
  PREP_CARD_WORD_SET,
} from '../data/offlineDictionaryLoader';
import { lookupOnlineDictionary, getCachedOnlineWord } from '../utils/onlineDictionary';
import { compareWordsAlphabetically } from '../data/initialWords';
import { findDidYouMeanSuggestions } from '../utils/didYouMean';
import {
  detectSearchDirection,
  buildTurkishGroupedResults,
  rankEnglishResults,
  SearchDirection,
  TurkishGroupedRow,
} from '../utils/dictionarySearchEngine';
import { DailyDiscoveryCards } from './DailyDiscoveryCards';
import { DictionaryWordDetailModal } from './DictionaryWordDetailModal';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const matchesPartOfSpeechFilter = (item: WordEntry, filter: PosFilter): boolean => {
  if (filter === 'all') return true;
  const pos = item.partOfSpeech;
  const type = item.type;
  if (pos === filter || type === filter) return true;
  if (filter === 'adjective') return pos === 'adj' || type === 'adj';
  if (filter === 'adverb') return pos === 'adv' || type === 'adv';
  return false;
};

interface DictionaryViewProps {
  words: WordEntry[];
  onToggleFavorite: (id: string, fallbackEntry?: WordEntry) => void;
  onAddWordsToFavorites?: (wordIds: string[], fallbackEntries?: WordEntry[]) => void;
  onUpdateStatus?: (id: string, status: WordStatus) => void;
  onPracticeWord?: (word: WordEntry) => void;
}

const getPosAbbr = (pos: string) => {
  switch (pos) {
    case 'noun': return 'n';
    case 'verb': return 'v';
    case 'adjective': return 'adj';
    case 'adverb': return 'adv';
    default: return pos;
  }
};

export const DictionaryView: React.FC<DictionaryViewProps> = ({
  words,
  onToggleFavorite,
  onAddWordsToFavorites,
  onUpdateStatus,
  onPracticeWord,
}) => {
  // View mode switcher: standard (Sözlük Arama) vs directory (A-Z Dizin)
  const [viewMode, setViewMode] = useState<'standard' | 'directory'>('standard');

  // Track background async load state of external public/sozluk.json offline dictionary
  const [isOfflineDictLoaded, setIsOfflineDictLoaded] = useState(() =>
    offlineDictionary.getIsLoaded()
  );

  useEffect(() => {
    ensureOfflineDictionaryLoaded();
    return offlineDictionary.subscribe(() => {
      setIsOfflineDictLoaded(true);
    });
  }, []);

  // Live Prep Card words (excluding any bookmarked offline/online entries) & fast lowercase Set for ZERO collision
  const prepCardWords = useMemo(
    () =>
      words.filter(
        (w) =>
          !w.isOfflineDict &&
          !w.id.startsWith('offline_') &&
          !w.isOnlineDict &&
          !w.id.startsWith('online_')
      ),
    [words]
  );

  const prepCardWordSet = useMemo(() => {
    const set = new Set<string>(PREP_CARD_WORD_SET);
    for (const w of prepCardWords) {
      if (w.word) set.add(w.word.trim().toLowerCase());
    }
    return set;
  }, [prepCardWords]);

  // Directory Mode states: default Part of Speech is 'verb' (Fiil) as requested
  const [directoryPos, setDirectoryPos] = useState<PosFilter>('verb');
  const [selectedLetter, setSelectedLetter] = useState<string>('A');
  const [expandedDirCardId, setExpandedDirCardId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [manualDirection, setManualDirection] = useState<SearchDirection | null>(null);
  const [cefrFilter, setCefrFilter] = useState<CefrFilter>('Tümü');
  const [posFilter, setPosFilter] = useState<PosFilter>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ogrenildi' | 'calisiliyor'>('all');
  const [speakingId, setSpeakingId] = useState<string | null>(null);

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

  // Progressive batch rendering & floating live results overlay state
  const [visibleBatchCount, setVisibleBatchCount] = useState(30);
  const [activeRowIndex, setActiveRowIndex] = useState<number>(-1);
  const [isFloatingOpen, setIsFloatingOpen] = useState<boolean>(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const searchFormRef = useRef<HTMLFormElement>(null);
  const searchBoxContainerRef = useRef<HTMLDivElement>(null);
  const shouldClearOnNextTapRef = useRef<boolean>(false);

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
      const key = (w.word || '').trim().toLocaleLowerCase('en-US');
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
    if (byIdMatch) return byIdMatch;
    const key = (entry.word || '').trim().toLocaleLowerCase('en-US');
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
      return byWordMatch;
    }
    return entry;
  };

  // Auto-detect search direction (EN->TR vs TR->EN) unless manually toggled
  const autoDirection = useMemo<SearchDirection>(
    () => detectSearchDirection(searchQuery, prepCardWords, prepCardWordSet),
    [searchQuery, prepCardWords, prepCardWordSet, isOfflineDictLoaded]
  );

  const effectiveDirection: SearchDirection = manualDirection ?? autoDirection;

  const handleToggleDirection = () => {
    setManualDirection((prev) => {
      const current = prev ?? autoDirection;
      return current === 'en-tr' ? 'tr-en' : 'en-tr';
    });
    setActiveRowIndex(-1);
    ensureOfflineDictionaryLoaded();
  };

  // Reset pagination batch count when search, direction, or filters change
  useEffect(() => {
    setVisibleBatchCount(30);
    setActiveRowIndex(-1);
  }, [searchQuery, effectiveDirection, cefrFilter, posFilter, statusFilter]);

  // Compute word counts per letter for the alphabet selector given the current directory POS filter
  const letterCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const char of ALPHABET) {
      counts[char] = 0;
    }
    for (const w of words) {
      if (!matchesPartOfSpeechFilter(w, directoryPos)) continue;
      const firstChar = w.word.trim().charAt(0).toUpperCase();
      if (counts[firstChar] !== undefined) {
        counts[firstChar]++;
      }
    }
    return counts;
  }, [words, directoryPos]);

  // Words matching the selected letter and directory POS filter (always strictly A-Z)
  const directoryWords = useMemo(() => {
    return words
      .filter((w) => {
        if (!matchesPartOfSpeechFilter(w, directoryPos)) return false;
        return w.word.trim().toUpperCase().startsWith(selectedLetter);
      })
      .sort(compareWordsAlphabetically);
  }, [words, directoryPos, selectedLetter]);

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

  // Direction-aware search pipeline:
  // - EN->TR: English headword matches (Prep Cards academic pool prioritized, then 85K offline dictionary)
  // - TR->EN: Turkish meaning pieces split by comma/semicolon, grouped cleanly into single rows, academic English words first
  const { englishLocalRows, turkishGroupedRows, isFromOfflineDict } = useMemo(() => {
    const trimmedQuery = searchQuery.trim();
    if (!trimmedQuery) {
      return {
        englishLocalRows: [] as WordEntry[],
        turkishGroupedRows: [] as TurkishGroupedRow[],
        isFromOfflineDict: false,
      };
    }

    const canUseOfflineDict = cefrFilter === 'Tümü' && statusFilter === 'all';
    const filteredPrepBase = filterPrepCardsByControls(prepCardWords);

    if (effectiveDirection === 'tr-en') {
      const offlineCandidates = canUseOfflineDict
        ? searchOfflineDictionaryTurkish(trimmedQuery, 450, prepCardWordSet)
            .filter((item) => matchesPartOfSpeechFilter(item, posFilter))
            .map((entry) => hydrateEntry(entry))
        : [];

      const grouped = buildTurkishGroupedResults(
        trimmedQuery,
        filteredPrepBase,
        offlineCandidates,
        prepCardWordSet
      );

      const usedOfflineOnly =
        grouped.length > 0 && grouped.every((row) => !row.hasAcademic);

      return {
        englishLocalRows: [] as WordEntry[],
        turkishGroupedRows: grouped,
        isFromOfflineDict: usedOfflineOnly,
      };
    }

    // EN -> TR mode
    const queryTrLower = toTurkishLower(trimmedQuery);
    const normQuery = normalizeForSearch(trimmedQuery);
    const queryTokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];
    const isMultiWord = queryTokens.length > 1;

    const prepEnMatches = filteredPrepBase.filter((item) => {
      const idx = getWordSearchIndex(item);
      if (idx.wordLower.startsWith(queryTrLower) || idx.wordNorm.startsWith(normQuery)) {
        return true;
      }
      if (isMultiWord) {
        return queryTokens.every((qt) => idx.wordTokens.some((wt) => wt.startsWith(qt)));
      }
      return false;
    });

    const offlineEnMatches = canUseOfflineDict
      ? searchOfflineDictionaryEnglish(trimmedQuery, 50, prepCardWordSet)
          .filter((item) => matchesPartOfSpeechFilter(item, posFilter))
          .map((entry) => hydrateEntry(entry))
      : [];

    const rankedEn = rankEnglishResults(trimmedQuery, [...prepEnMatches, ...offlineEnMatches]);

    return {
      englishLocalRows: rankedEn,
      turkishGroupedRows: [] as TurkishGroupedRow[],
      isFromOfflineDict: prepEnMatches.length === 0 && offlineEnMatches.length > 0,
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
    isOfflineDictLoaded,
  ]);

  // Exact local match check (used to skip unnecessary Tier 3 online lookup)
  const hasExactLocalMatch = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return false;
    const queryTrLower = toTurkishLower(trimmed);
    const normQuery = normalizeForSearch(trimmed);

    if (effectiveDirection === 'tr-en') {
      return turkishGroupedRows.some((row) => row.matchTier === 1);
    }

    return englishLocalRows.some((w) => {
      const idx = getWordSearchIndex(w);
      return idx.wordLower === queryTrLower || (normQuery !== '' && idx.wordNorm === normQuery);
    });
  }, [englishLocalRows, turkishGroupedRows, searchQuery, effectiveDirection]);

  // Final EN->TR list including optional Tier 3 Online Dictionary fallback
  const englishFinalRows = useMemo(() => {
    if (effectiveDirection !== 'en-tr') return [];
    if (onlineResults.length > 0 && !hasExactLocalMatch) {
      const hydratedOnline = onlineResults.map((entry) => hydrateEntry(entry));
      const onlineKeySet = new Set(
        hydratedOnline.map((w) => toTurkishLower(w.word.trim()))
      );
      const remainingLocal = englishLocalRows.filter(
        (w) => !onlineKeySet.has(toTurkishLower(w.word.trim()))
      );
      return [...remainingLocal, ...hydratedOnline];
    }
    return englishLocalRows;
  }, [effectiveDirection, englishLocalRows, onlineResults, hasExactLocalMatch, savedWordsLookup]);

  const totalResultCount =
    effectiveDirection === 'tr-en' ? turkishGroupedRows.length : englishFinalRows.length;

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
  }, [searchQuery, effectiveDirection, totalResultCount, prepCardWords, isOfflineDictLoaded]);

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

  // Stage 3: Automatic Online Lookup (EN->TR only, 500ms debounced on typing, 0ms on Enter/Button)
  useEffect(() => {
    const trimmedQuery = searchQuery.trim();

    if (
      viewMode !== 'standard' ||
      effectiveDirection !== 'en-tr' ||
      hasTurkishSpecificChars(trimmedQuery) ||
      trimmedQuery.length < 2 ||
      hasExactLocalMatch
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
    effectiveDirection,
    hasExactLocalMatch,
    isOfflineDictLoaded,
    viewMode,
    isOnline,
    searchSubmitCount,
  ]);

  const isFromOnlineDict =
    effectiveDirection === 'en-tr' && onlineResults.length > 0 && !hasExactLocalMatch;

  // Open Word Detail Modal (hydrating live Defterim state)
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

  // Layer 1 Back Button handler: close detail modal, floating live list, expanded directory card, or active search query before exiting
  const backStateRef = useRef({
    hasDetailModal: false,
    isFloatingVisible: false,
    expandedDirCardId: null as string | null,
    hasSearchQuery: false,
  });

  useEffect(() => {
    const hasDetailModal = detailModalState !== null;
    const hasSearchQuery = searchQuery.trim().length > 0;
    const isFloatingVisible = isFloatingOpen && hasSearchQuery;
    backStateRef.current = {
      hasDetailModal,
      isFloatingVisible,
      expandedDirCardId,
      hasSearchQuery,
    };
    if (hasDetailModal || isFloatingVisible || expandedDirCardId !== null || hasSearchQuery) {
      notifyOverlayOpened();
    }
  }, [detailModalState, isFloatingOpen, expandedDirCardId, searchQuery]);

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
      if (state.expandedDirCardId !== null) {
        setExpandedDirCardId(null);
        return true;
      }
      if (state.hasSearchQuery) {
        setSearchQuery('');
        setManualDirection(null);
        setIsFloatingOpen(false);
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
    setActiveRowIndex(-1);
    if (searchQuery.trim().length > 0) {
      shouldClearOnNextTapRef.current = true;
    }
    inputRef.current?.blur();
    ensureOfflineDictionaryLoaded();

    const trimmed = searchQuery.trim();
    if (
      effectiveDirection === 'en-tr' &&
      !hasTurkishSpecificChars(trimmed) &&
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

    const visibleCount = Math.min(totalResultCount, visibleBatchCount);

    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeRowIndex >= 0 && activeRowIndex < visibleCount) {
        if (effectiveDirection === 'tr-en') {
          const row = turkishGroupedRows[activeRowIndex];
          if (row && row.words[0]) {
            openWordDetail(row.words[0], row.displayTr, row.words);
            return;
          }
        } else {
          const row = englishFinalRows[activeRowIndex];
          if (row) {
            openWordDetail(row);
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

  // Pronunciation handler - ONLY used for English target words and English example sentences
  const handleSpeakEnglish = (text: string, id: string) => {
    setSpeakingId(id);
    speakText(text, 'en-US', 1.0, () => {
      setSpeakingId(null);
    });
  };

  const hasSearchInput = searchQuery.trim().length > 0;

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

  // Shared 50% Left / 50% Right Split Dictionary Table Renderer
  // Used by both the floating live results dropdown (overlaying filters) and the full results table below
  const renderSplitResultsTable = (maxRows: number, isFloating: boolean) => (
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
      {/* Table Column Header */}
      <div
        className={`grid grid-cols-2 border-b ${
          isFloating ? 'sticky top-0 z-10' : ''
        } ${
          isDarkMode
            ? 'bg-[#0f172a] border-[#334155]'
            : 'bg-[#f8fafc] border-[#cbd5e1]'
        }`}
      >
        <div
          className={`px-3.5 sm:px-4 py-2 border-r text-left text-[11px] font-extrabold uppercase tracking-wider ${
            isDarkMode
              ? 'border-[#334155] text-[#94a3b8]'
              : 'border-[#cbd5e1] text-[#475569]'
          }`}
        >
          {effectiveDirection === 'en-tr' ? 'İngilizce' : 'Türkçe'}
        </div>
        <div
          className={`pl-3 sm:pl-4 pr-3.5 sm:pr-4 py-2 text-left text-[11px] font-extrabold uppercase tracking-wider ${
            isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
          }`}
        >
          {effectiveDirection === 'en-tr' ? 'Türkçe Karşılık' : 'İngilizce Karşılıklar'}
        </div>
      </div>

      {/* Table Rows */}
      {effectiveDirection === 'tr-en' ? (
        <div>
          {turkishGroupedRows.slice(0, maxRows).map((group, rowIdx) => {
            const isActiveRow = activeRowIndex === rowIdx;
            const primaryWord = group.words[0];

            return (
              <div
                key={`${isFloating ? 'fl-' : ''}${group.key}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (primaryWord) {
                    openWordDetail(primaryWord, group.displayTr, group.words);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (primaryWord) {
                      openWordDetail(primaryWord, group.displayTr, group.words);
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
                {/* Left 50% Column: Matched Turkish Meaning (once, bold, left-aligned) */}
                <div
                  className={`px-3.5 sm:px-4 ${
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

                {/* Right 50% Column: Deduplicated English Equivalents (comma-separated, individually clickable) */}
                <div
                  className={`pl-3 sm:pl-4 pr-3.5 sm:pr-4 ${
                    isFloating ? 'py-2.5' : 'py-3'
                  } text-left min-w-0 flex items-center`}
                >
                  <div className="text-xs sm:text-sm leading-relaxed break-words text-left w-full">
                    {group.words.map((entry, wordIdx) => {
                      const isAcademic =
                        !entry.isOfflineDict &&
                        !entry.id.startsWith('offline_') &&
                        !entry.isOnlineDict;
                      const isSaved = Boolean(entry.isFavorite);

                      return (
                        <React.Fragment key={entry.id}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openWordDetail(entry, group.displayTr, group.words);
                            }}
                            className={`inline font-['Outfit'] text-left rounded-md px-0.5 py-0.5 transition-colors cursor-pointer hover:underline focus:outline-none focus:underline ${
                              isSaved
                                ? isDarkMode
                                  ? 'font-bold text-[#6ee7b7] hover:text-[#a7f3d0]'
                                  : 'font-bold text-[#15803d] hover:text-[#166534]'
                                : isAcademic
                                ? isDarkMode
                                  ? 'font-semibold text-[#f8fafc] hover:text-[#6ee7b7]'
                                  : 'font-semibold text-[#0f172a] hover:text-[#15803d]'
                                : isDarkMode
                                ? 'font-medium text-[#cbd5e1] hover:text-[#ffffff]'
                                : 'font-medium text-[#334155] hover:text-[#0f172a]'
                            }`}
                            title={`${entry.word} detayını aç`}
                          >
                            {entry.word}
                          </button>
                          {wordIdx < group.words.length - 1 && (
                            <span
                              className={`select-none ${
                                isDarkMode ? 'text-[#64748b]' : 'text-[#94a3b8]'
                              }`}
                            >
                              ,{' '}
                            </span>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          {englishFinalRows.slice(0, maxRows).map((item, rowIdx) => {
            const isActiveRow = activeRowIndex === rowIdx;
            const primaryPosTag = item.offlinePosLabel
              ? item.offlinePosLabel.split(',')[0].trim()
              : getPosTurkishLabel(item.partOfSpeech);

            return (
              <div
                key={`${isFloating ? 'fl-' : ''}${item.id}`}
                id={isFloating ? undefined : `word-card-${item.id}`}
                role="button"
                tabIndex={0}
                onClick={() => openWordDetail(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openWordDetail(item);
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
                {/* Left 50% Column: English Word + POS Badge (left-aligned) */}
                <div
                  className={`px-3.5 sm:px-4 ${
                    isFloating ? 'py-2.5' : 'py-3'
                  } border-r text-left min-w-0 flex flex-wrap items-center gap-1.5 content-center ${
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
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border leading-tight shrink-0 ${getPosBadgeClass(
                      item.partOfSpeech
                    )}`}
                  >
                    {primaryPosTag}
                  </span>
                  {item.isFavorite && (
                    <Heart
                      width={13}
                      height={13}
                      fill="#e11d48"
                      stroke="#e11d48"
                      className="w-3.5 h-3.5 shrink-0"
                      aria-label="Defterde"
                    />
                  )}
                </div>

                {/* Right 50% Column: Turkish Meaning (left-aligned right next to divider, wraps cleanly) */}
                <div
                  className={`pl-3 sm:pl-4 pr-3.5 sm:pr-4 ${
                    isFloating ? 'py-2.5' : 'py-3'
                  } text-left min-w-0 flex items-center`}
                >
                  <span
                    className={`text-xs sm:text-sm font-medium leading-relaxed break-words text-left ${
                      isDarkMode ? 'text-[#cbd5e1]' : 'text-[#334155]'
                    }`}
                  >
                    {item.trMeaning || item.meaning}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div
      className={
        viewMode === 'standard' && !hasSearchInput
          ? 'flex flex-col gap-3.5 sm:gap-4 min-h-[calc(100dvh-156px)] pb-24'
          : 'space-y-6 pb-24'
      }
    >
      {/* View Switcher: Sözlük Arama vs A-Z Dizin (Fihrist) */}
      <div className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-2 sm:p-2.5 border border-[#e2e8f0] dark:border-[#334155] shadow-xs transition-colors">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setViewMode('standard')}
            style={viewMode === 'standard' ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
            className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
              viewMode === 'standard'
                ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] shadow-md'
                : 'bg-[#f8fafc] dark:bg-[#0f172a] text-[#475569] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-[#ecfdf5] dark:hover:bg-[#334155]'
            }`}
          >
            <Search
              width={16}
              height={16}
              fill="none"
              stroke={viewMode === 'standard' ? '#ffffff' : '#16a34a'}
              className="w-4 h-4 shrink-0"
            />
            <span>Sözlük Arama</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('directory')}
            style={viewMode === 'directory' ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
            className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
              viewMode === 'directory'
                ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] shadow-md'
                : 'bg-[#f8fafc] dark:bg-[#0f172a] text-[#475569] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-[#ecfdf5] dark:hover:bg-[#334155]'
            }`}
          >
            <BookA
              width={16}
              height={16}
              fill="none"
              stroke={viewMode === 'directory' ? '#ffffff' : '#16a34a'}
              className="w-4 h-4 shrink-0"
            />
            <span>A-Z Dizin (Fihrist)</span>
          </button>
        </div>
      </div>

      {viewMode === 'directory' ? (
        /* A-Z Directory / Glossary Mode */
        <div className="space-y-6">
          {/* Directory Filter Box: Part of Speech + Alphabet Selector */}
          <div className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-4 sm:p-6 border border-[#e2e8f0] dark:border-[#334155] shadow-sm space-y-4 transition-colors">
            {/* Top filter bar: Part of Speech buttons ("Tümü", "Fiil", "İsim", "Sıfat", "Zarf"), with "Fiil" selected by DEFAULT */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5">
                  <Filter width={16} height={16} fill="none" stroke="#16a34a" className="w-4 h-4 shrink-0" />
                  <span>Sözcük Türü (Fihrist)</span>
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94a3b8] mt-0.5">
                  Fihristte listelemek istediğiniz sözcük türünü seçin
                </p>
              </div>

              {/* Part of Speech buttons: Tümü, Fiil (Default), İsim, Sıfat, Zarf */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none text-xs">
                {[
                  { id: 'all', label: 'Tümü' },
                  { id: 'verb', label: 'Fiil' },
                  { id: 'noun', label: 'İsim' },
                  { id: 'adjective', label: 'Sıfat' },
                  { id: 'adverb', label: 'Zarf' },
                ].map((p) => {
                  const isActive = directoryPos === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setDirectoryPos(p.id as PosFilter)}
                      style={isActive ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
                      className={`px-3.5 py-2 rounded-xl text-xs tracking-tight transition-all shrink-0 cursor-pointer ${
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

            {/* Sub-header / Alphabet Selector: Clean wrap-around grid of uppercase letters A to Z */}
            <div className="pt-3 border-t border-[#f1f5f9] dark:border-[#334155]">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94a3b8]">
                  Harf Seçin (A - Z):
                </span>
                <span className="text-xs font-mono text-[#16a34a] dark:text-[#34d399] font-bold">
                  Seçili Harf: &quot;{selectedLetter}&quot;
                </span>
              </div>

              <div className="grid grid-cols-7 sm:grid-cols-9 md:grid-cols-13 gap-1.5">
                {ALPHABET.map((char) => {
                  const isSelected = selectedLetter === char;
                  const count = letterCounts[char] || 0;
                  const hasWords = count > 0;

                  return (
                    <button
                      key={char}
                      type="button"
                      onClick={() => {
                        setSelectedLetter(char);
                        setExpandedDirCardId(null);
                      }}
                      style={isSelected ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
                      className={`h-10 rounded-xl flex items-center justify-center transition-all cursor-pointer select-none ${
                        isSelected
                          ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] font-bold shadow-md z-10'
                          : hasWords
                          ? 'bg-[#f1f5f9] dark:bg-[#0f172a] text-[#0f172a] dark:text-[#f8fafc] hover:bg-[#ecfdf5] dark:hover:bg-[#334155] hover:text-[#16a34a] font-semibold'
                          : 'bg-[#f8fafc] dark:bg-[#0f172a] text-[#94a3b8] dark:text-[#475569] hover:bg-[#f1f5f9] font-normal'
                      }`}
                      title={`${char} harfi`}
                    >
                      <span className="text-xs sm:text-sm leading-none font-bold">{char}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Directory Word Entries Header */}
          <div className="flex items-center justify-between px-2 text-xs text-[#475569] dark:text-[#94a3b8]">
            <div>
              <span className="font-bold text-[#0f172a] dark:text-[#f8fafc] text-sm sm:text-base">
                &quot;{selectedLetter}&quot; Harfi Fihristi
              </span>
              <span className="ml-2 font-medium">
                ({directoryPos === 'all' ? 'Tüm Türler' : getPosTurkishLabel(directoryPos)})
              </span>
            </div>
          </div>

          {/* Directory Word List or Empty State */}
          {directoryWords.length === 0 ? (
            <div className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-8 sm:p-12 text-center border border-[#e2e8f0] dark:border-[#334155] transition-colors">
              <BookOpen width={48} height={48} fill="none" stroke="#94a3b8" className="w-12 h-12 mx-auto mb-3" />
              <h3 className="text-base font-bold text-[#0f172a] dark:text-[#f8fafc]">
                Bu harf ile başlayan kelime bulunamadı.
              </h3>
              <p className="text-sm text-[#475569] dark:text-[#94a3b8] mt-1 max-w-sm mx-auto">
                &quot;{selectedLetter}&quot; harfi ile başlayan {directoryPos === 'all' ? '' : getPosTurkishLabel(directoryPos).toLowerCase() + ' '}kelime mevcut veri setinde yer almıyor. Başka bir harf veya &quot;Tümü&quot; türünü deneyebilirsiniz.
              </p>
              {directoryPos !== 'all' && (
                <button
                  type="button"
                  onClick={() => setDirectoryPos('all')}
                  style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
                  className="legacy-btn-green mt-4 px-4 py-2 bg-[#16a34a] text-[#ffffff] rounded-xl text-xs font-semibold hover:bg-[#15803d] transition-colors cursor-pointer"
                >
                  Tüm Türleri Göster
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5">
              {directoryWords.map((item) => {
                const isExpanded = expandedDirCardId === item.id;
                const isSpeakingWord = speakingId === `dir-word-${item.id}`;
                const isSpeakingEx = speakingId === `dir-ex-${item.id}`;
                const isOnlineEntry = Boolean(item.isOnlineDict || item.id.startsWith('online_'));
                const hasCollocations = Boolean(
                  !isOnlineEntry &&
                  Array.isArray(item.collocations) &&
                  item.collocations.length > 0 &&
                  item.collocations.some((c) => typeof c === 'string' && c.trim().length > 0)
                );
                const hasTip = Boolean(
                  item.academicNote &&
                  item.academicNote.trim().length > 0 &&
                  !item.isGeneralDict &&
                  !isOnlineEntry
                );

                return (
                  <article
                    key={item.id}
                    className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-5 border border-[#e2e8f0] dark:border-[#334155] hover:border-[#10b981] dark:hover:border-[#34d399] shadow-xs hover:shadow-md transition-all"
                  >
                    {/* Header Row: Word, Audio, Phonetic, Badges, Status & Bookmark */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-xl sm:text-2xl font-bold font-['Outfit'] text-[#0f172a] dark:text-[#f8fafc] tracking-tight">
                            {item.word}
                          </h4>

                          {/* ENGLISH Word Audio Speaker */}
                          <button
                            type="button"
                            onClick={() => handleSpeakEnglish(item.word, `dir-word-${item.id}`)}
                            className={`p-1.5 rounded-xl text-[#64748b] hover:text-[#4f46e5] hover:bg-[#eef2ff] dark:hover:bg-[#1e1b4b] transition-colors ${
                              isSpeakingWord ? 'text-[#4f46e5] bg-[#eef2ff] dark:bg-[#1e1b4b] animate-pulse' : ''
                            }`}
                            title="İngilizce kelime telaffuzunu dinle"
                            aria-label={`İngilizce telaffuz: ${item.word}`}
                          >
                            <Volume2
                              width={20}
                              height={20}
                              fill="none"
                              stroke={isSpeakingWord ? '#4f46e5' : '#64748b'}
                              className="w-5 h-5"
                            />
                          </button>
                        </div>

                        {/* Badges & Status */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span
                            className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-lg tracking-wide ${getCefrBadgeClass(
                              item.cefrLevel
                            )}`}
                          >
                            {item.cefrLevel}
                          </span>

                          <span
                            className={`text-[10px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(
                              item.partOfSpeech
                            )}`}
                          >
                            {getPosTurkishLabel(item.partOfSpeech)}
                          </span>

                          {onUpdateStatus && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStatus(
                                  item.id,
                                  item.status === 'ogrenildi' ? 'calisiliyor' : 'ogrenildi'
                                )
                              }
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border flex items-center gap-1 transition-all ${
                                item.status === 'ogrenildi'
                                  ? 'bg-[#ecfdf5] dark:bg-[#022c22] text-[#15803d] dark:text-[#6ee7b7] border-[#a7f3d0] dark:border-[#065f46]'
                                  : 'bg-[#fffbeb] dark:bg-[#451a03] text-[#b45309] dark:text-[#fcd34d] border-[#fde68a] dark:border-[#92400e]'
                              }`}
                              title="Durumu değiştir"
                            >
                              {item.status === 'ogrenildi' ? (
                                <>
                                  <CheckCircle2 width={14} height={14} fill="none" stroke="#16a34a" className="w-3.5 h-3.5" />
                                  <span>Öğrenildi</span>
                                </>
                              ) : (
                                <>
                                  <Clock width={14} height={14} fill="none" stroke="#d97706" className="w-3.5 h-3.5" />
                                  <span>Çalışılıyor</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {/* Verb Forms (V1 / V2 / V3) or Regular Verb Badge */}
                        <VerbConjugationBadge
                          word={item.word}
                          type={item.type}
                          partOfSpeech={item.partOfSpeech}
                        />
                      </div>

                      {/* Heart (Defterim) Save Button */}
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(item.id, item)}
                        className={`p-2 rounded-xl border transition-all active:scale-110 cursor-pointer shrink-0 ${
                          item.isFavorite
                            ? 'bg-[#fff1f2] dark:bg-[#4c0519] border-[#fecdd3] dark:border-[#9f1239] text-[#e11d48] dark:text-[#fb7185]'
                            : 'border-transparent text-[#64748B] dark:text-[#94A3B8] hover:text-[#e11d48] dark:hover:text-[#fb7185] hover:bg-[#fff1f2] dark:hover:bg-[#4c0519]/40'
                        }`}
                        title={item.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
                        aria-label={item.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
                      >
                        <Heart
                          width={20}
                          height={20}
                          fill={item.isFavorite ? '#e11d48' : 'none'}
                          stroke={item.isFavorite ? '#e11d48' : '#64748B'}
                          className={`w-5 h-5 transition-colors ${item.isFavorite ? '' : 'dark:stroke-current'}`}
                        />
                      </button>
                    </div>

                    {/* Turkish Meaning - Tap to Expand */}
                    <div
                      onClick={() => setExpandedDirCardId(isExpanded ? null : item.id)}
                      className="mt-3.5 pt-3 border-t border-[#f1f5f9] dark:border-[#334155] cursor-pointer flex items-center justify-between gap-2 hover:opacity-90"
                    >
                      <p className="text-base sm:text-lg font-bold text-[#0f172a] dark:text-[#f8fafc]">
                        {item.trMeaning}
                      </p>
                      <button
                        type="button"
                        className="text-xs font-semibold text-[#475569] hover:text-[#16a34a] dark:text-[#94a3b8] dark:hover:text-[#34d399] flex items-center gap-1 shrink-0"
                      >
                        <span>{isExpanded ? 'Gizle' : 'Detaylar'}</span>
                        {isExpanded ? (
                          <ChevronUp width={16} height={16} fill="none" stroke="#64748b" className="w-4 h-4" />
                        ) : (
                          <ChevronDown width={16} height={16} fill="none" stroke="#64748b" className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    {/* Expandable Details Drawer */}
                    {isExpanded && (
                      <div className="mt-3.5 pt-3 border-t border-dashed border-[#e2e8f0] dark:border-[#334155] space-y-3 animate-in fade-in duration-150">
                        {/* Example sentence with English Audio (only if a real example exists) */}
                        {item.enExample && item.enExample.trim().length > 0 && (
                          <div className="bg-[#f8fafc] dark:bg-[#0f172a] rounded-2xl p-4 border border-[#e2e8f0] dark:border-[#334155] space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-relaxed">
                                &quot;{item.enExample}&quot;
                              </p>
                              <button
                                type="button"
                                onClick={() => handleSpeakEnglish(item.enExample, `dir-ex-${item.id}`)}
                                className={`p-1.5 shrink-0 rounded-xl text-[#475569] hover:text-[#16a34a] hover:bg-[#ecfdf5] dark:hover:bg-[#334155] transition-colors ${
                                  isSpeakingEx ? 'text-[#16a34a] animate-pulse' : ''
                                }`}
                                title="İngilizce örnek cümleyi dinle"
                              >
                                <Volume2
                                  width={16}
                                  height={16}
                                  fill="none"
                                  stroke={isSpeakingEx ? '#16a34a' : '#64748b'}
                                  className="w-4 h-4"
                                />
                              </button>
                            </div>
                            {item.trExample && item.trExample.trim().length > 0 && (
                              <p className="text-xs sm:text-sm text-[#475569] dark:text-[#94a3b8] italic">
                                &quot;{item.trExample}&quot;
                              </p>
                            )}
                          </div>
                        )}

                        {/* Exam Tip */}
                        {hasTip && (
                          <div className="flex items-start gap-2.5 text-xs bg-[#fffbeb] dark:bg-[#451a03] p-3.5 rounded-2xl border border-[#fde68a] dark:border-[#92400e] text-[#451a03] dark:text-[#fef3c7]">
                            <Sparkles width={16} height={16} fill="none" stroke="#d97706" className="w-4 h-4 shrink-0 mt-0.5" />
                            <div>
                              <strong className="font-bold block mb-0.5 text-[#451a03] dark:text-[#fde68a]">
                                Hazırlık Sınavı İpucu:
                              </strong>
                              <span className="leading-relaxed">{item.academicNote}</span>
                            </div>
                          </div>
                        )}

                        {/* Collocations */}
                        {hasCollocations && item.collocations && (
                          <div className="text-xs">
                            <span className="font-bold text-[#0f172a] dark:text-[#f8fafc] block mb-1.5">
                              Sık Kullanılan Birlikte Kullanımlar (Collocations):
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {item.collocations.filter(Boolean).map((col, idx) => (
                                <span
                                  key={idx}
                                  className="bg-[#ffffff] dark:bg-[#0f172a] px-2.5 py-1 rounded-xl border border-[#e2e8f0] dark:border-[#334155] text-[#0f172a] dark:text-[#f8fafc] font-mono text-[11px]"
                                >
                                  {col}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {onPracticeWord && (
                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => onPracticeWord(item)}
                              className="text-xs font-bold text-[#4f46e5] dark:text-[#818cf8] hover:underline flex items-center gap-1.5"
                            >
                              <Mic width={14} height={14} fill="none" stroke="#4f46e5" className="w-3.5 h-3.5" />
                              <span>Telaffuz Testi Yap</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Standard Search & List View */
        <>
          {/* Search & Filter Header Box */}
          <div
            ref={searchBoxContainerRef}
            className={`relative z-30 scroll-mt-20 bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl border border-[#e2e8f0] dark:border-[#334155] shadow-sm transition-colors ${
              hasSearchInput ? 'p-4 sm:p-6 space-y-4' : 'p-3.5 sm:p-5'
            }`}
          >
        {/* Instant Search Bar with EN->TR / TR->EN Auto-Detection & Floating Live Results Overlay */}
        <form
          ref={searchFormRef}
          onSubmit={(e) => {
            e.preventDefault();
            handleExplicitSearch();
          }}
          className="relative w-full"
        >
          <div className="relative flex items-center w-full">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#16a34a]">
              <Search width={20} height={20} fill="none" stroke="#16a34a" className="w-5 h-5" />
            </div>
            <input
              ref={inputRef}
              type="text"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => {
                const nextVal = e.target.value;
                shouldClearOnNextTapRef.current = false;
                setSearchQuery(nextVal);
                if (nextVal === '') {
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
                  setIsFloatingOpen(false);
                  setOnlineResults([]);
                  setOnlineErrorReason(null);
                  shouldClearOnNextTapRef.current = false;
                } else if (searchQuery.trim().length >= 1) {
                  setIsFloatingOpen(true);
                }
                setTimeout(() => {
                  searchBoxContainerRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  });
                }, 120);
              }}
              onClick={() => {
                if (shouldClearOnNextTapRef.current && searchQuery.length > 0) {
                  shouldClearOnNextTapRef.current = false;
                  setSearchQuery('');
                  setManualDirection(null);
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
              placeholder="Kelime veya anlam ara (İngilizce / Türkçe)..."
              className={`preplingo-search-input w-full pl-11 py-3.5 rounded-2xl text-sm sm:text-base font-medium ${
                searchQuery ? 'pr-[152px] sm:pr-[160px]' : 'pr-[116px] sm:pr-[124px]'
              }`}
              autoComplete="off"
              spellCheck="false"
            />

            {/* Right-side Controls: Clickable EN->TR / TR->EN Badge + Clear X Button + Search Button */}
            <div className="absolute right-2 inset-y-0 flex items-center gap-1">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleToggleDirection}
                title="Arama yönünü değiştir (EN→TR / TR→EN)"
                aria-label={`Arama yönü ${effectiveDirection === 'en-tr' ? 'İngilizce-Türkçe' : 'Türkçe-İngilizce'}, değiştirmek için dokunun`}
                className={`px-2 py-1 rounded-lg border text-[11px] font-extrabold tracking-tight transition-all active:scale-95 cursor-pointer select-none whitespace-nowrap ${
                  effectiveDirection === 'tr-en'
                    ? isDarkMode
                      ? 'bg-[#1e1b4b] text-[#a5b4fc] border-[#4338ca] hover:bg-[#312e81]'
                      : 'bg-[#eef2ff] text-[#4338ca] border-[#c7d2fe] hover:bg-[#e0e7ff]'
                    : isDarkMode
                    ? 'bg-[#064e3b] text-[#6ee7b7] border-[#047857] hover:bg-[#065f46]'
                    : 'bg-[#ecfdf5] text-[#15803d] border-[#a7f3d0] hover:bg-[#dcfce7]'
                }`}
              >
                {effectiveDirection === 'en-tr' ? 'EN→TR' : 'TR→EN'}
              </button>

              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    shouldClearOnNextTapRef.current = false;
                    setSearchQuery('');
                    setManualDirection(null);
                    setIsFloatingOpen(false);
                    setOnlineResults([]);
                    setOnlineErrorReason(null);
                    inputRef.current?.focus();
                  }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                    isDarkMode
                      ? 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#334155]'
                      : 'text-[#475569] hover:text-[#0f172a] hover:bg-[#e2e8f0]'
                  }`}
                  aria-label="Aramayı temizle"
                  title="Temizle"
                >
                  <X width={16} height={16} fill="none" stroke="currentColor" className="w-4 h-4" />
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
                  <div className="overflow-y-auto overscroll-contain flex-1">
                    {renderSplitResultsTable(25, true)}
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
                      {totalResultCount} sonuç bulundu
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsFloatingOpen(false);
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
                      EN→TR Ara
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

        {/* Filter Controls Row: CEFR Level & Part of Speech (shown only while searching) */}
        {hasSearchInput && (
        <>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1">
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

          {/* Source / Loading Status Line (only shown for online or offline general dictionary searches) */}
          {(isOnlineLoading || isFromOnlineDict || isFromOfflineDict) && (
            <div className="text-xs text-[#475569] dark:text-[#94a3b8]">
              {isOnlineLoading ? (
                <span className="flex items-center gap-1.5 font-medium text-[#16a34a] dark:text-[#34d399]">
                  <Loader2 width={14} height={14} fill="none" stroke="#16a34a" className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Çevrimiçi sözlükte aranıyor...</span>
                </span>
              ) : isFromOnlineDict ? (
                <span className="flex items-center gap-1.5 font-medium text-[#0f766e] dark:text-[#5eead4]">
                  <Globe width={14} height={14} fill="none" stroke="#14b8a6" className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Yerel sözlüklerde bulunamadı, <strong className="font-bold">Çevrimiçi Sözlük 🌐</strong> üzerinden sonuç gösteriliyor
                  </span>
                </span>
              ) : (
                <span className="flex items-center gap-1.5 font-medium text-[#2E7D32] dark:text-[#10B981]">
                  <BookOpen width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Hazırlık kartlarında bulunamadı, <strong className="font-bold">Çevrimdışı Sözlük 📖</strong> üzerinden sonuç gösteriliyor
                  </span>
                </span>
              )}
            </div>
          )}
        </div>
        </>
        )}
      </div>

      {/* Empty Search Home State: 3 Equal-Height Daily Discovery Cards | Active Search: 50/50 Split Dictionary Table */}
      {!hasSearchInput ? (
        <DailyDiscoveryCards
          words={words}
          onAddWordToFavorites={handleAddDailyWordToFavorites}
        />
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
          {/* 50% Left / 50% Right Split Dictionary Table */}
          {renderSplitResultsTable(visibleBatchCount, false)}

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
