import { z } from "zod";
import type { Place } from "@/domain/types";
import { isInRio, normalizePlaceName, RIO_BOUNDS } from "./places";

export type PlaceGeocoder = (query: string, signal?: AbortSignal) => Promise<Place | undefined>;

export type NominatimOptions = {
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  baseUrl?: string;
  userAgent?: string;
  cacheTtlMs?: number;
  missTtlMs?: number;
  maxCacheEntries?: number;
  minIntervalMs?: number;
  now?: () => number;
  log?: (line: string) => void;
};

const DEFAULT_BASE_URL = "https://nominatim.openstreetmap.org/search";
const DEFAULT_TIMEOUT_MS = 2500;
const DEFAULT_USER_AGENT = "KoeRio/1.0 (+https://hackathon-builders-day.vercel.app)";
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MISS_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_CACHE_ENTRIES = 500;
const DEFAULT_MIN_INTERVAL_MS = 1100;

const coordinateSchema = z.union([z.string(), z.number()]).transform((value, ctx) => {
  if (typeof value === "string" && value.trim() === "") {
    ctx.addIssue({ code: "custom", message: "Coordenada vazia" });
    return z.NEVER;
  }
  const parsed = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(parsed)) {
    ctx.addIssue({ code: "custom", message: "Coordenada inválida" });
    return z.NEVER;
  }
  return parsed;
});

const nominatimItemSchema = z.object({
  lat: coordinateSchema,
  lon: coordinateSchema,
  name: z.string().nullish(),
  display_name: z.string().nullish(),
});

const nominatimResponseSchema = z.array(nominatimItemSchema);
type NominatimItem = z.infer<typeof nominatimItemSchema>;

function pickRioPlace(items: readonly NominatimItem[], fallbackName: string): Place | undefined {
  for (const item of items) {
    const location = { lat: item.lat, lng: item.lon };
    if (!isInRio(location)) continue;
    const fromName = item.name?.trim();
    const fromDisplay = item.display_name?.split(",")[0]?.trim();
    const name = fromName || fromDisplay || fallbackName;
    return { name, location };
  }
  return undefined;
}

/** Valida a resposta `jsonv2` do Nominatim e devolve o primeiro resultado válido dentro do Rio. */
export function parseNominatimResults(raw: unknown, fallbackName: string): Place | undefined {
  const parsed = nominatimResponseSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  return pickRioPlace(parsed.data, fallbackName);
}

function buildSearchUrl(baseUrl: string, trimmedQuery: string): string {
  const q = /\brio\s+de\s+janeiro\b/i.test(trimmedQuery) ? trimmedQuery : `${trimmedQuery}, Rio de Janeiro`;
  const url = new URL(baseUrl);
  url.searchParams.set("q", q);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("viewbox", `${RIO_BOUNDS.west},${RIO_BOUNDS.north},${RIO_BOUNDS.east},${RIO_BOUNDS.south}`);
  url.searchParams.set("bounded", "1");
  url.searchParams.set("limit", "3");
  url.searchParams.set("countrycodes", "br");
  url.searchParams.set("accept-language", "pt-BR");
  return url.toString();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

type CacheEntry = { place: Place | undefined; expiresAt: number };

/** Geocoder OpenStreetMap Nominatim restrito ao município do Rio, com cache, dedupe e limite de 1 req/s. */
export function createNominatimGeocoder(options: NominatimOptions = {}): PlaceGeocoder {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const missTtlMs = options.missTtlMs ?? DEFAULT_MISS_TTL_MS;
  const maxCacheEntries = options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());
  const log = options.log;

  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<Place | undefined>>();
  let queue: Promise<void> = Promise.resolve();
  let lastRequestAt = -Infinity;

  function readCache(key: string): { hit: true; place: Place | undefined } | { hit: false } {
    const entry = cache.get(key);
    if (!entry) return { hit: false };
    if (entry.expiresAt > now()) return { hit: true, place: entry.place };
    cache.delete(key);
    return { hit: false };
  }

  function writeCache(key: string, place: Place | undefined, ttlMs: number): void {
    if (maxCacheEntries <= 0 || ttlMs <= 0) return;
    cache.delete(key);
    while (cache.size >= maxCacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(key, { place, expiresAt: now() + ttlMs });
  }

  function enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const run = async (): Promise<T> => {
      if (signal?.aborted) throw signal.reason ?? new Error("aborted");
      if (minIntervalMs > 0) {
        const waitMs = lastRequestAt + minIntervalMs - now();
        if (waitMs > 0) await sleep(waitMs, signal);
      }
      lastRequestAt = now();
      return task();
    };
    const next = queue.then(run, run);
    queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  return async (query: string, signal?: AbortSignal): Promise<Place | undefined> => {
    const trimmed = query.trim();
    const key = normalizePlaceName(trimmed);
    if (key.length < 3) return undefined;
    if (signal?.aborted) return undefined;

    const cached = readCache(key);
    if (cached.hit) return cached.place;

    if (!signal) {
      const existing = inFlight.get(key);
      if (existing) return existing;
    }

    const request = enqueue(async () => {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const response = await fetchFn(buildSearchUrl(baseUrl, trimmed), {
        headers: {
          "user-agent": userAgent,
          accept: "application/json",
        },
        signal: combinedSignal,
        cache: "no-store",
      });
      if (!response.ok) {
        log?.(`geocoding nominatim http ${response.status}`);
        return undefined;
      }
      const raw: unknown = await response.json();
      const parsed = nominatimResponseSchema.safeParse(raw);
      if (!parsed.success) {
        log?.("geocoding nominatim payload inválido");
        return undefined;
      }
      const place = pickRioPlace(parsed.data, trimmed);
      writeCache(key, place, place ? cacheTtlMs : missTtlMs);
      return place;
    }, signal)
      .catch((error: unknown) => {
        const kind = error instanceof Error ? error.name : "erro";
        log?.(`geocoding nominatim falhou (${kind})`);
        return undefined;
      })
      .finally(() => {
        if (!signal && inFlight.get(key) === request) inFlight.delete(key);
      });

    if (!signal) inFlight.set(key, request);
    return request;
  };
}

let defaultGeocoder: PlaceGeocoder | undefined;

export function getDefaultGeocoder(): PlaceGeocoder {
  if (!defaultGeocoder) defaultGeocoder = createNominatimGeocoder();
  return defaultGeocoder;
}
