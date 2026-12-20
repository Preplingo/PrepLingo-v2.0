import React, { useEffect, useRef, useState } from 'react';
import { Flag, X, Mail, Copy, Check } from 'lucide-react';
import { WordEntry } from '../types';
import { getPosTurkishLabel } from '../utils/themeBadges';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';

export interface ReportWordPayload {
  word: string;
  meaning: string;
  partOfSpeech?: string;
  level?: string;
  source: string;
}

const REPORT_EMAIL = 'preplingostudio@gmail.com';

const REPORT_REASONS = [
  'Yanlış/eksik anlam',
  'Yanlış kelime türü veya seviye',
  'Yazım hatası',
  'Hatalı/uygunsuz kelime',
  'Diğer',
] as const;

type ReportReason = (typeof REPORT_REASONS)[number];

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
  const [payload, setPayload] = useState<ReportWordPayload | null>(null);
  const [selectedReason, setSelectedReason] = useState<ReportReason>(REPORT_REASONS[0]);
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false
  );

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
      setPayload(nextPayload);
      setSelectedReason(REPORT_REASONS[0]);
      setNote('');
      setCopied(false);
    };
    reportListeners.add(listener);
    return () => {
      reportListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const isOpen = payload !== null;

  useEffect(() => {
    if (!isOpen) return;
    notifyOverlayOpened();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPayload(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    const unregisterBack = registerBackHandler(() => {
      setPayload(null);
      return true;
    });
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      unregisterBack();
    };
  }, [isOpen]);

  if (!payload) return null;

  const buildReportBody = (): string => {
    const lines = [
      'PrepLingo Hatalı Kelime Bildirimi',
      '--------------------------------',
      `Kelime: ${payload.word || '-'}`,
      `Türkçe Anlam: ${payload.meaning || '-'}`,
    ];
    if (payload.partOfSpeech) {
      lines.push(`Kelime Türü: ${payload.partOfSpeech}`);
    }
    if (payload.level) {
      lines.push(`Seviye: ${payload.level}`);
    }
    lines.push(`Kaynak: ${payload.source}`);
    lines.push(`Bildirim Nedeni: ${selectedReason}`);
    if (note.trim()) {
      lines.push(`Açıklama: ${note.trim()}`);
    }
    return lines.join('\n');
  };

  const reportBody = buildReportBody();
  const mailtoSubject = `PrepLingo Hatalı Kelime Bildirimi: ${payload.word}`;
  const mailtoHref = `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(
    mailtoSubject
  )}&body=${encodeURIComponent(reportBody)}`;

  const handleCopyReport = async () => {
    let success = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(reportBody);
        success = true;
      }
    } catch {
      success = false;
    }

    if (!success) {
      try {
        const temp = document.createElement('textarea');
        temp.value = reportBody;
        temp.setAttribute('readonly', '');
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        document.execCommand('copy');
        document.body.removeChild(temp);
        success = true;
      } catch {
        success = false;
      }
    }

    if (success) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2500);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-word-modal-title"
      onClick={() => setPayload(null)}
      className="preplingo-modal-backdrop fixed inset-0 z-[100000] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: isDarkMode ? '#1e293b' : '#ffffff',
          color: isDarkMode ? '#f8fafc' : '#0f172a',
        }}
        className={`relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl border-2 shadow-2xl p-5 sm:p-6 space-y-4 ${
          isDarkMode ? 'border-[#334155]' : 'border-[#cbd5e1]'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                isDarkMode
                  ? 'bg-[#431407] border-[#9a3412] text-[#fb923c]'
                  : 'bg-[#fff7ed] border-[#fed7aa] text-[#ea580c]'
              }`}
            >
              <Flag width={18} height={18} fill="none" stroke="currentColor" className="w-[18px] h-[18px]" />
            </div>
            <div className="min-w-0">
              <h2
                id="report-word-modal-title"
                className={`text-base sm:text-lg font-extrabold font-['Outfit'] leading-tight ${
                  isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
                }`}
              >
                Hatalı Kelime Bildir
              </h2>
              <p
                className={`text-[11px] sm:text-xs ${
                  isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'
                }`}
              >
                Sözlük kalitesini geliştirmemize yardımcı olun
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setPayload(null)}
            aria-label="Kapat"
            title="Kapat"
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              isDarkMode
                ? 'text-[#cbd5e1] hover:text-[#ffffff] hover:bg-[#334155]'
                : 'text-[#475569] hover:text-[#0f172a] hover:bg-[#f1f5f9]'
            }`}
          >
            <X width={18} height={18} fill="none" stroke="currentColor" className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* Automatic Word Metadata Box */}
        <div
          className={`rounded-2xl p-3.5 border space-y-1.5 ${
            isDarkMode
              ? 'bg-[#0f172a] border-[#334155]'
              : 'bg-[#f8fafc] border-[#e2e8f0]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`text-base font-extrabold font-['Outfit'] break-words ${
                isDarkMode ? 'text-[#f8fafc]' : 'text-[#0f172a]'
              }`}
            >
              {payload.word}
            </span>
            {payload.level && (
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                  isDarkMode
                    ? 'bg-[#312e81]/60 border-[#4f46e5] text-[#c7d2fe]'
                    : 'bg-[#eef2ff] border-[#c7d2fe] text-[#4338ca]'
                }`}
              >
                {payload.level}
              </span>
            )}
            {payload.partOfSpeech && (
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                  isDarkMode
                    ? 'bg-[#422006]/60 border-[#a16207] text-[#fde047]'
                    : 'bg-[#fef9c3] border-[#fde047] text-[#854d0e]'
                }`}
              >
                {payload.partOfSpeech}
              </span>
            )}
          </div>

          {payload.meaning && (
            <p
              className={`text-xs sm:text-sm font-medium leading-snug break-words ${
                isDarkMode ? 'text-[#cbd5e1]' : 'text-[#334155]'
              }`}
            >
              {payload.meaning}
            </p>
          )}

          <p
            className={`text-[11px] font-medium pt-0.5 ${
              isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'
            }`}
          >
            Kaynak: <span className="font-semibold">{payload.source}</span>
          </p>
        </div>

        {/* Reason Selection */}
        <div className="space-y-2">
          <span
            className={`text-xs font-bold block ${
              isDarkMode ? 'text-[#e2e8f0]' : 'text-[#1e293b]'
            }`}
          >
            Sorun nedir?
          </span>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Bildirim nedeni">
            {REPORT_REASONS.map((reason) => {
              const isSelected = selectedReason === reason;
              return (
                <button
                  key={reason}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelectedReason(reason)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    isSelected
                      ? isDarkMode
                        ? 'bg-[#9a3412] border-[#fb923c] text-[#ffffff]'
                        : 'bg-[#fff7ed] border-[#ea580c] text-[#c2410c]'
                      : isDarkMode
                      ? 'bg-[#0f172a] border-[#334155] text-[#cbd5e1] hover:border-[#64748b]'
                      : 'bg-[#ffffff] border-[#cbd5e1] text-[#334155] hover:border-[#94a3b8]'
                  }`}
                >
                  {reason}
                </button>
              );
            })}
          </div>
        </div>

        {/* Optional Note */}
        <div className="space-y-1.5">
          <label
            htmlFor="report-word-note"
            className={`text-xs font-bold block ${
              isDarkMode ? 'text-[#e2e8f0]' : 'text-[#1e293b]'
            }`}
          >
            Kısa açıklama (isteğe bağlı)
          </label>
          <textarea
            id="report-word-note"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={400}
            placeholder="Doğru karşılığı veya fark ettiğiniz hatayı kısaca yazabilirsiniz..."
            className={`w-full rounded-2xl border px-3.5 py-2.5 text-xs sm:text-sm outline-none resize-none transition-colors ${
              isDarkMode
                ? 'bg-[#0f172a] border-[#334155] text-[#f8fafc] placeholder-[#64748b] focus:border-[#fb923c]'
                : 'bg-[#ffffff] border-[#cbd5e1] text-[#0f172a] placeholder-[#94a3b8] focus:border-[#ea580c]'
            }`}
          />
        </div>

        {/* Actions: Pre-filled Mailto + Copy Report */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
          <a
            href={mailtoHref}
            className="flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#16a34a] hover:bg-[#15803d] text-[#ffffff] font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
          >
            <Mail width={16} height={16} fill="none" stroke="currentColor" className="w-4 h-4 shrink-0" />
            <span>E-posta ile Gönder</span>
          </a>

          <button
            type="button"
            onClick={handleCopyReport}
            className={`min-h-[44px] px-4 py-2.5 rounded-2xl border font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              copied
                ? isDarkMode
                  ? 'bg-[#064e3b] border-[#34d399] text-[#6ee7b7]'
                  : 'bg-[#ecfdf5] border-[#16a34a] text-[#15803d]'
                : isDarkMode
                ? 'bg-[#0f172a] border-[#334155] text-[#e2e8f0] hover:bg-[#334155]'
                : 'bg-[#f8fafc] border-[#cbd5e1] text-[#0f172a] hover:bg-[#f1f5f9]'
            }`}
          >
            {copied ? (
              <>
                <Check width={16} height={16} fill="none" stroke="currentColor" className="w-4 h-4 shrink-0" />
                <span>Kopyalandı</span>
              </>
            ) : (
              <>
                <Copy width={16} height={16} fill="none" stroke="currentColor" className="w-4 h-4 shrink-0" />
                <span>Raporu Kopyala</span>
              </>
            )}
          </button>
        </div>

        <p
          className={`text-[11px] text-center leading-snug ${
            isDarkMode ? 'text-[#94a3b8]' : 'text-[#64748b]'
          }`}
        >
          Alıcı: <span className="font-mono font-semibold">{REPORT_EMAIL}</span>
        </p>
      </div>
    </div>
  );
};
