import React, { useEffect, useState, useRef } from 'react';
import { Sparkles, Volume2, X } from 'lucide-react';
import { WordEntry } from '../types';
import { getCefrBadgeClass, getPosBadgeClass, getPosTurkishLabel } from '../utils/themeBadges';
import { speakText } from '../utils/textToSpeech';
import { ReportFlagButton, buildReportWordPayload } from './ReportWordModal';

interface DiscoverWordModalProps {
  isOpen: boolean;
  word: WordEntry | null;
  onAddToNotebook: (word: WordEntry) => void;
  onClose: () => void;
}

export const DiscoverWordModal: React.FC<DiscoverWordModalProps> = ({
  isOpen,
  word,
  onAddToNotebook,
  onClose,
}) => {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const speakFallbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsSpeaking(false);
      if (speakFallbackTimerRef.current !== null) {
        window.clearTimeout(speakFallbackTimerRef.current);
        speakFallbackTimerRef.current = null;
      }
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (speakFallbackTimerRef.current !== null) {
        window.clearTimeout(speakFallbackTimerRef.current);
        speakFallbackTimerRef.current = null;
      }
    };
  }, [isOpen, onClose]);

  if (!isOpen || !word) return null;

  const trMeaning = (word.trMeaning || word.meaning || '').trim();
  const hasExample = Boolean(word.enExample && word.enExample.trim().length > 0);
  const hasTrExample = Boolean(word.trExample && word.trExample.trim().length > 0);
  const posLabel = getPosTurkishLabel(word.partOfSpeech);

  const handleSpeak = () => {
    setIsSpeaking(true);
    if (speakFallbackTimerRef.current !== null) {
      window.clearTimeout(speakFallbackTimerRef.current);
    }
    speakFallbackTimerRef.current = window.setTimeout(() => {
      speakFallbackTimerRef.current = null;
      setIsSpeaking(false);
    }, 2500);

    const started = speakText(word.word, 'en-US', 0.9, () => {
      if (speakFallbackTimerRef.current !== null) {
        window.clearTimeout(speakFallbackTimerRef.current);
        speakFallbackTimerRef.current = null;
      }
      setIsSpeaking(false);
    });

    if (!started) {
      if (speakFallbackTimerRef.current !== null) {
        window.clearTimeout(speakFallbackTimerRef.current);
        speakFallbackTimerRef.current = null;
      }
      setIsSpeaking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="discover-word-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/65 backdrop-blur-[2px] animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[380px] sm:max-w-md max-h-[88dvh] overflow-y-auto bg-[#ffffff] dark:bg-[#1e293b] rounded-3xl p-5 sm:p-6 border-2 border-[#B4C6A6] dark:border-[#334155] shadow-2xl space-y-4 sm:space-y-5 animate-in zoom-in-95 duration-200"
      >
        {/* Top-Right Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Kapat"
          title="Kapat"
          className="absolute top-3 right-3 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#cbd5e1] hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-[#f1f5f9] dark:hover:bg-[#334155] transition-colors cursor-pointer"
        >
          <X width={20} height={20} stroke="currentColor" fill="none" className="w-5 h-5" />
        </button>

        {/* Top Header: Title & Subtitle */}
        <div className="flex items-start gap-3 pr-10">
          <div className="w-10 h-10 rounded-2xl bg-[#ECFDF5] dark:bg-[#064E3B] border border-[#A7F3D0] dark:border-[#059669] text-[#16a34a] dark:text-[#6EE7B7] flex items-center justify-center shrink-0 mt-0.5">
            <Sparkles width={20} height={20} stroke="currentColor" fill="none" className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2
              id="discover-word-modal-title"
              className="text-lg sm:text-xl font-extrabold font-['Outfit'] text-[#0F172A] dark:text-[#F8FAFC] leading-tight"
            >
              Yeni Kelime Keşfet
            </h2>
            <p className="text-xs font-medium text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Her açılışta yeni akademik kelime
            </p>
          </div>
        </div>

        {/* Word Content Card */}
        <div className="rounded-2xl bg-[#F4F9F0] dark:bg-[#0f172a] border border-[#D4E4C8] dark:border-[#334155] p-4 sm:p-5 space-y-3 text-center">
          {/* Level & Part of Speech Badges */}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {word.cefrLevel && (
              <span
                className={`text-[11px] uppercase px-2.5 py-0.5 rounded-lg tracking-wide ${getCefrBadgeClass(
                  word.cefrLevel
                )}`}
              >
                {word.cefrLevel}
              </span>
            )}
            {posLabel && (
              <span
                className={`text-[11px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(
                  word.partOfSpeech
                )}`}
              >
                {posLabel}
              </span>
            )}
          </div>

          {/* English Word + Audio Pronunciation Button */}
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <span className="text-2xl sm:text-3xl font-extrabold font-['Outfit'] text-[#0F172A] dark:text-[#F8FAFC] tracking-tight break-words">
              {word.word}
            </span>
            <button
              type="button"
              onClick={handleSpeak}
              className={`p-2 rounded-xl border transition-colors cursor-pointer shrink-0 ${
                isSpeaking
                  ? 'bg-[#DCFCE7] dark:bg-[#064E3B] border-[#86EFAC] dark:border-[#10B981] text-[#16a34a] dark:text-[#6EE7B7] animate-pulse'
                  : 'bg-[#FFFFFF] dark:bg-[#1E293B] border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8] hover:text-[#16a34a] dark:hover:text-[#34d399] hover:border-[#86EFAC]'
              }`}
              title="İngilizce telaffuzu dinle"
              aria-label={`${word.word} telaffuzunu dinle`}
            >
              <Volume2
                width={18}
                height={18}
                fill="none"
                stroke={isSpeaking ? '#16a34a' : 'currentColor'}
                className="w-4.5 h-4.5"
              />
            </button>
            <ReportFlagButton
              payload={buildReportWordPayload(word, 'Yeni Kelime Keşfet')}
              size="md"
            />
          </div>

          {/* Turkish Meaning */}
          <p className="text-base sm:text-lg font-bold text-[#1E293B] dark:text-[#E2E8F0] leading-snug break-words">
            {trMeaning}
          </p>

          {/* Optional Example Sentence */}
          {hasExample && (
            <div className="pt-2.5 border-t border-[#D4E4C8] dark:border-[#1E293B] text-left space-y-1">
              <p className="text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9] leading-relaxed break-words">
                &ldquo;{word.enExample}&rdquo;
              </p>
              {hasTrExample && (
                <p className="text-[11px] sm:text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed break-words">
                  {word.trExample}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Bottom Action Buttons: "Kapat" (left) & "Defterime Ekle" (right) */}
        <div className="grid grid-cols-2 gap-2.5 pt-0.5">
          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: '#16a34a', color: '#FFFFFF', borderColor: '#15803d' }}
            className="legacy-btn-green min-h-[46px] px-3.5 py-2.5 rounded-2xl border bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] font-bold text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center cursor-pointer active:scale-[0.98] whitespace-nowrap"
          >
            <span>Kapat</span>
          </button>

          <button
            type="button"
            onClick={() => onAddToNotebook(word)}
            style={{ backgroundColor: '#16a34a', color: '#FFFFFF', borderColor: '#15803d' }}
            className="legacy-btn-green min-h-[46px] px-3.5 py-2.5 rounded-2xl border bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] font-bold text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center cursor-pointer active:scale-[0.98] whitespace-nowrap"
          >
            <span>Defterime Ekle</span>
          </button>
        </div>
      </div>
    </div>
  );
};
