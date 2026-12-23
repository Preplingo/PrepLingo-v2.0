import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  TrendingUp,
  CheckCircle2,
  Clock,
  Heart,
  Trophy,
  Timer,
  Volume2,
  Layers,
  Sparkles,
  ArrowRight,
  ChevronRight,
  Search,
  X
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { WordEntry, WordStatus } from '../types';
import { speakText } from '../utils/textToSpeech';
import { getCefrBadgeClass, getPosBadgeClass, getPosTurkishLabel } from '../utils/themeBadges';
import { toEnglishLower } from '../utils/turkishSearch';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';
import { DictionaryWordDetailModal } from './DictionaryWordDetailModal';

interface ProgressViewProps {
  words: WordEntry[];
  highScore: number;
  classicBestTime: number | null;
  newRecordFlags: { classic: boolean; timeAttack: boolean };
  onClearNewRecordFlags: () => void;
  onUpdateStatus: (id: string, status: WordStatus) => void;
  onToggleFavorite?: (id: string, fallbackEntry?: WordEntry) => void;
  onPracticeWord?: (word: WordEntry) => void;
  onNavigateToTab: (tab: 'flashcards' | 'games') => void;
}

export const ProgressView: React.FC<ProgressViewProps> = ({
  words,
  highScore,
  classicBestTime,
  newRecordFlags,
  onClearNewRecordFlags,
  onUpdateStatus,
  onToggleFavorite,
  onPracticeWord,
  onNavigateToTab,
}) => {
  const [filterStatus, setFilterStatus] = useState<'all' | 'ogrenildi' | 'calisiliyor'>('all');
  const [isLearnedModalOpen, setIsLearnedModalOpen] = useState(false);
  const [learnedSearchQuery, setLearnedSearchQuery] = useState('');
  const [selectedDetailWordId, setSelectedDetailWordId] = useState<string | null>(null);
  const isLearnedModalOpenRef = useRef(false);
  const selectedDetailWordIdRef = useRef<string | null>(null);

  useEffect(() => {
    isLearnedModalOpenRef.current = isLearnedModalOpen;
    if (isLearnedModalOpen) {
      notifyOverlayOpened();
    }
  }, [isLearnedModalOpen]);

  useEffect(() => {
    selectedDetailWordIdRef.current = selectedDetailWordId;
    if (selectedDetailWordId !== null) {
      notifyOverlayOpened();
    }
  }, [selectedDetailWordId]);

  useEffect(() => {
    return registerBackHandler(() => {
      if (selectedDetailWordIdRef.current !== null) {
        setSelectedDetailWordId(null);
        return true;
      }
      if (isLearnedModalOpenRef.current) {
        setIsLearnedModalOpen(false);
        return true;
      }
      return false;
    });
  }, []);

  useEffect(() => {
    if (!isLearnedModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedDetailWordIdRef.current === null) {
        e.preventDefault();
        setIsLearnedModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLearnedModalOpen]);

  // Capture any newly broken record flags on mount so the celebration stays visible throughout the visit
  const [celebratingRecords] = useState(() => ({
    classic: Boolean(newRecordFlags.classic),
    timeAttack: Boolean(newRecordFlags.timeAttack),
  }));

  useEffect(() => {
    const hasNewRecord = celebratingRecords.classic || celebratingRecords.timeAttack;
    if (hasNewRecord) {
      confetti({
        particleCount: 75,
        spread: 68,
        origin: { y: 0.42 },
      });
    }
    return () => {
      if (hasNewRecord) {
        onClearNewRecordFlags();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalWords = words.length;
  const masteredWords = useMemo(
    () =>
      words
        .filter((w) => w.status === 'ogrenildi')
        .sort((a, b) =>
          (a.word || '').trim().localeCompare((b.word || '').trim(), 'en', { sensitivity: 'base' })
        ),
    [words]
  );
  const learningWords = words.filter((w) => w.status === 'calisiliyor');
  const starredWords = words.filter((w) => w.isFavorite);

  const filteredMasteredWords = useMemo(() => {
    const rawQuery = learnedSearchQuery.trim();
    if (!rawQuery) return masteredWords;
    const enQuery = toEnglishLower(rawQuery);
    const trQuery = rawQuery.toLocaleLowerCase('tr-TR');
    return masteredWords.filter((w) => {
      const enText = toEnglishLower(w.word || '');
      const trText = (w.trMeaning || w.meaning || '').toLocaleLowerCase('tr-TR');
      return enText.includes(enQuery) || trText.includes(trQuery);
    });
  }, [masteredWords, learnedSearchQuery]);

  const selectedDetailWord = useMemo(() => {
    if (!selectedDetailWordId) return null;
    return words.find((w) => w.id === selectedDetailWordId) || null;
  }, [words, selectedDetailWordId]);

  const progressRatio = totalWords > 0 ? Math.min(1, Math.max(0, masteredWords.length / totalWords)) : 0;
  const masteredRate = totalWords > 0 ? Math.round(progressRatio * 100) : 0;

  // True SVG circular progress ring geometry (r = 26 -> circumference ≈ 163.36)
  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  // At 0 mastered words: render ONLY a millimetric ~1.2% starting marker at 12 o'clock, leaving the rest empty
  const isZeroProgress = masteredWords.length === 0;
  const ringDashLength = isZeroProgress
    ? ringCircumference * 0.012
    : Math.max(ringCircumference * 0.015, ringCircumference * progressRatio);

  // CEFR breakdowns
  const aLevelWords = words.filter((w) => w.cefrLevel === 'A1' || w.cefrLevel === 'A2');
  const aLevelMastered = aLevelWords.filter((w) => w.status === 'ogrenildi');
  const aLevelRate = aLevelWords.length > 0 ? Math.round((aLevelMastered.length / aLevelWords.length) * 100) : 0;

  const bLevelWords = words.filter((w) => w.cefrLevel === 'B1' || w.cefrLevel === 'B2');
  const bLevelMastered = bLevelWords.filter((w) => w.status === 'ogrenildi');
  const bLevelRate = bLevelWords.length > 0 ? Math.round((bLevelMastered.length / bLevelWords.length) * 100) : 0;

  // Filtered list for detailed view (strictly A-Z by English word)
  const displayedWords = words
    .filter((w) => {
      if (filterStatus === 'ogrenildi') return w.status === 'ogrenildi';
      if (filterStatus === 'calisiliyor') return w.status === 'calisiliyor';
      return true;
    })
    .sort((a, b) => a.word.trim().localeCompare(b.word.trim(), 'en', { sensitivity: 'base' }));

  const handleSpeakEnglish = (word: string) => {
    speakText(word, 'en-US', 1.0);
  };

  const handleOpenLearnedModal = () => {
    setLearnedSearchQuery('');
    setIsLearnedModalOpen(true);
  };

  return (
    <div className="space-y-6 pb-24 max-w-3xl mx-auto">
      {/* Overview Banner */}
      <div className="bg-[#1e1b4b] bg-gradient-to-br from-[#312e81] via-[#1e1b4b] to-[#020617] rounded-3xl p-6 sm:p-8 text-[#ffffff] shadow-lg space-y-6 border border-[#3730a3]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="text-xs uppercase font-bold tracking-widest text-[#a5b4fc] flex items-center gap-1.5">
              <TrendingUp width={16} height={16} fill="none" stroke="#a5b4fc" className="w-4 h-4" />
              <span>Hazırlık Kelime Hakimiyeti</span>
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold font-['Outfit'] tracking-tight text-[#ffffff]">
              Gelişim Tablonuz
            </h2>
            <p className="text-xs sm:text-sm text-[#c7d2fe]">
              Muafiyet ve hazırlık sınavlarına yönelik kelime öğrenme durumunuz
            </p>
          </div>

          {/* Mastered Percentage Ring Card (Accurate SVG Progress Ring) */}
          <div className="flex items-center gap-3.5 bg-[#312e81] px-4 py-3 rounded-2xl border border-[#4338ca] self-start sm:self-auto">
            <div className="text-right">
              <span className="text-[11px] text-[#c7d2fe] block uppercase font-medium">Genel Başarı</span>
              <span className="text-2xl font-extrabold font-mono text-[#ffffff]">%{masteredRate}</span>
            </div>
            <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
              <svg
                viewBox="0 0 64 64"
                width={64}
                height={64}
                className="w-full h-full"
                aria-label={`Öğrenilen kelime oranı yüzde ${masteredRate}`}
              >
                {/* Neutral empty ring track */}
                <circle
                  cx="32"
                  cy="32"
                  r={ringRadius}
                  fill="none"
                  stroke="#475569"
                  strokeOpacity="0.6"
                  strokeWidth="4.5"
                />
                {/* Proportional emerald progress arc (or millimetric 12 o'clock starting tick at 0%) */}
                <circle
                  cx="32"
                  cy="32"
                  r={ringRadius}
                  fill="none"
                  stroke="#34d399"
                  strokeWidth="4.5"
                  strokeLinecap={isZeroProgress || progressRatio < 0.03 ? 'butt' : 'round'}
                  strokeDasharray={`${ringDashLength.toFixed(2)} ${ringCircumference.toFixed(2)}`}
                  transform={isZeroProgress ? 'rotate(-92.2 32 32)' : 'rotate(-90 32 32)'}
                  className="transition-all duration-500"
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center font-mono text-[10px] font-bold text-[#ffffff] leading-none px-1 text-center">
                {masteredWords.length}/{totalWords}
              </span>
            </div>
          </div>
        </div>

        {/* 3 Word KPI Cards */}
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3 pt-1">
          {/* Öğrenildi (Clickable -> Opens Mastered Words List) */}
          <button
            type="button"
            onClick={handleOpenLearnedModal}
            aria-haspopup="dialog"
            aria-expanded={isLearnedModalOpen}
            title="Öğrenilen kelimelerin listesini aç"
            className="bg-[#0f172a] hover:bg-[#162038] rounded-2xl p-3.5 border border-[#312e81] hover:border-[#34d399]/70 space-y-1 text-left w-full transition-all cursor-pointer active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-[#34d399]/60"
          >
            <span className="text-[#34d399] text-xs font-medium flex items-center justify-between gap-1">
              <span className="flex items-center gap-1 min-w-0">
                <CheckCircle2 width={14} height={14} fill="none" stroke="#34d399" className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Öğrenildi</span>
              </span>
              <ChevronRight width={14} height={14} fill="none" stroke="#34d399" className="w-3.5 h-3.5 shrink-0 opacity-80" />
            </span>
            <span className="text-2xl font-bold font-mono text-[#ffffff] block">
              {masteredWords.length}
            </span>
            <span className="text-[10px] text-[#c7d2fe] block">kelime tamamlandı</span>
          </button>

          {/* Çalışılıyor */}
          <div className="bg-[#0f172a] rounded-2xl p-3.5 border border-[#312e81] space-y-1">
            <span className="text-[#fbbf24] text-xs font-medium flex items-center gap-1">
              <Clock width={14} height={14} fill="none" stroke="#fbbf24" className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Çalışılıyor</span>
            </span>
            <span className="text-2xl font-bold font-mono text-[#ffffff] block">
              {learningWords.length}
            </span>
            <span className="text-[10px] text-[#c7d2fe] block">tekrar edilecek</span>
          </div>

          {/* Defterim */}
          <div className="bg-[#0f172a] rounded-2xl p-3.5 border border-[#312e81] space-y-1">
            <span className="text-[#fda4af] text-xs font-medium flex items-center gap-1">
              <Heart width={14} height={14} fill="#f43f5e" stroke="#fda4af" className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Defterim</span>
            </span>
            <span className="text-2xl font-bold font-mono text-[#ffffff] block">
              {starredWords.length}
            </span>
            <span className="text-[10px] text-[#c7d2fe] block">kayıtlı kelime</span>
          </div>
        </div>
      </div>

      {/* Side-by-Side Game Records Section (60s Time Attack + Classic Best Time) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm sm:text-base font-bold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
            <Trophy width={16} height={16} fill="none" stroke="#f59e0b" className="w-4 h-4" />
            <span>Oyun Rekorların</span>
          </h3>
          {(celebratingRecords.classic || celebratingRecords.timeAttack) && (
            <span
              style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
              className="px-2.5 py-1 rounded-full text-[11px] font-extrabold shadow-sm flex items-center gap-1 animate-pulse"
            >
              <Sparkles width={12} height={12} fill="none" stroke="#ffffff" className="w-3 h-3" />
              <span>Rekor Kırdın!</span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          {/* 60s Time Attack Record Card */}
          <div
            className={`relative rounded-3xl p-4 sm:p-5 bg-[#ffffff] dark:bg-[#1e293b] border transition-all shadow-sm space-y-3 ${
              celebratingRecords.timeAttack
                ? 'border-2 border-[#f59e0b] dark:border-[#fbbf24] ring-4 ring-[#fde68a] dark:ring-[#78350f] shadow-lg'
                : 'border-[#e2e8f0] dark:border-[#334155]'
            }`}
          >
            {celebratingRecords.timeAttack && (
              <span
                style={{ backgroundColor: '#f59e0b', color: '#ffffff' }}
                className="absolute -top-3 right-3 px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-extrabold tracking-wide shadow-md flex items-center gap-1 animate-bounce"
              >
                <Sparkles width={12} height={12} fill="none" stroke="#ffffff" className="w-3 h-3" />
                <span>Yeni Rekor!</span>
              </span>
            )}

            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-2xl bg-[#fffbeb] dark:bg-[#451a03] border border-[#fde68a] dark:border-[#92400e] shrink-0">
                <Trophy width={20} height={20} fill="none" stroke="#d97706" className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] block truncate">
                  60s Yarış
                </span>
                <span className="text-[11px] text-[#475569] dark:text-[#94a3b8] block truncate">
                  En Yüksek Skor
                </span>
              </div>
            </div>

            <div className="pt-1">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono text-[#d97706] dark:text-[#fbbf24] block">
                {highScore > 0 ? highScore : '—'}
              </span>
              <span className="text-[11px] text-[#475569] dark:text-[#94a3b8] block mt-0.5">
                {highScore > 0 ? 'kişisel en yüksek puan' : 'Henüz skor kaydedilmedi'}
              </span>
            </div>
          </div>

          {/* Classic Matching Best Time Record Card */}
          <div
            className={`relative rounded-3xl p-4 sm:p-5 bg-[#ffffff] dark:bg-[#1e293b] border transition-all shadow-sm space-y-3 ${
              celebratingRecords.classic
                ? 'border-2 border-[#10b981] dark:border-[#34d399] ring-4 ring-[#a7f3d0] dark:ring-[#065f46] shadow-lg'
                : 'border-[#e2e8f0] dark:border-[#334155]'
            }`}
          >
            {celebratingRecords.classic && (
              <span
                style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
                className="absolute -top-3 right-3 px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-extrabold tracking-wide shadow-md flex items-center gap-1 animate-bounce"
              >
                <Sparkles width={12} height={12} fill="none" stroke="#ffffff" className="w-3 h-3" />
                <span>Yeni Rekor!</span>
              </span>
            )}

            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-2xl bg-[#ecfdf5] dark:bg-[#022c22] border border-[#a7f3d0] dark:border-[#065f46] shrink-0">
                <Timer width={20} height={20} fill="none" stroke="#16a34a" className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] block truncate">
                  Klasik Eşleştirme
                </span>
                <span className="text-[11px] text-[#475569] dark:text-[#94a3b8] block truncate">
                  En İyi Süre
                </span>
              </div>
            </div>

            <div className="pt-1">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono text-[#16a34a] dark:text-[#34d399] block">
                {classicBestTime !== null ? `${classicBestTime} sn` : '—'}
              </span>
              <span className="text-[11px] text-[#475569] dark:text-[#94a3b8] block mt-0.5">
                {classicBestTime !== null ? 'en hızlı 6\'lı tamamlama' : 'Henüz süre kaydedilmedi'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* CEFR Level Breakdown Card */}
      <div className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-5 sm:p-6 border border-[#e2e8f0] dark:border-[#334155] shadow-sm space-y-4">
        <h3 className="text-base font-bold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
          <Sparkles width={16} height={16} fill="none" stroke="#16a34a" className="w-4 h-4" />
          <span>CEFR Seviyelerine Göre İlerleme</span>
        </h3>

        <div className="space-y-4">
          {/* A1 - A2 Progress */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                A1 - A2 Seviyesi (Temel Hazırlık)
              </span>
              <span className="font-mono text-[#475569] dark:text-[#94a3b8]">
                {aLevelMastered.length} / {aLevelWords.length} kelime (%{aLevelRate})
              </span>
            </div>
            <div className="w-full bg-[#f1f5f9] dark:bg-[#0f172a] rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-[#10b981] h-full rounded-full transition-all duration-500"
                style={{ width: `${aLevelRate}%` }}
              />
            </div>
          </div>

          {/* B1 - B2 Progress */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                B1 - B2 Seviyesi (Akademik Yeterlilik / Proficiency)
              </span>
              <span className="font-mono text-[#475569] dark:text-[#94a3b8]">
                {bLevelMastered.length} / {bLevelWords.length} kelime (%{bLevelRate})
              </span>
            </div>
            <div className="w-full bg-[#f1f5f9] dark:bg-[#0f172a] rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-[#16a34a] h-full rounded-full transition-all duration-500"
                style={{ width: `${bLevelRate}%` }}
              />
            </div>
          </div>
        </div>

        {/* Quick Study Action Shortcuts */}
        <div className="pt-3 border-t border-[#f1f5f9] dark:border-[#334155] flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigateToTab('flashcards')}
            className="px-4 py-2 rounded-xl bg-[#f8fafc] hover:bg-[#ecfdf5] dark:bg-[#0f172a] dark:hover:bg-[#334155] border border-[#e2e8f0] dark:border-[#334155] text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Layers width={16} height={16} fill="none" stroke="#16a34a" className="w-4 h-4" />
            <span>Kartlarla Tekrar Et</span>
            <ArrowRight width={14} height={14} fill="none" stroke="#475569" className="w-3.5 h-3.5 ml-1" />
          </button>
          <button
            type="button"
            onClick={() => onNavigateToTab('games')}
            className="px-4 py-2 rounded-xl bg-[#f8fafc] hover:bg-[#ecfdf5] dark:bg-[#0f172a] dark:hover:bg-[#334155] border border-[#e2e8f0] dark:border-[#334155] text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trophy width={16} height={16} fill="none" stroke="#f59e0b" className="w-4 h-4" />
            <span>Eşleştirme Oyunu Oyna</span>
            <ArrowRight width={14} height={14} fill="none" stroke="#475569" className="w-3.5 h-3.5 ml-1" />
          </button>
        </div>
      </div>

      {/* Word List by Status */}
      <div className="bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-5 sm:p-6 border border-[#e2e8f0] dark:border-[#334155] shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-base font-bold text-[#0f172a] dark:text-[#f8fafc]">
            Kelimeler ve Durumları
          </h3>

          {/* Filter segment */}
          <div className="flex items-center gap-1 p-1 bg-[#f1f5f9] dark:bg-[#0f172a] rounded-xl text-xs">
            <button
              type="button"
              onClick={() => setFilterStatus('all')}
              style={filterStatus === 'all' ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                filterStatus === 'all'
                  ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] shadow-xs font-bold'
                  : 'text-[#475569] dark:text-[#94a3b8]'
              }`}
            >
              Tümü ({words.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterStatus('ogrenildi')}
              style={filterStatus === 'ogrenildi' ? { backgroundColor: '#16a34a', color: '#ffffff' } : undefined}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                filterStatus === 'ogrenildi'
                  ? 'legacy-btn-green bg-[#16a34a] text-[#ffffff] shadow-xs font-bold'
                  : 'text-[#15803d] dark:text-[#34d399]'
              }`}
            >
              Öğrenildi ({masteredWords.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterStatus('calisiliyor')}
              style={filterStatus === 'calisiliyor' ? { backgroundColor: '#d97706', color: '#ffffff' } : undefined}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                filterStatus === 'calisiliyor'
                  ? 'bg-[#d97706] text-[#ffffff] shadow-xs font-bold'
                  : 'text-[#b45309] dark:text-[#fbbf24]'
              }`}
            >
              Çalışılıyor ({learningWords.length})
            </button>
          </div>
        </div>

        {/* Word rows */}
        <div className="max-h-96 overflow-y-auto overflow-x-hidden pr-1">
          {displayedWords.length === 0 ? (
            <div className="py-8 text-center text-[#475569] dark:text-[#94a3b8] text-xs">
              {filterStatus === 'ogrenildi'
                ? 'Henüz öğrenildi olarak işaretlenmiş kelime bulunmuyor.'
                : filterStatus === 'calisiliyor'
                ? 'Çalışılmakta olan kelime bulunmuyor.'
                : 'Gösterilecek kelime bulunamadı.'}
            </div>
          ) : (
            displayedWords.map((word) => {
              const canOpenDetail = Boolean(onToggleFavorite);
              const meaningText = (word.trMeaning || word.meaning || '').trim() || '—';

              return (
                <div
                  key={word.id}
                  onClick={() => {
                    if (canOpenDetail) {
                      setSelectedDetailWordId(word.id);
                    }
                  }}
                  className={`py-3 px-2 border-b border-[#e2e8f0] dark:border-[#334155] last:border-b-0 flex items-start justify-between gap-2.5 transition-colors ${
                    canOpenDetail
                      ? 'hover:bg-[#f8fafc] dark:hover:bg-[#0f172a] cursor-pointer rounded-lg'
                      : 'hover:bg-[#f8fafc] dark:hover:bg-[#0f172a] rounded-lg'
                  }`}
                >
                  {/* Main text column: full width for English word + CEFR badge & readable Turkish meaning */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSpeakEnglish(word.word);
                        }}
                        className="p-1 -ml-1 rounded-lg text-[#475569] hover:text-[#16a34a] hover:bg-[#ecfdf5] dark:hover:bg-[#334155] transition-colors shrink-0 cursor-pointer"
                        title="İngilizce telaffuzu dinle"
                        aria-label={`Sesli dinle: ${word.word}`}
                      >
                        <Volume2 width={16} height={16} fill="none" stroke="currentColor" className="w-4 h-4" />
                      </button>
                      <span className="font-bold text-sm text-[#0f172a] dark:text-[#f8fafc] break-words leading-snug">
                        {word.word}
                      </span>
                      {word.cefrLevel && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-md leading-none shrink-0 ${getCefrBadgeClass(
                            word.cefrLevel
                          )}`}
                        >
                          {word.cefrLevel}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#475569] dark:text-[#94a3b8] leading-snug line-clamp-2 break-words mt-1">
                      {meaningText}
                    </p>
                  </div>

                  {/* Right side: compact status toggle button only */}
                  <div className="shrink-0 pt-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateStatus(
                          word.id,
                          word.status === 'ogrenildi' ? 'calisiliyor' : 'ogrenildi'
                        );
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-medium border flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer active:scale-95 ${
                        word.status === 'ogrenildi'
                          ? 'bg-[#ecfdf5] dark:bg-[#022c22] text-[#15803d] dark:text-[#6ee7b7] border-[#a7f3d0] dark:border-[#065f46]'
                          : 'bg-[#fffbeb] dark:bg-[#451a03] text-[#b45309] dark:text-[#fcd34d] border-[#fde68a] dark:border-[#92400e]'
                      }`}
                      title={
                        word.status === 'ogrenildi'
                          ? 'Çalışılıyor olarak işaretle'
                          : 'Öğrenildi olarak işaretle'
                      }
                    >
                      {word.status === 'ogrenildi' ? (
                        <>
                          <CheckCircle2 width={13} height={13} fill="none" stroke="#16a34a" className="w-3.5 h-3.5 shrink-0" />
                          <span>Öğrenildi</span>
                        </>
                      ) : (
                        <>
                          <Clock width={13} height={13} fill="none" stroke="#d97706" className="w-3.5 h-3.5 shrink-0" />
                          <span>Çalışılıyor</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
      {/* Öğrenilen Kelimeler Modal / Drawer */}
      {isLearnedModalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#0f172a]/70 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setIsLearnedModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="learned-words-modal-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl bg-[#ffffff] dark:bg-[#1e293b] border border-[#e2e8f0] dark:border-[#334155] shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-[#e2e8f0] dark:border-[#334155] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#ecfdf5] dark:bg-[#022c22] border border-[#a7f3d0] dark:border-[#065f46] flex items-center justify-center shrink-0">
                  <CheckCircle2 width={18} height={18} fill="none" stroke="#16a34a" className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="learned-words-modal-title"
                    className="text-base sm:text-lg font-bold font-['Outfit'] text-[#0f172a] dark:text-[#f8fafc] truncate"
                  >
                    Öğrenilen Kelimeler
                  </h3>
                  <p className="text-[11px] text-[#475569] dark:text-[#94a3b8]">
                    Toplam <strong className="font-mono text-[#15803d] dark:text-[#34d399]">{masteredWords.length}</strong> kelime öğrenildi
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsLearnedModalOpen(false)}
                className="p-2 rounded-xl text-[#475569] hover:text-[#0f172a] hover:bg-[#f1f5f9] dark:text-[#94a3b8] dark:hover:text-[#f8fafc] dark:hover:bg-[#334155] transition-colors cursor-pointer shrink-0"
                aria-label="Listeyi kapat"
              >
                <X width={18} height={18} fill="none" stroke="currentColor" className="w-4.5 h-4.5" />
              </button>
            </div>

            {/* Optional Simple Search Input (only shown when there are mastered words) */}
            {masteredWords.length > 0 && (
              <div className="px-5 py-3 border-b border-[#f1f5f9] dark:border-[#334155] shrink-0">
                <div className="relative flex items-center">
                  <Search
                    width={15}
                    height={15}
                    fill="none"
                    stroke="#64748b"
                    className="w-4 h-4 absolute left-3 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={learnedSearchQuery}
                    onChange={(e) => setLearnedSearchQuery(e.target.value)}
                    placeholder="Öğrenilen kelimelerde ara..."
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-full pl-9 pr-8 py-2 rounded-xl text-xs sm:text-sm bg-[#f8fafc] dark:bg-[#0f172a] text-[#0f172a] dark:text-[#f8fafc] placeholder-[#94a3b8] border border-[#e2e8f0] dark:border-[#334155] focus:outline-none focus:border-[#16a34a]"
                  />
                  {learnedSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setLearnedSearchQuery('')}
                      className="absolute right-2.5 p-1 rounded-lg text-[#64748b] hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                      aria-label="Aramayı temizle"
                    >
                      <X width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Two-Column List Body */}
            <div className="overflow-y-auto flex-1 px-5 py-2">
              {masteredWords.length === 0 ? (
                <div className="py-12 text-center space-y-2.5">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-[#f1f5f9] dark:bg-[#0f172a] border border-[#e2e8f0] dark:border-[#334155] flex items-center justify-center">
                    <CheckCircle2 width={24} height={24} fill="none" stroke="#94a3b8" className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Henüz öğrenildi olarak işaretlenmiş kelime bulunmuyor.
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#94a3b8] max-w-xs mx-auto leading-relaxed">
                    Kartlarda veya sözlükte &ldquo;Öğrenildi&rdquo; olarak işaretlediğiniz kelimeler burada listelenir.
                  </p>
                </div>
              ) : filteredMasteredWords.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-xs sm:text-sm text-[#475569] dark:text-[#94a3b8]">
                    Aramanızla eşleşen öğrenilmiş kelime bulunamadı.
                  </p>
                  <button
                    type="button"
                    onClick={() => setLearnedSearchQuery('')}
                    className="text-xs font-semibold text-[#16a34a] dark:text-[#34d399] hover:underline cursor-pointer"
                  >
                    Aramayı temizle
                  </button>
                </div>
              ) : (
                <div>
                  {/* Subtle Column Labels */}
                  <div className="flex items-center justify-between gap-3 py-2 border-b border-[#e2e8f0] dark:border-[#334155] text-[10px] font-bold uppercase tracking-wider text-[#64748b] dark:text-[#94a3b8]">
                    <span>İngilizce Kelime</span>
                    <span>Türkçe Anlamı</span>
                  </div>

                  {/* Rows with thin border-b separators */}
                  {filteredMasteredWords.map((word) => {
                    const posText =
                      word.posLabel ||
                      word.offlinePosLabel ||
                      (word.partOfSpeech ? getPosTurkishLabel(word.partOfSpeech) : '');
                    const meaningText = (word.trMeaning || word.meaning || '').trim() || '—';
                    const canOpenDetail = Boolean(onToggleFavorite);

                    return (
                      <div
                        key={word.id}
                        onClick={() => {
                          if (canOpenDetail) {
                            setSelectedDetailWordId(word.id);
                          }
                        }}
                        className={`py-3 border-b border-[#e2e8f0] dark:border-[#334155] last:border-b-0 flex items-center justify-between gap-3 transition-colors ${
                          canOpenDetail
                            ? 'hover:bg-[#f8fafc] dark:hover:bg-[#0f172a]/70 cursor-pointer -mx-2 px-2 rounded-lg'
                            : ''
                        }`}
                      >
                        {/* Left Column: TTS + English Word + Level/POS Badges */}
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSpeakEnglish(word.word);
                            }}
                            className="p-1.5 rounded-lg text-[#475569] hover:text-[#16a34a] hover:bg-[#ecfdf5] dark:hover:bg-[#334155] transition-colors shrink-0 cursor-pointer"
                            title="İngilizce telaffuzu dinle"
                            aria-label={`Sesli dinle: ${word.word}`}
                          >
                            <Volume2 width={15} height={15} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                          </button>
                          <div className="min-w-0">
                            <span className="font-bold text-sm text-[#0f172a] dark:text-[#f8fafc] block break-words">
                              {word.word}
                            </span>
                            {(word.cefrLevel || posText) && (
                              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                {word.cefrLevel && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded-md leading-none ${getCefrBadgeClass(
                                      word.cefrLevel
                                    )}`}
                                  >
                                    {word.cefrLevel}
                                  </span>
                                )}
                                {posText && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded-md leading-none ${getPosBadgeClass(
                                      word.partOfSpeech
                                    )}`}
                                  >
                                    {posText}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right Column: Turkish Meaning */}
                        <div className="shrink-0 max-w-[46%] sm:max-w-[50%] text-right pl-2">
                          <span className="text-xs sm:text-sm font-medium text-[#334155] dark:text-[#cbd5e1] leading-snug break-words block">
                            {meaningText}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Word Detail Modal (when user taps a learned word row) */}
      {selectedDetailWord && onToggleFavorite && (
        <DictionaryWordDetailModal
          word={selectedDetailWord}
          onClose={() => setSelectedDetailWordId(null)}
          onToggleFavorite={onToggleFavorite}
          onUpdateStatus={onUpdateStatus}
          onPracticeWord={onPracticeWord}
        />
      )}
    </div>
  );
};
