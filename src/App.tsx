import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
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
import { ReportWordModal } from './components/ReportWordModal';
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
import { initWordPatches } from './services/wordPatches';

const STORAGE_KEY_CUSTOM_WORDS = 'preplingo_custom_words_v1';
const STORAGE_KEY_FAVS = 'preplingo_favs_v2';
const STORAGE_KEY_FAVS_ADDED_AT = 'preplingo_favs_added_at_v1';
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

const SWIPE_LOCK_MIN_PX = 12;
const SWIPE_LOCK_HORIZONTAL_RATIO = 1.3;
const SWIPE_SWITCH_THRESHOLD_PX = 55;
const SWIPE_FOLLOW_FACTOR = 0.35;
const SWIPE_RUBBER_FACTOR = 0.25;
const SWIPE_RUBBER_MAX_PX = 36;
const SWIPE_SETTLE_TRANSITION = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';

export interface NewRecordFlags {
  classic: boolean;
  timeAttack: boolean;
}

interface CapacitorAppPluginLike {
  addListener?: (
    eventName: 'backButton',
    listenerFunc: () => void
  ) =>
    | Promise<{ remove: () => Promise<void> | void }>
    | { remove: () => Promise<void> | void };
  exitApp?: () => Promise<void> | void;
}

interface WindowWithCapacitor extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      App?: CapacitorAppPluginLike;
    };
  };
}

const getCapacitorRuntime = () => {
  if (typeof window === 'undefined') return undefined;
  return (window as WindowWithCapacitor).Capacitor;
};

