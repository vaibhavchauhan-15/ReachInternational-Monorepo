import { supabase } from '../supabase';
import type { HourLogRecord } from '../hooks/useOperationsData';
import {
  buildClientSiteTextCandidates,
  normalizeOptionalExportId,
  normalizeOptionalExportText,
  resolveOperationsDateRange,
  resolveSiteMatchCandidates,
  type ClientSiteMatchTarget,
} from '@reachinternational/utils';
import { OPERATIONS_EXPORT_PREVIEW_ROWS } from '@reachinternational/validation';

export interface MobileExportLogsParams {
  viewMode: 'all' | 'machine' | 'client' | 'operator';
  entityId?: string;
  clientId?: string;
  clientName?: string;
  machineId?: string;
  operatorId?: string;
  site?: string;
  clientMachineId?: string;
  month?: string; // 'all' | 'current' | 'today' | 'yesterday' | 'week' | 'month' | '01'..'12' | 'custom'
  customStartDate?: string;
  customEndDate?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
  condition?: 'all' | 'normal' | 'breakdown';
  sort?: 'date-asc' | 'date-desc';
}

export interface MobileExportLogsResult {
  success: boolean;
  logs: HourLogRecord[];
  /** Exact number of rows matching the active filters. */
  totalCount: number;
  /** Number of rows actually returned in `logs` (bounded preview). */
  previewCount?: number;
  /** True when more rows match than the bounded preview returns. */
  truncated?: boolean;
  summary: {
    totalRunningHours: number;
    totalOtHours: number;
    totalBreakdowns: number;
    totalWorkingHours: number;
    loggedDaysCount: number;
  };
  error?: string;
}

const EXPORT_VIEW_PROJECTION = `
  id,
  machine_id,
  operator_id,
  supervisor_id,
  client_id,
  site_id,
  log_date,
  start_meter,
  end_meter,
  running_hours,
  start_time,
  end_time,
  overtime_hours,
  normal_working_hours,
  is_breakdown,
  shift,
  shift_code,
  location,
  remarks,
  breakdown_start_time,
  breakdown_end_time,
  breakdown_duration,
  breakdown_hours,
  breakdown_minutes,
  maintenance_minutes,
  machine_condition,
  idempotency_key,
  created_at,
  machine_code,
  machine_name,
  machine_model,
  machine_serial_number,
  client_code,
  client_company_name,
  client_city,
  client_district,
  client_state,
  client_street,
  operator_full_name,
  operator_phone,
  operator_email,
  supervisor_full_name
`;

const EXPORT_RELATIONAL_PROJECTION = `
  id,
  machine_id,
  operator_id,
  supervisor_id,
  client_id,
  site_id,
  log_date,
  end_date,
  start_datetime,
  end_datetime,
  start_meter,
  end_meter,
  running_hours,
  start_time,
  end_time,
  overtime_hours,
  normal_working_hours,
  is_breakdown,
  shift,
  shift_code,
  location,
  remarks,
  breakdown_start_time,
  breakdown_end_time,
  breakdown_duration,
  breakdown_hours,
  breakdown_minutes,
  maintenance_minutes,
  machine_condition,
  idempotency_key,
  created_at,
  machine:machines!machine_hour_logs_machine_id_fkey(id, machine_id, machine_name, model, serial_number, hour_meter, status, manufacturer),
  client:clients!machine_hour_logs_client_id_fkey(id, code, company_name, street, city, district, state, pincode, phone),
  operator:users!machine_hour_logs_operator_id_fkey(id, full_name, phone, email),
  supervisor:users!machine_hour_logs_supervisor_id_fkey(id, full_name)
`;

