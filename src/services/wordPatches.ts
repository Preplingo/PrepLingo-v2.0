import { PartOfSpeech, WordEntry } from '../types';
import { toEnglishLower, toTurkishLower } from '../utils/turkishSearch';

export const WORD_PATCH_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbxs1VYyOUV_DqF6RchhN0VvSZ9FnNZuar4KZSXjP8VtIgI-PW8vbOc2KJYD9X9H7KZ5Kw/exec';

export const WORD_PATCHES_STORAGE_KEY = 'preplingo_word_patches_v1';
export const WORD_PATCHES_UPDATED_EVENT = 'preplingo:patches-updated';

const RECHECK_THROTTLE_MS = 30 * 1000; // 30 seconds minimum interval for visibilitychange / online rechecks
const FETCH_TIMEOUT_MS = 15000; // 15 seconds for Apps Script cold starts

export interface WordPatch {
  word: string;
  meaning: string;
  type: string;
  hide: boolean;
}

interface StoredWordPatchesCache {
  fetchedAt: number;
  patches: WordPatch[];
}

export function normalizePatchWordKey(word: string): string {
  return toEnglishLower((word || '').trim());
}

function sanitizePatchItem(raw: unknown): WordPatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.word !== 'string') return null;
  const word = candidate.word.trim();
  if (!word) return null;
  if (typeof candidate.meaning !== 'string') return null;
  if (typeof candidate.type !== 'string') return null;
  if (typeof candidate.hide !== 'boolean') return null;

  return {
    word,
    meaning: candidate.meaning.trim(),
    type: candidate.type.trim(),
    hide: candidate.hide,
  };
}

function sanitizePatchList(rawList: unknown[]): WordPatch[] {
  const deduped = new Map<string, WordPatch>();
  for (let i = 0; i < rawList.length; i++) {
    const clean = sanitizePatchItem(rawList[i]);
    if (!clean) continue;
    const key = normalizePatchWordKey(clean.word);
    if (!key) continue;
    deduped.set(key, clean);
  }
  return Array.from(deduped.values());
}

function computePatchSignature(patches: ReadonlyArray<WordPatch>): string {
  const canonical = patches
    .map((p) => ({
      k: normalizePatchWordKey(p.word),
      w: p.word,
      m: p.meaning,
      t: p.type,
      h: p.hide,
    }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  return JSON.stringify(canonical);
}

function buildCacheBustedPatchUrl(): string {
  const separator = WORD_PATCH_ENDPOINT.includes('?') ? '&' : '?';
  return `${WORD_PATCH_ENDPOINT}${separator}t=${Date.now()}`;
}

let patchMap = new Map<string, WordPatch>();
let patchList: WordPatch[] = [];
let currentPatchSignature = computePatchSignature([]);
let lastFetchedAt: number | null = null;
let lastCheckAttemptAt = 0;
let cacheHydrated = false;
let lifecycleListenersAttached = false;
let patchVersion = 0;
let inFlightRefresh: Promise<boolean> | null = null;

const listeners = new Set<() => void>();

function setMemoryPatches(
  patches: WordPatch[],
  fetchedAt: number | null,
  signature?: string
): void {
  const nextMap = new Map<string, WordPatch>();
  for (let i = 0; i < patches.length; i++) {
    const p = patches[i];
    const key = normalizePatchWordKey(p.word);
    if (key) {
      nextMap.set(key, p);
    }
  }
  patchMap = nextMap;
  patchList = patches;
  currentPatchSignature = signature ?? computePatchSignature(patches);
  lastFetchedAt = fetchedAt;
  patchVersion += 1;
}

function notifySubscribers(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  });
}

function hydrateCacheSync(): void {
  if (cacheHydrated) return;
  cacheHydrated = true;

  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(WORD_PATCHES_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<StoredWordPatchesCache> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.fetchedAt !== 'number' ||
      !Number.isFinite(parsed.fetchedAt) ||
      !Array.isArray(parsed.patches)
    ) {
      return;
    }

    const cleaned = sanitizePatchList(parsed.patches);
    setMemoryPatches(cleaned, parsed.fetchedAt);
  } catch (err) {
    console.warn('[wordPatches]', err);
  }
}

// Hydrate synchronously on module import so cached patches are active immediately (even offline)
hydrateCacheSync();

