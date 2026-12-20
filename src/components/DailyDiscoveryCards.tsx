import React, { useState, useEffect, useMemo } from 'react';
import {
  MessageSquareQuote,
  Sparkles,
  ArrowLeftRight,
  Volume2,
  ChevronDown,
} from 'lucide-react';
import { WordEntry, PartOfSpeech } from '../types';
import {
  GUNUN_IFADELERI,
  GUNUN_PHRASAL_VERBLERI,
  SIK_KARISTIRILANLAR,
  getLocalDateKey,
  getLocalDailyIndex,
} from '../data/dailyDiscoveryData';
import { speakText } from '../utils/textToSpeech';
import { FavoriteHeartButton } from './FavoriteHeartButton';
import { ReportFlagButton } from './ReportWordModal';

interface DailyDiscoveryCardsProps {
  words: WordEntry[];
  onAddWordToFavorites: (entry: WordEntry) => void;
  onToggleFavorite?: (id: string, fallbackEntry?: WordEntry, currentlyFavorite?: boolean) => void;
}

function slugifyDailyId(prefix: string, rawWord: string): string {
  const slug = rawWord
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${prefix}_${slug || 'item'}`;
}

function inferPartOfSpeechFromTr(trText: string, fallback: PartOfSpeech): PartOfSpeech {
  const lower = trText.toLocaleLowerCase('tr-TR');
  if (lower.includes('(fiil)')) return 'verb';
  if (lower.includes('(isim)')) return 'noun';
  if (lower.includes('(sıfat)')) return 'adjective';
  if (lower.includes('(zarf)')) return 'adverb';
  if (lower.endsWith('mak') || lower.endsWith('mek') || /\b(mak|mek)\b/.test(lower)) {
    return 'verb';
  }
  return fallback;
}

export const DailyDiscoveryCards: React.FC<DailyDiscoveryCardsProps> = ({
  words,
  onAddWordToFavorites,
  onToggleFavorite,
}) => {
  // Live dark/light mode tracking directly from document root to prevent any dark-mode white background leak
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

  // Track local YYYY-MM-DD date so content stays fixed all day and rolls over automatically at 00:00
  const [dateKey, setDateKey] = useState<string>(() => getLocalDateKey());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let midnightTimer: number | null = null;

    const scheduleMidnightRefresh = () => {
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        1
      );
      const delay = Math.max(1000, nextMidnight.getTime() - now.getTime());
      midnightTimer = window.setTimeout(() => {
        setDateKey(getLocalDateKey());
        scheduleMidnightRefresh();
      }, delay);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const currentKey = getLocalDateKey();
        setDateKey((prev) => (prev === currentKey ? prev : currentKey));
      }
    };

    scheduleMidnightRefresh();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (midnightTimer !== null) window.clearTimeout(midnightTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const [expandedCards, setExpandedCards] = useState<{
    expression: boolean;
    phrasal: boolean;
  }>({
    expression: false,
    phrasal: false,
  });

  const [openConfusedItems, setOpenConfusedItems] = useState<Record<number, boolean>>({});

  const [speakingKey, setSpeakingKey] = useState<string | null>(null);

  const toggleCard = (key: 'expression' | 'phrasal') => {
    setExpandedCards((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleConfusedRow = (rowIdx: number) => {
    setOpenConfusedItems((prev) => ({
      ...prev,
      [rowIdx]: !prev[rowIdx],
    }));
  };

  // Compute today's 3 deterministic daily entries (fixed until local 00:00)
  const { todayExpression, todayPhrasal, todayConfused } = useMemo(() => {
    const [y, m, d] = dateKey.split('-').map(Number);
    const localDate = new Date(y, (m || 1) - 1, d || 1);
    const expIdx = getLocalDailyIndex(GUNUN_IFADELERI.length, localDate);
    const pvIdx = getLocalDailyIndex(GUNUN_PHRASAL_VERBLERI.length, localDate);
    const confIdx = getLocalDailyIndex(SIK_KARISTIRILANLAR.length, localDate);

    return {
      todayExpression: GUNUN_IFADELERI[expIdx],
      todayPhrasal: GUNUN_PHRASAL_VERBLERI[pvIdx],
      todayConfused: SIK_KARISTIRILANLAR[confIdx],
    };
  }, [dateKey]);

  // Reset independently opened confused-word rows whenever the daily pair changes
  useEffect(() => {
    setOpenConfusedItems({});
  }, [dateKey, todayConfused.w1, todayConfused.w2]);

  // Fast lookup against live words & Defterim (favorites)
  const { wordsByLower, favoriteEntryByLower } = useMemo(() => {
    const byLower = new Map<string, WordEntry>();
    const favByLower = new Map<string, WordEntry>();

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const key = (w.word || '').trim().toLowerCase();
      if (!key) continue;

      if (w.isFavorite && !favByLower.has(key)) {
        favByLower.set(key, w);
      }

      const existing = byLower.get(key);
      // Prefer richer non-offline entries when resolving existing dictionary words
      if (!existing || (existing.isOfflineDict && !w.isOfflineDict)) {
        byLower.set(key, w);
      }
    }

    return { wordsByLower: byLower, favoriteEntryByLower: favByLower };
  }, [words]);

  const isPhrasalSaved = favoriteEntryByLower.has(todayPhrasal.word.trim().toLowerCase());
  const isConfused1Saved = favoriteEntryByLower.has(todayConfused.w1.trim().toLowerCase());
  const isConfused2Saved = favoriteEntryByLower.has(todayConfused.w2.trim().toLowerCase());

  const handleTogglePhrasalFavorite = (e: React.MouseEvent) => {
    e.stopPropagation();
    const lower = todayPhrasal.word.trim().toLowerCase();
    const savedEntry = favoriteEntryByLower.get(lower);

    if (savedEntry) {
      if (onToggleFavorite) {
        onToggleFavorite(savedEntry.id, savedEntry, true);
      }
      return;
    }

    const existing = wordsByLower.get(lower);
    if (existing) {
      if (onToggleFavorite) {
        onToggleFavorite(existing.id, existing, false);
      } else {
        onAddWordToFavorites({ ...existing, isFavorite: true });
      }
      return;
    }

    const entry: WordEntry = {
      id: slugifyDailyId('daily_pv', todayPhrasal.word),
      word: todayPhrasal.word,
      phonetic: '/-/',
      partOfSpeech: 'verb',
      type: 'verb',
      cefrLevel: 'B1',
      level: 'B1',
      trMeaning: todayPhrasal.tr,
      meaning: todayPhrasal.tr,
      enExample: todayPhrasal.exEn,
      exampleEn: todayPhrasal.exEn,
      trExample: todayPhrasal.exTr,
      exampleTr: todayPhrasal.exTr,
      isCustom: true,
      isFavorite: false,
      status: 'calisiliyor',
    };
    if (onToggleFavorite) {
      onToggleFavorite(entry.id, entry, false);
    } else {
      onAddWordToFavorites({ ...entry, isFavorite: true });
    }
  };

  const handleToggleConfusedFavorite = (
    e: React.MouseEvent,
    wordText: string,
    trText: string,
    exampleEnText: string,
    exampleTrText: string
  ) => {
    e.stopPropagation();
    const lower = wordText.trim().toLowerCase();
    const savedEntry = favoriteEntryByLower.get(lower);

    if (savedEntry) {
      if (onToggleFavorite) {
        onToggleFavorite(savedEntry.id, savedEntry, true);
      }
      return;
    }

    const existing = wordsByLower.get(lower);
    if (existing) {
      if (onToggleFavorite) {
        onToggleFavorite(existing.id, existing, false);
      } else {
        onAddWordToFavorites({ ...existing, isFavorite: true });
      }
      return;
    }

    const inferredPos = inferPartOfSpeechFromTr(trText, 'noun');
    const entry: WordEntry = {
      id: slugifyDailyId('daily_conf', wordText),
      word: wordText,
      phonetic: '/-/',
      partOfSpeech: inferredPos,
      type: inferredPos,
      cefrLevel: 'B1',
      level: 'B1',
      trMeaning: trText,
      meaning: trText,
      enExample: exampleEnText,
      exampleEn: exampleEnText,
      trExample: exampleTrText,
      exampleTr: exampleTrText,
      isCustom: true,
      isFavorite: false,
      status: 'calisiliyor',
    };
    if (onToggleFavorite) {
      onToggleFavorite(entry.id, entry, false);
    } else {
      onAddWordToFavorites({ ...entry, isFavorite: true });
    }
  };

  const handleSpeak = (e: React.MouseEvent, text: string, key: string) => {
    e.stopPropagation();
    setSpeakingKey(key);
    speakText(text, 'en-US', 0.95, () => {
      setSpeakingKey(null);
    });
  };

  const cardBaseClass = isDarkMode
    ? 'bg-[#1e293b] border-[#334155] hover:border-[#4f46e5]'
    : 'bg-[#ffffff] border-[#b4c6a6] hover:border-[#388e3c]';

  const drawerBoxClass = isDarkMode
    ? 'bg-[#0f172a] border-[#334155]'
    : 'bg-[#f3f9ef] border-[#b4c6a6]';

  const audioBtnClass = (key: string) =>
    speakingKey === key
      ? isDarkMode
        ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
        : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
      : isDarkMode
      ? 'bg-[#0f172a] text-[#cbd5e1] border-[#334155] hover:text-[#ffffff] hover:border-[#4f46e5]'
      : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1] hover:text-[#15803d] hover:border-[#86efac]';

  return (
    <section
      aria-label="Günlük İngilizce Kartları"
      className="flex-1 flex flex-col gap-3 sm:gap-3.5"
    >
      {/* CARD 1: GÜNÜN İFADESİ (No "+ Deftere Ekle", passive "Günlük Kalıp" badge in top-right) */}
      <article
        role="button"
        tabIndex={0}
        aria-expanded={expandedCards.expression}
        onClick={() => toggleCard('expression')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleCard('expression');
          }
        }}
        className={`flex-1 rounded-3xl p-4 sm:p-5 border-2 transition-colors cursor-pointer select-none flex flex-col justify-between gap-2.5 ${cardBaseClass}`}
      >
        {/* Top Row: Symmetric Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                isDarkMode
                  ? 'bg-[#1e1b4b] text-[#a5b4fc] border border-[#3730a3]'
                  : 'bg-[#eef2ff] text-[#4f46e5] border border-[#c7d2fe]'
              }`}
            >
              <MessageSquareQuote width={15} height={15} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
            </div>
            <span
              className={`text-[11px] sm:text-xs font-extrabold uppercase tracking-wider truncate ${
                isDarkMode ? 'text-[#a5b4fc]' : 'text-[#4338ca]'
              }`}
            >
              Günün İfadesi
            </span>
          </div>

          <span
            className={`inline-flex items-center justify-center min-h-[30px] px-2.5 py-1 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 select-none ${
              isDarkMode
                ? 'bg-[#0f172a] text-[#cbd5e1] border-[#334155]'
                : 'bg-[#f1f5f9] text-[#475569] border-[#cbd5e1]'
            }`}
          >
            Günlük Kalıp
          </span>
        </div>

        {/* Main Body: Expression & Meaning */}
        <div className="space-y-1 py-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h3
              className={`text-lg sm:text-xl font-extrabold font-['Outfit'] tracking-tight leading-snug break-words ${
                isDarkMode ? 'text-[#ffffff]' : 'text-[#0e2f0e]'
              }`}
            >
              {todayExpression.en}
            </h3>
            <button
              type="button"
              onClick={(e) => handleSpeak(e, todayExpression.en, 'daily-exp')}
              aria-label={`İngilizce telaffuz: ${todayExpression.en}`}
              title="Telaffuzu dinle"
              className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                'daily-exp'
              )}`}
            >
              <Volume2 width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
            </button>
            <ReportFlagButton
              payload={{
                word: todayExpression.en,
                meaning: todayExpression.tr,
                source: 'Günün İfadesi',
              }}
              size="sm"
            />
          </div>
          <p
            className={`text-xs sm:text-sm font-semibold leading-snug ${
              isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
            }`}
          >
            {todayExpression.tr}
          </p>
        </div>

        {/* Expandable Example Drawer */}
        {expandedCards.expression && (
          <div
            className={`rounded-2xl p-3 sm:p-3.5 border space-y-1.5 animate-in fade-in duration-150 ${drawerBoxClass}`}
          >
            <div className="flex items-start justify-between gap-2">
              <p
                className={`text-xs sm:text-sm font-semibold leading-relaxed ${
                  isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                }`}
              >
                {todayExpression.exEn}
              </p>
              <button
                type="button"
                onClick={(e) => handleSpeak(e, todayExpression.exEn, 'daily-exp-ex')}
                aria-label="Örnek cümleyi dinle"
                title="Örnek cümleyi dinle"
                className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                  'daily-exp-ex'
                )}`}
              >
                <Volume2 width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
              </button>
            </div>
            <p
              className={`text-xs leading-relaxed ${
                isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
              }`}
            >
              {todayExpression.exTr}
            </p>
          </div>
        )}

        {/* Bottom-Right Subtle Cue */}
        <div className="flex items-center justify-end">
          <span
            className={`text-[11px] font-semibold tracking-tight ${
              isDarkMode ? 'text-[#94a3b8]' : 'text-[#2d4a2d]'
            }`}
          >
            {expandedCards.expression ? 'Gizle ▴' : 'Örnek cümle ▾'}
          </span>
        </div>
      </article>

      {/* CARD 2: GÜNÜN PHRASAL VERB'Ü (Standard "+ Deftere Ekle" / "Defterde" in top-right) */}
      <article
        role="button"
        tabIndex={0}
        aria-expanded={expandedCards.phrasal}
        onClick={() => toggleCard('phrasal')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleCard('phrasal');
          }
        }}
        className={`flex-1 rounded-3xl p-4 sm:p-5 border-2 transition-colors cursor-pointer select-none flex flex-col justify-between gap-2.5 ${cardBaseClass}`}
      >
        {/* Top Row: Symmetric Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                isDarkMode
                  ? 'bg-[#064e3b] text-[#6ee7b7] border border-[#10b981]'
                  : 'bg-[#e2f0d9] text-[#2e7d32] border border-[#81c784]'
              }`}
            >
              <Sparkles width={15} height={15} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
            </div>
            <span
              className={`text-[11px] sm:text-xs font-extrabold uppercase tracking-wider truncate ${
                isDarkMode ? 'text-[#6ee7b7]' : 'text-[#1b5e20]'
              }`}
            >
              Günün Phrasal Verb&apos;ü
            </span>
          </div>

          <FavoriteHeartButton
            isFavorite={isPhrasalSaved}
            onToggle={handleTogglePhrasalFavorite}
          />
        </div>

        {/* Main Body: Phrasal Verb & Meaning */}
        <div className="space-y-1 py-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h3
              className={`text-lg sm:text-xl font-extrabold font-['Outfit'] tracking-tight leading-snug break-words ${
                isDarkMode ? 'text-[#ffffff]' : 'text-[#0e2f0e]'
              }`}
            >
              {todayPhrasal.word}
            </h3>
            <button
              type="button"
              onClick={(e) => handleSpeak(e, todayPhrasal.word, 'daily-pv')}
              aria-label={`İngilizce telaffuz: ${todayPhrasal.word}`}
              title="Telaffuzu dinle"
              className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                'daily-pv'
              )}`}
            >
              <Volume2 width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
            </button>
            <ReportFlagButton
              payload={{
                word: todayPhrasal.word,
                meaning: todayPhrasal.tr,
                partOfSpeech: 'Phrasal Verb',
                source: "Günün Phrasal Verb'ü",
              }}
              size="sm"
            />
          </div>
          <p
            className={`text-xs sm:text-sm font-semibold leading-snug ${
              isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
            }`}
          >
            {todayPhrasal.tr}
          </p>
        </div>

        {/* Expandable Example Drawer */}
        {expandedCards.phrasal && (
          <div
            className={`rounded-2xl p-3 sm:p-3.5 border space-y-1.5 animate-in fade-in duration-150 ${drawerBoxClass}`}
          >
            <div className="flex items-start justify-between gap-2">
              <p
                className={`text-xs sm:text-sm font-semibold leading-relaxed ${
                  isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                }`}
              >
                &ldquo;{todayPhrasal.exEn}&rdquo;
              </p>
              <button
                type="button"
                onClick={(e) => handleSpeak(e, todayPhrasal.exEn, 'daily-pv-ex')}
                aria-label="Örnek cümleyi dinle"
                title="Örnek cümleyi dinle"
                className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                  'daily-pv-ex'
                )}`}
              >
                <Volume2 width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
              </button>
            </div>
            <p
              className={`text-xs leading-relaxed ${
                isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
              }`}
            >
              {todayPhrasal.exTr}
            </p>
          </div>
        )}

        {/* Bottom-Right Subtle Cue */}
        <div className="flex items-center justify-end">
          <span
            className={`text-[11px] font-semibold tracking-tight ${
              isDarkMode ? 'text-[#94a3b8]' : 'text-[#2d4a2d]'
            }`}
          >
            {expandedCards.phrasal ? 'Gizle ▴' : 'Örnek cümle ▾'}
          </span>
        </div>
      </article>

      {/* CARD 3: Sık Karıştırılan Kelimeler (Two independently expandable rows separated by middle divider) */}
      <article
        className={`flex-1 rounded-3xl p-4 sm:p-5 border-2 transition-colors select-none flex flex-col justify-between gap-2.5 ${cardBaseClass}`}
      >
        {/* Top Row: Symmetric Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                isDarkMode
                  ? 'bg-[#451a03] text-[#fcd34d] border border-[#92400e]'
                  : 'bg-[#fffbeb] text-[#b45309] border border-[#fde68a]'
              }`}
            >
              <ArrowLeftRight width={15} height={15} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
            </div>
            <span
              className={`text-[11px] sm:text-xs font-extrabold tracking-wide truncate ${
                isDarkMode ? 'text-[#fcd34d]' : 'text-[#92400e]'
              }`}
            >
              Sık Karıştırılan Kelimeler
            </span>
          </div>

          <span
            className={`inline-flex items-center justify-center min-h-[30px] px-2.5 py-1 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 select-none ${
              isDarkMode
                ? 'bg-[#0f172a] text-[#cbd5e1] border-[#334155]'
                : 'bg-[#f1f5f9] text-[#475569] border-[#cbd5e1]'
            }`}
          >
            Karşılaştırma
          </span>
        </div>

        {/* Two Independent Blocks Separated by Middle Divider */}
        <div
          className={`divide-y rounded-2xl border overflow-hidden ${
            isDarkMode
              ? 'bg-[#0f172a] border-[#334155] divide-[#334155]'
              : 'bg-[#f8fafc] border-[#cbd5e1] divide-[#cbd5e1]'
          }`}
        >
          {[
            {
              idx: 0,
              word: todayConfused.w1,
              tr: todayConfused.tr1,
              exEn: todayConfused.ex1En,
              exTr: todayConfused.ex1Tr,
              isSaved: isConfused1Saved,
              speakWordKey: 'daily-conf-1',
              speakExKey: 'daily-conf-ex-0',
            },
            {
              idx: 1,
              word: todayConfused.w2,
              tr: todayConfused.tr2,
              exEn: todayConfused.ex2En,
              exTr: todayConfused.ex2Tr,
              isSaved: isConfused2Saved,
              speakWordKey: 'daily-conf-2',
              speakExKey: 'daily-conf-ex-1',
            },
          ].map((row) => {
            const isRowOpen = Boolean(openConfusedItems[row.idx]);

            return (
              <div key={row.idx}>
                {/* Clickable Word Row */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isRowOpen}
                  onClick={() => toggleConfusedRow(row.idx)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleConfusedRow(row.idx);
                    }
                  }}
                  className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition-colors ${
                    isDarkMode
                      ? 'hover:bg-[#1e293b]/70'
                      : 'hover:bg-[#f1f5f9]'
                  }`}
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-sm sm:text-base font-extrabold font-['Outfit'] ${
                        isDarkMode ? 'text-[#ffffff]' : 'text-[#0e2f0e]'
                      }`}
                    >
                      {row.word}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSpeak(e, row.word, row.speakWordKey);
                      }}
                      aria-label={`İngilizce telaffuz: ${row.word}`}
                      title="Telaffuzu dinle"
                      className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                        row.speakWordKey
                      )}`}
                    >
                      <Volume2 width={12} height={12} fill="none" stroke="currentColor" className="w-3 h-3" />
                    </button>
                    <span
                      className={`text-xs sm:text-sm font-medium truncate ${
                        isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
                      }`}
                    >
                      — {row.tr}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <ReportFlagButton
                      payload={{
                        word: row.word,
                        meaning: row.tr,
                        source: 'Sık Karıştırılan Kelimeler',
                      }}
                      size="sm"
                    />
                    <FavoriteHeartButton
                      isFavorite={row.isSaved}
                      onToggle={(e) =>
                        handleToggleConfusedFavorite(
                          e,
                          row.word,
                          row.tr,
                          row.exEn,
                          row.exTr
                        )
                      }
                    />
                    <ChevronDown
                      width={16}
                      height={16}
                      fill="none"
                      stroke="currentColor"
                      aria-hidden="true"
                      className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
                        isRowOpen ? 'rotate-180' : ''
                      } ${isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'}`}
                    />
                  </div>
                </div>

                {/* Example Sentence Block Directly Below Its Own Row (Inside Same Side of Divider) */}
                {isRowOpen && (
                  <div
                    className={`px-3 pb-3 pt-2 border-t animate-in fade-in duration-150 ${
                      isDarkMode
                        ? 'bg-[#0f172a] border-[#334155]/70'
                        : 'bg-[#f3f9ef] border-[#d7e6cf]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-xs sm:text-sm font-semibold leading-relaxed ${
                          isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                        }`}
                      >
                        &ldquo;{row.exEn}&rdquo;
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSpeak(e, row.exEn, row.speakExKey);
                        }}
                        aria-label={`${row.word} örnek cümlesini dinle`}
                        title="Örnek cümleyi dinle"
                        className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                          row.speakExKey
                        )}`}
                      >
                        <Volume2 width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p
                      className={`text-xs italic leading-relaxed mt-0.5 ${
                        isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
                      }`}
                    >
                      {row.exTr}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </article>
    </section>
  );
};
