import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  X,
  Heart,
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
  Plus,
  Check,
  Mic
} from 'lucide-react';
import { WordEntry, CefrFilter, PosFilter, WordStatus } from '../types';
import {
  getWordSearchIndex,
  normalizeForSearch,
  toTurkishLower,
  hasTurkishSpecificChars,
} from '../utils/turkishSearch';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';
import { getCefrBadgeClass, getPosBadgeClass, getPosTurkishLabel } from '../utils/themeBadges';
import { speakText } from '../utils/textToSpeech';
import { VerbConjugationBadge } from '../utils/verbConjugation';
import {
  offlineDictionary,
  searchOfflineDictionaryEnglish,
  searchOfflineDictionaryTurkish,
  ensureOfflineDictionaryLoaded,
  PREP_CARD_WORD_SET,
} from '../data/offlineDictionaryLoader';
import { lookupOnlineDictionary, getCachedOnlineWord } from '../utils/onlineDictionary';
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

  const [searchQuery, setSearchQuery] = useState('');
  const [manualDirection, setManualDirection] = useState<SearchDirection | null>(null);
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
        const offlineTr = searchOfflineDictionaryTurkish(trimmedQuery, 20, snap.prepCardWordSet).filter(
          (item) => matchesPartOfSpeechFilter(item, snap.posFilter)
        );
        if (offlineTr.length > 0) return true;
      }
      return false;
    }

    const queryTrLower = toTurkishLower(trimmedQuery);
    const normQuery = normalizeForSearch(trimmedQuery);
    const queryTokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];
    const isMultiWord = queryTokens.length > 1;

    const hasPrepEn = filteredPrep.some((item) => {
      const idx = getWordSearchIndex(item);
      if (idx.wordLower.startsWith(queryTrLower) || idx.wordNorm.startsWith(normQuery)) {
        return true;
      }
      if (isMultiWord) {
        return queryTokens.every((qt) => idx.wordTokens.some((wt) => wt.startsWith(qt)));
      }
      return false;
    });
    if (hasPrepEn) return true;

    if (canUseOfflineDict) {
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

  // Reset pagination batch count and single dropdown selection when search, direction, or filters change
  useEffect(() => {
    setVisibleBatchCount(30);
    setActiveRowIndex(-1);
    setSelectedDropdownItem(null);
  }, [searchQuery, effectiveDirection, cefrFilter, posFilter, statusFilter]);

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

  // Strict Cascading Search Pipeline ("Önce 1. Katman, Yoksa 2. Katman" - strict if / else):
  // - Tier 1 (Hazırlık Kartları) is ALWAYS searched first in both EN->TR and TR->EN.
  // - If Tier 1 returns >= 1 match (prepMatches.length > 0), Tier 2 (85K offline dictionary) is NEVER executed or shown.
  // - Only if Tier 1 returns 0 matches (prepMatches.length === 0) does Tier 2 run and display its 50/50 split table.
  const {
    activeTier,
    prepMatches,
    offlineEnglishRows,
    offlineTurkishRows,
    isFromOfflineDict,
  } = useMemo(() => {
    const trimmedQuery = searchQuery.trim();
    if (!trimmedQuery) {
      return {
        activeTier: 0 as 0 | 1 | 2,
        prepMatches: [] as WordEntry[],
        offlineEnglishRows: [] as WordEntry[],
        offlineTurkishRows: [] as TurkishGroupedRow[],
        isFromOfflineDict: false,
      };
    }

    const canUseOfflineDict = cefrFilter === 'Tümü' && statusFilter === 'all';
    const filteredPrepBase = filterPrepCardsByControls(prepCardWords);

    if (effectiveDirection === 'tr-en') {
      // STEP 1: Search ONLY Tier 1 (Hazırlık Kartları) for Turkish meanings
      const prepTrGroups = buildTurkishGroupedResults(
        trimmedQuery,
        filteredPrepBase,
        [],
        prepCardWordSet
      );

      if (prepTrGroups.length > 0) {
        // Tier 1 matched -> extract unique Prep Cards in exact priority order and DO NOT run Tier 2
        const seenIds = new Set<string>();
        const matchedPrepCards: WordEntry[] = [];
        for (let i = 0; i < prepTrGroups.length; i++) {
          const groupWords = prepTrGroups[i].words;
          for (let j = 0; j < groupWords.length; j++) {
            const entry = groupWords[j];
            if (!seenIds.has(entry.id)) {
              seenIds.add(entry.id);
              matchedPrepCards.push(entry);
            }
          }
        }

        return {
          activeTier: 1 as const,
          prepMatches: matchedPrepCards,
          offlineEnglishRows: [] as WordEntry[],
          offlineTurkishRows: [] as TurkishGroupedRow[],
          isFromOfflineDict: false,
        };
      }

      // STEP 2 (else): Tier 1 returned 0 matches -> NOW search Tier 2 (85K offline dictionary)
      const offlineCandidates = canUseOfflineDict
        ? searchOfflineDictionaryTurkish(trimmedQuery, 450, prepCardWordSet)
            .filter((item) => matchesPartOfSpeechFilter(item, posFilter))
            .map((entry) => hydrateEntry(entry))
        : [];

      const offlineGrouped =
        offlineCandidates.length > 0
          ? buildTurkishGroupedResults(trimmedQuery, [], offlineCandidates, prepCardWordSet)
          : [];

      return {
        activeTier: (offlineGrouped.length > 0 ? 2 : 0) as 0 | 1 | 2,
        prepMatches: [] as WordEntry[],
        offlineEnglishRows: [] as WordEntry[],
        offlineTurkishRows: offlineGrouped,
        isFromOfflineDict: offlineGrouped.length > 0,
      };
    }

    // EN -> TR mode
    const queryTrLower = toTurkishLower(trimmedQuery);
    const normQuery = normalizeForSearch(trimmedQuery);
    const queryTokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];
    const isMultiWord = queryTokens.length > 1;

    // STEP 1: Search ONLY Tier 1 (Hazırlık Kartları) for English headwords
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

    if (prepEnMatches.length > 0) {
      // Exact match ALWAYS first, then prefix matches in Tier 1; DO NOT run Tier 2
      const rankedPrepEn = rankEnglishResults(trimmedQuery, prepEnMatches);
      return {
        activeTier: 1 as const,
        prepMatches: rankedPrepEn,
        offlineEnglishRows: [] as WordEntry[],
        offlineTurkishRows: [] as TurkishGroupedRow[],
        isFromOfflineDict: false,
      };
    }

    // STEP 2 (else): Tier 1 returned 0 matches -> NOW search Tier 2 (85K offline dictionary)
    const offlineEnMatches = canUseOfflineDict
      ? searchOfflineDictionaryEnglish(trimmedQuery, 50, prepCardWordSet)
          .filter((item) => matchesPartOfSpeechFilter(item, posFilter))
          .map((entry) => hydrateEntry(entry))
      : [];

    const rankedOfflineEn =
      offlineEnMatches.length > 0
        ? rankEnglishResults(trimmedQuery, offlineEnMatches)
        : [];

    return {
      activeTier: (rankedOfflineEn.length > 0 ? 2 : 0) as 0 | 1 | 2,
      prepMatches: [] as WordEntry[],
      offlineEnglishRows: rankedOfflineEn,
      offlineTurkishRows: [] as TurkishGroupedRow[],
      isFromOfflineDict: rankedOfflineEn.length > 0,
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

  const isTier1Hit = activeTier === 1 && prepMatches.length > 0;

  // Exact local match check (used to skip unnecessary Tier 3 online lookup when Tier 1 didn't match)
  const hasExactLocalMatch = useMemo(() => {
    if (isTier1Hit) return true;
    const trimmed = searchQuery.trim();
    if (!trimmed) return false;
    const queryTrLower = toTurkishLower(trimmed);
    const normQuery = normalizeForSearch(trimmed);

    if (effectiveDirection === 'tr-en') {
      return offlineTurkishRows.some((row) => row.matchTier === 1);
    }

    return offlineEnglishRows.some((w) => {
      const idx = getWordSearchIndex(w);
      return idx.wordLower === queryTrLower || (normQuery !== '' && idx.wordNorm === normQuery);
    });
  }, [isTier1Hit, offlineEnglishRows, offlineTurkishRows, searchQuery, effectiveDirection]);

  // Tier 2 (+ optional Tier 3 Online fallback) EN->TR rows — NEVER populated when Tier 1 matches
  const tier2EnglishFinalRows = useMemo(() => {
    if (isTier1Hit || effectiveDirection !== 'en-tr') return [];
    if (onlineResults.length > 0 && !hasExactLocalMatch) {
      const hydratedOnline = onlineResults.map((entry) => hydrateEntry(entry));
      const onlineKeySet = new Set(
        hydratedOnline.map((w) => toTurkishLower(w.word.trim()))
      );
      const remainingOffline = offlineEnglishRows.filter(
        (w) => !onlineKeySet.has(toTurkishLower(w.word.trim()))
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
  ]);

  const totalResultCount = isTier1Hit
    ? prepMatches.length
    : effectiveDirection === 'tr-en'
    ? offlineTurkishRows.length
    : tier2EnglishFinalRows.length;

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

  // Stage 3: Automatic Online Lookup (EN->TR only, strictly skipped whenever Tier 1 matches or exact local match exists)
  useEffect(() => {
    const trimmedQuery = searchQuery.trim();

    if (
      isTier1Hit ||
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
    isTier1Hit,
    effectiveDirection,
    hasExactLocalMatch,
    isOfflineDictLoaded,
    isOnline,
    searchSubmitCount,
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
        if (isTier1Hit) {
          const card = prepMatches[activeRowIndex];
          if (card) {
            if (isFloatingOpen) {
              selectWordFromDropdown(card);
            } else {
              openWordDetail(card);
            }
            return;
          }
        } else if (effectiveDirection === 'tr-en') {
          const row = offlineTurkishRows[activeRowIndex];
          if (row && row.words[0]) {
            if (isFloatingOpen) {
              selectWordFromDropdown(row.words[0], row.displayTr, row.words);
            } else {
              openWordDetail(row.words[0], row.displayTr, row.words);
            }
            return;
          }
        } else {
          const row = tier2EnglishFinalRows[activeRowIndex];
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

  // Tier 1 (Hazırlık Kartları) Floating Suggestion List Renderer — strictly Prep Cards only, NO Tier 2 table
  const renderFloatingPrepCards = (maxCards: number) => (
    <div
      className={`w-full divide-y ${
        isDarkMode
          ? 'bg-[#1e293b] divide-[#334155]'
          : 'bg-[#ffffff] divide-[#e2e8f0]'
      }`}
    >
      <div
        className={`sticky top-0 z-10 px-3.5 sm:px-4 py-2 border-b flex items-center justify-between ${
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
          <span>Hazırlık Kartları</span>
        </span>
        <span
          className={`text-[11px] font-semibold ${
            isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
          }`}
        >
          {prepMatches.length} kart
        </span>
      </div>

      {prepMatches.slice(0, maxCards).map((item, rowIdx) => {
        const isActiveRow = activeRowIndex === rowIdx;
        const primaryPosTag = getPosTurkishLabel(item.partOfSpeech);

        return (
          <div
            key={`fl-prep-${item.id}`}
            role="button"
            tabIndex={0}
            onClick={() => selectWordFromDropdown(item)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectWordFromDropdown(item);
              }
            }}
            className={`px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
              isDarkMode
                ? isActiveRow
                  ? 'bg-[#0f172a]'
                  : 'bg-[#1e293b] hover:bg-[#0f172a]'
                : isActiveRow
                ? 'bg-[#f1f5f9]'
                : 'bg-[#ffffff] hover:bg-[#f8fafc]'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5 text-left">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`text-sm sm:text-base font-bold font-['Outfit'] leading-snug break-words ${
                    isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                  }`}
                >
                  {item.word}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-md tracking-wide shrink-0 ${getCefrBadgeClass(
                    item.cefrLevel
                  )}`}
                >
                  {item.cefrLevel}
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
              <p
                className={`text-xs sm:text-sm font-medium leading-snug break-words ${
                  isDarkMode ? 'text-[#cbd5e1]' : 'text-[#334155]'
                }`}
              >
                {item.trMeaning || item.meaning}
              </p>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(item.id, item);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                item.isFavorite
                  ? isDarkMode
                    ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                    : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                  : isDarkMode
                  ? 'bg-[#047857] hover:bg-[#059669] text-[#ffffff] border-[#34d399]'
                  : 'bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] border-[#16a34a]'
              }`}
              title={item.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
            >
              {item.isFavorite ? (
                <>
                  <Check width={12} height={12} fill="none" stroke="currentColor" className="w-3 h-3" />
                  <span>Defterde</span>
                </>
              ) : (
                <>
                  <Plus width={12} height={12} fill="none" stroke="currentColor" className="w-3 h-3" />
                  <span>Deftere Ekle</span>
                </>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );

  // Tier 1 (Hazırlık Kartları) Full Card List Renderer for the main screen (supports single focused card or full list)
  const renderPrepCardsList = (maxCards: number, customList?: WordEntry[]) => (
    <div className="space-y-3.5">
      {(customList || prepMatches).slice(0, maxCards).map((item) => {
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
          <article
            key={`prep-card-${item.id}`}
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
                </div>

                {/* Badges Row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-lg tracking-wide ${getCefrBadgeClass(
                      item.cefrLevel
                    )}`}
                  >
                    {item.cefrLevel}
                  </span>
                  <span
                    className={`text-[11px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(
                      item.partOfSpeech
                    )}`}
                  >
                    {getPosTurkishLabel(item.partOfSpeech)}
                  </span>
                  {onUpdateStatus && (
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

                <VerbConjugationBadge
                  word={item.word}
                  type={item.type}
                  partOfSpeech={item.partOfSpeech}
                  className="pt-0.5"
                />
              </div>

              {/* + Deftere Ekle / Defterde Button */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(item.id, item);
                }}
                className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                  item.isFavorite
                    ? isDarkMode
                      ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                      : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                    : isDarkMode
                    ? 'bg-[#047857] hover:bg-[#059669] text-[#ffffff] border-[#34d399] shadow-xs'
                    : 'bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] border-[#16a34a] shadow-xs'
                }`}
                title={item.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
              >
                {item.isFavorite ? (
                  <>
                    <Check width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                    <span>Defterde</span>
                  </>
                ) : (
                  <>
                    <Plus width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                    <span>Deftere Ekle</span>
                  </>
                )}
              </button>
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

            {/* Prep Exam Tip */}
            {tipText.length > 0 && (
              <div
                className={`mt-3 flex items-start gap-2 text-xs p-3 rounded-2xl border ${
                  isDarkMode
                    ? 'bg-[#451a03] border-[#92400e] text-[#fef3c7]'
                    : 'bg-[#fffbeb] border-[#fde68a] text-[#451a03]'
                }`}
              >
                <Sparkles width={15} height={15} fill="none" stroke="#d97706" className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong className="font-bold mr-1">Hazırlık Sınavı İpucu:</strong>
                  <span>{tipText}</span>
                </div>
              </div>
            )}

            {/* Collocations & Practice Footer */}
            {(collocations.length > 0 || onPracticeWord) && (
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
        );
      })}
    </div>
  );

  // Tier 2 (85K Offline General Dictionary) Split Dictionary Table Renderer
  // Strictly rendered ONLY when Tier 1 (Hazırlık Kartları) returns 0 matches.
  // No redundant detail modal or chevron arrow: 1-tap pronunciation speaker beside English word,
  // generous right-column width for fluent 1-2 line Turkish meanings, and a single compact green + / ✓ button.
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
        className={`grid grid-cols-[minmax(0,41%)_minmax(0,59%)] sm:grid-cols-[minmax(0,42%)_minmax(0,58%)] border-b ${
          isFloating ? 'sticky top-0 z-10' : ''
        } ${
          isDarkMode
            ? 'bg-[#0f172a] border-[#334155]'
            : 'bg-[#f8fafc] border-[#cbd5e1]'
        }`}
      >
        <div
          className={`px-3 sm:px-4 py-2 border-r text-left text-[11px] font-extrabold uppercase tracking-wider ${
            isDarkMode
              ? 'border-[#334155] text-[#94a3b8]'
              : 'border-[#cbd5e1] text-[#475569]'
          }`}
        >
          {effectiveDirection === 'en-tr' ? 'İngilizce' : 'Türkçe'}
        </div>
        <div
          className={`pl-3 sm:pl-4 pr-3 sm:pr-4 py-2 text-left text-[11px] font-extrabold uppercase tracking-wider ${
            isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
          }`}
        >
          {effectiveDirection === 'en-tr' ? 'Türkçe Karşılık' : 'İngilizce Karşılıklar'}
        </div>
      </div>

      {/* Table Rows */}
      {effectiveDirection === 'tr-en' ? (
        <div>
          {offlineTurkishRows.slice(0, maxRows).map((group, rowIdx) => {
            const isActiveRow = activeRowIndex === rowIdx;
            const isSingleWord = group.words.length === 1;
            const singleEntry = isSingleWord ? group.words[0] : null;
            const primaryWord = group.words[0];

            return (
              <div
                key={`${isFloating ? 'fl-' : ''}${group.key}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (primaryWord) {
                    if (isFloating) {
                      selectWordFromDropdown(primaryWord, group.displayTr, group.words);
                    } else {
                      openWordDetail(primaryWord, group.displayTr, group.words);
                    }
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (primaryWord) {
                      if (isFloating) {
                        selectWordFromDropdown(primaryWord, group.displayTr, group.words);
                      } else {
                        openWordDetail(primaryWord, group.displayTr, group.words);
                      }
                    }
                  }
                }}
                className={`grid grid-cols-[minmax(0,41%)_minmax(0,59%)] sm:grid-cols-[minmax(0,42%)_minmax(0,58%)] border-b last:border-b-0 transition-colors cursor-pointer ${
                  isDarkMode
                    ? `border-[#334155] ${
                        isActiveRow ? 'bg-[#0f172a]' : 'bg-[#1e293b] hover:bg-[#0f172a]'
                      }`
                    : `border-[#e2e8f0] ${
                        isActiveRow ? 'bg-[#f1f5f9]' : 'bg-[#ffffff] hover:bg-[#f8fafc]'
                      }`
                }`}
              >
                {/* Left Column: Matched Turkish Meaning (once, bold, left-aligned) */}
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

                {/* Right Column: English Equivalents with 1-tap speaker & compact green + / ✓ Deftere Ekle button */}
                <div
                  className={`pl-3 sm:pl-4 pr-2.5 sm:pr-3.5 ${
                    isFloating ? 'py-2.5' : 'py-3'
                  } text-left min-w-0 flex items-center`}
                >
                  {isSingleWord && singleEntry ? (
                    <div className="flex items-center justify-between gap-2 w-full min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span
                          className={`text-sm sm:text-base font-semibold font-['Outfit'] leading-snug break-words ${
                            isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                          }`}
                        >
                          {singleEntry.word}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSpeakCardText(
                              singleEntry.word,
                              `t2-tr-${isFloating ? 'fl-' : ''}${singleEntry.id}`
                            );
                          }}
                          aria-label={`İngilizce telaffuz: ${singleEntry.word}`}
                          title="Telaffuzu dinle"
                          className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                            speakingKey === `t2-tr-${isFloating ? 'fl-' : ''}${singleEntry.id}`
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
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(singleEntry.id, singleEntry);
                        }}
                        aria-label={singleEntry.isFavorite ? 'Defterde (çıkarmak için dokunun)' : 'Deftere Ekle'}
                        title={singleEntry.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
                        className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-all active:scale-95 cursor-pointer ${
                          singleEntry.isFavorite
                            ? isDarkMode
                              ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                              : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                            : isDarkMode
                            ? 'bg-[#059669] hover:bg-[#10b981] text-[#ffffff] border-[#34d399]'
                            : 'bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] border-[#16a34a]'
                        }`}
                      >
                        {singleEntry.isFavorite ? (
                          <Check width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                        ) : (
                          <Plus width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5 w-full min-w-0">
                      {group.words.map((entry) => {
                        const isSaved = Boolean(entry.isFavorite);
                        const speakId = `t2-tr-${isFloating ? 'fl-' : ''}${group.key}-${entry.id}`;
                        const isSpeakingThis = speakingKey === speakId;

                        return (
                          <span
                            key={entry.id}
                            className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg border text-xs sm:text-sm max-w-full ${
                              isDarkMode
                                ? 'bg-[#0f172a] border-[#334155] text-[#f8fafc]'
                                : 'bg-[#f8fafc] border-[#e2e8f0] text-[#0f172a]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isFloating) {
                                  selectWordFromDropdown(entry, group.displayTr, group.words);
                                } else {
                                  openWordDetail(entry, group.displayTr, group.words);
                                }
                              }}
                              title={`${entry.word} detayını aç`}
                              className="font-['Outfit'] font-semibold text-left cursor-pointer hover:underline min-w-0 break-words"
                            >
                              {entry.word}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSpeakCardText(entry.word, speakId);
                              }}
                              aria-label={`İngilizce telaffuz: ${entry.word}`}
                              title={`${entry.word} telaffuzunu dinle`}
                              className="w-5 h-5 rounded-md flex items-center justify-center shrink-0 cursor-pointer hover:opacity-80"
                            >
                              <Volume2
                                width={12}
                                height={12}
                                fill="none"
                                stroke="currentColor"
                                className={`w-3 h-3 shrink-0 ${
                                  isSpeakingThis
                                    ? isDarkMode
                                      ? 'text-[#6ee7b7] animate-pulse'
                                      : 'text-[#15803d] animate-pulse'
                                    : isDarkMode
                                    ? 'text-[#94a3b8]'
                                    : 'text-[#64748b]'
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(entry.id, entry);
                              }}
                              aria-label={isSaved ? `${entry.word} Defterde` : `${entry.word} Deftere Ekle`}
                              title={isSaved ? 'Defterimden Çıkar' : 'Deftere Ekle'}
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all active:scale-95 cursor-pointer ${
                                isSaved
                                  ? isDarkMode
                                    ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                                    : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                                  : isDarkMode
                                  ? 'bg-[#059669] hover:bg-[#10b981] text-[#ffffff] border-[#34d399]'
                                  : 'bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] border-[#16a34a]'
                              }`}
                            >
                              {isSaved ? (
                                <Check width={11} height={11} fill="none" stroke="currentColor" className="w-3 h-3" />
                              ) : (
                                <Plus width={11} height={11} fill="none" stroke="currentColor" className="w-3 h-3" />
                              )}
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          {tier2EnglishFinalRows.slice(0, maxRows).map((item, rowIdx) => {
            const isActiveRow = activeRowIndex === rowIdx;
            const primaryPosTag = item.offlinePosLabel
              ? item.offlinePosLabel.split(',')[0].trim()
              : getPosTurkishLabel(item.partOfSpeech);
            const speakId = `t2-en-${isFloating ? 'fl-' : ''}${item.id}`;
            const isSpeakingThis = speakingKey === speakId;

            return (
              <div
                key={`${isFloating ? 'fl-' : ''}${item.id}`}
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
                className={`grid grid-cols-[minmax(0,41%)_minmax(0,59%)] sm:grid-cols-[minmax(0,42%)_minmax(0,58%)] border-b last:border-b-0 transition-colors cursor-pointer ${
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
                {/* Left Column: English Word + 1-tap Pronunciation Speaker + Compact POS Badge */}
                <div
                  className={`px-3 sm:px-4 ${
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
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border leading-tight shrink-0 ${getPosBadgeClass(
                      item.partOfSpeech
                    )}`}
                  >
                    {primaryPosTag}
                  </span>
                </div>

                {/* Right Column: Generous Turkish Meaning width + compact standalone green + / ✓ Deftere Ekle button */}
                <div
                  className={`pl-3 sm:pl-4 pr-2.5 sm:pr-3.5 ${
                    isFloating ? 'py-2.5' : 'py-3'
                  } text-left min-w-0 flex items-center justify-between gap-2`}
                >
                  <span
                    className={`flex-1 min-w-0 text-xs sm:text-sm font-medium leading-snug break-words text-left ${
                      isDarkMode ? 'text-[#cbd5e1]' : 'text-[#334155]'
                    }`}
                  >
                    {item.trMeaning || item.meaning}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(item.id, item);
                    }}
                    aria-label={item.isFavorite ? 'Defterde (çıkarmak için dokunun)' : 'Deftere Ekle'}
                    title={item.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-all active:scale-95 cursor-pointer ${
                      item.isFavorite
                        ? isDarkMode
                          ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                          : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                        : isDarkMode
                        ? 'bg-[#059669] hover:bg-[#10b981] text-[#ffffff] border-[#34d399]'
                        : 'bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] border-[#16a34a]'
                    }`}
                  >
                    {item.isFavorite ? (
                      <Check width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                    ) : (
                      <Plus width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                    )}
                  </button>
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
              spellCheck="false"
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
                  {!isTier1Hit && isFromOfflineDict && (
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
                  )}
                  <div className="overflow-y-auto overscroll-contain flex-1">
                    {isTier1Hit
                      ? renderFloatingPrepCards(20)
                      : renderSplitResultsTable(25, true)}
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
                      {isTier1Hit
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
        />
      ) : isDropdownVisible ? null : focusedDropdownWord ? (
        <div className="space-y-3">
          {!focusedDropdownWord.isOfflineDict &&
          !focusedDropdownWord.id.startsWith('offline_') &&
          !focusedDropdownWord.isOnlineDict ? (
            renderPrepCardsList(1, [focusedDropdownWord])
          ) : (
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
                        sib.word.trim().toLocaleLowerCase('en-US') ===
                          focusedDropdownWord.word.trim().toLocaleLowerCase('en-US');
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

                <button
                  type="button"
                  onClick={() => onToggleFavorite(focusedDropdownWord.id, focusedDropdownWord)}
                  className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                    focusedDropdownWord.isFavorite
                      ? isDarkMode
                        ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                        : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                      : isDarkMode
                      ? 'bg-[#047857] hover:bg-[#059669] text-[#ffffff] border-[#34d399] shadow-xs'
                      : 'bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] border-[#16a34a] shadow-xs'
                  }`}
                  title={focusedDropdownWord.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
                >
                  {focusedDropdownWord.isFavorite ? (
                    <>
                      <Check width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      <span>Defterde</span>
                    </>
                  ) : (
                    <>
                      <Plus width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      <span>Deftere Ekle</span>
                    </>
                  )}
                </button>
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
          {/* Strict if / else Display: Tier 1 Prep Cards ONLY vs Tier 2 Offline Dictionary Table ONLY */}
          {isTier1Hit ? (
            renderPrepCardsList(visibleBatchCount)
          ) : (
            <div className="space-y-2.5">
              {isFromOfflineDict && (
                <div
                  className={`rounded-2xl px-4 py-2.5 border flex items-center gap-2 text-xs sm:text-sm font-semibold ${
                    isDarkMode
                      ? 'bg-[#022c22] border-[#065f46] text-[#6ee7b7]'
                      : 'bg-[#f3f9ef] border-[#b4c6a6] text-[#15803d]'
                  }`}
                >
                  <BookOpen width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4 shrink-0" />
                  <span>Hazırlık kartlarında bulunamadı, Çevrimdışı Sözlük üzerinden sonuç gösteriliyor</span>
                </div>
              )}
              {renderSplitResultsTable(visibleBatchCount, false)}
            </div>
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