const isCapacitorNative = (): boolean => {
  try {
    return getCapacitorRuntime()?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
};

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

  // Load external public/sozluk.json and live word patches asynchronously in the background on startup
  useEffect(() => {
    ensureOfflineDictionaryLoaded();
    initWordPatches();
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
        const savedFavsAddedAt = localStorage.getItem(STORAGE_KEY_FAVS_ADDED_AT);
        const rawFavIds: string[] = savedFavs ? JSON.parse(savedFavs) : [];
        const favSet = new Set<string>(Array.isArray(rawFavIds) ? rawFavIds : []);
        const favOrderMap = new Map<string, number>();
        if (Array.isArray(rawFavIds)) {
          rawFavIds.forEach((fid, idx) => {
            if (typeof fid === 'string') {
              favOrderMap.set(fid, idx);
            }
          });
        }
        let addedAtMap: Record<string, number> = {};
        if (savedFavsAddedAt) {
          try {
            const parsed = JSON.parse(savedFavsAddedAt);
            if (parsed && typeof parsed === 'object') {
              addedAtMap = parsed as Record<string, number>;
            }
          } catch {
            addedAtMap = {};
          }
        }
        const statusMap: Record<string, WordStatus> = savedStatus ? JSON.parse(savedStatus) : {};

        // App-Level Shield: filter duplicates and keep the richest entry
        const mergedWords = deduplicateWordEntries([...customWords, ...INITIAL_WORDS]);

        return mergedWords.map((w: WordEntry, idx: number) => {
          const isFav = savedFavs !== null ? favSet.has(w.id) : Boolean(w.isFavorite);
          let resolvedAddedAt: number | undefined;
          if (isFav) {
            if (typeof addedAtMap[w.id] === 'number' && Number.isFinite(addedAtMap[w.id])) {
              resolvedAddedAt = addedAtMap[w.id];
            } else if (typeof w.addedAt === 'number' && Number.isFinite(w.addedAt)) {
              resolvedAddedAt = w.addedAt;
            } else if (favOrderMap.has(w.id)) {
              // Legacy record fallback: later insertion index in savedFavs sorts newer, strictly below Date.now()
              resolvedAddedAt = (favOrderMap.get(w.id) ?? 0) + 1;
            } else {
              resolvedAddedAt = idx + 1;
            }
          }
          return {
            ...w,
            isFavorite: isFav,
            addedAt: resolvedAddedAt,
            status: statusMap[w.id] || w.status || 'calisiliyor',
          };
        });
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

  const mainContainerRef = useRef<HTMLElement>(null);
  const contentTrackRef = useRef<HTMLDivElement>(null);
  const isMatchGameActiveRef = useRef<boolean>(false);
  const pendingEntryOffsetRef = useRef<number>(0);
  const settleTimerRef = useRef<number | null>(null);
  const swipeGestureRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastDeltaX: number;
    lockedAxis: 'none' | 'horizontal' | 'vertical';
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastDeltaX: 0,
    lockedAxis: 'none',
  });

  const handleMatchGameActiveChange = useCallback((isActive: boolean) => {
    isMatchGameActiveRef.current = isActive;
  }, []);

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (activeTab !== 'games') {
      isMatchGameActiveRef.current = false;
    }
  }, [activeTab]);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const resetContentTrackStyles = useCallback(() => {
    clearSettleTimer();
    const track = contentTrackRef.current;
    if (!track) return;
    track.style.transition = '';
    track.style.transform = '';
    track.style.willChange = '';
  }, [clearSettleTimer]);

  const springContentTrackToCenter = useCallback(() => {
    clearSettleTimer();
    const track = contentTrackRef.current;
    if (!track) return;
    track.style.transition = SWIPE_SETTLE_TRANSITION;
    track.style.transform = 'translateX(0px)';
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      const currentTrack = contentTrackRef.current;
      if (currentTrack && !swipeGestureRef.current.active) {
        currentTrack.style.transition = '';
        currentTrack.style.transform = '';
        currentTrack.style.willChange = '';
      }
    }, 300);
  }, [clearSettleTimer]);

  // Smoothly settle newly swiped-in tab from directional entry offset to 0px
  useLayoutEffect(() => {
    const entryOffset = pendingEntryOffsetRef.current;
    pendingEntryOffsetRef.current = 0;

    if (entryOffset === 0) {
      resetContentTrackStyles();
      return;
    }

    const track = contentTrackRef.current;
    if (!track) return;

    clearSettleTimer();
    track.style.willChange = 'transform';
    track.style.transition = 'none';
    track.style.transform = `translateX(${entryOffset}px)`;
    // Force layout reflow so the 0.28s settle transition animates cleanly to 0px
    void track.offsetWidth;
    track.style.transition = SWIPE_SETTLE_TRANSITION;
    track.style.transform = 'translateX(0px)';

    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      const currentTrack = contentTrackRef.current;
      if (currentTrack && !swipeGestureRef.current.active) {
        currentTrack.style.transition = '';
        currentTrack.style.transform = '';
        currentTrack.style.willChange = '';
      }
    }, 300);
  }, [activeTab, clearSettleTimer, resetContentTrackStyles]);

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

    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }

    // Ignore touches starting on text inputs, forms (search box), or explicitly guarded zones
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

  // Native non-passive touch listeners on <main> so horizontal drag can safely prevent browser back-swipe
  // and track live finger offset with boundary rubber-band resistance at 60fps
  useEffect(() => {
    const mainEl = mainContainerRef.current;
    if (!mainEl) return;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (swipeGestureRef.current.active && swipeGestureRef.current.lockedAxis === 'horizontal') {
          springContentTrackToCenter();
        }
        swipeGestureRef.current.active = false;
        return;
      }

      if (
        hasBlockingOverlayOpen() ||
        (activeTabRef.current === 'games' && isMatchGameActiveRef.current) ||
        shouldIgnoreSwipeTarget(e.target)
      ) {
        swipeGestureRef.current.active = false;
        return;
      }

      const touch = e.touches[0];
      clearSettleTimer();
      swipeGestureRef.current = {
        active: true,
        startX: touch.clientX,
        startY: touch.clientY,
        lastDeltaX: 0,
        lockedAxis: 'none',
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const gesture = swipeGestureRef.current;
      if (!gesture.active) return;

      if (
        e.touches.length !== 1 ||
        hasBlockingOverlayOpen() ||
        (activeTabRef.current === 'games' && isMatchGameActiveRef.current)
      ) {
        gesture.active = false;
        if (gesture.lockedAxis === 'horizontal') {
          springContentTrackToCenter();
        }
        return;
      }

      const touch = e.touches[0];
      const deltaX = touch.clientX - gesture.startX;
      const deltaY = touch.clientY - gesture.startY;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);

      if (gesture.lockedAxis === 'none') {
        if (absX > absY * SWIPE_LOCK_HORIZONTAL_RATIO && absX > SWIPE_LOCK_MIN_PX) {
          gesture.lockedAxis = 'horizontal';
        } else if (absY > absX * 1.2 && absY > 10) {
          gesture.lockedAxis = 'vertical';
          return;
        } else {
          return;
        }
      }

      if (gesture.lockedAxis !== 'horizontal') return;

      // Horizontal gesture confirmed: prevent browser horizontal back/forward navigation
      if (e.cancelable) {
        e.preventDefault();
      }

      gesture.lastDeltaX = deltaX;

      const currentIdx = NAV_TAB_ORDER.indexOf(activeTabRef.current);
      if (currentIdx === -1) return;

      const isAtLeftBoundary = currentIdx === 0 && deltaX > 0;
      const isAtRightBoundary = currentIdx === NAV_TAB_ORDER.length - 1 && deltaX < 0;

      const offsetX =
        isAtLeftBoundary || isAtRightBoundary
          ? Math.sign(deltaX) * Math.min(SWIPE_RUBBER_MAX_PX, absX * SWIPE_RUBBER_FACTOR)
          : deltaX * SWIPE_FOLLOW_FACTOR;

      const track = contentTrackRef.current;
      if (track) {
        track.style.willChange = 'transform';
        track.style.transition = 'none';
        track.style.transform = `translateX(${offsetX.toFixed(1)}px)`;
      }
    };

    const finishSwipe = (e: TouchEvent, isCancelled: boolean) => {
      const gesture = swipeGestureRef.current;
      if (!gesture.active) return;
      const wasHorizontal = gesture.lockedAxis === 'horizontal';
      const startX = gesture.startX;
      const fallbackDeltaX = gesture.lastDeltaX;
      gesture.active = false;
      gesture.lockedAxis = 'none';

      if (!wasHorizontal) return;

      if (
        isCancelled ||
        hasBlockingOverlayOpen() ||
        (activeTabRef.current === 'games' && isMatchGameActiveRef.current)
      ) {
        springContentTrackToCenter();
        return;
      }

      const endTouch = e.changedTouches[0];
      const deltaX = endTouch ? endTouch.clientX - startX : fallbackDeltaX;
      const currentIdx = NAV_TAB_ORDER.indexOf(activeTabRef.current);
      if (currentIdx === -1) {
        springContentTrackToCenter();
        return;
      }

      const nextIdx = deltaX < 0 ? currentIdx + 1 : currentIdx - 1;
      const hasAdjacentTab = nextIdx >= 0 && nextIdx < NAV_TAB_ORDER.length;

      // Switch tab only when an adjacent tab exists and horizontal distance >= 55px
      if (hasAdjacentTab && Math.abs(deltaX) >= SWIPE_SWITCH_THRESHOLD_PX) {
        pendingEntryOffsetRef.current = deltaX < 0 ? 44 : -44;
        setActiveTab(NAV_TAB_ORDER[nextIdx]);
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }

      // Boundary rubber-band or short drag (< 55px): spring back smoothly to 0px
      springContentTrackToCenter();
    };

    const onTouchEnd = (e: TouchEvent) => finishSwipe(e, false);
    const onTouchCancel = (e: TouchEvent) => finishSwipe(e, true);

    mainEl.addEventListener('touchstart', onTouchStart, { passive: true });
    mainEl.addEventListener('touchmove', onTouchMove, { passive: false });
    mainEl.addEventListener('touchend', onTouchEnd, { passive: true });
    mainEl.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      mainEl.removeEventListener('touchstart', onTouchStart);
      mainEl.removeEventListener('touchmove', onTouchMove);
      mainEl.removeEventListener('touchend', onTouchEnd);
      mainEl.removeEventListener('touchcancel', onTouchCancel);
      clearSettleTimer();
    };
  }, [clearSettleTimer, hasBlockingOverlayOpen, shouldIgnoreSwipeTarget, springContentTrackToCenter]);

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

  const closeTopOverlay = useCallback((): boolean => {
    // 1) Child LIFO overlays first (word detail modal, iOS guide modal, floating search list, active match round, etc.)
    if (runBackHandlers()) {
      return true;
    }
    // 2) App-level modals (one topmost modal per back press)
    if (isDiscoverOpenRef.current) {
      setIsDiscoverOpen(false);
      return true;
    }
    if (isAddWordOpenRef.current) {
      setIsAddWordOpen(false);
      return true;
    }
    if (isAboutOpenRef.current) {
      setIsAboutOpen(false);
      return true;
    }
    return false;
  }, []);

  const pushHistoryGuard = useCallback(() => {
    if (typeof window === 'undefined' || isCapacitorNative()) return;
    if (isGuardArmedRef.current) return;
    try {
      window.history.pushState({ preplingoBackGuard: true }, '', window.location.href);
      isGuardArmedRef.current = true;
    } catch {
      // Ignore History API restrictions in sandboxed environments
    }
  }, []);

  // Single Unified Back-Button Manager (handles both Browser popstate and Capacitor Android backButton)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const nativeRuntime = isCapacitorNative();
    let isMounted = true;
    let removeNativeListener: (() => Promise<void> | void) | null = null;

    // Arm a single safe history guard entry on startup for web browsers & PWAs
    if (!nativeRuntime) {
      pushHistoryGuard();
    }

    const handleUnifiedBack = (source: 'popstate' | 'native') => {
      if (source === 'popstate') {
        isGuardArmedRef.current = false;
      }

      // a) & b) Close topmost open modal/detail/iOS guide or floating search results list first
      if (closeTopOverlay()) {
        clearExitToast();
        if (source === 'popstate') {
          pushHistoryGuard();
        }
        return;
      }

      // c) If not on the leftmost "Sözlük" tab, navigate back to "Sözlük" without exiting
      if (activeTabRef.current !== 'dictionary') {
        clearExitToast();
        pendingEntryOffsetRef.current = 0;
        setActiveTab('dictionary');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (source === 'popstate') {
          pushHistoryGuard();
        }
        return;
      }

      // d) Already on "Sözlük" with no open modals: require a second press within 2 seconds to exit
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
          // Re-arm browser guard if the 2s exit window expired without a second back press
          if (source === 'popstate') {
            pushHistoryGuard();
          }
        }, 2000);
        return;
      }

      // Second press within 2 seconds -> allow exit
      clearExitToast();
      if (source === 'native') {
        try {
          getCapacitorRuntime()?.Plugins?.App?.exitApp?.();
        } catch {
          // ignore if unavailable
        }
      }
      // On web popstate, the guard entry was already popped so the browser exits naturally
    };

    const handlePopState = () => {
      if (isCapacitorNative()) return;
      handleUnifiedBack('popstate');
    };

    const unsubscribeOverlay = subscribeOverlayOpened(() => {
      if (canExitRef.current) {
        clearExitToast();
      }
      if (!isCapacitorNative()) {
        pushHistoryGuard();
      }
    });

    if (!nativeRuntime) {
      window.addEventListener('popstate', handlePopState);
    }

    // Safely attach Capacitor Android hardware backButton listener via runtime window.Capacitor (no top-level import)
    const capAppPlugin = getCapacitorRuntime()?.Plugins?.App;
    if (capAppPlugin && typeof capAppPlugin.addListener === 'function') {
      try {
        const listenerResult = capAppPlugin.addListener('backButton', () => {
          handleUnifiedBack('native');
        });
        Promise.resolve(listenerResult)
          .then((handle) => {
            if (!handle || typeof handle.remove !== 'function') return;
            if (!isMounted) {
              handle.remove();
            } else {
              removeNativeListener = () => handle.remove();
            }
          })
          .catch(() => {
            // Ignore if native listener registration is unavailable
          });
      } catch {
        // Ignore runtime plugin errors
      }
    }

    return () => {
      isMounted = false;
      unsubscribeOverlay();
      if (!nativeRuntime) {
        window.removeEventListener('popstate', handlePopState);
      }
      if (removeNativeListener) {
        try {
          removeNativeListener();
        } catch {
          // ignore
        }
      }
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [clearExitToast, closeTopOverlay, pushHistoryGuard]);

  // Keep web history guard armed whenever user opens an app-level modal or switches away from Sözlük
  useEffect(() => {
    if (isCapacitorNative()) return;
    if (activeTab !== 'dictionary' || isAboutOpen || isAddWordOpen || isDiscoverOpen) {
      if (canExitRef.current) {
        clearExitToast();
      }
      pushHistoryGuard();
    }
  }, [activeTab, isAboutOpen, isAddWordOpen, isDiscoverOpen, clearExitToast, pushHistoryGuard]);

  const [favoriteToast, setFavoriteToast] = useState<string | null>(null);
  const favoriteToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (favoriteToastTimerRef.current !== null) {
        window.clearTimeout(favoriteToastTimerRef.current);
        favoriteToastTimerRef.current = null;
      }
    };
  }, []);

  const showFavoriteToast = useCallback((message: string) => {
    if (favoriteToastTimerRef.current !== null) {
      window.clearTimeout(favoriteToastTimerRef.current);
      favoriteToastTimerRef.current = null;
    }
    setFavoriteToast(message);
    favoriteToastTimerRef.current = window.setTimeout(() => {
      favoriteToastTimerRef.current = null;
      setFavoriteToast(null);
    }, 1000);
  }, []);

  // Sync favorites to localStorage with O(1) set operations & full offline/online dictionary persistence
  const handleToggleFavorite = (id: string, fallbackEntry?: WordEntry) => {
    const normalizedFallbackWord = fallbackEntry?.word?.trim().toLowerCase() || '';
    const isFallbackExternal = Boolean(
      fallbackEntry?.isOfflineDict ||
      fallbackEntry?.isOnlineDict ||
      id.startsWith('offline_') ||
      id.startsWith('online_')
    );
    const currentMatch = words.find((w) => {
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
    const wasFavorite = Boolean(currentMatch?.isFavorite);
    showFavoriteToast(
      wasFavorite ? 'Kelime defterimden çıkarıldı' : 'Defterime eklendi'
    );

    setWords((prev) => {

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

      const readFavOrderAndMeta = (): {
        favIds: string[];
        addedAtMap: Record<string, number>;
      } => {
        let favIds: string[] = [];
        let addedAtMap: Record<string, number> = {};
        try {
          const rawFavs = localStorage.getItem(STORAGE_KEY_FAVS);
          if (rawFavs) {
            const parsed = JSON.parse(rawFavs);
            if (Array.isArray(parsed)) {
              favIds = parsed.filter((x): x is string => typeof x === 'string');
            }
          }
        } catch {
          favIds = [];
        }
        try {
          const rawMeta = localStorage.getItem(STORAGE_KEY_FAVS_ADDED_AT);
          if (rawMeta) {
            const parsed = JSON.parse(rawMeta);
            if (parsed && typeof parsed === 'object') {
              addedAtMap = { ...(parsed as Record<string, number>) };
            }
          }
        } catch {
          addedAtMap = {};
        }
        return { favIds, addedAtMap };
      };

      const { favIds: storedFavIds, addedAtMap } = readFavOrderAndMeta();
      let nextFavIds = [...storedFavIds];

      let updated: WordEntry[];
      if (existingIndex !== -1) {
        const existing = prev[existingIndex];
        const nextIsFavorite = !existing.isFavorite;
        const now = Date.now();
        const updatedEntry: WordEntry = {
          ...existing,
          isFavorite: nextIsFavorite,
          addedAt: nextIsFavorite ? now : undefined,
        };
        updated = prev.map((w, idx) => (idx === existingIndex ? updatedEntry : w));

        if (nextIsFavorite) {
          addedAtMap[existing.id] = now;
          nextFavIds = [...nextFavIds.filter((fid) => fid !== existing.id), existing.id];
        } else {
          delete addedAtMap[existing.id];
          nextFavIds = nextFavIds.filter((fid) => fid !== existing.id);
        }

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
          const now = Date.now();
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
            addedAt: now,
            status: resolvedWord.status || 'calisiliyor',
          };

          updated = deduplicateWordEntries([entryToAdd, ...prev]);
          persistExternalCustomWords(entryToAdd, true);
          addedAtMap[entryToAdd.id] = now;
          nextFavIds = [...nextFavIds.filter((fid) => fid !== entryToAdd.id), entryToAdd.id];
        } else {
          updated = prev;
        }
      }

      // Keep persisted IDs strictly synchronized with active favorites while preserving insertion order
      const activeFavIdSet = new Set(updated.filter((w) => w.isFavorite).map((w) => w.id));
      const syncedFavIds = nextFavIds.filter((fid) => activeFavIdSet.has(fid));
      activeFavIdSet.forEach((fid) => {
        if (!syncedFavIds.includes(fid)) {
          syncedFavIds.push(fid);
        }
      });
      try {
        localStorage.setItem(STORAGE_KEY_FAVS, JSON.stringify(syncedFavIds));
        localStorage.setItem(STORAGE_KEY_FAVS_ADDED_AT, JSON.stringify(addedAtMap));
      } catch {
        // ignore storage quota errors
      }
      return updated;
    });
  };

  // Batch-add multiple words to Defterim (favorites) without toggling off existing favorites
  const handleAddWordsToFavorites = (wordIds: string[], fallbackEntries?: WordEntry[]) => {
    if (!wordIds || wordIds.length === 0) return;
    const idSet = new Set(wordIds);
    setWords((prev) => {
      let storedFavIds: string[] = [];
      let addedAtMap: Record<string, number> = {};
      try {
        const rawFavs = localStorage.getItem(STORAGE_KEY_FAVS);
        if (rawFavs) {
          const parsed = JSON.parse(rawFavs);
          if (Array.isArray(parsed)) {
            storedFavIds = parsed.filter((x): x is string => typeof x === 'string');
          }
        }
      } catch {
        storedFavIds = [];
      }
      try {
        const rawMeta = localStorage.getItem(STORAGE_KEY_FAVS_ADDED_AT);
        if (rawMeta) {
          const parsed = JSON.parse(rawMeta);
          if (parsed && typeof parsed === 'object') {
            addedAtMap = { ...(parsed as Record<string, number>) };
          }
        }
      } catch {
        addedAtMap = {};
      }

      const baseNow = Date.now();
      let offset = 0;
      const newlyAddedIds: string[] = [];

      const existingIds = new Set(prev.map((w) => w.id));
      const newFallbacks = (fallbackEntries || [])
        .filter((entry) => idSet.has(entry.id) && !existingIds.has(entry.id))
        .map((entry) => {
          const ts = baseNow + (++offset);
          addedAtMap[entry.id] = ts;
          newlyAddedIds.push(entry.id);
          return { ...entry, isFavorite: true, addedAt: ts };
        });

      let updated = prev.map((w) => {
        if (!idSet.has(w.id)) return w;
        if (w.isFavorite) return w;
        const ts = baseNow + (++offset);
        addedAtMap[w.id] = ts;
        newlyAddedIds.push(w.id);
        return { ...w, isFavorite: true, addedAt: ts };
      });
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

      const activeFavIdSet = new Set(updated.filter((w) => w.isFavorite).map((w) => w.id));
      const nextFavIds = [
        ...storedFavIds.filter((fid) => activeFavIdSet.has(fid) && !newlyAddedIds.includes(fid)),
        ...newlyAddedIds.filter((fid) => activeFavIdSet.has(fid)),
      ];
      activeFavIdSet.forEach((fid) => {
        if (!nextFavIds.includes(fid)) {
          nextFavIds.push(fid);
        }
      });
      try {
        localStorage.setItem(STORAGE_KEY_FAVS, JSON.stringify(nextFavIds));
        localStorage.setItem(STORAGE_KEY_FAVS_ADDED_AT, JSON.stringify(addedAtMap));
      } catch {
        // ignore storage quota errors
      }
      return updated;
    });
  };

  // Add discovered word to Defterim without duplicates, show 1s toast, and close modal
  const handleDiscoverAddToNotebook = (entry: WordEntry) => {
    handleAddWordsToFavorites([entry.id], [entry]);
    setIsDiscoverOpen(false);
    showFavoriteToast('Defterime eklendi');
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
    const now = Date.now();
    const enrichedWord: WordEntry = newWord.isFavorite
      ? { ...newWord, addedAt: newWord.addedAt ?? now }
      : newWord;
    setWords((prev) => deduplicateWordEntries([enrichedWord, ...prev]));
    try {
      const savedCustom = localStorage.getItem(STORAGE_KEY_CUSTOM_WORDS);
      const customList: WordEntry[] = savedCustom ? JSON.parse(savedCustom) : [];
      const updatedCustom = deduplicateWordEntries([enrichedWord, ...customList]);
      localStorage.setItem(STORAGE_KEY_CUSTOM_WORDS, JSON.stringify(updatedCustom));

      if (enrichedWord.isFavorite) {
        const rawFavs = localStorage.getItem(STORAGE_KEY_FAVS);
        const favIds: string[] = rawFavs ? JSON.parse(rawFavs) : [];
        const nextFavIds = [
          ...(Array.isArray(favIds) ? favIds.filter((fid) => fid !== enrichedWord.id) : []),
          enrichedWord.id,
        ];
        localStorage.setItem(STORAGE_KEY_FAVS, JSON.stringify(nextFavIds));

        const rawMeta = localStorage.getItem(STORAGE_KEY_FAVS_ADDED_AT);
        const addedAtMap: Record<string, number> = rawMeta ? JSON.parse(rawMeta) : {};
        addedAtMap[enrichedWord.id] = enrichedWord.addedAt ?? now;
        localStorage.setItem(STORAGE_KEY_FAVS_ADDED_AT, JSON.stringify(addedAtMap));
      }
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
        overscrollBehaviorX: 'none',
      }}
      className="min-h-screen overflow-x-clip overscroll-x-none bg-[#E2F0D9] dark:bg-[#0F172A] text-[#0E2F0E] dark:text-[#F8FAFC] flex flex-col font-['Plus_Jakarta_Sans',sans-serif] transition-colors"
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

      {/* Top Header (always fixed; never translates horizontally) */}
      <Header
        onOpenAddWord={() => setIsAddWordOpen(true)}
        onOpenAbout={() => setIsAboutOpen(true)}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        isHome={activeTab === 'dictionary'}
        onNavigateHome={() => {
          pendingEntryOffsetRef.current = 0;
          setActiveTab('dictionary');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <OfflineIndicator />

      {/* Main Content Area (touch-action: pan-y; only inner content track moves on horizontal swipe) */}
      <main
        ref={mainContainerRef}
        style={{ touchAction: 'pan-y', overscrollBehaviorX: 'none' }}
        className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 pt-6 touch-pan-y overscroll-x-none"
      >
        <div ref={contentTrackRef}>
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
              pendingEntryOffsetRef.current = 0;
              setActiveTab('flashcards');
            }}
            onAddWordsToFavorites={handleAddWordsToFavorites}
            onToggleFavorite={handleToggleFavorite}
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
              pendingEntryOffsetRef.current = 0;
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

      {/* Centralized Word Error Report Modal */}
      <ReportWordModal />

      {/* 1-second bottom-center Defterim toggle Toast Notification */}
      {favoriteToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            bottom: '88px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 999998,
          }}
          className="px-4 pointer-events-none"
        >
          <div
            className={`px-4 py-2 rounded-xl shadow-lg border text-xs sm:text-sm font-semibold whitespace-nowrap animate-in fade-in slide-in-from-bottom-2 duration-150 ${
              darkMode
                ? 'bg-[#f8fafc] text-[#0f172a] border-[#cbd5e1]'
                : 'bg-[#0f172a] text-[#ffffff] border-[#1e293b]'
            }`}
          >
            {favoriteToast}
          </div>
        </div>
      )}

      {/* Brief "Defterim'e eklendi" Toast Notification */}
      {discoverToast && !favoriteToast && (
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

      {/* Material 3 Bottom Navigation Bar (always fixed; never translates horizontally) */}
      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => {
          pendingEntryOffsetRef.current = 0;
          setActiveTab(tab);
        }}
        favoritesCount={favoritesCount}
      />
    </div>
  );
}
