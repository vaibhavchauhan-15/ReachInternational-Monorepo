import type { SupabaseClient } from "@supabase/supabase-js";
import { buildClientSiteTextCandidates, type ClientSiteMatchTarget } from "@reachinternational/utils";

export const OPERATIONS_LOGS_BATCH_SIZE = 1_000;
export const OPERATIONS_LOGS_MAX_WINDOW = 10_000;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResolvedSiteFilterContext {
  raw: string;
  isUuid: boolean;
  siteUuid?: string;
  siteRecord?: ClientSiteMatchTarget | null;
  terms: string[];
  allowBlank: boolean;
}

/**
 * Resolves a client_sites UUID (or text site string) into canonical matching rules
 * covering explicit `site_id` AND legacy `site_id IS NULL` rows with text `location`.
 */
export async function resolveSiteFilterContext(
  supabase: SupabaseClient,
  rawSite: string | null | undefined,
  activeClientId?: string | null,
  fallbackClientStreet?: string | null
): Promise<ResolvedSiteFilterContext | null> {
  const cleaned = typeof rawSite === "string" ? rawSite.trim() : "";
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (lower === "all" || lower === "null" || lower === "undefined") {
    return null;
  }

  if (!UUID_REGEX.test(cleaned)) {
    return {
      raw: cleaned,
      isUuid: false,
      terms: [cleaned],
      allowBlank: false,
    };
  }

  const { data: siteRow } = await supabase
    .from("client_sites")
    .select("id, client_id, site_name, street, city, address_full, is_default")
    .eq("id", cleaned)
    .maybeSingle();

  if (!siteRow) {
    return {
      raw: cleaned,
      isUuid: true,
      siteUuid: cleaned,
      siteRecord: null,
      terms: [],
      allowBlank: false,
    };
  }

  const targetClientId = activeClientId || siteRow.client_id;
  let allClientSites: any[] = [];
  if (targetClientId) {
    const { data: clientSitesRows } = await supabase
      .from("client_sites")
      .select("id, city, is_default")
      .eq("client_id", targetClientId)
      .is("deleted_at", null);
    allClientSites = clientSitesRows || [];
  }

  const totalSites = allClientSites.length;
  const isSoleSite = totalSites <= 1;
  const siteCityLower = (siteRow.city || "").trim().toLowerCase();
  const cityIsUnique =
    isSoleSite ||
    !siteCityLower ||
    !allClientSites.some(
      (s) =>
        s.id !== siteRow.id &&
        (s.city || "").trim().toLowerCase() === siteCityLower
    );

  const termSet = new Set<string>(
    buildClientSiteTextCandidates(siteRow as ClientSiteMatchTarget, {
      includeCity: cityIsUnique,
    })
  );

  if (siteRow.address_full && siteRow.address_full.trim().length >= 2) {
    termSet.add(siteRow.address_full.trim());
  }

  if (isSoleSite && fallbackClientStreet && fallbackClientStreet.trim().length >= 2) {
    termSet.add(fallbackClientStreet.trim());
  } else if (isSoleSite && targetClientId && !fallbackClientStreet) {
    const { data: clientRow } = await supabase
      .from("clients")
      .select("street")
      .eq("id", targetClientId)
      .maybeSingle();
    if (clientRow?.street && clientRow.street.trim().length >= 2) {
      termSet.add(clientRow.street.trim());
    }
  }

  return {
    raw: cleaned,
    isUuid: true,
    siteUuid: cleaned,
    siteRecord: siteRow as ClientSiteMatchTarget,
    terms: Array.from(termSet),
    allowBlank: Boolean(isSoleSite || siteRow.is_default),
  };
}

function sanitizePostgrestPatternValue(val: string): string {
  return val
    .replace(/["\\]/g, " ")
    .replace(/[%_*]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Builds a PostgREST `.or(...)` expression matching explicit `site_id` OR legacy
 * `site_id IS NULL` rows whose `location` matches the resolved client_site terms.
 */
export function buildPostgrestSiteOrClause(ctx: ResolvedSiteFilterContext): string {
  if (!ctx.isUuid || !ctx.siteUuid) {
    const safe = sanitizePostgrestPatternValue(ctx.raw);
    return safe ? `location.ilike."%${safe}%"` : "";
  }

  const clauses: string[] = [`site_id.eq.${ctx.siteUuid}`];

  for (const term of ctx.terms) {
    const safe = sanitizePostgrestPatternValue(term);
    if (safe.length >= 2) {
      clauses.push(`and(site_id.is.null,location.ilike."%${safe}%")`);
    }
  }

  if (ctx.allowBlank) {
    clauses.push(`and(site_id.is.null,location.is.null)`);
    clauses.push(`and(site_id.is.null,location.eq."")`);
  }

  return clauses.join(",");
}

/**
 * Fetches remaining pages concurrently when `fetchAll !== false` on page 1 so
 * months or ranges with >1,000 logs never silently truncate while keeping every
 * underlying cached chunk <= 1,000 rows (safe under Next.js 2MB unstable_cache cap).
 */
export async function hydrateRemainingLogChunks<TRow>(params: {
  firstChunkRows: TRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  fetchAll?: boolean;
  fetchChunk: (fromIndex: number, toIndex: number, chunkIdx: number) => Promise<TRow[]>;
}): Promise<TRow[]> {
  const { firstChunkRows, totalCount, page, pageSize, fetchAll = true, fetchChunk } = params;
  if (!fetchAll || page !== 1) return firstChunkRows;

  const targetCap = Math.min(totalCount, OPERATIONS_LOGS_MAX_WINDOW);
  if (firstChunkRows.length >= targetCap || firstChunkRows.length < Math.min(pageSize, OPERATIONS_LOGS_BATCH_SIZE)) {
    return firstChunkRows;
  }

  const chunkStep = Math.min(pageSize, OPERATIONS_LOGS_BATCH_SIZE);
  const chunkPromises: Promise<TRow[]>[] = [];
  for (let offset = firstChunkRows.length, chunkIdx = 1; offset < targetCap; offset += chunkStep, chunkIdx++) {
    const end = Math.min(offset + chunkStep - 1, targetCap - 1);
    chunkPromises.push(fetchChunk(offset, end, chunkIdx));
  }

  if (chunkPromises.length === 0) return firstChunkRows;
  const extraChunks = await Promise.all(chunkPromises);
  return [firstChunkRows, ...extraChunks].flat();
}
