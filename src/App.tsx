import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { WordEntry, ActiveTab, WordStatus } from './types';
import { runBackHandlers, subscribeOverlayOpened } from './utils/backButtonGuard';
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
import { DiscoverWordModal } from './components/DiscoverWordModal';
import { SplashScreen } from './components/SplashScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { Heart, CheckCircle2 } from 'lucide-react';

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
const STORAGE_KEY_DISCOVER_SESSION = 'preplingo_discover_word_shown_session';

const NAV_TAB_ORDER: ActiveTab[] = [
  'dictionary',
  'flashcards',
  'favorites',
  'games',
  'exercises',
];

const SWIPE_MIN_DISTANCE_PX = 65;
const SWIPE_HORIZONTAL_RATIO = 1.5;
const SWIPE_EDGE_GUARD_PX = 25;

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
  const [discoverWord, setDiscoverWord] = useState<WordEntry | null>(null);
  const [isDiscoverOpen, setIsDiscoverOpen] = useState(false);
  const [discoverToast, setDiscoverToast] = useState<string | null>(null);
  const discoverCheckedRef = useRef<boolean>(false);
  const discoverToastTimerRef = useRef<number | null>(null);
  const [practiceWordId, setPracticeWordId] = useState<string | undefined>(undefined);

  // Single centralized Back Button Guard (App.tsx only)
  const [showExitToast, setShowExitToast] = useState(false);
  const activeTabRef = useRef<ActiveTab>(activeTab);
  const isAddWordOpenRef = useRef<boolean>(isAddWordOpen);
  const isAboutOpenRef = useRef<boolean>(isAboutOpen);
  const isDiscoverOpenRef = useRef<boolean>(isDiscoverOpen);
  const isGuardArmedRef = useRef<boolean>(false);
  const canExitRef = useRef<boolean>(false);
  const exitTimerRef = useRef<number | null>(null);

  const [tabTransitionDir, setTabTransitionDir] = useState<'next' | 'prev' | null>(null);
  const isMatchGameActiveRef = useRef<boolean>(false);
  const touchSwipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const handleMatchGameActiveChange = useCallback((isActive: boolean) => {
    isMatchGameActiveRef.current = isActive;
  }, []);

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (activeTab !== 'games') {
      isMatchGameActiveRef.current = false;
    }
  }, [activeTab]);

  const hasBlockingOverlayOpen = useCallback((): boolean => {
    if (
      showSplash ||
      isAddWordOpenRef.current ||
      isAboutOpenRef.current ||
      isDiscoverOpenRef.current
    ) {
      return true;
    }
    if (typeof document !== 'undefined') {
      return Boolean(
        document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')
      );
    }
    return false;
  }, [showSplash]);

  const shouldIgnoreSwipeTarget = useCallback((target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;

    // Ignore touches starting on search boxes, text inputs, forms, or explicitly guarded zones
    if (
      target.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="searchbox"], form, [data-swipe-ignore="true"]'
      )
    ) {
      return true;
    }

    // Ignore touches starting inside a horizontally scrollable inner strip (e.g., filter ribbons)
    let el: Element | null = target;
    while (el && el.tagName !== 'MAIN' && el !== document.body) {
      const style = window.getComputedStyle(el);
      const overflowX = style.overflowX;
      if (
        (overflowX === 'auto' || overflowX === 'scroll') &&
        el.scrollWidth > el.clientWidth + 4
      ) {
        return true;
      }
      el = el.parentElement;
    }

    return false;
  }, []);

  const handleMainTouchStart = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      if (e.touches.length !== 1) {
        touchSwipeStartRef.current = null;
        return;
      }

      if (
        hasBlockingOverlayOpen() ||
        (activeTabRef.current === 'games' && isMatchGameActiveRef.current)
      ) {
        touchSwipeStartRef.current = null;
        return;
      }

      const touch = e.touches[0];
      const startX = touch.clientX;
      const startY = touch.clientY;
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;

      // Edge-guard: ignore touches within 25px of left/right edges so OS back gesture never conflicts
      if (
        startX < SWIPE_EDGE_GUARD_PX ||
        (viewportWidth > 0 && startX > viewportWidth - SWIPE_EDGE_GUARD_PX)
      ) {
        touchSwipeStartRef.current = null;
        return;
      }

      if (shouldIgnoreSwipeTarget(e.target)) {
        touchSwipeStartRef.current = null;
        return;
      }

      touchSwipeStartRef.current = { x: startX, y: startY };
    },
    [hasBlockingOverlayOpen, shouldIgnoreSwipeTarget]
  );

  const handleMainTouchCancel = useCallback(() => {
    touchSwipeStartRef.current = null;
  }, []);

  const handleMainTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      const start = touchSwipeStartRef.current;
      touchSwipeStartRef.current = null;
      if (!start || e.changedTouches.length === 0) return;

      if (
        hasBlockingOverlayOpen() ||
        (activeTabRef.current === 'games' && isMatchGameActiveRef.current)
      ) {
        return;
      }

      const endTouch = e.changedTouches[0];
      const deltaX = endTouch.clientX - start.x;
      const deltaY = endTouch.clientY - start.y;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);

      // Threshold guards: at least 65px horizontal travel and at least 1.5x vertical movement
      if (absX < SWIPE_MIN_DISTANCE_PX) return;
      if (absX < absY * SWIPE_HORIZONTAL_RATIO) return;

      const currentIdx = NAV_TAB_ORDER.indexOf(activeTabRef.current);
      if (currentIdx === -1) return;

      // Swipe left (deltaX < 0) -> next tab; Swipe right (deltaX > 0) -> previous tab
      const nextIdx = deltaX < 0 ? currentIdx + 1 : currentIdx - 1;
      if (nextIdx < 0 || nextIdx >= NAV_TAB_ORDER.length) return;

      setTabTransitionDir(deltaX < 0 ? 'next' : 'prev');
      setActiveTab(NAV_TAB_ORDER[nextIdx]);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [hasBlockingOverlayOpen]
  );

  useEffect(() => {
    isAddWordOpenRef.current = isAddWordOpen;
  }, [isAddWordOpen]);

  useEffect(() => {
    isAboutOpenRef.current = isAboutOpen;
  }, [isAboutOpen]);

  useEffect(() => {
    isDiscoverOpenRef.current = isDiscoverOpen;
  }, [isDiscoverOpen]);

  useEffect(() => {
    return () => {
      if (discoverToastTimerRef.current !== null) {
        window.clearTimeout(discoverToastTimerRef.current);
        discoverToastTimerRef.current = null;
      }
    };
  }, []);

  // Show "Yeni Kelime Keşfet" once per app session immediately after the 2s Splash Screen finishes
  useEffect(() => {
    if (showSplash || discoverCheckedRef.current) return;
    if (typeof window === 'undefined') return;
    discoverCheckedRef.current = true;

    try {
      const shownInSession = sessionStorage.getItem(STORAGE_KEY_DISCOVER_SESSION);
      if (shownInSession === 'true') return;

      // Pick exclusively from B1-B2 Hazırlık Kartları (academic words pool)
      const prepPool = words.filter(
        (w) =>
          !w.isOfflineDict &&
          !w.id.startsWith('offline_') &&
          !w.isOnlineDict &&
          !w.id.startsWith('online_') &&
          !w.isGeneralDict &&
          (w.cefrLevel === 'B1' || w.cefrLevel === 'B2')
      );
      if (prepPool.length === 0) return;

      // Exclude words already saved in Defterim (state + localStorage safeguard)
      const savedIds = new Set<string>();
      const savedNormalizedWords = new Set<string>();
      words.forEach((w) => {
        if (w.isFavorite) {
          savedIds.add(w.id);
          const norm = w.word.trim().toLowerCase();
          if (norm) savedNormalizedWords.add(norm);
        }
      });

      try {
        const rawFavs = localStorage.getItem(STORAGE_KEY_FAVS);
        if (rawFavs) {
          const parsed: unknown = JSON.parse(rawFavs);
          if (Array.isArray(parsed)) {
            parsed.forEach((id) => {
              if (typeof id === 'string') savedIds.add(id);
            });
          }
        }
      } catch {
        // Ignore storage parse issues
      }

      const unsavedPrepPool = prepPool.filter(
        (w) => !savedIds.has(w.id) && !savedNormalizedWords.has(w.word.trim().toLowerCase())
      );
      const selectionPool = unsavedPrepPool.length > 0 ? unsavedPrepPool : prepPool;
      const randomIndex = Math.floor(Math.random() * selectionPool.length);
      const chosenWord = selectionPool[randomIndex];

      if (chosenWord) {
        setDiscoverWord(chosenWord);
        setIsDiscoverOpen(true);
        sessionStorage.setItem(STORAGE_KEY_DISCOVER_SESSION, 'true');
      }
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
  }, [showSplash, words]);

  const clearExitToast = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    canExitRef.current = false;
    setShowExitToast(false);
  }, []);

  const closeOpenOverlays = useCallback((): boolean => {
    let hadOpenOverlay = false;
    if (isDiscoverOpenRef.current) {
      setIsDiscoverOpen(false);
      hadOpenOverlay = true;
    }
    if (isAboutOpenRef.current) {
      setIsAboutOpen(false);
      hadOpenOverlay = true;
    }
    if (isAddWordOpenRef.current) {
      setIsAddWordOpen(false);
      hadOpenOverlay = true;
    }
    if (runBackHandlers()) {
      hadOpenOverlay = true;
    }
    return hadOpenOverlay;
  }, []);

  const armGuard = useCallback(() => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
    if (isGuardArmedRef.current) return;
    try {
      window.history.pushState({ appGuard: Date.now() }, '', window.location.href);
      isGuardArmedRef.current = true;
    } catch {
      // Ignore History API restrictions in sandboxed environments
    }
  }, []);

  // Native Android Hardware Back Button Safety Valve (@capacitor/app)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let isMounted = true;
    let removeListener: (() => Promise<void>) | null = null;

    CapacitorApp.addListener('backButton', () => {
      // 1) If any modal, Word of the Day, Info (i), word detail card, or search pop-up is open -> close it first
      if (closeOpenOverlays()) {
        clearExitToast();
        return;
      }

      // 2) If on a secondary tab -> return to Sözlük home screen
      if (activeTabRef.current !== 'dictionary') {
        clearExitToast();
        setActiveTab('dictionary');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // 3) On home screen with no open modal -> 2s double-back exit confirmation with App.exitApp()
      if (!canExitRef.current) {
        canExitRef.current = true;
        setShowExitToast(true);

        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
        }
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null;
          canExitRef.current = false;
          setShowExitToast(false);
        }, 2000);
        return;
      }

      clearExitToast();
      CapacitorApp.exitApp();
    })
      .then((handle) => {
        if (!isMounted) {
          handle.remove();
        } else {
          removeListener = () => handle.remove();
        }
      })
      .catch(() => {
        // Ignore if plugin is unavailable
      });

    return () => {
      isMounted = false;
      if (removeListener) {
        removeListener();
      }
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [clearExitToast, closeOpenOverlays]);

  // Arm web history guard when navigating away from Sözlük or opening a modal (non-native browsers)
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    if (activeTab !== 'dictionary' || isAboutOpen || isAddWordOpen || isDiscoverOpen) {
      if (canExitRef.current) {
        clearExitToast();
      }
      if (!isGuardArmedRef.current) {
        armGuard();
      }
    }
  }, [activeTab, isAboutOpen, isAddWordOpen, isDiscoverOpen, armGuard, clearExitToast]);

  // Also arm web history guard if a child component opens a word detail card or autocomplete pop-up
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    return subscribeOverlayOpened(() => {
      if (canExitRef.current) {
        clearExitToast();
      }
      if (!isGuardArmedRef.current) {
        armGuard();
      }
    });
  }, [armGuard, clearExitToast]);

  // Document-level pointerdown guard lock + single window popstate listener (web browsers only)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined' || Capacitor.isNativePlatform()) return;

    const handlePointerDown = () => {
      if (isGuardArmedRef.current === false) {
        armGuard();
      }
    };

    const handlePopState = () => {
      // a) Close any open modal, Word of the Day, Info (i) window, word detail card, or live autocomplete pop-up
      if (closeOpenOverlays()) {
        clearExitToast();
        isGuardArmedRef.current = false;
        return;
      }

      // b) No open overlay and active tab is not Sözlük -> switch to Sözlük
      if (activeTabRef.current !== 'dictionary') {
        clearExitToast();
        setActiveTab('dictionary');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        isGuardArmedRef.current = false;
        return;
      }

      // c) Active tab is Sözlük and no open overlay
      if (canExitRef.current === false) {
        canExitRef.current = true;
        isGuardArmedRef.current = false;
        setShowExitToast(true);

        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
        }
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null;
          canExitRef.current = false;
          setShowExitToast(false);
        }, 2000);
        return;
      }

      // canExitRef.current === true -> do not block, allow exiting naturally
    };

    document.addEventListener('pointerdown', handlePointerDown, { capture: true, passive: true });
    window.addEventListener('popstate', handlePopState);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, { capture: true });
      window.removeEventListener('popstate', handlePopState);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [armGuard, clearExitToast, closeOpenOverlays]);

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
      const favIds = Array.from(new Set(updated.filter((w) => w.isFavorite).map((w) => w.id)));
      localStorage.setItem(STORAGE_KEY_FAVS, JSON.stringify(favIds));
      return updated;
    });
  };

  // Add discovered word to Defterim without duplicates, show brief toast, and close modal
  const handleDiscoverAddToNotebook = (entry: WordEntry) => {
    handleAddWordsToFavorites([entry.id], [entry]);
    setIsDiscoverOpen(false);
    setDiscoverToast("Defterim'e eklendi");
    if (discoverToastTimerRef.current !== null) {
      window.clearTimeout(discoverToastTimerRef.current);
    }
    discoverToastTimerRef.current = window.setTimeout(() => {
      discoverToastTimerRef.current = null;
      setDiscoverToast(null);
    }, 2200);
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
      {/* Animated Splash Screen on first load (~1.2s smooth 0-100% + 150ms hold) */}
      {showSplash && (
        <SplashScreen
          onComplete={handleSplashComplete}
          durationMs={1200}
          holdAfterCompleteMs={150}
          isDataReady={words.length > 0}
          darkMode={darkMode}
        />
      )}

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

      {/* Main Content Area (supports guarded horizontal touch-swipe tab navigation) */}
      <main
        onTouchStart={handleMainTouchStart}
        onTouchEnd={handleMainTouchEnd}
        onTouchCancel={handleMainTouchCancel}
        className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 pt-6"
      >
        <div
          key={activeTab}
          onAnimationEnd={() => setTabTransitionDir(null)}
          className={
            tabTransitionDir === 'next'
              ? 'preplingo-tab-slide-next'
              : tabTransitionDir === 'prev'
                ? 'preplingo-tab-slide-prev'
                : undefined
          }
        >
        {activeTab === 'dictionary' && (
          <DictionaryView
            words={words}
            onToggleFavorite={handleToggleFavorite}
            onAddWordsToFavorites={handleAddWordsToFavorites}
            onUpdateStatus={handleUpdateStatus}
            onPracticeWord={handlePracticeWord}
          />
        )}

        {activeTab === 'flashcards' && (
          <FlashcardsView
            words={words}
            onToggleFavorite={handleToggleFavorite}
            onUpdateStatus={handleUpdateStatus}
            onNavigateToDictionary={() => {
              setActiveTab('dictionary');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {activeTab === 'favorites' && (
          <FavoritesView
            words={words}
            onToggleFavorite={handleToggleFavorite}
            onUpdateStatus={handleUpdateStatus}
            onPracticeWord={handlePracticeWord}
            onNavigateToDictionary={() => {
              setActiveTab('dictionary');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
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
            onNavigateToDictionary={() => {
              setActiveTab('dictionary');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNavigateToFlashcards={() => {
              setTabTransitionDir(null);
              setActiveTab('flashcards');
            }}
            onAddWordsToFavorites={handleAddWordsToFavorites}
            onActiveGameChange={handleMatchGameActiveChange}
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
            onNavigateToDictionary={() => {
              setTabTransitionDir(null);
              setActiveTab('dictionary');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}
        </div>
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

      {/* Session-Based "Yeni Kelime Keşfet" Modal (after 2s Splash Screen) */}
      <DiscoverWordModal
        isOpen={isDiscoverOpen}
        word={discoverWord}
        onAddToNotebook={handleDiscoverAddToNotebook}
        onClose={() => setIsDiscoverOpen(false)}
      />

      {/* Brief "Defterim'e eklendi" Toast Notification */}
      {discoverToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            bottom: '88px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 999998,
            backgroundColor: '#0f172a',
            color: '#ffffff',
            borderColor: '#10b981',
          }}
          className="px-4 py-2.5 rounded-2xl border-2 shadow-xl flex items-center gap-2 text-xs sm:text-sm font-bold whitespace-nowrap pointer-events-none animate-in fade-in slide-in-from-bottom-2 duration-200"
        >
          <Heart width={15} height={15} fill="#f43f5e" stroke="#f43f5e" className="w-4 h-4 shrink-0" />
          <span>{discoverToast}</span>
          <CheckCircle2 width={15} height={15} fill="none" stroke="#34d399" className="w-4 h-4 shrink-0" />
        </div>
      )}

      {/* Double-Back Exit Confirmation Toast (2s, fixed bottom 88px, z-index 999999) */}
      {showExitToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            bottom: '88px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 999999,
            backgroundColor: '#000000',
            color: '#FFFFFF',
            borderColor: '#334155',
          }}
          className="w-[calc(100%-2rem)] max-w-sm px-4 py-3 rounded-2xl border shadow-2xl text-center text-xs sm:text-sm font-semibold tracking-tight pointer-events-none"
        >
          Çıkmak için tekrar geri tuşuna basın
        </div>
      )}

      {/* Material 3 Bottom Navigation Bar */}
      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => {
          setTabTransitionDir(null);
          setActiveTab(tab);
        }}
        favoritesCount={favoritesCount}
      />
    </div>
  );
}
