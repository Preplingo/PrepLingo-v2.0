import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, PlusSquare, CheckCircle2, Menu, X, Smartphone } from 'lucide-react';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

interface WindowWithCapacitor extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
  };
}

interface PWAInstallButtonProps {
  compact?: boolean;
}

const isHiddenInstallEnvironment = (): boolean => {
  if (typeof window === 'undefined') return true;
  try {
    const cap = (window as WindowWithCapacitor).Capacitor;
    if (cap?.isNativePlatform?.() === true) {
      return true;
    }
  } catch {
    // ignore
  }
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = (window.navigator as NavigatorWithStandalone).standalone === true;
  return standaloneMedia || iosStandalone;
};

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [shouldHide, setShouldHide] = useState<boolean>(() => isHiddenInstallEnvironment());
  const [showIOSGuide, setShowIOSGuide] = useState<boolean>(false);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.classList.contains('dark');
  });
  const showIOSGuideRef = useRef<boolean>(showIOSGuide);

  useEffect(() => {
    showIOSGuideRef.current = showIOSGuide;
    if (showIOSGuide) {
      notifyOverlayOpened();
    }
  }, [showIOSGuide]);

  // Register iOS guide modal with the single centralized back-button manager
  useEffect(() => {
    return registerBackHandler(() => {
      if (showIOSGuideRef.current) {
        setShowIOSGuide(false);
        return true;
      }
      return false;
    });
  }, []);

  // Track live dark/light theme from document root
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
    if (typeof window === 'undefined') return;

    const syncVisibility = () => {
      setShouldHide(isHiddenInstallEnvironment());
    };

    syncVisibility();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setShouldHide(true);
    };

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery?.addEventListener?.('change', syncVisibility);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery?.removeEventListener?.('change', syncVisibility);
    };
  }, []);

  useEffect(() => {
    if (!showIOSGuide) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowIOSGuide(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showIOSGuide]);

  if (shouldHide) return null;

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setDeferredPrompt(null);
        }
        return;
      } catch {
        // Fallback to iOS 26 Safari guide modal if native prompt fails
      }
    }

    setShowIOSGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        style={{
          backgroundColor: isDarkMode ? '#0F172A' : '#E2F0D9',
          color: isDarkMode ? '#6EE7B7' : '#0E2F0E',
          borderColor: isDarkMode ? '#059669' : '#81C784',
        }}
        className="min-h-[34px] min-w-[34px] sm:min-h-[40px] sm:min-w-[40px] px-2 sm:px-3 py-1.5 rounded-xl text-xs font-bold border hover:opacity-90 active:scale-95 flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0"
        title="PrepLingo'yu İndir / Ana Ekrana Ekle"
        aria-label="PrepLingo uygulamasını indir veya ana ekrana ekle"
      >
        <Download
          width={15}
          height={15}
          stroke={isDarkMode ? '#34D399' : '#2E7D32'}
          fill="none"
          className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
        />
        <span className={compact ? 'hidden sm:inline' : 'inline'}>İndir</span>
      </button>

      {showIOSGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="preplingo-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              style={{
                backgroundColor: isDarkMode ? '#1E293B' : '#FFFFFF',
                borderColor: isDarkMode ? '#334155' : '#B4C6A6',
                color: isDarkMode ? '#F8FAFC' : '#0E2F0E',
              }}
              className="relative w-full max-w-md rounded-3xl p-5 sm:p-6 border-2 space-y-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className={`absolute top-3 right-3 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'text-[#cbd5e1] hover:text-[#ffffff] hover:bg-[#334155]'
                    : 'text-[#475569] hover:text-[#0f172a] hover:bg-[#f1f5f9]'
                }`}
                aria-label="Kapat"
                title="Kapat"
              >
                <X width={20} height={20} stroke="currentColor" fill="none" className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 pr-10">
                <div
                  style={{
                    backgroundColor: isDarkMode ? '#064E3B' : '#E2F0D9',
                    borderColor: isDarkMode ? '#10B981' : '#81C784',
                  }}
                  className="w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0"
                >
                  <Smartphone
                    width={20}
                    height={20}
                    stroke={isDarkMode ? '#34D399' : '#2E7D32'}
                    fill="none"
                    className="w-5 h-5"
                  />
                </div>
                <div>
                  <h3
                    id="ios-install-title"
                    className={`font-bold font-['Outfit'] text-sm sm:text-base leading-snug ${
                      isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                    }`}
                  >
                    iPhone / iPad Ana Ekrana Ekleme (iOS 26)
                  </h3>
                  <p
                    className={`text-xs mt-0.5 ${
                      isDarkMode ? 'text-[#94a3b8]' : 'text-[#2d4a2d]'
                    }`}
                  >
                    Safari üzerinden tam ekran ve çevrimdışı kurulum
                  </p>
                </div>
              </div>

              <ol className="space-y-2.5 text-xs sm:text-sm leading-relaxed">
                <li
                  style={{
                    backgroundColor: isDarkMode ? '#0F172A' : '#F3F9EF',
                    borderColor: isDarkMode ? '#334155' : '#B4C6A6',
                  }}
                  className="flex items-start gap-3 p-3.5 rounded-2xl border"
                >
                  <div
                    style={{
                      backgroundColor: isDarkMode ? '#1E293B' : '#FFFFFF',
                      borderColor: isDarkMode ? '#475569' : '#81C784',
                    }}
                    className="w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 mt-0.5"
                  >
                    <Menu
                      width={15}
                      height={15}
                      stroke={isDarkMode ? '#34D399' : '#2E7D32'}
                      fill="none"
                      className="w-4 h-4"
                    />
                  </div>
                  <span className={isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'}>
                    <strong className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      Adım 1:{' '}
                    </strong>
                    Safari ekranının alt sol köşesindeki üç çizgili/noktalı{' '}
                    <strong className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      &ldquo;Sayfa Menüsü&rdquo;
                    </strong>{' '}
                    simgesine dokunun.
                  </span>
                </li>

                <li
                  style={{
                    backgroundColor: isDarkMode ? '#0F172A' : '#F3F9EF',
                    borderColor: isDarkMode ? '#334155' : '#B4C6A6',
                  }}
                  className="flex items-start gap-3 p-3.5 rounded-2xl border"
                >
                  <div
                    style={{
                      backgroundColor: isDarkMode ? '#1E293B' : '#FFFFFF',
                      borderColor: isDarkMode ? '#475569' : '#81C784',
                    }}
                    className="w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 mt-0.5"
                  >
                    <Share
                      width={15}
                      height={15}
                      stroke={isDarkMode ? '#60A5FA' : '#2E7D32'}
                      fill="none"
                      className="w-4 h-4"
                    />
                  </div>
                  <span className={isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'}>
                    <strong className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      Adım 2:{' '}
                    </strong>
                    Açılan menüden{' '}
                    <strong className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      &ldquo;Paylaş&rdquo;
                    </strong>{' '}
                    seçeneğine dokunun, ardından listeyi yukarı kaydırıp{' '}
                    <strong className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      &ldquo;Ana Ekrana Ekle&rdquo;
                    </strong>{' '}
                    butonuna basın.
                  </span>
                </li>

                <li
                  style={{
                    backgroundColor: isDarkMode ? '#0F172A' : '#F3F9EF',
                    borderColor: isDarkMode ? '#334155' : '#B4C6A6',
                  }}
                  className="flex items-start gap-3 p-3.5 rounded-2xl border"
                >
                  <div
                    style={{
                      backgroundColor: isDarkMode ? '#1E293B' : '#FFFFFF',
                      borderColor: isDarkMode ? '#475569' : '#81C784',
                    }}
                    className="w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 mt-0.5"
                  >
                    <PlusSquare
                      width={15}
                      height={15}
                      stroke={isDarkMode ? '#34D399' : '#2E7D32'}
                      fill="none"
                      className="w-4 h-4"
                    />
                  </div>
                  <span className={isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'}>
                    <strong className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      Adım 3:{' '}
                    </strong>
                    Sağ üstteki{' '}
                    <strong className={isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'}>
                      &ldquo;Ekle&rdquo;
                    </strong>{' '}
                    onayına dokunarak PrepLingo&apos;yu tam ekran ve çevrimdışı uygulama olarak kullanın.
                  </span>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                style={{
                  backgroundColor: isDarkMode ? '#4F46E5' : '#388E3C',
                  color: '#FFFFFF',
                }}
                className="legacy-btn-green w-full min-h-[44px] py-2.5 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99]"
              >
                <CheckCircle2 width={16} height={16} stroke="#FFFFFF" fill="none" className="w-4 h-4" />
                <span>Anladım</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
