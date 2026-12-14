import React, { useEffect, useState, useRef } from 'react';
import { AppLogo } from './AppLogo';

interface SplashScreenProps {
  onComplete: () => void;
  durationMs?: number;
  holdAfterCompleteMs?: number;
  isDataReady?: boolean;
  darkMode?: boolean;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  onComplete,
  durationMs = 1200,
  holdAfterCompleteMs = 150,
  isDataReady = true,
  darkMode = false,
}) => {
  const [isExiting, setIsExiting] = useState(false);
  const [progress, setProgress] = useState(0);
  const hasFinishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const isDataReadyRef = useRef(isDataReady);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    isDataReadyRef.current = isDataReady;
  }, [isDataReady]);

  useEffect(() => {
    let animId = 0;
    let exitTimerId: number | null = null;
    let completeTimerId: number | null = null;
    let lastFrameTime: number | null = null;
    let visualElapsedMs = 0;
    const safeDuration = Math.max(300, durationMs);
    const safeHoldMs = Math.max(0, holdAfterCompleteMs);

    const frame = (now: number) => {
      if (hasFinishedRef.current) return;

      if (lastFrameTime === null) {
        lastFrameTime = now;
        animId = requestAnimationFrame(frame);
        return;
      }

      // Clamp per-frame delta so initial hydration/storage work never causes the bar to jump from ~2% straight to closed
      const dt = Math.min(36, Math.max(0, now - lastFrameTime));
      lastFrameTime = now;

      const ready = isDataReadyRef.current;

      if (ready) {
        visualElapsedMs = Math.min(safeDuration, visualElapsedMs + dt);
      } else {
        const waitingCapMs = safeDuration * 0.92;
        visualElapsedMs = Math.min(waitingCapMs, visualElapsedMs + dt * 0.85);
      }

      const ratio = Math.min(1, visualElapsedMs / safeDuration);
      const smoothPct = Math.min(100, (1 - Math.pow(1 - ratio, 1.25)) * 100);
      setProgress(smoothPct);

      if (ready && visualElapsedMs >= safeDuration) {
        hasFinishedRef.current = true;
        setProgress(100);

        if (safeHoldMs > 60) {
          exitTimerId = window.setTimeout(() => {
            setIsExiting(true);
          }, safeHoldMs - 60);
        } else {
          setIsExiting(true);
        }

        completeTimerId = window.setTimeout(() => {
          onCompleteRef.current();
        }, safeHoldMs);
        return;
      }

      animId = requestAnimationFrame(frame);
    };

    animId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(animId);
      if (exitTimerId !== null) window.clearTimeout(exitTimerId);
      if (completeTimerId !== null) window.clearTimeout(completeTimerId);
    };
  }, [durationMs, holdAfterCompleteMs]);

  const bgHex = darkMode ? '#0F172A' : '#E2F0D9';
  const surfaceHex = darkMode ? '#1E293B' : '#FFFFFF';
  const borderHex = darkMode ? '#334155' : '#B4C6A6';
  const textHex = darkMode ? '#F8FAFC' : '#0E2F0E';
  const secondaryTextHex = darkMode ? '#94A3B8' : '#2D4A2D';
  const accentHex = darkMode ? '#4F46E5' : '#388E3C';
  const trackHex = darkMode ? '#1E293B' : '#C8E6C9';

  return (
    <div
      role="dialog"
      aria-label="PrepLingo Açılış Ekranı"
      style={{ backgroundColor: bgHex, color: textHex }}
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center select-none transition-all duration-150 ease-out ${
        isExiting ? 'scale-95 opacity-0 pointer-events-none' : 'scale-100 opacity-100'
      }`}
    >
      {/* Main Branding Container */}
      <div className="preplingo-splash-fade relative z-10 flex flex-col items-center text-center px-6 max-w-md mx-auto">
        {/* Prominent Vector SVG Logo with Gentle Float */}
        <div className="mb-6 relative">
          <div className="preplingo-splash-float">
            <AppLogo size={108} animate={false} />
          </div>
        </div>

        {/* Title: "PrepLingo" */}
        <h1
          style={{ color: textHex }}
          className="font-['Outfit'] font-extrabold text-4xl sm:text-5xl tracking-tight"
        >
          PrepLingo
        </h1>

        {/* Clean, Solid-Bordered Subtitle Card Directly Under Title */}
        <div
          style={{
            backgroundColor: surfaceHex,
            borderColor: borderHex,
          }}
          className="mt-4 px-5 py-3 rounded-2xl border flex items-start gap-2.5 text-center"
        >
          <p
            style={{ color: secondaryTextHex }}
            className="text-xs sm:text-sm font-semibold leading-relaxed"
          >
            Üniversite Hazırlık, YDS/IELTS/TOEFL ve Tüm İngilizce Öğrenenler İçin Sözlük &amp; Çalışma Platformu
          </p>
        </div>

        {/* Smooth 0% to 100% Continuous Loading Progress Bar (~1200ms + 150ms hold at 100%) */}
        <div className="mt-8 w-56 space-y-2">
          <div
            style={{ backgroundColor: trackHex, borderColor: borderHex }}
            className="w-full h-2.5 rounded-full overflow-hidden p-0.5 border"
          >
            <div
              style={{
                width: '100%',
                transform: `scaleX(${Math.max(0, Math.min(1, progress / 100))})`,
                transformOrigin: 'left center',
                backgroundColor: accentHex,
              }}
              className="h-full rounded-full will-change-transform"
            />
          </div>
          <div
            style={{ color: secondaryTextHex }}
            className="flex items-center justify-between text-[11px] font-mono px-0.5"
          >
            <span>Hazırlanıyor...</span>
            <span style={{ color: accentHex }} className="font-bold tabular-nums">
              %{Math.round(progress)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