export function subscribeWordPatches(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWordPatchesVersion(): number {
  hydrateCacheSync();
  return patchVersion;
}

export function getWordPatchCount(): number {
  hydrateCacheSync();
  return patchMap.size;
}

export function getWordPatch(word: string): WordPatch | undefined {
  hydrateCacheSync();
  if (patchMap.size === 0 || !word) return undefined;
  const key = normalizePatchWordKey(word);
  return key ? patchMap.get(key) : undefined;
}

export function isWordHiddenByPatch(word: string): boolean {
  const patch = getWordPatch(word);
  return Boolean(patch && patch.hide === true);
}

export function getAllWordPatches(): ReadonlyArray<WordPatch> {
  hydrateCacheSync();
  return patchList;
}

function mapPatchTypeFields(rawType: string): {
  partOfSpeech: PartOfSpeech;
  shortType: PartOfSpeech;
  label: string;
} {
  const trimmed = rawType.trim();
  const lower = toTurkishLower(trimmed);

  if (lower === 'fiil' || lower === 'verb' || lower === 'v') {
    return { partOfSpeech: 'verb', shortType: 'verb', label: 'Fiil' };
  }
  if (lower === 'isim' || lower === 'ad' || lower === 'noun' || lower === 'n') {
    return { partOfSpeech: 'noun', shortType: 'noun', label: 'İsim' };
  }
  if (lower === 'sıfat' || lower === 'sifat' || lower === 'adjective' || lower === 'adj') {
    return { partOfSpeech: 'adjective', shortType: 'adj', label: 'Sıfat' };
  }
  if (lower === 'zarf' || lower === 'belirteç' || lower === 'adverb' || lower === 'adv') {
    return { partOfSpeech: 'adverb', shortType: 'adv', label: 'Zarf' };
  }
  if (lower === 'edat' || lower === 'ilgeç' || lower === 'preposition' || lower === 'prep') {
    return { partOfSpeech: 'preposition', shortType: 'preposition', label: 'Edat' };
  }
  if (lower === 'bağlaç' || lower === 'baglac' || lower === 'conjunction' || lower === 'conj') {
    return { partOfSpeech: 'conjunction', shortType: 'conjunction', label: 'Bağlaç' };
  }

  return {
    partOfSpeech: trimmed as PartOfSpeech,
    shortType: trimmed as PartOfSpeech,
    label: trimmed,
  };
}

/**
 * Applies an active live patch to a WordEntry without mutating the original object:
 * - Returns null when patch.hide === true
 * - Overrides meaning/trMeaning when patch.meaning is non-empty
 * - Overrides partOfSpeech/type/posLabel/offlinePosLabel when patch.type is non-empty
 * - Preserves all other fields (examples, CEFR level, audio, source/layer, favorite state, etc.)
 */
export function applyPatchToWordEntry(entry: WordEntry): WordEntry | null {
  const patch = getWordPatch(entry.word);
  if (!patch) return entry;
  if (patch.hide) return null;
  if (!patch.meaning && !patch.type) return entry;

  const updated: WordEntry = { ...entry, isPatched: true };

  if (patch.meaning) {
    updated.trMeaning = patch.meaning;
    updated.meaning = patch.meaning;
  }

  if (patch.type) {
    const mapped = mapPatchTypeFields(patch.type);
    updated.partOfSpeech = mapped.partOfSpeech;
    updated.type = mapped.shortType;
    updated.posLabel = mapped.label;
    if (entry.isOfflineDict || entry.offlinePosLabel !== undefined) {
      updated.offlinePosLabel = mapped.label;
    }
  }

  return updated;
}

function dispatchPatchesUpdatedEvent(count: number): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(
      new CustomEvent(WORD_PATCHES_UPDATED_EVENT, {
        detail: { version: patchVersion, count },
      })
    );
  } catch {
    // Ignore environments without CustomEvent support
  }
}

function attachPatchLifecycleListeners(): void {
  if (lifecycleListenersAttached || typeof window === 'undefined') return;
  lifecycleListenersAttached = true;

  const triggerThrottledRefresh = () => {
    refreshWordPatches({ force: false }).catch(() => {});
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        triggerThrottledRefresh();
      }
    });
  }

  window.addEventListener('online', () => {
    triggerThrottledRefresh();
  });
}

/**
 * Fetches live word patches from Google Sheets without custom headers (no CORS preflight),
 * appends a cache-busting ?t=Date.now() query param, validates { ok: true, patches: [...] },
 * compares against the active canonical signature, and only rebuilds/notifies/dispatches
 * 'preplingo:patches-updated' when actual patch content changed.
 */
export function refreshWordPatches(options?: { force?: boolean }): Promise<boolean> {
  hydrateCacheSync();

  if (typeof window === 'undefined') {
    return Promise.resolve(false);
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!isOnline) {
    return Promise.resolve(false);
  }

  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  const force = Boolean(options?.force);
  const nowStart = Date.now();
  if (!force && lastCheckAttemptAt > 0 && nowStart - lastCheckAttemptAt < RECHECK_THROTTLE_MS) {
    return Promise.resolve(false);
  }

  lastCheckAttemptAt = nowStart;

  inFlightRefresh = (async (): Promise<boolean> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
      : null;

    try {
      const response = await fetch(buildCacheBustedPatchUrl(), {
        method: 'GET',
        cache: 'no-store',
        redirect: 'follow',
        signal: controller?.signal,
      });

      if (!response.ok) {
        lastCheckAttemptAt = 0;
        return false;
      }

      const data = await response.json();
      if (!data || data.ok !== true || !Array.isArray(data.patches)) {
        lastCheckAttemptAt = 0;
        return false;
      }

      const cleaned = sanitizePatchList(data.patches);
      const nextSignature = computePatchSignature(cleaned);
      const now = Date.now();

      if (nextSignature === currentPatchSignature) {
        lastFetchedAt = now;
        return false;
      }

      const cachePayload: StoredWordPatchesCache = {
        fetchedAt: now,
        patches: cleaned,
      };

      try {
        window.localStorage.setItem(WORD_PATCHES_STORAGE_KEY, JSON.stringify(cachePayload));
      } catch (err) {
        console.warn('[wordPatches]', err);
      }

      setMemoryPatches(cleaned, now, nextSignature);
      notifySubscribers();
      dispatchPatchesUpdatedEvent(cleaned.length);
      return true;
    } catch (err) {
      // Reset throttle timestamp on error/timeout so the next trigger can retry; keep localStorage fallback untouched
      lastCheckAttemptAt = 0;
      console.warn('[wordPatches]', err);
      return false;
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

/**
 * Initializes live word patches:
 * 1. Hydrates cached patches synchronously from localStorage (works offline immediately)
 * 2. Registers visibilitychange (visible) & online throttled background rechecks (min 30s interval)
 * 3. Always performs an immediate background live fetch on startup when online (no TTL lock)
 * 4. Preserves existing localStorage cache untouched on any network/timeout/JSON error
 */
export function initWordPatches(): Promise<void> {
  hydrateCacheSync();
  attachPatchLifecycleListeners();
  return refreshWordPatches({ force: true }).then(() => undefined);
}
