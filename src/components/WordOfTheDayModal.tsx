import React, { useEffect, useState, useRef } from 'react';
import { Sparkles, Heart, Check, Volume2 } from 'lucide-react';
import { WordEntry } from '../types';
import { getCefrBadgeClass, getPosBadgeClass, getPosTurkishLabel } from '../utils/themeBadges';
import { speakText } from '../utils/textToSpeech';

interface WordOfTheDayModalProps {
  isOpen: boolean;
  word: WordEntry | null;
  onAddToNotebook: (word: WordEntry) => void;
  onClose: () => void;
}

export const WordOfTheDayModal: React.FC<WordOfTheDayModalProps> = ({
  isOpen,
  word,
  onAddToNotebook,
  onClose,
}) => {
  const [isAdded, setIsAdded] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen && word) {
      setIsAdded(Boolean(word.isFavorite));
    }
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [isOpen, word?.id]);

  if (!isOpen || !word) return null;

  const hasExample = Boolean(word.enExample && word.enExample.trim().length > 0);
  const hasTrExample = Boolean(word.trExample && word.trExample.trim().length > 0);
  const posLabel = getPosTurkishLabel(word.partOfSpeech);

  const handleAddClick = () => {
    if (isAdded) return;
    onAddToNotebook(word);
    setIsAdded(true);
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, 900);
  };

  const handleSpeak = () => {
    setIsSpeaking(true);
    speakText(word.word, 'en-US', 0.9, () => {
      setIsSpeaking(false);
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wotd-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/65 backdrop-blur-[2px] animate-in fade-in duration-200"
    >
      <div
        className="relative w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#FFFFFF] dark:bg-[#1E293B] rounded-3xl p-5 sm:p-6 border-2 border-[#B4C6A6] dark:border-[#334155] shadow-2xl space-y-5 animate-in zoom-in-95 duration-200"
      >
        {/* Top Row: "Günün Kelimesi" Badge + Level & POS Tags */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-[#ECFDF5] dark:bg-[#064E3B] text-[#047857] dark:text-[#6EE7B7] border border-[#A7F3D0] dark:border-[#059669]">
            <Sparkles width={13} height={13} stroke="currentColor" fill="none" className="w-3.5 h-3.5 shrink-0" />
            <span id="wotd-modal-title">Günün Kelimesi</span>
          </span>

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

        {/* Center: Large Bold English Word + Turkish Meaning + Optional Example Sentence */}
        <div className="text-center space-y-3 py-2">
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <h2 className="text-3xl sm:text-4xl font-extrabold font-['Outfit'] text-[#0F172A] dark:text-[#F8FAFC] tracking-tight break-words">
              {word.word}
            </h2>
            <button
              type="button"
              onClick={handleSpeak}
              className={`p-2 rounded-xl text-[#475569] dark:text-[#94A3B8] hover:text-[#16a34a] dark:hover:text-[#34d399] hover:bg-[#ECFDF5] dark:hover:bg-[#0F172A] transition-colors cursor-pointer ${
                isSpeaking ? 'text-[#16a34a] animate-pulse' : ''
              }`}
              title="İngilizce telaffuzu dinle"
              aria-label={`${word.word} telaffuzunu dinle`}
            >
              <Volume2
                width={20}
                height={20}
                fill="none"
                stroke={isSpeaking ? '#16a34a' : 'currentColor'}
                className="w-5 h-5"
              />
            </button>
          </div>

          <p className="text-lg sm:text-xl font-bold text-[#1E293B] dark:text-[#E2E8F0] leading-snug break-words">
            {word.trMeaning}
          </p>

          {hasExample && (
            <div className="mt-3 p-3.5 rounded-2xl bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#334155] text-left space-y-1">
              <p className="text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9] leading-relaxed">
                &ldquo;{word.enExample}&rdquo;
              </p>
              {hasTrExample && (
                <p className="text-[11px] sm:text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  {word.trExample}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Bottom Side-by-Side Action Buttons */}
        <div className="grid grid-cols-[1.55fr_1fr] gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleAddClick}
            disabled={isAdded}
            style={
              isAdded
                ? { backgroundColor: '#16a34a', color: '#FFFFFF', borderColor: '#15803d' }
                : { backgroundColor: '#e11d48', color: '#FFFFFF', borderColor: '#be123c' }
            }
            className={`min-h-[46px] px-3.5 py-2.5 rounded-2xl border font-bold text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center gap-1.5 ${
              isAdded
                ? 'cursor-default'
                : 'cursor-pointer hover:opacity-95 active:scale-[0.98]'
            }`}
          >
            {isAdded ? (
              <>
                <Check width={16} height={16} stroke="#FFFFFF" fill="none" className="w-4 h-4 shrink-0" />
                <span>Deftere Eklendi ✓</span>
              </>
            ) : (
              <>
                <Heart width={16} height={16} stroke="#FFFFFF" fill="none" className="w-4 h-4 shrink-0" />
                <span>Kelime Defterine Ekle</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 py-2.5 rounded-2xl bg-[#F1F5F9] dark:bg-[#0F172A] hover:bg-[#E2E8F0] dark:hover:bg-[#334155] text-[#0F172A] dark:text-[#F8FAFC] border border-[#CBD5E1] dark:border-[#334155] font-bold text-xs sm:text-sm transition-all cursor-pointer active:scale-[0.98]"
          >
            Çık
          </button>
        </div>
      </div>
    </div>
  );
};
