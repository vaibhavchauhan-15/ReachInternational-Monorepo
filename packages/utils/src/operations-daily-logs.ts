/**
 * Reach International Shared Utilities — Running Logs Grouping, Shift Ordering & Site Matching
 *
 * Pure, platform-independent helpers shared by Web (`apps/web`) and Native Mobile (`apps/mobile`)
 * so daily shift ordering, per-shift operator repetition, shift code labels, and client-site
 * filtering behave with 100% parity across UI tables, cards, CSV/Excel exports, and PDF printouts.
 */

export interface ShiftOrderLogLike {
  id?: string | null;
  shift_code?: string | null;
  shift?: string | null;
  start_time?: string | null;
  created_at?: string | null;
  operator_name?: string | null;
  operator?: {
    full_name?: string | null;
    name?: string | null;
  } | null;
}

export interface ClientSiteMatchTarget {
  id: string;
  client_id?: string | null;
  site_name?: string | null;
  street?: string | null;
  city?: string | null;
  district?: string | null;
  is_default?: boolean | null;
}

export interface ClientSiteLogLike {
  site_id?: string | null;
  location?: string | null;
  client?: {
    street?: string | null;
    city?: string | null;
    company_name?: string | null;
  } | null;
  machine?: {
    customer_address?: string | null;
    city?: string | null;
  } | null;
}

