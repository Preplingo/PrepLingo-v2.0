import React, { useState, useEffect, useRef, useCallback } from 'react';
import { WordEntry, ActiveTab, WordStatus } from './types';
import { runBackHandlers } from './utils/backButtonGuard';
import { INITIAL_WORDS, deduplicateWordEntries } from './data/initialWords';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { DictionaryView } from './components/DictionaryView';
import { FlashcardsView } from './components/FlashcardsView';
import { FavoritesView } from './components/FavoritesView';
import { GamesView } from './components/GamesView';
import { ExercisesView } from './components/ExercisesView';
import { AddWordModal } from './components/AddWordModal';
import { AboutModal } from './components/AboutModal';
import { SplashScreen } from './components/SplashScreen';
import { OfflineIndicator } from './components/OfflineIndicator';

import { findExactInGeneralDictionary } from './data/generalDictionaryLoader';
import {
  findExactInOfflineDictionary,
  ensureOfflineDictionaryLoaded,
} from './data/offlineDictionaryLoader';
import { findInEssentialFallback } from './data/essentialFallback';
import { getCachedOnlineWord } from './utils/onlineDictionary';

const STORAGE_KEY_CUSTOM_WORDS = 'preplingo_custom_words_v1';
const STORAGE_KEY_FAVS = 'preplingo_favs_v2';
const STORAGE_KEY_STATUS = 'preplingo_status_v2';
const STORAGE_KEY_THEME = 'preplingo_theme_v2';
const STORAGE_KEY_HIGHSCORE = 'preplingo_highscore_v2';
const STORAGE_KEY_TIME_ATTACK_BEST = 'preplingo_match_time_attack_best';
const STORAGE_KEY_TIME_ATTACK_BEST_ALT = 'bestTimeAttackScore';
const STORAGE_KEY_CLASSIC_BEST_TIME = 'preplingo_match_classic_best_time';
const STORAGE_KEY_NEW_RECORDS = 'preplingo_new_record_flags_v1';

export interface NewRecordFlags {
  classic: boolean;
  timeAttack: boolean;
}

