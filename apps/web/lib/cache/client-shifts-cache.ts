import type { ClientShiftCode } from "@reachinternational/types";
import {
  normalizeClientShiftConfig,
  type ClientShiftConfig,
  type ShiftEntryFleetContextPayload,
} from "@/lib/operations/shift-entry-context";

export type { ClientShiftConfig, ShiftEntryFleetContextPayload };

interface ShiftConfigCacheEntry {
  config: ClientShiftConfig;
  timestamp: number;
}

interface FleetContextCacheEntry {
  data: ShiftEntryFleetContextPayload;
  timestamp: number;
}

const CACHE_TTL_MS = 60_000; // 60 seconds short-lived memory cache
const clientShiftConfigMemoryCache = new Map<string, ShiftConfigCacheEntry>();
let fleetContextMemoryCache: FleetContextCacheEntry | null = null;
let inflightFleetContextPromise: Promise<ShiftEntryFleetContextPayload | null> | null =
  null;
const inflightClientConfigPromises = new Map<
  string,
  Promise<ClientShiftConfig | null>
>();

export const CLIENT_SHIFTS_INVALIDATED_EVENT = "reach:client-shifts-invalidated";

/**
 * Returns cached client shift config (both `shiftType` and normalized active `shiftCodes`)
 * within the 60s window, or `null` on miss/expiry.
 */
export function getCachedClientShiftConfig(
  clientId: string
): ClientShiftConfig | null {
  if (!clientId) return null;
  const entry = clientShiftConfigMemoryCache.get(clientId);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    clientShiftConfigMemoryCache.delete(clientId);
    return null;
  }
  return entry.config;
}

/**
 * Stores normalized per-client shift config (`shiftType` + active `shiftCodes`).
 */
export function setCachedClientShiftConfig(
  clientId: string,
  config: ClientShiftConfig
): void {
  if (!clientId) return;
  const normalized: ClientShiftConfig = {
    ...config,
    clientId,
    shiftCodes: config.shiftType === "variable" ? [] : config.shiftCodes,
  };
  clientShiftConfigMemoryCache.set(clientId, {
    config: normalized,
    timestamp: Date.now(),
  });
}

/**
 * Backward-compatible array getter preserved for assignment drawers & tests.
 */
export function getCachedClientShifts(clientId: string): ClientShiftCode[] | null {
  const cfg = getCachedClientShiftConfig(clientId);
  if (!cfg) return null;
  return cfg.shiftType === "variable" ? [] : cfg.shiftCodes;
}

/**
 * Backward-compatible array setter preserved for assignment drawers & tests.
 */
export function setCachedClientShifts(
  clientId: string,
  shifts: ClientShiftCode[],
  shiftType: "fixed" | "variable" = "fixed"
): void {
  if (!clientId) return;
  const existing = clientShiftConfigMemoryCache.get(clientId)?.config;
  setCachedClientShiftConfig(clientId, {
    ...(existing || {}),
    clientId,
    shiftType,
    shiftCodes: shiftType === "variable" ? [] : shifts,
  });
}

/**
 * Synchronous fleet + per-client shift context getter for 0ms modal open/machine switch.
 */
export function getCachedShiftEntryContext(): ShiftEntryFleetContextPayload | null {
  if (!fleetContextMemoryCache) return null;
  if (Date.now() - fleetContextMemoryCache.timestamp > CACHE_TTL_MS) {
    fleetContextMemoryCache = null;
    return null;
  }
  return fleetContextMemoryCache.data;
}

function hydrateCachesFromFleetPayload(
  payload: ShiftEntryFleetContextPayload
): void {
  const now = Date.now();
  fleetContextMemoryCache = { data: payload, timestamp: now };
  for (const [cid, cfg] of Object.entries(payload.clientShifts)) {
    if (!cid) continue;
    clientShiftConfigMemoryCache.set(cid, {
      config: cfg,
      timestamp: now,
    });
  }
}

/**
 * Fetches `/api/operations/shift-entry-context` once with in-flight deduplication
 * and hydrates both fleet machines and every client's shift config into memory.
 */
