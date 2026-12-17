import React, { useEffect, useState } from 'react';
import {
  X,
  Volume2,
  Plus,
  Check,
  Globe,
  BookOpen,
  Sparkles,
  CheckCircle2,
  Clock,
  Mic,
} from 'lucide-react';
import { WordEntry, WordStatus } from '../types';
import { speakText } from '../utils/textToSpeech';
import { getCefrBadgeClass, getPosBadgeClass, getPosTurkishLabel } from '../utils/themeBadges';
import { VerbConjugationBadge } from '../utils/verbConjugation';

const extractBulletItems = (text: string): string[] | null => {
  if (!text || !text.includes('•')) return null;
  const items = text
    .split('•')
    .map((part) => part.trim())
    .filter(Boolean);
  return items.length > 0 ? items : null;
};

interface DictionaryWordDetailModalProps {
  word: WordEntry;
  groupLabel?: string;
  siblingWords?: WordEntry[];
  onSelectSibling?: (word: WordEntry) => void;
  onClose: () => void;
  onToggleFavorite: (id: string, fallbackEntry?: WordEntry) => void;
  onUpdateStatus?: (id: string, status: WordStatus) => void;
  onPracticeWord?: (word: WordEntry) => void;
}

export const DictionaryWordDetailModal: React.FC<DictionaryWordDetailModalProps> = ({
  word,
  groupLabel,
  siblingWords,
  onSelectSibling,
  onClose,
  onToggleFavorite,
  onUpdateStatus,
  onPracticeWord,
}) => {
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.classList.contains('dark');
  });
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const rootEl = document.documentElement;
    const syncTheme = () => setIsDarkMode(rootEl.classList.contains('dark'));
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(rootEl, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleSpeak = (text: string, key: string) => {
    setSpeakingKey(key);
    speakText(text, 'en-US', 0.95, () => {
      setSpeakingKey(null);
    });
  };

  const isOnlineEntry = Boolean(word.isOnlineDict || word.id.startsWith('online_'));
  const isOfflineEntry = Boolean(word.isOfflineDict || word.id.startsWith('offline_'));
  const hasExample = Boolean(word.enExample && word.enExample.trim().length > 0);
  const hasTip = Boolean(
    word.academicNote &&
      word.academicNote.trim().length > 0 &&
      !word.isGeneralDict &&
      !isOnlineEntry &&
      !isOfflineEntry
  );
  const hasCollocations = Boolean(
    !isOnlineEntry &&
      !isOfflineEntry &&
      Array.isArray(word.collocations) &&
      word.collocations.length > 0 &&
      word.collocations.some((c) => typeof c === 'string' && c.trim().length > 0)
  );
  const hasSiblings = Boolean(siblingWords && siblingWords.length > 1);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#0f172a]/70 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dict-detail-word-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border-2 shadow-2xl overflow-hidden flex flex-col max-h-[88dvh] animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200 ${
          isDarkMode
            ? 'bg-[#1e293b] border-[#334155] text-[#f8fafc]'
            : 'bg-[#ffffff] border-[#cbd5e1] text-[#0f172a]'
        }`}
      >
        {/* Modal Top Header */}
        <div
          className={`flex items-center justify-between gap-3 px-5 py-3.5 border-b shrink-0 ${
            isDarkMode
              ? 'bg-[#0f172a] border-[#334155]'
              : 'bg-[#f8fafc] border-[#e2e8f0]'
          }`}
        >
          <div className="min-w-0">
            <p
              className={`text-[11px] font-bold uppercase tracking-wider truncate ${
                isDarkMode ? 'text-[#94a3b8]' : 'text-[#475569]'
              }`}
            >
              {groupLabel ? `TR→EN • "${groupLabel}"` : 'Kelime Detayı'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Detay penceresini kapat"
            title="Kapat"
            className={`w-11 h-11 -mr-2 rounded-2xl flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
              isDarkMode
                ? 'text-[#cbd5e1] hover:bg-[#334155] hover:text-[#ffffff]'
                : 'text-[#475569] hover:bg-[#e2e8f0] hover:text-[#0f172a]'
            }`}
          >
            <X width={20} height={20} fill="none" stroke="currentColor" className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto p-5 space-y-4">
          {/* Switchable English Synonyms Bar (when opened from a TR->EN grouped row) */}
          {hasSiblings && siblingWords && onSelectSibling && (
            <div
              className={`rounded-2xl p-3 border space-y-2 ${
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
                Diğer İngilizce karşılıklar ({siblingWords.length}):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {siblingWords.map((sib) => {
                  const isActive =
                    sib.id === word.id ||
                    sib.word.trim().toLocaleLowerCase('en-US') ===
                      word.word.trim().toLocaleLowerCase('en-US');
                  return (
                    <button
                      key={sib.id}
                      type="button"
                      onClick={() => onSelectSibling(sib)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        isActive
                          ? isDarkMode
                            ? 'bg-[#047857] text-[#ffffff] border-[#34d399] shadow-xs'
                            : 'bg-[#16a34a] text-[#ffffff] border-[#16a34a] shadow-xs'
                          : isDarkMode
                          ? 'bg-[#1e293b] text-[#e2e8f0] border-[#334155] hover:border-[#34d399]'
                          : 'bg-[#ffffff] text-[#0f172a] border-[#cbd5e1] hover:border-[#16a34a] hover:text-[#15803d]'
                      }`}
                    >
                      {sib.word}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Main Word Title + Audio + Defterim Button */}
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="dict-detail-word-title"
                  className={`text-2xl sm:text-3xl font-extrabold font-['Outfit'] tracking-tight break-words ${
                    isDarkMode ? 'text-[#ffffff]' : 'text-[#0f172a]'
                  }`}
                >
                  {word.word}
                </h2>
                <button
                  type="button"
                  onClick={() => handleSpeak(word.word, `modal-word-${word.id}`)}
                  aria-label={`İngilizce telaffuz: ${word.word}`}
                  title="İngilizce telaffuzu dinle"
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                    speakingKey === `modal-word-${word.id}`
                      ? isDarkMode
                        ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                        : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                      : isDarkMode
                      ? 'bg-[#0f172a] text-[#cbd5e1] border-[#334155] hover:text-[#ffffff] hover:border-[#34d399]'
                      : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1] hover:text-[#15803d] hover:border-[#86efac]'
                  }`}
                >
                  <Volume2 width={18} height={18} fill="none" stroke="currentColor" className="w-[18px] h-[18px]" />
                </button>
                {word.phonetic &&
                  word.phonetic !== '/-/' &&
                  word.phonetic.trim().toLowerCase() !== `/${word.word.trim().toLowerCase()}/` && (
                  <span
                    className={`text-xs sm:text-sm font-mono ${
                      isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'
                    }`}
                  >
                    {word.phonetic}
                  </span>
                )}
                {Array.isArray(word.variants) && word.variants.length > 0 && (
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded-lg border shrink-0 ${
                      isDarkMode
                        ? 'bg-[#0f172a] text-[#94a3b8] border-[#334155]'
                        : 'bg-[#f8fafc] text-[#475569] border-[#cbd5e1]'
                    }`}
                  >
                    varyant: {word.variants.join(', ')}
                  </span>
                )}
              </div>

              {/* Badges Row */}
              <div className="flex flex-wrap items-center gap-1.5">
                {isOnlineEntry ? (
                  <>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-lg bg-[#f0fdfa] dark:bg-[#042f2e] text-[#0f766e] dark:text-[#5eead4] border border-[#5eead4] dark:border-[#115e59] inline-flex items-center gap-1">
                      <Globe width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      <span>Çevrimiçi Sözlük</span>
                    </span>
                    <span className={`text-[11px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(word.partOfSpeech)}`}>
                      {getPosTurkishLabel(word.partOfSpeech)}
                    </span>
                  </>
                ) : isOfflineEntry ? (
                  <>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border inline-flex items-center gap-1 ${
                        isDarkMode
                          ? 'bg-[#0f172a] text-[#e2e8f0] border-[#334155]'
                          : 'bg-[#e2f0d9] text-[#0e2f0e] border-[#b4c6a6]'
                      }`}
                    >
                      <BookOpen width={13} height={13} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                      <span>Genel Sözlük</span>
                    </span>
                    <span className={`text-[11px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(word.partOfSpeech)}`}>
                      {word.offlinePosLabel || getPosTurkishLabel(word.partOfSpeech)}
                    </span>
                  </>
                ) : (
                  <>
                    <span
                      className={`text-[11px] uppercase px-2.5 py-0.5 rounded-lg tracking-wide ${getCefrBadgeClass(
                        word.cefrLevel
                      )}`}
                    >
                      {word.cefrLevel}
                    </span>
                    <span className={`text-[11px] px-2.5 py-0.5 rounded-lg ${getPosBadgeClass(word.partOfSpeech)}`}>
                      {word.posLabel || getPosTurkishLabel(word.partOfSpeech)}
                    </span>
                    {onUpdateStatus && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateStatus(
                            word.id,
                            word.status === 'ogrenildi' ? 'calisiliyor' : 'ogrenildi'
                          )
                        }
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border inline-flex items-center gap-1 transition-all cursor-pointer ${
                          word.status === 'ogrenildi'
                            ? isDarkMode
                              ? 'bg-[#022c22] text-[#6ee7b7] border-[#065f46]'
                              : 'bg-[#ecfdf5] text-[#15803d] border-[#a7f3d0]'
                            : isDarkMode
                            ? 'bg-[#451a03] text-[#fcd34d] border-[#92400e]'
                            : 'bg-[#fffbeb] text-[#b45309] border-[#fde68a]'
                        }`}
                      >
                        {word.status === 'ogrenildi' ? (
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
                  </>
                )}
              </div>

              {!isOfflineEntry && (
                <VerbConjugationBadge
                  word={word.word}
                  type={word.type}
                  partOfSpeech={word.partOfSpeech}
                />
              )}
            </div>

            {/* + Deftere Ekle / Defterde Action Button */}
            <button
              type="button"
              onClick={() => onToggleFavorite(word.id, word)}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                word.isFavorite
                  ? isDarkMode
                    ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399]'
                    : 'bg-[#dcfce7] text-[#166534] border-[#86efac]'
                  : isDarkMode
                  ? 'bg-[#047857] hover:bg-[#059669] text-[#ffffff] border-[#34d399] shadow-xs'
                  : 'bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] border-[#16a34a] shadow-xs'
              }`}
              title={word.isFavorite ? 'Defterimden Çıkar' : 'Deftere Ekle'}
            >
              {word.isFavorite ? (
                <>
                  <Check width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4" />
                  <span>Defterde</span>
                </>
              ) : (
                <>
                  <Plus width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4" />
                  <span>Deftere Ekle</span>
                </>
              )}
            </button>
          </div>

          {/* Turkish Meanings Box */}
          <div
            className={`rounded-2xl p-4 border ${
              isDarkMode
                ? 'bg-[#0f172a] border-[#334155]'
                : 'bg-[#f8fafc] border-[#e2e8f0]'
            }`}
          >
            <span
              className={`block text-[11px] font-bold uppercase tracking-wider mb-1 ${
                isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'
              }`}
            >
              Türkçe Karşılık
            </span>
            <p
              className={`text-base sm:text-lg font-bold leading-snug break-words ${
                isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
              }`}
            >
              {word.trMeaning || word.meaning}
            </p>
          </div>

          {/* Example Sentence (if available) */}
          {hasExample && (
            <div
              className={`rounded-2xl p-4 border space-y-2 ${
                isDarkMode
                  ? 'bg-[#0f172a] border-[#334155]'
                  : 'bg-[#f3f9ef] border-[#b4c6a6]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p
                  className={`text-sm sm:text-base font-semibold leading-relaxed ${
                    isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                  }`}
                >
                  &ldquo;{word.enExample}&rdquo;
                </p>
                <button
                  type="button"
                  onClick={() => handleSpeak(word.enExample, `modal-ex-${word.id}`)}
                  aria-label="Örnek cümleyi dinle"
                  title="Örnek cümleyi dinle"
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    speakingKey === `modal-ex-${word.id}`
                      ? isDarkMode
                        ? 'bg-[#064e3b] text-[#6ee7b7] border-[#34d399] animate-pulse'
                        : 'bg-[#dcfce7] text-[#15803d] border-[#86efac] animate-pulse'
                      : isDarkMode
                      ? 'bg-[#1e293b] text-[#cbd5e1] border-[#334155] hover:text-[#ffffff]'
                      : 'bg-[#ffffff] text-[#475569] border-[#cbd5e1] hover:text-[#15803d]'
                  }`}
                >
                  <Volume2 width={15} height={15} fill="none" stroke="currentColor" className="w-4 h-4" />
                </button>
              </div>
              {word.trExample && word.trExample.trim().length > 0 && (
                <p
                  className={`text-xs sm:text-sm italic leading-relaxed ${
                    isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
                  }`}
                >
                  {word.trExample}
                </p>
              )}
            </div>
          )}

          {/* Academic Exam Tip / Usage Guide (renders each • bullet as its own <li> line) */}
          {hasTip && (() => {
            const noteText = (word.academicNote || '').trim();
            const bulletItems = extractBulletItems(noteText);
            return (
              <div
                className={`flex items-start gap-2.5 text-xs p-3.5 rounded-2xl border ${
                  isDarkMode
                    ? 'bg-[#451a03] border-[#92400e] text-[#fef3c7]'
                    : 'bg-[#fffbeb] border-[#fde68a] text-[#451a03]'
                }`}
              >
                <Sparkles width={16} height={16} fill="none" stroke="#d97706" className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  {bulletItems ? (
                    <>
                      <strong
                        className={`font-bold block mb-1.5 ${
                          isDarkMode ? 'text-[#fde68a]' : 'text-[#451a03]'
                        }`}
                      >
                        Kullanım ve Örnekler:
                      </strong>
                      <ul className="space-y-1.5 list-none">
                        {bulletItems.map((line, idx) => (
                          <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                            <span aria-hidden="true" className="font-bold shrink-0">•</span>
                            <span className="min-w-0 break-words">{line}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <>
                      <strong
                        className={`font-bold block mb-0.5 ${
                          isDarkMode ? 'text-[#fde68a]' : 'text-[#451a03]'
                        }`}
                      >
                        Hazırlık Sınavı İpucu:
                      </strong>
                      <span className="leading-relaxed">{noteText}</span>
                    </>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Collocations */}
          {hasCollocations && word.collocations && (
            <div className="space-y-1.5">
              <span
                className={`block text-xs font-bold ${
                  isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                }`}
              >
                Sık Kullanılan Birlikte Kullanımlar (Collocations):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {word.collocations.filter(Boolean).map((col, idx) => (
                  <span
                    key={idx}
                    className={`px-2.5 py-1 rounded-xl border font-mono text-[11px] ${
                      isDarkMode
                        ? 'bg-[#0f172a] border-[#334155] text-[#e2e8f0]'
                        : 'bg-[#f8fafc] border-[#e2e8f0] text-[#0f172a]'
                    }`}
                  >
                    {col}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Footer Practice CTA */}
          {!isOfflineEntry && onPracticeWord && (
            <div
              className={`pt-3 border-t flex items-center justify-end ${
                isDarkMode ? 'border-[#334155]' : 'border-[#e2e8f0]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onPracticeWord(word);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-[#1e1b4b] text-[#a5b4fc] hover:bg-[#312e81]'
                    : 'bg-[#eef2ff] text-[#4f46e5] hover:bg-[#e0e7ff]'
                }`}
              >
                <Mic width={14} height={14} fill="none" stroke="currentColor" className="w-3.5 h-3.5" />
                <span>Telaffuz Testi Yap</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