export default function App() {
  // Animated Splash Screen state - displays for 3s on first load per session
  const [showSplash, setShowSplash] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const splashShown = sessionStorage.getItem('preplingo_splash_shown');
      return splashShown !== 'true';
    }
    return false;
  });

  const handleSplashComplete = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('preplingo_splash_shown', 'true');
    }
    setShowSplash(false);
  };

  // Theme state (Light Mode Matte Pistachio #E2F0D9 by default, Dark Mode Deep Navy #0F172A, persisted in localStorage)
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const savedTheme = localStorage.getItem(STORAGE_KEY_THEME);
      if (savedTheme === 'dark') return true;
      if (savedTheme === 'light') return false;
    }
    return false;
  });

  // Apply dark mode class to html root & sync browser theme-color
  useEffect(() => {
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'dark');
      if (themeMeta) themeMeta.setAttribute('content', '#0F172A');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'light');
      if (themeMeta) themeMeta.setAttribute('content', '#388E3C');
    }
  }, [darkMode]);

  const toggleDarkMode = () => {
    setDarkMode((prev) => !prev);
  };

  // Load external public/sozluk.json asynchronously in the background on startup
  useEffect(() => {
    ensureOfflineDictionaryLoaded();
  }, []);

  // High score state for 60s Time Attack match game (synced across legacy & current keys)
  const [highScore, setHighScore] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      try {
        const candidates = [
          localStorage.getItem(STORAGE_KEY_TIME_ATTACK_BEST),
          localStorage.getItem(STORAGE_KEY_TIME_ATTACK_BEST_ALT),
          localStorage.getItem(STORAGE_KEY_HIGHSCORE),
        ]
          .map((v) => (v ? parseInt(v, 10) : 0))
          .filter((n) => Number.isFinite(n) && n > 0);
        return candidates.length > 0 ? Math.max(...candidates) : 0;
      } catch {
        return 0;
      }
    }
    return 0;
  });

  // Best completion time (in seconds) for Classic 6-word match game
  const [classicBestTime, setClassicBestTime] = useState<number | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(STORAGE_KEY_CLASSIC_BEST_TIME);
        if (!saved) return null;
        const parsed = parseInt(saved, 10);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  });

  // Track newly broken records so Gelişim tab & game screen can celebrate them
  const [newRecordFlags, setNewRecordFlags] = useState<NewRecordFlags>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(STORAGE_KEY_NEW_RECORDS);
        if (saved) {
          const parsed = JSON.parse(saved);
          return {
            classic: Boolean(parsed?.classic),
            timeAttack: Boolean(parsed?.timeAttack),
          };
        }
      } catch {
        // ignore
      }
    }
    return { classic: false, timeAttack: false };
  });

  // Ultra-fast word state management: merges static JSON with custom words and localized progress
  const [words, setWords] = useState<WordEntry[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const savedCustom = localStorage.getItem(STORAGE_KEY_CUSTOM_WORDS);
        const savedFavs = localStorage.getItem(STORAGE_KEY_FAVS);
        const savedStatus = localStorage.getItem(STORAGE_KEY_STATUS);

        const rawCustomWords: WordEntry[] = savedCustom ? JSON.parse(savedCustom) : [];
        // Sanitize any previously saved online entries that still hold legacy template sentences or API synonyms
        let customDirty = false;
        const customWords: WordEntry[] = rawCustomWords.map((w) => {
          const isOnline = Boolean(w.isOnlineDict || w.id?.startsWith('online_'));
          if (!isOnline) return w;
          const hasFakeSentence =
            typeof w.enExample === 'string' &&
            w.enExample.includes('used in English academic and general contexts');
          const hasStaleCollocations = Array.isArray(w.collocations) && w.collocations.length > 0;
          const hasRawEnDef = Boolean(w.enDefinition);
          if (!hasFakeSentence && !hasStaleCollocations && !hasRawEnDef) return w;
          customDirty = true;
          return {
            ...w,
            enExample: hasFakeSentence ? '' : w.enExample,
            exampleEn: hasFakeSentence ? '' : w.exampleEn,
            trExample: hasFakeSentence ? '' : w.trExample,
            exampleTr: hasFakeSentence ? '' : w.exampleTr,
            enDefinition: undefined,
            collocations: undefined,
          };
        });
        if (customDirty) {
          try {
            localStorage.setItem(STORAGE_KEY_CUSTOM_WORDS, JSON.stringify(customWords));
          } catch {
            // ignore
          }
        }
        const favSet = new Set(savedFavs ? JSON.parse(savedFavs) : []);
        const statusMap: Record<string, WordStatus> = savedStatus ? JSON.parse(savedStatus) : {};

        // App-Level Shield: filter duplicates and keep the richest entry
        const mergedWords = deduplicateWordEntries([...customWords, ...INITIAL_WORDS]);

        return mergedWords.map((w: WordEntry) => ({
          ...w,
          isFavorite: savedFavs !== null ? favSet.has(w.id) : Boolean(w.isFavorite),
          status: statusMap[w.id] || w.status || 'calisiliyor',
        }));
      } catch (e) {
        console.error('Error loading initial words:', e);
      }
    }
    return deduplicateWordEntries(INITIAL_WORDS).map((w) => ({
      ...w,
      status: 'calisiliyor' as WordStatus,
    }));
  });

  // Active Bottom Nav Tab: 'dictionary' | 'flashcards' | 'favorites' | 'games' | 'exercises'
  const [activeTab, setActiveTab] = useState<ActiveTab>('dictionary');
  const [isAddWordOpen, setIsAddWordOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [practiceWordId, setPracticeWordId] = useState<string | undefined>(undefined);

  // 3-Layer Back Button Safety Valve ("Geri Tuşu Emniyet Sibobu")
  const [showExitToast, setShowExitToast] = useState(false);
  const activeTabRef = useRef<ActiveTab>(activeTab);
  const isAddWordOpenRef = useRef<boolean>(isAddWordOpen);
  const isAboutOpenRef = useRef<boolean>(isAboutOpen);
  const exitArmedRef = useRef<boolean>(false);
  const isExitingRef = useRef<boolean>(false);
  const ignoreNextPopRef = useRef<boolean>(false);
  const hasGestureGuardRef = useRef<boolean>(false);
  const exitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    isAddWordOpenRef.current = isAddWordOpen;
  }, [isAddWordOpen]);

  useEffect(() => {
    isAboutOpenRef.current = isAboutOpen;
  }, [isAboutOpen]);

  const pushGuardState = useCallback((tag: 'preplingo_guard_init' | 'preplingo_guard_active') => {
    if (typeof window === 'undefined') return;
    try {
      if (window.history.state?.preplingoGuard !== tag) {
        window.history.pushState({ preplingoGuard: tag }, '', window.location.href);
      }
    } catch {
      // Ignore History API restrictions in sandboxed environments
    }
  }, []);

  const clearExitPrompt = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    exitArmedRef.current = false;
    setShowExitToast(false);
  }, []);

  // If the user switches tabs or opens a modal during the 2-second exit window, cancel the exit prompt and re-arm the guard
  useEffect(() => {
    if (exitArmedRef.current && (activeTab !== 'dictionary' || isAboutOpen || isAddWordOpen)) {
      clearExitPrompt();
      pushGuardState('preplingo_guard_active');
    }
  }, [activeTab, isAboutOpen, isAddWordOpen, clearExitPrompt, pushGuardState]);

  // Mount-time + first-gesture history trap & 3-layer popstate listener (Mobile Chrome / Android WebView / TWA compatible)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const GUARD_ROOT = 'preplingo_root';
    const GUARD_INIT = 'preplingo_guard_init';
    const GUARD_ACTIVE = 'preplingo_guard_active';

    // 1. Seed initial guard state on page load
    try {
      const currentTag = window.history.state?.preplingoGuard;
      if (currentTag !== GUARD_INIT && currentTag !== GUARD_ACTIVE) {
        window.history.replaceState(
          { ...(window.history.state || {}), preplingoGuard: GUARD_ROOT },
          '',
          window.location.href
        );
        window.history.pushState({ preplingoGuard: GUARD_INIT }, '', window.location.href);
      }
    } catch {
      // Ignore History API restrictions
    }

    // 2. Push gesture-backed guard entry on first user interaction (required by Mobile Chrome / TWA History Intervention)
    const handleFirstUserGesture = () => {
      if (hasGestureGuardRef.current || exitArmedRef.current || isExitingRef.current) return;
      hasGestureGuardRef.current = true;
      pushGuardState(GUARD_ACTIVE);
    };

    window.addEventListener('touchstart', handleFirstUserGesture, { capture: true, passive: true });
    window.addEventListener('click', handleFirstUserGesture, { capture: true, passive: true });

    // 3. 3-Layer Back Button Interceptor
    const handlePopState = (event: PopStateEvent) => {
      if (ignoreNextPopRef.current) {
        ignoreNextPopRef.current = false;
        return;
      }

      if (isExitingRef.current) {
        return;
      }

      // Layer 1: Close any open modal, word detail card, or live autocomplete pop-up
      let layer1Handled = false;
      if (isAboutOpenRef.current) {
        setIsAboutOpen(false);
        layer1Handled = true;
      } else if (isAddWordOpenRef.current) {
        setIsAddWordOpen(false);
        layer1Handled = true;
      } else if (runBackHandlers()) {
        layer1Handled = true;
      }

      if (layer1Handled) {
        clearExitPrompt();
        pushGuardState(GUARD_ACTIVE);
        return;
      }

      // Layer 2: If on any non-Dictionary tab (Kartlar, Defterim, Oyun, Alıştırmalar), return to Sözlük
      if (activeTabRef.current !== 'dictionary') {
        clearExitPrompt();
        setActiveTab('dictionary');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        pushGuardState(GUARD_ACTIVE);
        return;
      }

      // Layer 3: On Sözlük home screen with no open pop-ups — 2-press exit confirmation within 2 seconds
      if (exitArmedRef.current) {
        clearExitPrompt();
        isExitingRef.current = true;
        const stateTag = event.state?.preplingoGuard;
        if (stateTag === GUARD_INIT || stateTag === GUARD_ACTIVE) {
          window.history.back();
        }
        return;
      }

      // First back press on Home: show 2s toast and arm exit
      exitArmedRef.current = true;
      setShowExitToast(true);

      // In environments that didn't skip GUARD_INIT, silently step onto GUARD_ROOT so the 2nd press exits natively
      if (event.state?.preplingoGuard === GUARD_INIT) {
        ignoreNextPopRef.current = true;
        window.history.back();
      }

      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        exitArmedRef.current = false;
        setShowExitToast(false);
        if (!isExitingRef.current) {
          pushGuardState(GUARD_ACTIVE);
          hasGestureGuardRef.current = false;
        }
      }, 2000);
    };

    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('touchstart', handleFirstUserGesture, { capture: true });
      window.removeEventListener('click', handleFirstUserGesture, { capture: true });
      window.removeEventListener('popstate', handlePopState);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [clearExitPrompt, pushGuardState]);

  // Sync favorites to localStorage with O(1) set operations & full offline/online dictionary persistence
  const handleToggleFavorite = (id: string, fallbackEntry?: WordEntry) => {
    setWords((prev) => {
      const normalizedFallbackWord = fallbackEntry?.word?.trim().toLowerCase() || '';
      const isFallbackExternal = Boolean(
        fallbackEntry?.isOfflineDict ||
        fallbackEntry?.isOnlineDict ||
        id.startsWith('offline_') ||
        id.startsWith('online_')
      );

      // Locate existing entry by exact id, or for external offline/online entries also by word match
      const existingIndex = prev.findIndex((w) => {
        if (w.id === id) return true;
        if (
          isFallbackExternal &&
          normalizedFallbackWord &&
          (w.isOfflineDict || w.isOnlineDict || w.id.startsWith('offline_') || w.id.startsWith('online_')) &&
          w.word.trim().toLowerCase() === normalizedFallbackWord
        ) {
          return true;
        }
        return false;
      });

      const persistExternalCustomWords = (
        entry: WordEntry,
        shouldKeep: boolean
      ) => {
        try {
          const savedCustom = localStorage.getItem(STORAGE_KEY_CUSTOM_WORDS);
          const customList: WordEntry[] = savedCustom ? JSON.parse(savedCustom) : [];
          const entryWordLower = entry.word.trim().toLowerCase();
          const filtered = customList.filter(
            (c) =>
              c.id !== entry.id &&
              !(
                (c.isOfflineDict || c.isOnlineDict || c.id.startsWith('offline_') || c.id.startsWith('online_')) &&
                c.word.trim().toLowerCase() === entryWordLower
              )
          );
          const nextCustom = shouldKeep ? deduplicateWordEntries([entry, ...filtered]) : filtered;
          localStorage.setItem(STORAGE_KEY_CUSTOM_WORDS, JSON.stringify(nextCustom));
        } catch {
          // ignore storage quota errors
        }
      };

      let updated: WordEntry[];
      if (existingIndex !== -1) {
        const existing = prev[existingIndex];
        const nextIsFavorite = !existing.isFavorite;
        const updatedEntry: WordEntry = { ...existing, isFavorite: nextIsFavorite };
        updated = prev.map((w, idx) => (idx === existingIndex ? updatedEntry : w));

        const isExternalEntry = Boolean(
          existing.isOfflineDict ||
          existing.isOnlineDict ||
          existing.id.startsWith('offline_') ||
          existing.id.startsWith('online_')
        );
        if (isExternalEntry) {
          persistExternalCustomWords(updatedEntry, nextIsFavorite);
        }
      } else {
        const cleanWord = id.replace(/^(ess|gen|offline|online|elem)_/, '').replace(/_/g, ' ');
        const rawKey = id.replace(/^(ess|gen|offline|online|elem)_/, '');
        const resolvedWord =
          fallbackEntry ||
          findInEssentialFallback(cleanWord) ||
          findInEssentialFallback(rawKey) ||
          findExactInOfflineDictionary(cleanWord) ||
          findExactInOfflineDictionary(rawKey) ||
          getCachedOnlineWord(cleanWord) ||
          getCachedOnlineWord(rawKey) ||
          findExactInGeneralDictionary(cleanWord) ||
          findExactInGeneralDictionary(rawKey);
        if (resolvedWord) {
          const wordClean = (resolvedWord.word || cleanWord || '').trim();
          const wordLower = wordClean.toLowerCase();
          const isOffline = Boolean(resolvedWord.isOfflineDict || id.startsWith('offline_'));
          const isOnline = Boolean(resolvedWord.isOnlineDict || id.startsWith('online_'));
          const stableId =
            (isOffline
              ? resolvedWord.id || `offline_${wordLower}`
              : isOnline
                ? resolvedWord.id || `online_${wordLower}`
                : resolvedWord.id || id) || `offline_${wordLower}`;
          const trText = (resolvedWord.trMeaning || resolvedWord.meaning || '').trim();
          const enEx = (resolvedWord.enExample || resolvedWord.exampleEn || '').trim();
          const trEx = (resolvedWord.trExample || resolvedWord.exampleTr || '').trim();

          const entryToAdd: WordEntry = {
            ...resolvedWord,
            id: stableId,
            word: wordClean,
            trMeaning: trText,
            meaning: trText,
            partOfSpeech: resolvedWord.partOfSpeech || 'noun',
            type: resolvedWord.type || 'noun',
            cefrLevel: resolvedWord.cefrLevel || 'Genel',
            level: resolvedWord.level || resolvedWord.cefrLevel || 'Genel',
            enExample: enEx,
            exampleEn: enEx,
            trExample: trEx,
            exampleTr: trEx,
            isOfflineDict: isOffline,
            isOnlineDict: isOnline,
            isFavorite: true,
            status: resolvedWord.status || 'calisiliyor',
          };

          updated = deduplicateWordEntries([entryToAdd, ...prev]);
          persistExternalCustomWords(entryToAdd, true);
        } else {
          updated = prev;
        }
      }
      const favIds = updated.filter((w) => w.isFavorite).map((w) => w.id);
      localStorage.setItem(STORAGE_KEY_FAVS, JSON.stringify(favIds));
      return updated;
    });
  };

  // Batch-add multiple words to Defterim (favorites) without toggling off existing favorites
  const handleAddWordsToFavorites = (wordIds: string[], fallbackEntries?: WordEntry[]) => {
    if (!wordIds || wordIds.length === 0) return;
    const idSet = new Set(wordIds);
    setWords((prev) => {
      const existingIds = new Set(prev.map((w) => w.id));
      const newFallbacks = (fallbackEntries || [])
        .filter((entry) => idSet.has(entry.id) && !existingIds.has(entry.id))
        .map((entry) => ({ ...entry, isFavorite: true }));

      let updated = prev.map((w) => (idSet.has(w.id) ? { ...w, isFavorite: true } : w));
      if (newFallbacks.length > 0) {
        updated = deduplicateWordEntries([...newFallbacks, ...updated]);
        try {
          const savedCustom = localStorage.getItem(STORAGE_KEY_CUSTOM_WORDS);
          const customList: WordEntry[] = savedCustom ? JSON.parse(savedCustom) : [];
          const updatedCustom = deduplicateWordEntries([...newFallbacks, ...customList]);
          localStorage.setItem(STORAGE_KEY_CUSTOM_WORDS, JSON.stringify(updatedCustom));
        } catch {
          // ignore
        }
      }
      const favIds = updated.filter((w) => w.isFavorite).map((w) => w.id);
      localStorage.setItem(STORAGE_KEY_FAVS, JSON.stringify(favIds));
      return updated;
    });
  };

  // Update status: 'ogrenildi' (Mastered) vs 'calisiliyor' (Learning) with lightweight key-value map
  const handleUpdateStatus = (id: string, newStatus: WordStatus) => {
    setWords((prev) => {
      const exists = prev.some((w) => w.id === id);
      let updated: WordEntry[];
      if (exists) {
        updated = prev.map((w) => (w.id === id ? { ...w, status: newStatus } : w));
      } else {
        const cleanWord = id.replace(/^(ess|gen|offline|online)_/, '').replace(/_/g, ' ');
        const rawKey = id.replace(/^(ess|gen|offline|online)_/, '');
        const fallbackWord =
          findInEssentialFallback(cleanWord) ||
          findInEssentialFallback(rawKey) ||
          findExactInOfflineDictionary(cleanWord) ||
          findExactInOfflineDictionary(rawKey) ||
          getCachedOnlineWord(cleanWord) ||
          getCachedOnlineWord(rawKey) ||
          findExactInGeneralDictionary(cleanWord) ||
          findExactInGeneralDictionary(rawKey);
        if (fallbackWord) {
          updated = deduplicateWordEntries([{ ...fallbackWord, status: newStatus }, ...prev]);
        } else {
          updated = prev;
        }
      }
      const statusMap: Record<string, WordStatus> = {};
      updated.forEach((w) => {
        if (w.status) statusMap[w.id] = w.status;
      });
      localStorage.setItem(STORAGE_KEY_STATUS, JSON.stringify(statusMap));
      return updated;
    });
  };

  // Custom word added by user is stored separately to scale seamlessly to 1000+ words
  const handleAddWord = (newWord: WordEntry) => {
    setWords((prev) => deduplicateWordEntries([newWord, ...prev]));
    try {
      const savedCustom = localStorage.getItem(STORAGE_KEY_CUSTOM_WORDS);
      const customList: WordEntry[] = savedCustom ? JSON.parse(savedCustom) : [];
      const updatedCustom = deduplicateWordEntries([newWord, ...customList]);
      localStorage.setItem(STORAGE_KEY_CUSTOM_WORDS, JSON.stringify(updatedCustom));
    } catch (e) {
      console.error('Error saving custom word:', e);
    }
  };

  const persistNewRecordFlags = (updated: NewRecordFlags) => {
    try {
      localStorage.setItem(STORAGE_KEY_NEW_RECORDS, JSON.stringify(updated));
    } catch {
      // ignore
    }
  };

  // Classic 6-word match completion: update fastest completion time record (lower is better)
  const handleClassicComplete = (elapsedSeconds: number): boolean => {
    const validSeconds = Math.max(1, Math.round(elapsedSeconds));
    const isNewRecord = classicBestTime === null || validSeconds < classicBestTime;
    if (isNewRecord) {
      setClassicBestTime(validSeconds);
      try {
        localStorage.setItem(STORAGE_KEY_CLASSIC_BEST_TIME, validSeconds.toString());
      } catch {
        // ignore
      }
      setNewRecordFlags((prev) => {
        const updated = { ...prev, classic: true };
        persistNewRecordFlags(updated);
        return updated;
      });
    }
    return isNewRecord;
  };

  // 60s Time Attack completion: update highest score record
  const handleTimeAttackComplete = (finalScore: number): boolean => {
    const isNewRecord = finalScore > 0 && finalScore > highScore;
    if (isNewRecord) {
      setHighScore(finalScore);
      try {
        localStorage.setItem(STORAGE_KEY_HIGHSCORE, finalScore.toString());
        localStorage.setItem(STORAGE_KEY_TIME_ATTACK_BEST, finalScore.toString());
        localStorage.setItem(STORAGE_KEY_TIME_ATTACK_BEST_ALT, finalScore.toString());
      } catch {
        // ignore
      }
      setNewRecordFlags((prev) => {
        const updated = { ...prev, timeAttack: true };
        persistNewRecordFlags(updated);
        return updated;
      });
    }
    return isNewRecord;
  };

  const handleClearNewRecordFlags = () => {
    setNewRecordFlags((prev) => {
      if (!prev.classic && !prev.timeAttack) return prev;
      const cleared = { classic: false, timeAttack: false };
      persistNewRecordFlags(cleared);
      return cleared;
    });
  };

  // Shortcut from Dictionary: practice a specific word in speaking check
  const handlePracticeWord = (word: WordEntry) => {
    setPracticeWordId(word.id);
    setActiveTab('games');
  };

  const favoritesCount = words.filter((w) => w.isFavorite).length;

  return (
    <div
      style={{
        backgroundColor: darkMode ? '#0F172A' : '#E2F0D9',
        color: darkMode ? '#F8FAFC' : '#0E2F0E',
      }}
      className="min-h-screen overflow-x-hidden bg-[#E2F0D9] dark:bg-[#0F172A] text-[#0E2F0E] dark:text-[#F8FAFC] flex flex-col font-['Plus_Jakarta_Sans',sans-serif] transition-colors"
    >
      {/* Animated Splash Screen on first load (3s) */}
      {showSplash && <SplashScreen onComplete={handleSplashComplete} durationMs={3000} darkMode={darkMode} />}

      {/* Top Header */}
      <Header
        onOpenAddWord={() => setIsAddWordOpen(true)}
        onOpenAbout={() => setIsAboutOpen(true)}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        isHome={activeTab === 'dictionary'}
        onNavigateHome={() => {
          setActiveTab('dictionary');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <OfflineIndicator />

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 pt-6">
        {activeTab === 'dictionary' && (
          <DictionaryView
            words={words}
            onToggleFavorite={handleToggleFavorite}
            onUpdateStatus={handleUpdateStatus}
            onPracticeWord={handlePracticeWord}
          />
        )}

        {activeTab === 'flashcards' && (
          <FlashcardsView
            words={words}
            onToggleFavorite={handleToggleFavorite}
            onUpdateStatus={handleUpdateStatus}
          />
        )}

        {activeTab === 'favorites' && (
          <FavoritesView
            words={words}
            onToggleFavorite={handleToggleFavorite}
            onUpdateStatus={handleUpdateStatus}
            onPracticeWord={handlePracticeWord}
            onNavigateToDictionary={() => setActiveTab('dictionary')}
            highScore={highScore}
            classicBestTime={classicBestTime}
            newRecordFlags={newRecordFlags}
            onClearNewRecordFlags={handleClearNewRecordFlags}
            onNavigateToTab={(tab) => setActiveTab(tab)}
          />
        )}

        {activeTab === 'games' && (
          <GamesView
            words={words}
            initialWordId={practiceWordId}
            timeAttackBest={highScore}
            classicBestTime={classicBestTime}
            newRecordFlags={newRecordFlags}
            onClassicComplete={handleClassicComplete}
            onTimeAttackComplete={handleTimeAttackComplete}
            onNavigateToDictionary={() => setActiveTab('dictionary')}
            onNavigateToFlashcards={() => setActiveTab('flashcards')}
            onAddWordsToFavorites={handleAddWordsToFavorites}
          />
        )}

        {activeTab === 'exercises' && (
          <ExercisesView
            words={words.filter(
              (w) =>
                !w.isOfflineDict &&
                !w.id.startsWith('offline_') &&
                !w.isOnlineDict &&
                !w.id.startsWith('online_')
            )}
            onToggleFavorite={handleToggleFavorite}
            onAddWordsToFavorites={handleAddWordsToFavorites}
          />
        )}
      </main>

      {/* Add Word Modal */}
      <AddWordModal
        isOpen={isAddWordOpen}
        onClose={() => setIsAddWordOpen(false)}
        onAddWord={handleAddWord}
      />

      {/* About Modal */}
      <AboutModal
        isOpen={isAboutOpen}
        onClose={() => setIsAboutOpen(false)}
        prepCardCount={
          words.filter(
            (w) =>
              !w.isOfflineDict &&
              !w.id.startsWith('offline_') &&
              !w.isOnlineDict &&
              !w.id.startsWith('online_')
          ).length
        }
      />

      {/* Layer 3 Double-Back Exit Confirmation Toast (2s, right above BottomNav) */}
      {showExitToast && (
        <div
          role="status"
          aria-live="polite"
          style={{ backgroundColor: '#0F172A', color: '#FFFFFF', borderColor: '#334155' }}
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-sm px-4 py-3 rounded-2xl border shadow-xl text-center text-xs sm:text-sm font-semibold tracking-tight pointer-events-none animate-in fade-in slide-in-from-bottom-2 duration-200"
        >
          Uygulamadan çıkmak için geri tuşuna tekrar basın
        </div>
      )}

      {/* Material 3 Bottom Navigation Bar */}
      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab)}
        favoritesCount={favoritesCount}
      />
    </div>
  );
}