export async function getOrFetchShiftEntryContext(
  forceRefresh = false
): Promise<ShiftEntryFleetContextPayload | null> {
  if (!forceRefresh) {
    const cached = getCachedShiftEntryContext();
    if (cached) return cached;
    if (inflightFleetContextPromise) return inflightFleetContextPromise;
  }

  let requestPromise: Promise<ShiftEntryFleetContextPayload | null> | null = null;
  requestPromise = (async () => {
    try {
      const res = await fetch(
        `/api/operations/shift-entry-context${forceRefresh ? "?fresh=1" : ""}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: forceRefresh ? "no-store" : "default",
        }
      );
      if (!res.ok) return null;
      const body = (await res.json()) as {
        success?: boolean;
        machines?: ShiftEntryFleetContextPayload["machines"];
        clientShifts?: Record<string, Record<string, unknown>>;
      };
      if (!body || body.success === false) return null;
      const machines = Array.isArray(body.machines) ? body.machines : [];
      const rawMap =
        body.clientShifts && typeof body.clientShifts === "object"
          ? body.clientShifts
          : {};
      const clientShifts: Record<string, ClientShiftConfig> = {};
      for (const [cid, rawCfg] of Object.entries(rawMap)) {
        clientShifts[cid] = normalizeClientShiftConfig(rawCfg, cid);
      }
      const payload: ShiftEntryFleetContextPayload = { machines, clientShifts };
      hydrateCachesFromFleetPayload(payload);
      return payload;
    } catch {
      return null;
    } finally {
      if (inflightFleetContextPromise === requestPromise) {
        inflightFleetContextPromise = null;
      }
    }
  })();

  if (!forceRefresh) {
    inflightFleetContextPromise = requestPromise;
  }
  return requestPromise;
}

/**
 * Fetches single-client shift type + active shift slots from the fast cached GET endpoint
 * on cache miss (deduplicated per clientId).
 */
export async function getOrFetchClientShiftConfig(
  clientId: string,
  forceRefresh = false
): Promise<ClientShiftConfig | null> {
  if (!clientId) return null;
  if (!forceRefresh) {
    const cached = getCachedClientShiftConfig(clientId);
    if (cached) return cached;
    const inflight = inflightClientConfigPromises.get(clientId);
    if (inflight) return inflight;
  }

  let requestPromise: Promise<ClientShiftConfig | null> | null = null;
  requestPromise = (async () => {
    try {
      const qs = new URLSearchParams({ client_id: clientId });
      if (forceRefresh) qs.set("fresh", "1");
      const res = await fetch(
        `/api/operations/shift-entry-context?${qs.toString()}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: forceRefresh ? "no-store" : "default",
        }
      );
      if (!res.ok) return null;
      const body = (await res.json()) as {
        success?: boolean;
        config?: Record<string, unknown>;
        shiftType?: "fixed" | "variable";
        data?: unknown[];
      };
      if (!body || body.success === false) return null;
      const config = normalizeClientShiftConfig(
        body.config || {
          clientId,
          shiftType: body.shiftType,
          shiftCodes: body.data,
        },
        clientId
      );
      setCachedClientShiftConfig(clientId, config);
      if (fleetContextMemoryCache) {
        fleetContextMemoryCache.data.clientShifts[clientId] = config;
        fleetContextMemoryCache.data.machines =
          fleetContextMemoryCache.data.machines.map((m) =>
            m.client_id === clientId
              ? {
                  ...m,
                  client_shift_type: config.shiftType,
                  client: m.client
                    ? { ...m.client, shift_type: config.shiftType }
                    : m.client,
                }
              : m
          );
      }
      return config;
    } catch {
      return null;
    } finally {
      if (inflightClientConfigPromises.get(clientId) === requestPromise) {
        inflightClientConfigPromises.delete(clientId);
      }
    }
  })();

  if (!forceRefresh) {
    inflightClientConfigPromises.set(clientId, requestPromise);
  }
  return requestPromise;
}

/**
 * Invalidates the fleet shift-entry context cache without clearing unaffected drawers.
 */
export function invalidateShiftEntryContextCache(): void {
  fleetContextMemoryCache = null;
  inflightFleetContextPromise = null;
}

export function invalidateClientShiftsCache(clientId?: string): void {
  invalidateShiftEntryContextCache();
  if (clientId) {
    clientShiftConfigMemoryCache.delete(clientId);
    inflightClientConfigPromises.delete(clientId);
  } else {
    clientShiftConfigMemoryCache.clear();
    inflightClientConfigPromises.clear();
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CLIENT_SHIFTS_INVALIDATED_EVENT, {
        detail: { clientId },
      })
    );
  }
}
