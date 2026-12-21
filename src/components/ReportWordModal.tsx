import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Flag, X } from 'lucide-react';
import { WordEntry } from '../types';
import { getPosTurkishLabel } from '../utils/themeBadges';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';

export const ERROR_REPORT_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbxs1VYyOUV_DqF6RchhN0VvSZ9FnNZuar4KZSXjP8VtIgI-PW8vbOc2KJYD9X9H7KZ5Kw/exec';

const DUPLICATE_LOCK_STORAGE_KEY = 'preplingo_error_reports_v1';
const DUPLICATE_LOCK_MS = 10 * 60 * 1000;

const ERROR_TYPE_OPTIONS = [
  'Yazım hatası',
  'Yanlış anlam',
  'Eksik kullanım / diğer',
] as const;

type ErrorTypeOption = (typeof ERROR_TYPE_OPTIONS)[number];

type ReportStatusState =
  | { type: 'success' | 'duplicate' | 'error'; message: string }
  | null;

const recentReportTimestamps = new Map<string, number>();

function normalizeReportWordKey(word: string): string {
  return word.trim().toLowerCase();
}

function readStoredReportTimestamps(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DUPLICATE_LOCK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const valid: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value) && now - value < DUPLICATE_LOCK_MS) {
        valid[key] = value;
      }
    }
    return valid;
  } catch {
    return {};
  }
}

function isWordRecentlyReported(word: string): boolean {
  const key = normalizeReportWordKey(word);
  if (!key) return false;
  const now = Date.now();

  const memTs = recentReportTimestamps.get(key);
  if (typeof memTs === 'number') {
    if (now - memTs < DUPLICATE_LOCK_MS) {
      return true;
    }
    recentReportTimestamps.delete(key);
  }

  const stored = readStoredReportTimestamps();
  const storedTs = stored[key];
  if (typeof storedTs === 'number' && now - storedTs < DUPLICATE_LOCK_MS) {
    recentReportTimestamps.set(key, storedTs);
    return true;
  }

  return false;
}

function recordReportedWord(word: string): void {
  const key = normalizeReportWordKey(word);
  if (!key) return;
  const now = Date.now();

  recentReportTimestamps.set(key, now);

  if (typeof window === 'undefined') return;
  try {
    const stored = readStoredReportTimestamps();
    stored[key] = now;
    window.localStorage.setItem(DUPLICATE_LOCK_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export interface ReportWordPayload {
  word: string;
  meaning: string;
  partOfSpeech?: string;
  level?: string;
  source: string;
}

type ReportListener = (payload: ReportWordPayload) => void;
const reportListeners = new Set<ReportListener>();

export function openReportWordModal(payload: ReportWordPayload): void {
  reportListeners.forEach((listener) => listener(payload));
}

export function buildReportWordPayload(
  entry: WordEntry,
  sourceOverride?: string
): ReportWordPayload {
  const isOnline = Boolean(entry.isOnlineDict || entry.id?.startsWith('online_'));
  const isOffline = Boolean(entry.isOfflineDict || entry.id?.startsWith('offline_'));
  const source =
    sourceOverride ||
    (isOnline ? 'Çevrimiçi Sözlük' : isOffline ? 'Çevrimdışı Sözlük' : 'Hazırlık Kartı');

  const partOfSpeech =
    entry.posLabel ||
    entry.offlinePosLabel ||
    (entry.partOfSpeech ? getPosTurkishLabel(entry.partOfSpeech) : undefined);

  const level = !isOnline && !isOffline && entry.cefrLevel ? entry.cefrLevel : undefined;

  return {
    word: (entry.word || '').trim(),
    meaning: (entry.trMeaning || entry.meaning || '').trim(),
    partOfSpeech: partOfSpeech?.trim() || undefined,
    level,
    source,
  };
}

interface ReportFlagButtonProps {
  payload: ReportWordPayload;
  size?: 'sm' | 'md';
  className?: string;
}

export const ReportFlagButton: React.FC<ReportFlagButtonProps> = ({
  payload,
  size = 'sm',
  className = '',
}) => {
  const sizeClass = size === 'md' ? 'w-8 h-8 rounded-xl' : 'w-7 h-7 rounded-lg';
  const iconDim = size === 'md' ? 15 : 13;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openReportWordModal(payload);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          openReportWordModal(payload);
        }
      }}
      aria-label="Hatalı kelime bildir"
      title="Hatalı kelime bildir"
      className={`${sizeClass} border flex items-center justify-center shrink-0 transition-colors cursor-pointer bg-[#f8fafc] dark:bg-[#0f172a] border-[#e2e8f0] dark:border-[#334155] text-[#64748b] dark:text-[#94a3b8] hover:text-[#ea580c] hover:border-[#fdba74] hover:bg-[#fff7ed] dark:hover:text-[#fb923c] dark:hover:border-[#9a3412] dark:hover:bg-[#431407] active:scale-95 ${className}`}
    >
      <Flag
        width={iconDim}
        height={iconDim}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.85}
        className={size === 'md' ? 'w-[15px] h-[15px]' : 'w-[13px] h-[13px]'}
      />
    </button>
  );
};

