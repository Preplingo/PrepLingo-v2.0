import React, { useState, useEffect, useMemo } from 'react';
import {
  MessageSquareQuote,
  Sparkles,
  ArrowLeftRight,
  Volume2,
  Plus,
  Check,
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

interface DailyDiscoveryCardsProps {
  words: WordEntry[];
  onAddWordToFavorites: (entry: WordEntry) => void;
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
    confused: boolean;
  }>({
    expression: false,
    phrasal: false,
    confused: false,
  });

  const [speakingKey, setSpeakingKey] = useState<string | null>(null);

  const toggleCard = (key: 'expression' | 'phrasal' | 'confused') => {
    setExpandedCards((prev) => ({ ...prev, [key]: !prev[key] }));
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

  // Fast lookup against live words & Defterim (favorites)
  const { wordsByLower, favoriteLowerSet } = useMemo(() => {
    const byLower = new Map<string, WordEntry>();
    const favLower = new Set<string>();

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const key = (w.word || '').trim().toLowerCase();
      if (!key) continue;

      if (w.isFavorite) {
        favLower.add(key);
      }

      const existing = byLower.get(key);
      // Prefer richer non-offline entries when resolving existing dictionary words
      if (!existing || (existing.isOfflineDict && !w.isOfflineDict)) {
        byLower.set(key, w);
      }
    }

    return { wordsByLower: byLower, favoriteLowerSet: favLower };
  }, [words]);

  const isPhrasalSaved = favoriteLowerSet.has(todayPhrasal.word.trim().toLowerCase());
  const isConfused1Saved = favoriteLowerSet.has(todayConfused.w1.trim().toLowerCase());
  const isConfused2Saved = favoriteLowerSet.has(todayConfused.w2.trim().toLowerCase());

  const handleSavePhrasalToNotebook = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isPhrasalSaved) return;

    const lower = todayPhrasal.word.trim().toLowerCase();
    const existing = wordsByLower.get(lower);
    if (existing) {
      onAddWordToFavorites({ ...existing, isFavorite: true });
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
      isFavorite: true,
      status: 'calisiliyor',
    };
    onAddWordToFavorites(entry);
  };

  const handleSaveConfusedWord = (
    e: React.MouseEvent,
    wordText: string,
    trText: string,
    exampleEnText: string,
    exampleTrText: string,
    isAlreadySaved: boolean
  ) => {
    e.stopPropagation();
    if (isAlreadySaved) return;

    const lower = wordText.trim().toLowerCase();
    const existing = wordsByLower.get(lower);
    if (existing) {
      onAddWordToFavorites({ ...existing, isFavorite: true });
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
      isFavorite: true,
      status: 'calisiliyor',
    };
    onAddWordToFavorites(entry);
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

          {isPhrasalSaved ? (
            <span
              className={`inline-flex items-center justify-center gap-1 min-h-[30px] px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap shrink-0 select-none ${
                isDarkMode
                  ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                  : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
              }`}
            >
              <Check width={12} height={12} fill="none" stroke="currentColor" className="w-3 h-3 shrink-0" />
              <span>Defterde</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleSavePhrasalToNotebook}
              className={`inline-flex items-center justify-center min-h-[30px] px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                isDarkMode
                  ? 'bg-[#047857] hover:bg-[#059669] text-[#ffffff] border-[#34d399]'
                  : 'bg-[#ffffff] hover:bg-[#dcfce7] text-[#15803d] border-[#16a34a]'
              }`}
            >
              + Deftere Ekle
            </button>
          )}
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

      {/* CARD 3: SIK KARIŞTIRILAN KELİMELER (Two neat rows with independent "+" / "✓" Defterim buttons) */}
      <article
        role="button"
        tabIndex={0}
        aria-expanded={expandedCards.confused}
        onClick={() => toggleCard('confused')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleCard('confused');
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
                  ? 'bg-[#451a03] text-[#fcd34d] border border-[#92400e]'
                  : 'bg-[#fffbeb] text-[#b45309] border border-[#fde68a]'
              }`}
            >
              <ArrowLeftRight width={15} height={15} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
            </div>
            <span
              className={`text-[11px] sm:text-xs font-extrabold uppercase tracking-wider truncate ${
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

        {/* Two Clean Rows with Independent Defterim Buttons */}
        <div
          className={`divide-y rounded-2xl border overflow-hidden ${
            isDarkMode
              ? 'bg-[#0f172a] border-[#334155] divide-[#334155]'
              : 'bg-[#f8fafc] border-[#cbd5e1] divide-[#cbd5e1]'
          }`}
        >
          {/* Row 1 */}
          <div className="flex items-center justify-between gap-2.5 px-3 py-2">
            <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
              <span
                className={`text-sm sm:text-base font-extrabold font-['Outfit'] ${
                  isDarkMode ? 'text-[#ffffff]' : 'text-[#0e2f0e]'
                }`}
              >
                {todayConfused.w1}
              </span>
              <button
                type="button"
                onClick={(e) => handleSpeak(e, todayConfused.w1, 'daily-conf-1')}
                aria-label={`İngilizce telaffuz: ${todayConfused.w1}`}
                title="Telaffuzu dinle"
                className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                  'daily-conf-1'
                )}`}
              >
                <Volume2 width={12} height={12} fill="none" stroke="currentColor" className="w-3 h-3" />
              </button>
              <span
                className={`text-xs sm:text-sm font-medium truncate ${
                  isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
                }`}
              >
                — {todayConfused.tr1}
              </span>
            </div>

            {isConfused1Saved ? (
              <span
                aria-label={`${todayConfused.w1} Defterde`}
                title="Defterde"
                className={`inline-flex items-center justify-center min-w-[34px] min-h-[34px] rounded-xl border text-xs font-bold shrink-0 select-none ${
                  isDarkMode
                    ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                    : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                }`}
              >
                <Check width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4" />
              </span>
            ) : (
              <button
                type="button"
                onClick={(e) =>
                  handleSaveConfusedWord(
                    e,
                    todayConfused.w1,
                    todayConfused.tr1,
                    todayConfused.ex1En,
                    todayConfused.ex1Tr,
                    isConfused1Saved
                  )
                }
                aria-label={`${todayConfused.w1} kelimesini Deftere Ekle`}
                title="Deftere Ekle"
                className={`inline-flex items-center justify-center min-w-[34px] min-h-[34px] rounded-xl border text-xs font-bold shrink-0 transition-all active:scale-95 cursor-pointer ${
                  isDarkMode
                    ? 'bg-[#047857] hover:bg-[#059669] text-[#ffffff] border-[#34d399]'
                    : 'bg-[#ffffff] hover:bg-[#dcfce7] text-[#15803d] border-[#16a34a]'
                }`}
              >
                <Plus width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Row 2 */}
          <div className="flex items-center justify-between gap-2.5 px-3 py-2">
            <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
              <span
                className={`text-sm sm:text-base font-extrabold font-['Outfit'] ${
                  isDarkMode ? 'text-[#ffffff]' : 'text-[#0e2f0e]'
                }`}
              >
                {todayConfused.w2}
              </span>
              <button
                type="button"
                onClick={(e) => handleSpeak(e, todayConfused.w2, 'daily-conf-2')}
                aria-label={`İngilizce telaffuz: ${todayConfused.w2}`}
                title="Telaffuzu dinle"
                className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                  'daily-conf-2'
                )}`}
              >
                <Volume2 width={12} height={12} fill="none" stroke="currentColor" className="w-3 h-3" />
              </button>
              <span
                className={`text-xs sm:text-sm font-medium truncate ${
                  isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
                }`}
              >
                — {todayConfused.tr2}
              </span>
            </div>

            {isConfused2Saved ? (
              <span
                aria-label={`${todayConfused.w2} Defterde`}
                title="Defterde"
                className={`inline-flex items-center justify-center min-w-[34px] min-h-[34px] rounded-xl border text-xs font-bold shrink-0 select-none ${
                  isDarkMode
                    ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                    : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                }`}
              >
                <Check width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4" />
              </span>
            ) : (
              <button
                type="button"
                onClick={(e) =>
                  handleSaveConfusedWord(
                    e,
                    todayConfused.w2,
                    todayConfused.tr2,
                    todayConfused.ex2En,
                    todayConfused.ex2Tr,
                    isConfused2Saved
                  )
                }
                aria-label={`${todayConfused.w2} kelimesini Deftere Ekle`}
                title="Deftere Ekle"
                className={`inline-flex items-center justify-center min-w-[34px] min-h-[34px] rounded-xl border text-xs font-bold shrink-0 transition-all active:scale-95 cursor-pointer ${
                  isDarkMode
                    ? 'bg-[#047857] hover:bg-[#059669] text-[#ffffff] border-[#34d399]'
                    : 'bg-[#ffffff] hover:bg-[#dcfce7] text-[#15803d] border-[#16a34a]'
                }`}
              >
                <Plus width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Expandable Comparison Examples Drawer with Turkish Translations */}
        {expandedCards.confused && (
          <div
            className={`rounded-2xl p-3 sm:p-3.5 border space-y-2.5 animate-in fade-in duration-150 ${drawerBoxClass}`}
          >
            {[
              { word: todayConfused.w1, en: todayConfused.ex1En, tr: todayConfused.ex1Tr },
              { word: todayConfused.w2, en: todayConfused.ex2En, tr: todayConfused.ex2Tr },
            ].map((item, idx) => (
              <div
                key={idx}
                className={
                  idx > 0
                    ? `pt-2.5 border-t ${
                        isDarkMode ? 'border-[#334155]' : 'border-[#d7e6cf]'
                      }`
                    : ''
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <p
                    className={`text-xs sm:text-sm font-semibold leading-relaxed ${
                      isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                    }`}
                  >
                    <span
                      className={`font-extrabold mr-1.5 ${
                        isDarkMode ? 'text-[#fcd34d]' : 'text-[#b45309]'
                      }`}
                    >
                      {item.word}:
                    </span>
                    &ldquo;{item.en}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={(e) => handleSpeak(e, item.en, `daily-conf-ex-${idx}`)}
                    aria-label="Karşılaştırma örneğini dinle"
                    title="Örnek cümleyi dinle"
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${audioBtnClass(
                      `daily-conf-ex-${idx}`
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
                  {item.tr}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Bottom-Right Subtle Cue */}
        <div className="flex items-center justify-end">
          <span
            className={`text-[11px] font-semibold tracking-tight ${
              isDarkMode ? 'text-[#94a3b8]' : 'text-[#2d4a2d]'
            }`}
          >
            {expandedCards.confused ? 'Gizle ▴' : 'Örnek cümleler ▾'}
          </span>
        </div>
      </article>
    </section>
  );
};
