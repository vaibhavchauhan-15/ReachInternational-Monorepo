import type { MachineHmrBounds } from "@reachinternational/types";
import type { ShiftLogOverlapCandidate } from "@reachinternational/utils";
import { getMachineHmrBoundsAction } from "@/app/actions/operators";

export interface MachineHmrBoundsBundle {
  bounds: MachineHmrBounds | null;
  operatorOverlapLogs: ShiftLogOverlapCandidate[];
}

interface CacheEntry {
  data: MachineHmrBoundsBundle;
  timestamp: number;
}

const BOUNDS_CACHE_TTL_MS = 15_000;
const boundsCache = new Map<string, CacheEntry>();
const inflightRequests = new Map<string, Promise<MachineHmrBoundsBundle | null>>();

function buildCacheKey(params: {
  machineId: string;
  logDate: string;
  startTime?: string | null;
  shiftCode?: string | null;
  excludeLogId?: string | null;
  operatorId?: string | null;
}): string {
  return [
    params.machineId,
    params.logDate,
    (params.startTime ?? "").trim(),
    (params.shiftCode ?? "").trim().toUpperCase(),
    params.excludeLogId ?? "",
    params.operatorId ?? "",
  ].join("::");
}

export function invalidateMachineHmrBoundsCache(machineId?: string | null): void {
  if (!machineId) {
    boundsCache.clear();
    return;
  }
  const prefix = `${machineId}::`;
  for (const key of Array.from(boundsCache.keys())) {
    if (key.startsWith(prefix)) {
      boundsCache.delete(key);
    }
  }
}

export async function getOrFetchMachineHmrBounds(
  params: {
    machineId: string;
    logDate: string;
    startTime?: string | null;
    shiftCode?: string | null;
    excludeLogId?: string | null;
    operatorId?: string | null;
  },
  bypassCache = false
): Promise<MachineHmrBoundsBundle | null> {
  if (!params.machineId || !params.logDate) return null;
  const key = buildCacheKey(params);

  if (!bypassCache) {
    const existing = boundsCache.get(key);
    if (existing && Date.now() - existing.timestamp <= BOUNDS_CACHE_TTL_MS) {
      return existing.data;
    }
  }

  const inflight = inflightRequests.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<MachineHmrBoundsBundle | null> => {
    try {
      const res = await getMachineHmrBoundsAction({
        machineId: params.machineId,
        logDate: params.logDate,
        startTime: params.startTime,
        shiftCode: params.shiftCode,
        excludeLogId: params.excludeLogId,
        operatorId: params.operatorId,
      });
      if (!res.success) return null;

      const bundle: MachineHmrBoundsBundle = {
        bounds: res.bounds ?? null,
        operatorOverlapLogs: (res.operatorOverlapLogs ?? []) as unknown as ShiftLogOverlapCandidate[],
      };
      boundsCache.set(key, { data: bundle, timestamp: Date.now() });
      return bundle;
    } catch {
      return null;
    } finally {
      inflightRequests.delete(key);
    }
  })();

  inflightRequests.set(key, promise);
  return promise;
}

/**
 * Converts `get_machine_hmr_bounds` neighbor & same-day logs into deduplicated
 * overlap candidates for instant local conflict checks with zero extra DB queries.
 */
export function boundsToMachineOverlapCandidates(
  bounds: MachineHmrBounds | null | undefined,
  machineId: string,
  excludeLogId?: string | null
): ShiftLogOverlapCandidate[] {
  if (!bounds) return [];
  const candidates = new Map<string, ShiftLogOverlapCandidate>();

  const pushCandidate = (item: {
    id?: string | null;
    log_date?: string | null;
    start_time?: string | null;
    end_time?: string | null;
    start_datetime?: string | null;
    end_datetime?: string | null;
    shift_code?: string | null;
    is_standby?: boolean | null;
  } | null | undefined) => {
    if (!item || !item.id || (excludeLogId && item.id === excludeLogId)) return;
    candidates.set(item.id, {
      id: item.id,
      machine_id: machineId,
      log_date: item.log_date ?? "",
      start_time: item.start_time ?? undefined,
      end_time: item.end_time ?? undefined,
      start_datetime: item.start_datetime ?? undefined,
      end_datetime: item.end_datetime ?? undefined,
      shift_code: item.shift_code ?? undefined,
      is_standby: Boolean(item.is_standby),
    });
  };

  pushCandidate(bounds.prev_log);
  for (const d of bounds.day_logs || []) {
    pushCandidate(d);
  }
  pushCandidate(bounds.next_log);

  return Array.from(candidates.values());
}
