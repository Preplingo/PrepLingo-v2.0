import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  CheckCircle2,
  X,
  Smartphone,
  Copy,
  Check,
  Monitor,
  Globe,
} from 'lucide-react';
import { registerBackHandler, notifyOverlayOpened } from '../utils/backButtonGuard';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

interface NavigatorWithExtras extends Navigator {
  standalone?: boolean;
  userAgentData?: {
    brands?: Array<{ brand: string; version: string }>;
  };
}

interface WindowWithCapacitor extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
  };
}

interface PWAInstallButtonProps {
  compact?: boolean;
}

type InstallModalMode =
  | 'already_installed'
  | 'ios_safari'
  | 'android_other_browser'
  | 'android_chrome_manual'
  | 'desktop_other'
  | null;

const isStandaloneMode = (): boolean => {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = (window.navigator as NavigatorWithExtras).standalone === true;
  const isTwa =
    typeof document !== 'undefined' &&
    typeof document.referrer === 'string' &&
    document.referrer.startsWith('android-app://');
  return standaloneMedia || iosStandalone || isTwa;
};

const isNativeCapacitorApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as WindowWithCapacitor).Capacitor;
    return cap?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
};

const detectDeviceAndBrowser = () => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isStandalone: false,
      isIOS: false,
      isAndroid: false,
      isInAppBrowser: false,
      isOtherAndroidBrowser: false,
    };
  }

  const nav = navigator as NavigatorWithExtras;
  const ua = nav.userAgent || '';

  const isStandalone = isStandaloneMode();

  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);

  const isAndroid = /Android/i.test(ua);

  const isInAppBrowser =
    /WhatsApp|Instagram|FBAN|FBAV|Line|TikTok|; wv\)/i.test(ua);

  const uaBrands = nav.userAgentData?.brands;
  const isNonChromeBrand =
    Array.isArray(uaBrands) &&
    uaBrands.length > 0 &&
    !uaBrands.some((entry) => entry.brand === 'Google Chrome');

  const isOtherAndroidBrowser =
    isAndroid &&
    (/Hola|OPR|Opera|Firefox|FxiOS|EdgA|SamsungBrowser|HuaweiBrowser|MiuiBrowser|YaBrowser|UCBrowser|DuckDuckGo/i.test(
      ua
    ) ||
      isInAppBrowser ||
      !/Chrome\//i.test(ua) ||
      isNonChromeBrand);

  return {
    isStandalone,
    isIOS,
    isAndroid,
    isInAppBrowser,
    isOtherAndroidBrowser,
  };
};

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [shouldHide, setShouldHide] = useState<boolean>(
    () => isNativeCapacitorApp() || isStandaloneMode()
  );
  const [modalMode, setModalMode] = useState<InstallModalMode>(null);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.classList.contains('dark');
  });

  const modalOpenRef = useRef<boolean>(modalMode !== null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const isOpen = modalMode !== null;
    modalOpenRef.current = isOpen;
    if (isOpen) {
      notifyOverlayOpened();
    } else {
      setLinkCopied(false);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    }
  }, [modalMode]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  // Register install guide modal with the single centralized back-button manager
  useEffect(() => {
    return registerBackHandler(() => {
      if (modalOpenRef.current) {
        setModalMode(null);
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
      setShouldHide(isNativeCapacitorApp() || isStandaloneMode());
    };

    syncVisibility();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setModalMode(null);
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
    if (!modalMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalMode(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalMode]);

  if (shouldHide) return null;

  const handleInstallClick = async () => {
    const env = detectDeviceAndBrowser();

    // 1. Already installed / standalone mode
    if (env.isStandalone) {
      setModalMode('already_installed');
      return;
    }

    // 2. Native beforeinstallprompt available
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setDeferredPrompt(null);
        }
        return;
      } catch {
        // Fall through to accurate device/browser-specific instructions
      }
    }

    // 3. iOS devices -> Safari guidance ONLY on iOS
    if (env.isIOS) {
      setModalMode('ios_safari');
      return;
    }

    // 4. Android non-Chrome / in-app browsers -> open in Google Chrome + copy link
    if (env.isAndroid && env.isOtherAndroidBrowser) {
      setModalMode('android_other_browser');
      return;
    }

    // 5. Android Chrome when native prompt has not fired yet
    if (env.isAndroid) {
      setModalMode('android_chrome_manual');
      return;
    }

    // 6. Desktop / other devices
    setModalMode('desktop_other');
  };

  const handleCopyCurrentUrl = async () => {
    if (typeof window === 'undefined') return;
    const url = window.location.href;
    let copied = false;

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.left = '-9999px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        textarea.setSelectionRange(0, url.length);
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setLinkCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setLinkCopied(false);
      }, 2000);
    }
  };

  const getModalContent = () => {
    switch (modalMode) {
      case 'already_installed':
        return {
          title: 'Uygulama Zaten Kurulu',
          body: 'Uygulama zaten ana ekranınıza eklenmiş.',
          icon: (
            <CheckCircle2
              width={20}
              height={20}
              stroke={isDarkMode ? '#34D399' : '#2E7D32'}
              fill="none"
              className="w-5 h-5"
            />
          ),
          showCopyButton: false,
          closeLabel: 'Tamam',
        };
      case 'ios_safari':
        return {
          title: "iPhone / iPad'e Yükle",
          body: "iPhone/iPad'de yüklemek için bağlantıyı Safari ile açın, alt kısımdaki Paylaş → Ana Ekrana Ekle adımlarını izleyin.",
          icon: (
            <Smartphone
              width={20}
              height={20}
              stroke={isDarkMode ? '#34D399' : '#2E7D32'}
              fill="none"
              className="w-5 h-5"
            />
          ),
          showCopyButton: false,
          closeLabel: 'Tamam',
        };
      case 'android_other_browser':
        return {
          title: "Google Chrome'da Açın",
          body: 'Şu an farklı bir tarayıcıdasınız. Uygulamayı telefonunuza sorunsuz yüklemek için bu bağlantıyı Google Chrome tarayıcısında açın.',
          icon: (
            <Globe
              width={20}
              height={20}
              stroke={isDarkMode ? '#34D399' : '#2E7D32'}
              fill="none"
              className="w-5 h-5"
            />
          ),
          showCopyButton: true,
          closeLabel: 'Kapat',
        };
      case 'android_chrome_manual':
        return {
          title: 'Ana Ekrana Ekle',
          body: 'Yüklemek için sağ üstteki üç nokta (⋮) menüsüne dokunup Uygulamayı yükle veya Ana ekrana ekle seçeneğini seçin.',
          icon: (
            <Smartphone
              width={20}
              height={20}
              stroke={isDarkMode ? '#34D399' : '#2E7D32'}
              fill="none"
              className="w-5 h-5"
            />
          ),
          showCopyButton: false,
          closeLabel: 'Tamam',
        };
      case 'desktop_other':
      default:
        return {
          title: 'Uygulamayı Yükle',
          body: "Yüklemek için tarayıcınızın adres çubuğundaki yükle simgesini veya Google Chrome'u kullanın.",
          icon: (
            <Monitor
              width={20}
              height={20}
              stroke={isDarkMode ? '#34D399' : '#2E7D32'}
              fill="none"
              className="w-5 h-5"
            />
          ),
          showCopyButton: false,
          closeLabel: 'Tamam',
        };
    }
  };

  const modalContent = modalMode ? getModalContent() : null;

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

      {modalMode &&
        modalContent &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-modal-title"
            className="preplingo-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setModalMode(null)}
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
                onClick={() => setModalMode(null)}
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
                  {modalContent.icon}
                </div>
                <h3
                  id="pwa-install-modal-title"
                  className={`font-bold font-['Outfit'] text-sm sm:text-base leading-snug ${
                    isDarkMode ? 'text-[#f8fafc]' : 'text-[#0e2f0e]'
                  }`}
                >
                  {modalContent.title}
                </h3>
              </div>

              <div
                style={{
                  backgroundColor: isDarkMode ? '#0F172A' : '#F3F9EF',
                  borderColor: isDarkMode ? '#334155' : '#B4C6A6',
                }}
                className="p-4 rounded-2xl border"
              >
                <p
                  className={`text-xs sm:text-sm leading-relaxed ${
                    isDarkMode ? 'text-[#cbd5e1]' : 'text-[#2d4a2d]'
                  }`}
                >
                  {modalContent.body}
                </p>
              </div>

              <div className="flex flex-col gap-2">
                {modalContent.showCopyButton && (
                  <button
                    type="button"
                    onClick={handleCopyCurrentUrl}
                    style={{
                      backgroundColor: linkCopied
                        ? '#15803d'
                        : isDarkMode
                        ? '#059669'
                        : '#16a34a',
                      color: '#FFFFFF',
                    }}
                    className="legacy-btn-green w-full min-h-[44px] py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99]"
                  >
                    {linkCopied ? (
                      <>
                        <Check width={16} height={16} stroke="#FFFFFF" fill="none" className="w-4 h-4 shrink-0" />
                        <span>Kopyalandı! Chrome&apos;a yapıştırın</span>
                      </>
                    ) : (
                      <>
                        <Copy width={16} height={16} stroke="#FFFFFF" fill="none" className="w-4 h-4 shrink-0" />
                        <span>Bağlantıyı Kopyala</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  style={
                    modalContent.showCopyButton
                      ? {
                          backgroundColor: isDarkMode ? '#0F172A' : '#F1F5F9',
                          color: isDarkMode ? '#E2E8F0' : '#0F172A',
                          borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                        }
                      : {
                          backgroundColor: isDarkMode ? '#4F46E5' : '#388E3C',
                          color: '#FFFFFF',
                        }
                  }
                  className={`${
                    modalContent.showCopyButton ? 'border' : 'legacy-btn-green'
                  } w-full min-h-[44px] py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99]`}
                >
                  {!modalContent.showCopyButton && (
                    <CheckCircle2
                      width={16}
                      height={16}
                      stroke="#FFFFFF"
                      fill="none"
                      className="w-4 h-4 shrink-0"
                    />
                  )}
                  <span>{modalContent.closeLabel}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
