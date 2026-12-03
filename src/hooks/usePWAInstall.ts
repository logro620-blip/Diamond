import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface UsePWAInstallOptions {
  storeSlug?: string;
}

export function usePWAInstall(options: UsePWAInstallOptions = {}) {
  const storeSlug = (options.storeSlug ?? '').trim();
  const isIsolatedStore = storeSlug.length > 0;

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isInsideMainStandalone, setIsInsideMainStandalone] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;

    const urlHasStorePwaParam =
      new URLSearchParams(window.location.search).get('pwa') === '1';

    let storeMarkedInstalled = false;
    if (isIsolatedStore) {
      try {
        storeMarkedInstalled =
          localStorage.getItem(`buku-harian-store-${storeSlug}-installed`) === '1';
      } catch {
        storeMarkedInstalled = false;
      }
    }

    if (!isIsolatedStore) {
      setIsInstalled(isStandalone);
      setIsInsideMainStandalone(false);
    } else if (isStandalone && (urlHasStorePwaParam || storeMarkedInstalled)) {
      setIsInstalled(true);
      setIsInsideMainStandalone(false);
    } else if (isStandalone) {
      // Opened an isolated store URL from inside the main DIAMOND standalone PWA
      setIsInstalled(false);
      setIsInsideMainStandalone(true);
    } else {
      setIsInstalled(false);
      setIsInsideMainStandalone(false);
    }

    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      if (isIsolatedStore) {
        try {
          localStorage.setItem(`buku-harian-store-${storeSlug}-installed`, '1');
        } catch {
          // Ignore storage errors
        }
      }
      setIsInstalled(true);
      setIsInsideMainStandalone(false);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [isIsolatedStore, storeSlug]);

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      if (isIsolatedStore) {
        try {
          localStorage.setItem(`buku-harian-store-${storeSlug}-installed`, '1');
        } catch {
          // Ignore storage errors
        }
      }
      setIsInstalled(true);
      setIsInsideMainStandalone(false);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isInsideMainStandalone,
    isIOS,
    install,
  };
}
