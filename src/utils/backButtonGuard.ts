// Centralized LIFO registry for Layer 1 Back Button handlers (modals, pop-ups, detail drawers).
// Each handler returns `true` if it dismissed an active overlay/pop-up, or `false` if nothing was open.

export type BackButtonHandler = () => boolean;

const backHandlers: BackButtonHandler[] = [];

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
      // Ignore individual handler failures so safety guard always stays responsive
    }
  }
  return false;
}