function sanitizeSearchTerm(term: string): string {
  return term.replace(/[,()"\n\r\\*%]/g, ' ').trim();
}

function isMissingExportViewError(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    (msg.includes('machine_hour_logs_export_view') &&
      (msg.includes('does not exist') || msg.includes('could not find'))) ||
    msg.includes('site_id')
  );
}

/** Calculates working hours for an individual shift log. */
function calculateShiftWorkHours(log: HourLogRecord): number {
  if (log.normal_working_hours != null && Number(log.normal_working_hours) > 0) {
    return Number(log.normal_working_hours) + Number(log.overtime_hours || 0);
  }
  if (log.start_time && log.end_time) {
    const sParts = log.start_time.split(':').map(Number);
    const eParts = log.end_time.split(':').map(Number);
    if (!isNaN(sParts[0]) && !isNaN(eParts[0])) {
      const sMin = sParts[0] * 60 + (sParts[1] || 0);
      let eMin = eParts[0] * 60 + (eParts[1] || 0);
      if (eMin <= sMin) {
        if (eParts[0] === 23 && (eParts[1] || 0) === 59) {
          eMin = 1440;
        } else {
          eMin += 1440;
        }
      }
      return (eMin - sMin) / 60;
    }
  }
  return Number(log.running_hours || 0);
}

function normalizeRawLog(row: any): HourLogRecord {
  if (row.machine && typeof row.machine === 'object') {
    const clientData = Array.isArray(row.client) ? row.client[0] : row.client;
    return {
      ...row,
      machine_code: row.machine?.machine_id || row.machine_id || 'Equipment',
      client: clientData
        ? { ...clientData, name: clientData.company_name || '' }
        : null,
    } as HourLogRecord;
  }

  return {
    ...row,
    machine_code: row.machine_code || row.machine_id || 'Equipment',
    machine: row.machine_id
      ? {
          id: row.machine_id,
          machine_id: row.machine_code || '',
          machine_name: row.machine_name || '',
          model: row.machine_model || '',
          serial_number: row.machine_serial_number || '',
        }
      : null,
    client: row.client_id
      ? {
          id: row.client_id,
          code: row.client_code || '',
          company_name: row.client_company_name || '',
          name: row.client_company_name || '',
          city: row.client_city || '',
          district: row.client_district || '',
          state: row.client_state || '',
          street: row.client_street || '',
        }
      : null,
    operator: row.operator_id
      ? {
          id: row.operator_id,
          full_name: row.operator_full_name || '',
          phone: row.operator_phone || '',
          email: row.operator_email || '',
        }
      : null,
    supervisor: row.supervisor_id
      ? {
          id: row.supervisor_id,
          full_name: row.supervisor_full_name || '',
        }
      : null,
  } as HourLogRecord;
}

/**
 * Operational logs fetcher for mobile PDF/Print preview.
 * Mirrors the server-side streaming route filter & sort contract identically.
 */
export async function fetchOperationsExportLogs(
  params: MobileExportLogsParams
): Promise<MobileExportLogsResult> {
  try {
    const resolvedRange = resolveOperationsDateRange({
      month: params.month || 'all',
      customStart: params.customStartDate,
      customEnd: params.customEndDate,
      startDate: params.startDate,
      endDate: params.endDate,
    });

    const sortAsc = params.sort === 'date-asc';

    // Resolve client_sites UUID once so mobile export matches site_id AND legacy location rows
    let siteOrClause = '';
    const rawSiteParam = normalizeOptionalExportText(params.site);
    if (rawSiteParam) {
      const isSiteUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawSiteParam);
      if (isSiteUuid) {
        const { data: siteRow } = await supabase
          .from('client_sites')
          .select('id, client_id, site_name, street, city, address_full, is_default')
          .eq('id', rawSiteParam)
          .maybeSingle();
        const terms: string[] = [];
        let allowBlank = false;
        if (siteRow) {
          const targetCid =
            normalizeOptionalExportId(params.clientId) ??
            (params.viewMode === 'client' ? normalizeOptionalExportId(params.entityId) : undefined) ??
            siteRow.client_id;
          const { data: allSites } = targetCid
            ? await supabase
                .from('client_sites')
                .select('id, city')
                .eq('client_id', targetCid)
                .is('deleted_at', null)
            : { data: [] };
          const totalSites = (allSites || []).length;
          const isSoleSite = totalSites <= 1;
          const siteCityLower = (siteRow.city || '').trim().toLowerCase();
          const cityUnique =
            isSoleSite ||
            !siteCityLower ||
            !(allSites || []).some(
              (s: any) => s.id !== siteRow.id && (s.city || '').trim().toLowerCase() === siteCityLower
            );
          terms.push(
            ...buildClientSiteTextCandidates(siteRow as ClientSiteMatchTarget, {
              includeCity: cityUnique,
            })
          );
          if (siteRow.address_full && siteRow.address_full.trim().length >= 2) {
            terms.push(siteRow.address_full.trim());
          }
          allowBlank = Boolean(isSoleSite || siteRow.is_default);
        }
        const clauses: string[] = [`site_id.eq.${rawSiteParam}`];
        for (const t of Array.from(new Set(terms))) {
          const safe = t.replace(/["\\*%]/g, ' ').replace(/\s+/g, ' ').trim();
          if (safe.length >= 2) {
            clauses.push(`and(site_id.is.null,location.ilike."%${safe}%")`);
          }
        }
        if (allowBlank) {
          clauses.push('and(site_id.is.null,location.is.null)');
          clauses.push('and(site_id.is.null,location.eq."")');
        }
        siteOrClause = clauses.join(',');
      }
    }

    const applySiteToQuery = (q: any, siteValue: string | undefined) => {
      if (!siteValue) return q;
      if (siteOrClause) return q.or(siteOrClause);
      const candidates = resolveSiteMatchCandidates(siteValue);
      if (candidates.length === 1) return q.eq('location', candidates[0]);
      if (candidates.length > 1) return q.in('location', candidates);
      return q;
    };

    const buildQuery = (useView: boolean, head = false) => {
      const relation = useView ? 'machine_hour_logs_export_view' : 'machine_hour_logs';
      const cols = useView ? EXPORT_VIEW_PROJECTION : EXPORT_RELATIONAL_PROJECTION;

      let q = supabase
        .from(relation)
        .select(head ? 'id' : cols, head ? { count: 'exact', head: true } : undefined);

      if (!head) {
        q = q
          .order('log_date', { ascending: sortAsc })
          .order('created_at', { ascending: sortAsc })
          .order('id', { ascending: sortAsc })
          .limit(OPERATIONS_EXPORT_PREVIEW_ROWS);
      }

      if (params.viewMode === 'operator') {
        const opId =
          normalizeOptionalExportId(params.operatorId) ??
          normalizeOptionalExportId(params.entityId);
        if (opId) q = q.eq('operator_id', opId);
      } else if (params.viewMode === 'machine') {
        const mId =
          normalizeOptionalExportId(params.machineId) ??
          normalizeOptionalExportId(params.entityId);
        if (mId) q = q.eq('machine_id', mId);
      } else if (params.viewMode === 'client') {
        const cId =
          normalizeOptionalExportId(params.clientId) ??
          normalizeOptionalExportId(params.entityId);
        const cmId = normalizeOptionalExportId(params.clientMachineId);
        const site = normalizeOptionalExportText(params.site);
        if (cId) q = q.eq('client_id', cId);
        if (cmId) q = q.eq('machine_id', cmId);
        q = applySiteToQuery(q, site);
      } else {
        const cId = normalizeOptionalExportId(params.clientId);
        const mId =
          normalizeOptionalExportId(params.machineId) ??
          normalizeOptionalExportId(params.clientMachineId);
        const opId = normalizeOptionalExportId(params.operatorId);
        const site = normalizeOptionalExportText(params.site);
        if (cId) q = q.eq('client_id', cId);
        if (mId) q = q.eq('machine_id', mId);
        if (opId) q = q.eq('operator_id', opId);
        q = applySiteToQuery(q, site);
      }

      if (params.condition === 'normal') {
        q = q.eq('is_breakdown', false);
      } else if (params.condition === 'breakdown') {
        q = q.eq('is_breakdown', true);
      }

      if (resolvedRange.startDate) {
        q = q.gte('log_date', resolvedRange.startDate);
      }
      if (resolvedRange.endDate) {
        if (resolvedRange.endOperator === 'lt') {
          q = q.lt('log_date', resolvedRange.endDate);
        } else {
          q = q.lte('log_date', resolvedRange.endDate);
        }
      }

      if (params.search) {
        const term = sanitizeSearchTerm(params.search);
        if (term && useView) {
          q = q.ilike('search_text', `%${term}%`);
        }
      }

      return q;
    };

    let usedView = true;
    let rawData: any[] = [];
    const primaryRes = await buildQuery(true, false);

    if (!primaryRes.error && primaryRes.data) {
      rawData = primaryRes.data;
    } else if (isMissingExportViewError(primaryRes.error)) {
      usedView = false;
      const fallbackRes = await buildQuery(false, false);
      if (fallbackRes.error) throw fallbackRes.error;
      rawData = fallbackRes.data || [];
    } else if (primaryRes.error) {
      throw primaryRes.error;
    }

    let formattedLogs: HourLogRecord[] = rawData.map(normalizeRawLog);

    // Client-side search only needed in fallback mode if the DB view is absent.
    if (!usedView && params.search && params.search.trim()) {
      const q = params.search.trim().toLowerCase();
      formattedLogs = formattedLogs.filter((log) => {
        const mCode = (log.machine_code || '').toLowerCase();
        const mModel = (log.machine?.model || '').toLowerCase();
        const mSerial = (log.machine?.serial_number || '').toLowerCase();
        const opName = (log.operator?.full_name || '').toLowerCase();
        const cName = (
          log.client?.company_name ||
          (log.client as any)?.name ||
          ''
        ).toLowerCase();
        const loc = (log.location || '').toLowerCase();
        const rem = (log.remarks || '').toLowerCase();
        const dStr = (log.log_date || '').toLowerCase();

        return (
          mCode.includes(q) ||
          mModel.includes(q) ||
          mSerial.includes(q) ||
          opName.includes(q) ||
          cName.includes(q) ||
          loc.includes(q) ||
          rem.includes(q) ||
          dStr.includes(q)
        );
      });
    }

    let totalMatchingCount = formattedLogs.length;
    try {
      const countRes = await buildQuery(usedView, true);
      if (!countRes.error && typeof countRes.count === 'number') {
        totalMatchingCount = countRes.count;
      }
    } catch (countErr) {
      console.warn('[fetchOperationsExportLogs] Count query threw:', countErr);
    }

    let totalRunningHours = 0;
    let totalOtHours = 0;
    let totalBreakdowns = 0;
    let totalWorkingHours = 0;
    const loggedDates = new Set<string>();

    for (const log of formattedLogs) {
      const startMtr = Number(log.start_meter) || 0;
      const endMtr = Number(log.end_meter) || startMtr;
      const run =
        Number(log.running_hours) ||
        Math.max(0, Math.round((endMtr - startMtr) * 10) / 10);
      totalRunningHours += run;
      totalOtHours += Number(log.overtime_hours) || 0;
      totalWorkingHours += calculateShiftWorkHours(log);
      if (log.is_breakdown) totalBreakdowns++;
      if (log.log_date) loggedDates.add(log.log_date.split('T')[0]);
    }

    return {
      success: true,
      logs: formattedLogs,
      totalCount: totalMatchingCount,
      previewCount: formattedLogs.length,
      truncated: totalMatchingCount > formattedLogs.length,
      summary: {
        totalRunningHours: Math.round(totalRunningHours * 10) / 10,
        totalOtHours: Math.round(totalOtHours * 10) / 10,
        totalBreakdowns,
        totalWorkingHours: Math.round(totalWorkingHours * 10) / 10,
        loggedDaysCount: loggedDates.size,
      },
    };
  } catch (err: any) {
    console.error('[fetchOperationsExportLogs] Query exception:', err);
    return {
      success: false,
      logs: [],
      totalCount: 0,
      previewCount: 0,
      truncated: false,
      summary: {
        totalRunningHours: 0,
        totalOtHours: 0,
        totalBreakdowns: 0,
        totalWorkingHours: 0,
        loggedDaysCount: 0,
      },
      error: err?.message || 'Failed to fetch operational export logs',
    };
  }
}
