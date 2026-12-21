import { PartOfSpeech, WordEntry } from '../types';

export const WORD_PATCH_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbxs1VYyOUV_DqF6RchhN0VvSZ9FnNZuar4KZSXjP8VtIgI-PW8vbOc2KJYD9X9H7KZ5Kw/exec';

export const WORD_PATCHES_STORAGE_KEY = 'preplingo_word_patches_v1';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const EMPTY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes when cached patches array is empty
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
  return (word || '').trim().toLocaleLowerCase('en-US');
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

let patchMap = new Map<string, WordPatch>();
let patchList: WordPatch[] = [];
let lastFetchedAt: number | null = null;
let cacheHydrated = false;
let patchVersion = 0;
let inFlightRefresh: Promise<void> | null = null;

const listeners = new Set<() => void>();

function setMemoryPatches(patches: WordPatch[], fetchedAt: number | null): void {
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
  const lower = trimmed.toLocaleLowerCase('tr-TR');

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

  const updated: WordEntry = { ...entry };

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

/**
 * Initializes live word patches:
 * 1. Hydrates cached patches synchronously from localStorage (works offline immediately)
 * 2. If online AND (cache is empty OR older than 6 hours), fetches fresh patches in background
 *    using a plain CORS GET request (no mode: 'no-cors', no custom headers, 8s AbortController timeout)
 * 3. Preserves existing localStorage cache untouched on any network/timeout/JSON error
 */
export function initWordPatches(): Promise<void> {
  hydrateCacheSync();

  if (typeof window === 'undefined') {
    return Promise.resolve();
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!isOnline) {
    return Promise.resolve();
  }

  const effectiveTtl = patchList.length === 0 ? EMPTY_CACHE_TTL_MS : CACHE_TTL_MS;
  const isCacheEmptyOrStale =
    lastFetchedAt === null || Date.now() - lastFetchedAt >= effectiveTtl;
  if (!isCacheEmptyOrStale) {
    return Promise.resolve();
  }

  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
      : null;

    try {
      const response = await fetch(WORD_PATCH_ENDPOINT, {
        method: 'GET',
        cache: 'no-store',
        redirect: 'follow',
        signal: controller?.signal,
      });

      if (!response.ok) return;

      const data = await response.json();
      if (!data || data.ok !== true || !Array.isArray(data.patches)) {
        return;
      }

      const cleaned = sanitizePatchList(data.patches);
      const now = Date.now();
      const cachePayload: StoredWordPatchesCache = {
        fetchedAt: now,
        patches: cleaned,
      };

      try {
        window.localStorage.setItem(WORD_PATCHES_STORAGE_KEY, JSON.stringify(cachePayload));
      } catch (err) {
        console.warn('[wordPatches]', err);
      }

      setMemoryPatches(cleaned, now);
      notifySubscribers();
    } catch (err) {
      // Silently keep previous localStorage cache & memory state on network/timeout/JSON failure
      console.warn('[wordPatches]', err);
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}
