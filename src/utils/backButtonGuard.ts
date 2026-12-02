// Centralized LIFO registry for closing open overlays/pop-ups/detail cards from App.tsx's single popstate handler.
// Contains zero History API / popstate calls; all history guard logic lives exclusively in App.tsx.

export type BackButtonHandler = () => boolean;
type OverlayOpenedListener = () => void;

const backHandlers: BackButtonHandler[] = [];
const overlayOpenedListeners = new Set<OverlayOpenedListener>();

export function registerBackHandler(handler: BackButtonHandler): () => void {
  backHandlers.push(handler);
  return () => {
    const idx = backHandlers.lastIndexOf(handler);
    if (idx !== -1) {
      backHandlers.splice(idx, 1);
    }
  };
}

export function runBackHandlers(): boolean {
  for (let i = backHandlers.length - 1; i >= 0; i--) {
    try {
      if (backHandlers[i]()) {
        return true;
      }
    } catch {
      // Ignore individual handler failures so the guard stays responsive
    }
  }
  return false;
}

export function subscribeOverlayOpened(listener: OverlayOpenedListener): () => void {
  overlayOpenedListeners.add(listener);
  return () => {
    overlayOpenedListeners.delete(listener);
  };
}

export function notifyOverlayOpened(): void {
  overlayOpenedListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore
    }
  });
}