export interface DailyShiftOperatorEntry {
  logId?: string | null;
  shiftCode: string;
  operatorName: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Strips leading "Shift " prefix and normalizes shift code labels (e.g. "Shift C2" -> "C2", "s1" -> "S1").
 */
export function resolveOperationShiftCode(log: ShiftOrderLogLike): string {
  const rawCode = (log.shift_code || "").trim();
  if (rawCode) {
    const upper = rawCode.toUpperCase();
    return upper.startsWith("SHIFT") ? upper.replace(/^SHIFT\s*/i, "").trim() || upper : upper;
  }

  const rawShift = (log.shift || "").trim();
  if (rawShift) {
    if (/^(S\d+|[A-D]\d*|\d+)$/i.test(rawShift)) {
      return rawShift.toUpperCase();
    }
    if (rawShift.toLowerCase().startsWith("shift")) {
      const stripped = rawShift.replace(/^shift\s*/i, "").trim().toUpperCase();
      if (stripped) return stripped;
    }
    const tier = Math.floor(getOperationShiftOrderWeight(log) / 10);
    return `S${tier >= 1 && tier <= 4 ? tier : 1}`;
  }

  const tier = Math.floor(getOperationShiftOrderWeight(log) / 10);
  return `S${tier >= 1 && tier <= 4 ? tier : 1}`;
}

/**
 * Deterministic chronological weight for shifts so sorting places shifts in exact operational sequence:
 * S1/A (10..19) < S2/B (20..29) < S3/C/C2 (30..39) < S4/D (40..49) < Unknown (50).
 */
export function getOperationShiftOrderWeight(log: ShiftOrderLogLike): number {
  const normalizedCode = (log.shift_code || log.shift || "")
    .trim()
    .replace(/^shift\s*/i, "")
    .trim()
    .toUpperCase();

  if (normalizedCode) {
    const numberedAlpha = normalizedCode.match(/^([A-D])(\d+)?$/);
    if (numberedAlpha) {
      const base =
        numberedAlpha[1] === "A"
          ? 10
          : numberedAlpha[1] === "B"
            ? 20
            : numberedAlpha[1] === "C"
              ? 30
              : 40;
      const sub = numberedAlpha[2] ? Math.min(9, parseInt(numberedAlpha[2], 10)) : 0;
      return base + sub;
    }

    const sNumeric = normalizedCode.match(/^S?(\d+)$/);
    if (sNumeric) {
      const num = parseInt(sNumeric[1], 10);
      if (num === 1) return 10;
      if (num === 2) return 20;
      if (num === 3) return 30;
      if (num === 4) return 40;
      if (num > 4) return 40 + Math.min(9, num - 4);
    }

    if (normalizedCode === "DAY" || normalizedCode === "GENERAL" || normalizedCode === "GEN") {
      return 15;
    }
  }

  const shiftLower = (log.shift || "").toLowerCase();
  if (shiftLower.includes("morning")) return 10;
  if (shiftLower.includes("afternoon")) return 20;
  if (shiftLower.includes("evening")) return 30;
  if (shiftLower.includes("night")) return 40;

  const time = (log.start_time || "").trim();
  if (time) {
    if (time >= "06:00" && time < "12:00") return 10;
    if (time >= "12:00" && time < "18:00") return 20;
    if (time >= "18:00") return 30;
    if (time >= "00:00" && time < "06:00") return 40;
  }

  return 50;
}

/**
 * Comparator for shift logs within the same calendar date.
 */
export function compareLogsByShiftOrder(
  a: ShiftOrderLogLike,
  b: ShiftOrderLogLike
): number {
  const orderA = getOperationShiftOrderWeight(a);
  const orderB = getOperationShiftOrderWeight(b);
  if (orderA !== orderB) return orderA - orderB;

  const tA = (a.start_time || "").trim();
  const tB = (b.start_time || "").trim();
  if (tA !== tB) return tA.localeCompare(tB);

  const codeA = resolveOperationShiftCode(a);
  const codeB = resolveOperationShiftCode(b);
  if (codeA !== codeB) return codeA.localeCompare(codeB);

  const cA = (a.created_at || "").trim();
  const cB = (b.created_at || "").trim();
  if (cA !== cB) return cA.localeCompare(cB);

  return String(a.id || "").localeCompare(String(b.id || ""));
}

/**
 * Resolves formatted shift sequence ("A/B/C2") and NON-DEDUPLICATED per-shift operator list
 * so repeated operators across multiple shifts on the same day appear 1:1 in shift order.
 */
export function buildDailyShiftOperators(
  sortedShifts: readonly ShiftOrderLogLike[]
): {
  shiftsDisplay: string;
  operatorEntries: DailyShiftOperatorEntry[];
  operatorNames: string[];
  operatorsDisplay: string;
} {
  const shiftsDisplay = sortedShifts
    .map((s) => {
      const c = resolveOperationShiftCode(s);
      return c.toUpperCase().startsWith("S") || isNaN(Number(c)) ? c : `S${c}`;
    })
    .join("/");

  const operatorEntries: DailyShiftOperatorEntry[] = [];
  const operatorNames: string[] = [];

  for (const s of sortedShifts) {
    const rawOp =
      s.operator?.full_name ||
      s.operator_name ||
      s.operator?.name ||
      "Unassigned";
    const op = String(rawOp).trim() || "Unassigned";
    const shiftCode = resolveOperationShiftCode(s);

    operatorEntries.push({
      logId: s.id ?? null,
      shiftCode,
      operatorName: op,
    });
    operatorNames.push(op);
  }

  const operatorsDisplay =
    operatorNames.length > 0 ? operatorNames.join(", ") : "Unassigned";

  return {
    shiftsDisplay,
    operatorEntries,
    operatorNames,
    operatorsDisplay,
  };
}

/**
 * Extracts normalized unique text candidates used to match legacy logs (`site_id IS NULL`)
 * against a `client_sites` row.
 */
export function buildClientSiteTextCandidates(
  site: ClientSiteMatchTarget | null | undefined,
  options?: { includeCity?: boolean }
): string[] {
  if (!site) return [];
  const candidates = new Set<string>();
  const add = (val?: string | null) => {
    const trimmed = typeof val === "string" ? val.trim() : "";
    if (trimmed.length >= 2) {
      candidates.add(trimmed);
    }
  };

  add(site.street);
  add(site.site_name);
  if (site.street && site.city) {
    add(`${site.street.trim()}, ${site.city.trim()}`);
  }
  if (options?.includeCity !== false) {
    add(site.city);
  }

  return Array.from(candidates);
}

/**
 * Client/server-safe matcher checking whether a log matches a selected `site` filter
 * (supports both `client_sites.id` UUIDs and legacy text locations).
 */
export function matchesClientSiteFilter(
  log: ClientSiteLogLike,
  selectedSite: string | null | undefined,
  resolvedSite?: ClientSiteMatchTarget | null,
  options?: { totalClientSitesCount?: number; cityIsUniqueAmongClientSites?: boolean }
): boolean {
  const siteFilter = typeof selectedSite === "string" ? selectedSite.trim() : "";
  if (!siteFilter || siteFilter === "all" || siteFilter === "null" || siteFilter === "undefined") {
    return true;
  }

  const logSiteId = typeof log.site_id === "string" ? log.site_id.trim() : "";

  if (UUID_PATTERN.test(siteFilter)) {
    if (logSiteId) {
      return logSiteId === siteFilter;
    }

    if (!resolvedSite) {
      return false;
    }

    const logLocation = (
      log.location ||
      (log.machine?.customer_address
        ? `${log.machine.customer_address}${log.machine.city ? `, ${log.machine.city}` : ""}`
        : log.machine?.city || "") ||
      ""
    )
      .trim()
      .toLowerCase();

    const totalSites = options?.totalClientSitesCount ?? 0;
    const isSoleSite = totalSites === 1;

    if (!logLocation) {
      return Boolean(isSoleSite || resolvedSite.is_default);
    }

    const candidates = buildClientSiteTextCandidates(resolvedSite, {
      includeCity: options?.cityIsUniqueAmongClientSites ?? isSoleSite,
    });

    for (const candidate of candidates) {
      const cLower = candidate.toLowerCase();
      if (logLocation === cLower || logLocation.includes(cLower) || cLower.includes(logLocation)) {
        return true;
      }
    }

    if (isSoleSite && log.client?.street) {
      const clientStreet = log.client.street.trim().toLowerCase();
      if (clientStreet && (logLocation.includes(clientStreet) || clientStreet.includes(logLocation))) {
        return true;
      }
    }

    return false;
  }

  if (logSiteId && resolvedSite && logSiteId === resolvedSite.id) {
    return true;
  }

  const logLocation = (
    log.location ||
    (log.machine?.customer_address
      ? `${log.machine.customer_address}${log.machine.city ? `, ${log.machine.city}` : ""}`
      : log.machine?.city || "") ||
    ""
  )
    .trim()
    .toLowerCase();

  return logLocation.includes(siteFilter.toLowerCase());
}