export const ReportWordModal: React.FC = () => {
  const [reportTarget, setReportTarget] = useState<ReportWordPayload | null>(null);
  const [selectedErrorType, setSelectedErrorType] = useState<ErrorTypeOption | ''>('');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [status, setStatus] = useState<ReportStatusState>(null);

  const isSubmittingRef = useRef(false);
  const autoCloseTimerRef = useRef<number | null>(null);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false
  );

  const clearAutoCloseTimer = useCallback(() => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    if (isSubmittingRef.current) return;
    clearAutoCloseTimer();
    setReportTarget(null);
  }, [clearAutoCloseTimer]);

  useEffect(() => {
    isSubmittingRef.current = isSubmitting;
  }, [isSubmitting]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const htmlEl = document.documentElement;
    const syncTheme = () => setIsDarkMode(htmlEl.classList.contains('dark'));
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(htmlEl, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const listener: ReportListener = (nextPayload) => {
      clearAutoCloseTimer();
      isSubmittingRef.current = false;
      setReportTarget(nextPayload);
      setSelectedErrorType('');
      setNote('');
      setIsSubmitting(false);
      setStatus(null);
    };
    reportListeners.add(listener);
    return () => {
      reportListeners.delete(listener);
    };
  }, [clearAutoCloseTimer]);

  useEffect(() => {
    return () => {
      clearAutoCloseTimer();
    };
  }, [clearAutoCloseTimer]);

  const isOpen = reportTarget !== null;

  useEffect(() => {
    if (!isOpen) return;
    notifyOverlayOpened();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isSubmittingRef.current) {
          e.preventDefault();
          return;
        }
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    const unregisterBack = registerBackHandler(() => {
      if (isSubmittingRef.current) {
        return true;
      }
      handleClose();
      return true;
    });
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      unregisterBack();
    };
  }, [isOpen, handleClose]);

  if (!reportTarget) return null;

  const isSuccess = status?.type === 'success';
  const isSubmitDisabled = !selectedErrorType || isSubmitting || isSuccess;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedErrorType || isSubmitting || isSuccess) return;

    const word = (reportTarget.word || '').trim();
    const meaning = (reportTarget.meaning || '').trim();
    const layer = (reportTarget.source || '').trim() || 'Sözlük';

    if (isWordRecentlyReported(word)) {
      setStatus({
        type: 'duplicate',
        message: 'Bu kelimeyi az önce bildirdiniz, teşekkürler.',
      });
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus({
        type: 'error',
        message: 'Şu an iletilemedi, internetinizi kontrol edip tekrar deneyin.',
      });
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setStatus(null);

    try {
      const payload = {
        word: word.trim(),
        meaning: (meaning || '').trim().slice(0, 250),
        errorType: selectedErrorType,
        note: note.trim().slice(0, 200),
        layer,
        version: 'Ticari',
      };

      await fetch(ERROR_REPORT_ENDPOINT, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });

      recordReportedWord(word);
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      setStatus({
        type: 'success',
        message: 'Bildiriminiz iletildi, teşekkürler!',
      });

      clearAutoCloseTimer();
      autoCloseTimerRef.current = window.setTimeout(() => {
        autoCloseTimerRef.current = null;
        setReportTarget(null);
      }, 1500);
    } catch {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      setStatus({
        type: 'error',
        message: 'Şu an iletilemedi, internetinizi kontrol edip tekrar deneyin.',
      });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-word-modal-title"
      onClick={handleClose}
      className="preplingo-modal-backdrop fixed inset-0 z-[100000] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: isDarkMode ? '#1e293b' : '#ffffff',
          color: isDarkMode ? '#f8fafc' : '#0f172a',
        }}
        className={`relative w-full max-w-sm rounded-2xl border shadow-2xl p-5 space-y-4 ${
          isDarkMode ? 'border-[#334155]' : 'border-[#cbd5e1]'
        }`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Flag
                width={17}
                height={17}
                fill="none"
                stroke="currentColor"
                className={`w-[17px] h-[17px] shrink-0 ${
                  isDarkMode ? 'text-[#fb923c]' : 'text-[#ea580c]'
                }`}
              />
              <h2
                id="report-word-modal-title"
                className={`text-base font-bold font-['Outfit'] leading-tight ${
                  isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                }`}
              >
                Hatalı kelime bildir
              </h2>
            </div>
            <p
              className={`text-sm font-semibold break-words pl-6 ${
                isDarkMode ? 'text-[#cbd5e1]' : 'text-[#334155]'
              }`}
            >
              {reportTarget.word}
            </p>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Kapat"
            title="Kapat"
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
              isSubmitting
                ? 'opacity-40 cursor-not-allowed'
                : isDarkMode
                ? 'text-[#cbd5e1] hover:text-[#ffffff] hover:bg-[#334155] cursor-pointer'
                : 'text-[#475569] hover:text-[#0f172a] hover:bg-[#f1f5f9] cursor-pointer'
            }`}
          >
            <X width={18} height={18} fill="none" stroke="currentColor" className="w-[18px] h-[18px]" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Required single-select radio options */}
          <fieldset
            disabled={isSubmitting || isSuccess}
            className="space-y-2"
            aria-label="Hata türü"
          >
            {ERROR_TYPE_OPTIONS.map((option) => {
              const isChecked = selectedErrorType === option;
              return (
                <label
                  key={option}
                  className={`flex items-center gap-2.5 py-1.5 text-sm select-none ${
                    isSubmitting || isSuccess ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  } ${isDarkMode ? 'text-[#e2e8f0]' : 'text-[#1e293b]'}`}
                >
                  <input
                    type="radio"
                    name="error-report-type"
                    value={option}
                    checked={isChecked}
                    onChange={() => {
                      setSelectedErrorType(option);
                      if (status?.type === 'error') {
                        setStatus(null);
                      }
                    }}
                    className="w-4 h-4 accent-[#16a34a] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                  />
                  <span className="leading-snug">{option}</span>
                </label>
              );
            })}
          </fieldset>

          {/* Optional single-line note input */}
          <div>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              disabled={isSubmitting || isSuccess}
              placeholder="İsterseniz kısaca belirtin..."
              aria-label="İsteğe bağlı not"
              className={`w-full rounded-xl border px-3 py-2 text-sm outline-none transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                isDarkMode
                  ? 'bg-[#0f172a] border-[#334155] text-[#f8fafc] placeholder-[#64748b] focus:border-[#16a34a]'
                  : 'bg-[#ffffff] border-[#cbd5e1] text-[#0f172a] placeholder-[#94a3b8] focus:border-[#16a34a]'
              }`}
            />
          </div>

          {/* Status Banner */}
          {status && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                status.type === 'success'
                  ? isDarkMode
                    ? 'bg-[#064e3b] border-[#10b981] text-[#a7f3d0]'
                    : 'bg-[#ecfdf5] border-[#a7f3d0] text-[#065f46]'
                  : status.type === 'duplicate'
                  ? isDarkMode
                    ? 'bg-[#451a03] border-[#b45309] text-[#fde68a]'
                    : 'bg-[#fffbeb] border-[#fde68a] text-[#92400e]'
                  : isDarkMode
                  ? 'bg-[#4c0519] border-[#be123c] text-[#fecdd3]'
                  : 'bg-[#fff1f2] border-[#fecdd3] text-[#9f1239]'
              }`}
            >
              {status.message}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleClose}
              disabled={isSubmitting}
              className={`min-h-[38px] px-4 py-2 rounded-xl border text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                isDarkMode
                  ? 'bg-transparent border-[#475569] text-[#e2e8f0] hover:bg-[#334155]'
                  : 'bg-[#ffffff] border-[#cbd5e1] text-[#334155] hover:bg-[#f1f5f9]'
              }`}
            >
              İptal
            </button>
            <button
              type="submit"
              disabled={isSubmitDisabled}
              style={{ backgroundColor: '#16a34a', color: '#ffffff' }}
              className="min-h-[38px] px-5 py-2 rounded-xl bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSubmitting ? 'İletiliyor...' : 'İlet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

