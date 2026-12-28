import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Text } from '../ui/Text';
import { useTheme } from '../ui/ThemeProvider';
import { Touchable } from '../ui/Touchable';
import { AppModal } from '../ui/AppModal';
import { showToast, type MorphOriginSource } from '../ui';
import { haptics } from '@/lib/haptics';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { Printer, FileSpreadsheet, X } from '../ui/icon';
import {
  formatDate,
  formatTo12Hour,
  parseBreakdownString,
  getISTDateString,
  buildA4PrintCssVarsString,
  buildOperationsExportFilterBadges,
  buildOperationsExportQueryString,
  calculateA4PrintLayout,
  compareLogsByShiftOrder,
  buildDailyShiftOperators,
  getOperationShiftOrderWeight,
  formatAssignedSupervisorDisplay,
  formatBreakdownCellModel,
  formatOperationsExportCountLabel,
  formatOperationsExportPreviewNotice,
  formatOperationsExportProgressLabel,
  formatOperationsExportSuccessToast,
  formatOperationsExportTooManyRowsMessage,
  formatReportCityState,
  getOperationsExportModalTitle,
  isAbortError,
  OPERATIONS_EXPORT_COPY,
  paginateClientMachineGroups,
  paginateSupervisorLogGroups,
  serializeOperationsExportCsvHeader,
  serializeOperationsExportCsvRows,
  type A4PrintLayoutMetrics,
  type ClientMachineInputGroup,
  type OperationsExportRow,
  type PrintableDailyGroup,
} from '@reachinternational/utils';
import { notifyLogsPdfExported, notifyLogsCsvExported } from '../../lib/notifications';
import {
  buildPdfHtmlHeader,
  buildPdfHtmlKpiStrip,
  buildPdfHtmlSignatureBlock,
  buildPdfHtmlWrapper,
  type PdfSignatureColumn,
} from '../../lib/pdf-html-templates';
import type { HourLogRecord } from '../../lib/hooks/useOperationsData';
import {
  fetchOperationsExportLogs,
  type MobileExportLogsParams,
} from '../../lib/queries/operationsExport';
import {
  downloadFileOnWeb,
  sanitizeExportFilename,
} from '../../lib/utils/fileExport';
import { getAppUrl } from '../../lib/env';
import { supabase } from '../../lib/supabase';
import {
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
} from '@reachinternational/validation';

/**
 * Export-only native modules (expo-print / expo-sharing / expo-file-system) are resolved
 * lazily on first export so Operations screen startup never pays their native registration cost.
 */
type ExportNativeModules = {
  Print: typeof import('expo-print');
  Sharing: typeof import('expo-sharing');
  FileSystem: typeof import('expo-file-system/legacy');
};

let cachedExportModules: ExportNativeModules | null = null;

function loadExportNativeModules(): ExportNativeModules {
  if (!cachedExportModules) {
    cachedExportModules = {
      Print: require('expo-print') as ExportNativeModules['Print'],
      Sharing: require('expo-sharing') as ExportNativeModules['Sharing'],
      FileSystem: require('expo-file-system/legacy') as ExportNativeModules['FileSystem'],
    };
  }
  return cachedExportModules;
}

export interface OperationsExportModalProps {
  visible: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  /**
   * Already-loaded, filtered logs from the parent screen (e.g. `running-logs.tsx`).
   * When provided (even `[]`), the modal opens instantaneously with ZERO reload,
   * hides redundant filter summary chrome, and exports strictly the loaded rows.
   */
  logs?: HourLogRecord[];
  /** Optional total server count when parent rows are paginated. */
  totalLogsCount?: number;
  fetchParams?: MobileExportLogsParams;
  viewMode: 'all' | 'machine' | 'client' | 'operator';
  selectedEntityName: string;
  selectedMonthLabel: string;
  selectedLocationLabel?: string;
  selectedMachineLabel?: string;
  clientId?: string;
  selectedClientCity?: string | null;
  selectedClientState?: string | null;
  selectedSiteCity?: string | null;
  selectedSiteState?: string | null;
  selectedMachineModel?: string | null;
  selectedMachineSerial?: string | null;
  selectedMachineManufacturer?: string | null;
  selectedOperatorPhone?: string | null;
  exportedByName?: string;
  assignedSupervisorNames?: string[];
  totalRunningHours?: number;
  totalOtHours?: number;
  totalBreakdowns?: number;
  supervisorName?: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const formatExcelDate = (dateStr: string): string => {
  try {
    const clean = dateStr.split('T')[0];
    const parts = clean.split('-').map(Number);
    if (parts.length >= 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      const day = parts[2] < 10 ? `0${parts[2]}` : `${parts[2]}`;
      const monthNames = [
        'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
        'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
      ];
      const mon = monthNames[parts[1] - 1] || '';
      const yearStr = String(parts[0]).slice(-2);
      return `${day}-${mon}-${yearStr}`;
    }
  } catch {}
  return dateStr;
};

const formatHoursWithUnit = (val: number): string => {
  if (val == null || isNaN(val)) return '0h';
  const rounded =
    Math.abs(val - Math.round(val)) < 0.05
      ? Math.round(val)
      : Math.round(val * 10) / 10;
  return `${rounded}h`;
};

const calculateShiftWorkHours = (log: HourLogRecord): number => {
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
        eMin = eParts[0] === 23 && (eParts[1] || 0) === 59 ? 1440 : eMin + 1440;
      }
      return (eMin - sMin) / 60;
    }
  }
  return Number(log.running_hours || 0);
};

const calculateShiftBreakdownHours = (log: HourLogRecord): number => {
  if (!log.is_breakdown) return 0;
  const logAny = log as unknown as Record<string, unknown>;
  if (logAny.breakdown_hours != null && Number(logAny.breakdown_hours) > 0) {
    return Number(logAny.breakdown_hours);
  }
  if (logAny.breakdown_minutes != null && Number(logAny.breakdown_minutes) > 0) {
    return Number(logAny.breakdown_minutes) / 60;
  }
  const parsed = parseBreakdownString(
    (logAny.breakdown_duration as string | undefined) || log.remarks
  );
  if (parsed?.durationFormatted) {
    const matchH = parsed.durationFormatted.match(/(\d+(?:\.\d+)?)\s*h/i);
    const matchM = parsed.durationFormatted.match(/(\d+)\s*m/i);
    const h = matchH ? parseFloat(matchH[1]) : 0;
    const m = matchM ? parseInt(matchM[1], 10) : 0;
    if (h > 0 || m > 0) return h + m / 60;
  }
  return 0;
};

const getShiftOrderWeight = (log: HourLogRecord): number => {
  return getOperationShiftOrderWeight(log);
};

function renderBreakdownHtml(
  totalBreakdownHours: number,
  totalMaintenanceMinutes: number
): string {
  const model = formatBreakdownCellModel(
    totalBreakdownHours,
    totalMaintenanceMinutes
  );
  if (model.kind === 'zero') {
    return `<span style="color:#9ca3af;">${escapeHtml(model.text)}</span>`;
  }
  if (model.kind === 'maintenance') {
    return `<span style="color:#b45309;font-weight:700;">${escapeHtml(model.text)}</span>`;
  }
  if (model.kind === 'mixed') {
    return `<span style="color:#b45309;">${escapeHtml(model.maintText)}</span> / <span style="color:#be123c;">${escapeHtml(model.bdText)}</span>`;
  }
  return `<span style="color:#be123c;font-weight:700;">${escapeHtml(model.text)}</span>`;
}

function groupLogsByDateForPdf(
  logs: readonly HourLogRecord[],
  fallbackClientName: string
): PrintableDailyGroup[] {
  const sorted = [...logs].sort((a, b) => {
    const dateA = a.log_date ? new Date(a.log_date).getTime() : 0;
    const dateB = b.log_date ? new Date(b.log_date).getTime() : 0;
    if (dateA !== dateB) return dateA - dateB;
    return compareLogsByShiftOrder(a, b);
  });

  const dateMap = new Map<string, HourLogRecord[]>();
  for (const log of sorted) {
    const key = log.log_date ? log.log_date.split('T')[0] : 'unknown';
    const existing = dateMap.get(key);
    if (existing) existing.push(log);
    else dateMap.set(key, [log]);
  }

  const groups: PrintableDailyGroup[] = [];
  for (const [dateKey, dayLogs] of dateMap.entries()) {
    let dayRT = 0;
    let dayWork = 0;
    let dayBkd = 0;
    let dayMaintMin = 0;

    for (const l of dayLogs) {
      const sMtr = Number(l.start_meter ?? 0);
      const eMtr = Number(l.end_meter ?? sMtr);
      dayRT += Number(
        l.running_hours ?? Math.max(0, Math.round((eMtr - sMtr) * 10) / 10)
      );
      dayWork += calculateShiftWorkHours(l);
      dayBkd += calculateShiftBreakdownHours(l);
      dayMaintMin += Number(
        (l as unknown as Record<string, unknown>).maintenance_minutes || 0
      );
    }

    const { shiftsDisplay, operatorsDisplay } = buildDailyShiftOperators(dayLogs);
    const first = dayLogs[0];
    groups.push({
      date: dateKey,
      formattedDate: formatExcelDate(dateKey),
      shiftsDisplay,
      operatorsDisplay,
      clientName:
        first?.client?.company_name ||
        first?.client?.client_name ||
        first?.client?.name ||
        fallbackClientName ||
        'Client',
      machineModel: first?.machine?.model || first?.machine_code || 'Machine',
      machineSerial: first?.machine?.serial_number || undefined,
      totalRunningHours: Math.round(dayRT * 10) / 10,
      totalWorkingHours: Math.round(dayWork * 10) / 10,
      totalBreakdownHours: Math.round(dayBkd * 10) / 10,
      totalMaintenanceMinutes: dayMaintMin,
    });
  }

  return groups;
}

/**
 * Single unified paginated HTML table builder reused across ALL tabs
 * (`machine`, `client`, `operator`, and `all`) for 100% Web/Mobile parity.
 */
function buildUnifiedLogTableHtml(params: {
  rows: PrintableDailyGroup[];
  viewMode: 'all' | 'machine' | 'client' | 'operator';
  layout: A4PrintLayoutMetrics;
  showTotals: boolean;
  totalDaysCount: number;
  sumDayRT: number;
  sumWorkingHours: number;
  sumBreakdownHours: number;
  machineBanner?: {
    model: string;
    serial?: string;
    badge?: string;
    totalDays: number;
    sumDayRT: number;
    sumWorkingHours: number;
    sumBreakdownHours: number;
  };
}): string {
  const {
    rows,
    viewMode,
    layout,
    showTotals,
    totalDaysCount,
    sumDayRT,
    sumWorkingHours,
    sumBreakdownHours,
    machineBanner,
  } = params;

  const isClientView = viewMode === 'client';
  const isOperatorView = viewMode === 'operator';
  const colCount = isClientView ? 6 : 7;

  const theadHtml = `
    <tr>
      <th style="width:12%;">Date</th>
      ${!isClientView ? `<th style="width:17%;">${isOperatorView ? 'Machine' : 'Client'}</th>` : ''}
      <th style="width:8%;">Shift</th>
      <th style="width:${isClientView ? '51%' : '34%'};">OPERATOR NAME</th>
      <th style="width:9%;">M/C RT</th>
      <th style="width:9%;">WH</th>
      <th style="width:11%;">B/D</th>
    </tr>
  `;

  const tbodyHtml =
    rows.length > 0
      ? rows
          .map((group) => {
            const machineOrClient = isOperatorView
              ? group.machineModel
                ? `${group.machineModel}${group.machineSerial ? ` (${group.machineSerial})` : ''}`
                : group.clientName || 'Machine'
              : group.clientName || '—';

            return `
              <tr>
                <td style="font-family:monospace;font-weight:700;white-space:nowrap;">${escapeHtml(group.formattedDate)}</td>
                ${!isClientView ? `<td style="font-weight:600;">${escapeHtml(machineOrClient)}</td>` : ''}
                <td style="font-family:monospace;font-weight:700;color:#0369a1;white-space:nowrap;">${escapeHtml(group.shiftsDisplay)}</td>
                <td style="font-weight:500;">${escapeHtml(group.operatorsDisplay || 'Unassigned')}</td>
                <td style="font-family:monospace;font-weight:700;color:#0369a1;white-space:nowrap;">${escapeHtml(formatHoursWithUnit(group.totalRunningHours))}</td>
                <td style="font-family:monospace;font-weight:700;white-space:nowrap;">${escapeHtml(formatHoursWithUnit(group.totalWorkingHours))}</td>
                <td style="font-family:monospace;font-weight:700;">${renderBreakdownHtml(group.totalBreakdownHours, group.totalMaintenanceMinutes)}</td>
              </tr>
            `;
          })
          .join('')
      : `<tr><td colspan="${colCount}" style="padding:12px;color:#737373;">No machine running hour logs found for the active filter selection.</td></tr>`;

  const tfootHtml =
    showTotals && rows.length > 0
      ? `
        <tfoot>
          <tr>
            <td colspan="${isClientView ? 3 : 4}" style="text-transform:uppercase;letter-spacing:0.3px;">Total (${totalDaysCount} ${totalDaysCount === 1 ? 'day' : 'days'})</td>
            <td style="font-family:monospace;color:#0369a1;white-space:nowrap;">${escapeHtml(formatHoursWithUnit(sumDayRT))}</td>
            <td style="font-family:monospace;white-space:nowrap;">${escapeHtml(formatHoursWithUnit(sumWorkingHours))}</td>
            <td style="font-family:monospace;white-space:nowrap;">${escapeHtml(formatHoursWithUnit(sumBreakdownHours))}</td>
          </tr>
        </tfoot>
      `
      : '';

  const tableHtml = `
    <table style="${buildA4PrintCssVarsString(layout)}">
      <thead>${theadHtml}</thead>
      <tbody>${tbodyHtml}</tbody>
      ${tfootHtml}
    </table>
  `;

  if (!machineBanner) return tableHtml;

  const compactClass = layout.isCompactChrome ? ' machine-banner--compact' : '';
  return `
    <div class="machine-box">
      <div class="machine-banner${compactClass}">
        <div>
          EQUIPMENT: ${escapeHtml(machineBanner.model.toUpperCase())}
          ${machineBanner.serial ? ` <span style="font-family:monospace;color:#404040;">(SN: ${escapeHtml(machineBanner.serial)})</span>` : ''}
          ${machineBanner.badge ? ` <span style="font-family:monospace;padding:1px 4px;border:1px solid #171717;border-radius:3px;background:#fff;font-size:7.5px;">${escapeHtml(machineBanner.badge)}</span>` : ''}
        </div>
        <div style="font-family:monospace;white-space:nowrap;">
          Days: ${machineBanner.totalDays} &nbsp; M/C RT: <span style="color:#0369a1;">${escapeHtml(formatHoursWithUnit(machineBanner.sumDayRT))}</span> &nbsp; WH: ${escapeHtml(formatHoursWithUnit(machineBanner.sumWorkingHours))}
          ${machineBanner.sumBreakdownHours > 0 ? ` &nbsp; <span style="color:#be123c;">B/D: ${escapeHtml(formatHoursWithUnit(machineBanner.sumBreakdownHours))}</span>` : ''}
        </div>
      </div>
      ${tableHtml}
    </div>
  `;
}

function buildReportPageHtml(params: {
  reportTitle: string;
  headerSubtitle?: string;
  metaItems: { label: string; value: string }[];
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  kpiHtml?: string;
  signatureColumns: PdfSignatureColumn[];
  layout: A4PrintLayoutMetrics;
  bodyHtml: string;
}): string {
  const {
    reportTitle,
    headerSubtitle,
    metaItems,
    pageNumber,
    totalPages,
    isFirstPage,
    isLastPage,
    kpiHtml,
    signatureColumns,
    layout,
    bodyHtml,
  } = params;

  const headerHtml = isFirstPage
    ? buildPdfHtmlHeader({
        title: escapeHtml(reportTitle),
        subtitle: headerSubtitle ? escapeHtml(headerSubtitle) : undefined,
        metaItems,
        compact: layout.isCompactChrome,
        prominentTitle: true,
      })
    : `
      <div class="header-repeated">
        <span class="page-badge">Page ${pageNumber} of ${totalPages}</span>
      </div>
    `;

  const sigHtml = isLastPage
    ? buildPdfHtmlSignatureBlock(signatureColumns, {
        compact: layout.isCompactChrome,
      })
    : '';

  return `
    <div class="print-page" data-density="${layout.density}" data-page-idx="${pageNumber - 1}" style="${buildA4PrintCssVarsString(layout)}">
      <div class="print-page-body">
        ${headerHtml}
        ${isFirstPage && kpiHtml ? kpiHtml : ''}
        ${bodyHtml}
      </div>
      ${sigHtml}
    </div>
  `;
}

export const OperationsExportModal: React.FC<OperationsExportModalProps> = ({
  visible,
  onClose,
  origin,
  logs: initialLogs,
  totalLogsCount,
  fetchParams,
  viewMode,
  selectedEntityName,
  selectedMonthLabel,
  selectedLocationLabel,
  selectedMachineLabel,
  clientId: clientIdProp,
  selectedClientCity,
  selectedClientState,
  selectedSiteCity,
  selectedSiteState,
  selectedMachineModel,
  selectedMachineSerial,
  selectedMachineManufacturer,
  selectedOperatorPhone,
  exportedByName: exportedByNameProp,
  assignedSupervisorNames: assignedSupervisorNamesProp,
  totalRunningHours: initialRunHours,
  totalOtHours: initialOtHours,
  totalBreakdowns: initialBreakdowns,
  supervisorName = 'Operations Supervisor',
}) => {
  const { theme } = useTheme();
  const isPreloadedMode = initialLogs !== undefined;

  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingCsv, setIsExportingCsv] = useState(false);
  const [streamProgressRows, setStreamProgressRows] = useState(0);
  const [remoteMatchingCount, setRemoteMatchingCount] = useState<number | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const downloadResumableRef = useRef<{ cancelAsync: () => Promise<void> } | null>(null);
  const csvCancelledRef = useRef(false);

  const [fetchedLogs, setFetchedLogs] = useState<HourLogRecord[]>(initialLogs ?? []);
  const [resolvedSupervisors, setResolvedSupervisors] = useState<{
    key: string;
    names: string[];
  }>({ key: '', names: [] });
  const [isLoadingRemote, setIsLoadingRemote] = useState<boolean>(
    !isPreloadedMode && Boolean(fetchParams)
  );
  const [fetchedMetrics, setFetchedMetrics] = useState<{
    totalRunningHours: number;
    totalOtHours: number;
    totalBreakdowns: number;
    totalWorkingHours: number;
  }>({
    totalRunningHours: initialRunHours || 0,
    totalOtHours: initialOtHours || 0,
    totalBreakdowns: initialBreakdowns || 0,
    totalWorkingHours: 0,
  });

  useEffect(() => {
    if (!visible) {
      csvCancelledRef.current = true;
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      void downloadResumableRef.current?.cancelAsync().catch(() => {});
      downloadResumableRef.current = null;
      setIsExportingCsv(false);
      setStreamProgressRows(0);
      return;
    }

    // Preloaded mode: never re-fetch or stall modal open when logs are already loaded.
    if (isPreloadedMode) {
      setIsLoadingRemote(false);
      return;
    }

    if (fetchParams) {
      let isCancelled = false;
      setIsLoadingRemote(true);
      setRemoteMatchingCount(null);

      fetchOperationsExportLogs(fetchParams)
        .then((res) => {
          if (isCancelled) return;
          if (res.success && res.logs) {
            setFetchedLogs(res.logs);
            setRemoteMatchingCount(
              typeof res.totalCount === 'number' ? res.totalCount : res.logs.length
            );
            setFetchedMetrics({
              totalRunningHours: res.summary.totalRunningHours,
              totalOtHours: res.summary.totalOtHours,
              totalBreakdowns: res.summary.totalBreakdowns,
              totalWorkingHours: res.summary.totalWorkingHours,
            });
          } else {
            setFetchedLogs([]);
            setRemoteMatchingCount(0);
          }
          setIsLoadingRemote(false);
        })
        .catch((err) => {
          console.error('[OperationsExportModal] Fetch export logs error:', err);
          if (!isCancelled) {
            setFetchedLogs([]);
            setRemoteMatchingCount(0);
            setIsLoadingRemote(false);
          }
        });

      return () => {
        isCancelled = true;
      };
    }

    setIsLoadingRemote(false);
  }, [visible, isPreloadedMode, fetchParams]);

  const activeLogs = useMemo(
    () => (isPreloadedMode ? initialLogs : fetchedLogs),
    [isPreloadedMode, initialLogs, fetchedLogs]
  );

  const isLoadingLogs = isPreloadedMode ? false : isLoadingRemote;

  const effectiveClientId =
    clientIdProp ||
    fetchParams?.clientId ||
    (viewMode === 'client' ? fetchParams?.entityId : undefined) ||
    (viewMode === 'client' ? activeLogs[0]?.client_id : undefined) ||
    '';

  const supervisorLookupKey = useMemo(() => {
    if (!visible || assignedSupervisorNamesProp !== undefined) return '';
    if (viewMode === 'client' && effectiveClientId) {
      return `client:${effectiveClientId}`;
    }
    const machId =
      fetchParams?.machineId ||
      (viewMode === 'machine' ? fetchParams?.entityId : undefined) ||
      (viewMode === 'machine' ? activeLogs[0]?.machine_id : undefined);
    if (viewMode === 'machine' && machId) {
      return `machine:${machId}`;
    }
    return '';
  }, [visible, assignedSupervisorNamesProp, viewMode, effectiveClientId, fetchParams, activeLogs]);

  // Lazy lookup of assigned client/machine supervisor names (matching Web /api/operations/monitor/supervisors)
  useEffect(() => {
    if (!supervisorLookupKey) return;
    let cancelled = false;

    const loadSupervisors = async () => {
      try {
        const names = new Set<string>();
        const [kind, targetId] = supervisorLookupKey.split(':');
        if (!targetId) return;

        if (kind === 'client') {
          const { data: supRows } = await supabase
            .from('client_supervisors')
            .select(
              'supervisor:users!client_supervisors_supervisor_id_fkey(id, full_name, status)'
            )
            .eq('client_id', targetId);

          for (const row of supRows || []) {
            const rawSup = (row as { supervisor?: unknown }).supervisor;
            const sup = (Array.isArray(rawSup) ? rawSup[0] : rawSup) as
              | { full_name?: string | null; status?: string | null }
              | null
              | undefined;
            if (sup?.full_name?.trim() && (!sup.status || sup.status === 'active')) {
              names.add(sup.full_name.trim());
            }
          }

          if (names.size === 0) {
            const { data: machRows } = await supabase
              .from('machines')
              .select('current_supervisor_id, supervisor_ids')
              .eq('client_id', targetId);
            const fallbackIds = new Set<string>();
            for (const m of machRows || []) {
              if (m.current_supervisor_id) fallbackIds.add(m.current_supervisor_id);
              if (Array.isArray(m.supervisor_ids)) {
                for (const sid of m.supervisor_ids) {
                  if (sid) fallbackIds.add(sid);
                }
              }
            }
            if (fallbackIds.size > 0) {
              const { data: users } = await supabase
                .from('users')
                .select('id, full_name, status')
                .in('id', Array.from(fallbackIds));
              for (const u of users || []) {
                if (u.full_name?.trim() && (!u.status || u.status === 'active')) {
                  names.add(u.full_name.trim());
                }
              }
            }
          }
        } else if (kind === 'machine') {
          const { data: mach } = await supabase
            .from('machines')
            .select('client_id, current_supervisor_id, supervisor_ids')
            .eq('id', targetId)
            .maybeSingle();

          if (mach?.client_id) {
            const { data: supRows } = await supabase
              .from('client_supervisors')
              .select(
                'supervisor:users!client_supervisors_supervisor_id_fkey(id, full_name, status)'
              )
              .eq('client_id', mach.client_id);
            for (const row of supRows || []) {
              const rawSup = (row as { supervisor?: unknown }).supervisor;
              const sup = (Array.isArray(rawSup) ? rawSup[0] : rawSup) as
                | { full_name?: string | null; status?: string | null }
                | null
                | undefined;
              if (sup?.full_name?.trim() && (!sup.status || sup.status === 'active')) {
                names.add(sup.full_name.trim());
              }
            }
          }

          if (names.size === 0 && mach) {
            const fallbackIds = new Set<string>();
            if (mach.current_supervisor_id) fallbackIds.add(mach.current_supervisor_id);
            if (Array.isArray(mach.supervisor_ids)) {
              for (const sid of mach.supervisor_ids) {
                if (sid) fallbackIds.add(sid);
              }
            }
            if (fallbackIds.size > 0) {
              const { data: users } = await supabase
                .from('users')
                .select('id, full_name, status')
                .in('id', Array.from(fallbackIds));
              for (const u of users || []) {
                if (u.full_name?.trim() && (!u.status || u.status === 'active')) {
                  names.add(u.full_name.trim());
                }
              }
            }
          }
        }

        if (!cancelled) {
          setResolvedSupervisors({
            key: supervisorLookupKey,
            names: Array.from(names).sort((a, b) => a.localeCompare(b)),
          });
        }
      } catch {
        if (!cancelled) {
          setResolvedSupervisors({ key: supervisorLookupKey, names: [] });
        }
      }
    };

    void loadSupervisors();
    return () => {
      cancelled = true;
    };
  }, [supervisorLookupKey]);

  const effectiveAssignedSupervisors =
    assignedSupervisorNamesProp !== undefined
      ? assignedSupervisorNamesProp
      : supervisorLookupKey && resolvedSupervisors.key === supervisorLookupKey
      ? resolvedSupervisors.names
      : undefined;
  const isLoadingSupervisors =
    assignedSupervisorNamesProp === undefined &&
    Boolean(supervisorLookupKey) &&
    resolvedSupervisors.key !== supervisorLookupKey;

  const assignedSupervisorDisplay = formatAssignedSupervisorDisplay(
    effectiveAssignedSupervisors,
    isLoadingSupervisors
  );
  const exportedByName = (exportedByNameProp || supervisorName || '—').trim() || '—';

  const matchingCount = isPreloadedMode
    ? totalLogsCount !== undefined
      ? totalLogsCount
      : activeLogs.length
    : remoteMatchingCount;

  const countsExceedMaximum =
    matchingCount !== null && matchingCount > OPERATIONS_EXPORT_MAX_ROWS;
  const previewTruncated =
    matchingCount !== null && activeLogs.length < matchingCount;

  const filterBadges = useMemo(
    () =>
      isPreloadedMode
        ? []
        : buildOperationsExportFilterBadges({
            viewMode,
            entityName: selectedEntityName,
            clientName:
              viewMode === 'client' ? selectedEntityName : fetchParams?.clientName,
            site: selectedLocationLabel || fetchParams?.site,
            machineName: selectedMachineLabel,
            month: fetchParams?.month || 'all',
            monthLabel: selectedMonthLabel,
            customStartDate: fetchParams?.customStartDate,
            customEndDate: fetchParams?.customEndDate,
            condition: fetchParams?.condition,
            search: fetchParams?.search,
            sort: fetchParams?.sort,
          }),
    [
      isPreloadedMode,
      viewMode,
      selectedEntityName,
      fetchParams,
      selectedLocationLabel,
      selectedMachineLabel,
      selectedMonthLabel,
    ]
  );

  const activeMetrics = useMemo(() => {
    if (!isPreloadedMode && fetchParams && !isLoadingLogs) {
      return fetchedMetrics;
    }

    let runHours = 0;
    let otHours = 0;
    let breakdowns = 0;
    let workHours = 0;

    for (const l of activeLogs) {
      const sMtr = l.start_meter ?? 0;
      const eMtr = l.end_meter ?? sMtr;
      runHours +=
        l.running_hours ?? Math.max(0, Math.round((eMtr - sMtr) * 10) / 10);
      otHours += l.overtime_hours ?? 0;
      workHours += calculateShiftWorkHours(l);
      if (l.is_breakdown) breakdowns += 1;
    }

    return {
      totalRunningHours: Math.round(runHours * 10) / 10,
      totalOtHours: Math.round(otHours * 10) / 10,
      totalBreakdowns: breakdowns,
      totalWorkingHours: Math.round(workHours * 10) / 10,
    };
  }, [activeLogs, isPreloadedMode, fetchParams, isLoadingLogs, fetchedMetrics]);

  // Unified paginated A4 report generator (max 32 rows/page, min-row clamp, dynamic shrink).
  const generateReportHtml = (): string => {
    const now = new Date();
    const exportDateTime = `${formatDate(
      now.toISOString().split('T')[0]
    )}, ${formatTo12Hour(
      `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    )}`;

    const isUuid = (val?: string | null): boolean =>
      Boolean(
        val &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            val.trim()
          )
      );

    let cleanClientName = !isUuid(selectedEntityName) ? selectedEntityName : '';
    if (!cleanClientName) {
      const logWithClient = activeLogs.find(
        (l) =>
          (l.client?.company_name && !isUuid(l.client.company_name)) ||
          (l.client?.client_name && !isUuid(l.client.client_name)) ||
          (l.client?.name && !isUuid(l.client.name))
      );
      cleanClientName =
        logWithClient?.client?.company_name ||
        logWithClient?.client?.client_name ||
        logWithClient?.client?.name ||
        'Client Representative';
    }

    cleanClientName = cleanClientName.trim().replace(/^['":\s]+|['":\s]+$/g, '');
    const cleanLocationLabel = (selectedLocationLabel || '')
      .trim()
      .replace(/[,:\s]+$/, '');

    const firstMachine = activeLogs[0]?.machine as
      | { manufacturer?: string | null; model?: string | null; serial_number?: string | null }
      | undefined;
    const firstClient = activeLogs[0]?.client as
      | { city?: string | null; state?: string | null }
      | undefined;

    const clientCityState =
      formatReportCityState(selectedSiteCity, selectedSiteState) ||
      formatReportCityState(
        selectedClientCity ?? firstClient?.city,
        selectedClientState ?? firstClient?.state
      );

    const machineModelDisplay = (
      selectedMachineModel ||
      firstMachine?.model ||
      (viewMode === 'machine' ? selectedEntityName : '') ||
      ''
    ).trim();
    const machineSerialDisplay = (
      selectedMachineSerial ||
      firstMachine?.serial_number ||
      ''
    ).trim();
    const machineManufacturerDisplay = (
      selectedMachineManufacturer ||
      firstMachine?.manufacturer ||
      ''
    ).trim();

    const operatorPhoneDisplay = (
      selectedOperatorPhone ||
      activeLogs[0]?.operator?.phone ||
      ''
    ).trim();

    const isAllMachines =
      viewMode === 'machine' && selectedEntityName.toLowerCase() === 'all machines';
    const isAllOperators =
      viewMode === 'operator' && selectedEntityName.toLowerCase() === 'all operators';

    let reportTitle: string;
    let headerSubtitle: string;
    if (viewMode === 'client') {
      reportTitle = cleanClientName || 'All Clients';
      headerSubtitle = clientCityState;
    } else if (viewMode === 'machine') {
      if (isAllMachines) {
        reportTitle = 'All Fleet Machines';
        headerSubtitle = 'Running Hours Report';
      } else {
        reportTitle = machineModelDisplay || machineSerialDisplay || 'Machine';
        headerSubtitle = machineSerialDisplay ? `Serial No.: ${machineSerialDisplay}` : '';
      }
    } else if (viewMode === 'operator') {
      if (isAllOperators) {
        reportTitle = 'All Operators';
        headerSubtitle = 'Running Hours Report';
      } else {
        reportTitle = selectedEntityName || 'Operator';
        headerSubtitle = operatorPhoneDisplay;
      }
    } else {
      reportTitle = 'All Fleet Operations';
      headerSubtitle = 'Running Hours Report';
    }

    const hasAssignedSupervisors = Boolean(
      effectiveAssignedSupervisors && effectiveAssignedSupervisors.length > 0
    );

    const metaItems: { label: string; value: string }[] = [];
    if (viewMode === 'client') {
      // Client Name & Site (City, State) moved to big bold header — never duplicated here.
      if (selectedMachineLabel) {
        metaItems.push({ label: 'Machine', value: escapeHtml(selectedMachineLabel) });
      }
      metaItems.push({ label: 'Supervisor', value: escapeHtml(assignedSupervisorDisplay) });
    } else if (viewMode === 'machine') {
      // Model & Serial No. moved to big bold header — rest stays below.
      if (!isAllMachines && machineManufacturerDisplay) {
        metaItems.push({ label: 'Manufacturer', value: escapeHtml(machineManufacturerDisplay) });
      }
      if (hasAssignedSupervisors || isLoadingSupervisors) {
        metaItems.push({ label: 'Supervisor', value: escapeHtml(assignedSupervisorDisplay) });
      }
      if (cleanLocationLabel && cleanLocationLabel !== 'all') {
        metaItems.push({ label: 'Location', value: escapeHtml(cleanLocationLabel) });
      }
    } else if (viewMode === 'operator') {
      // Operator Name & Number moved to big bold header — rest stays below.
      if (selectedMachineLabel) {
        metaItems.push({ label: 'Equipment', value: escapeHtml(selectedMachineLabel) });
      }
      if (cleanLocationLabel && cleanLocationLabel !== 'all') {
        metaItems.push({ label: 'Location', value: escapeHtml(cleanLocationLabel) });
      }
    } else {
      if (cleanLocationLabel && cleanLocationLabel !== 'all') {
        metaItems.push({ label: 'Location', value: escapeHtml(cleanLocationLabel) });
      }
    }

    metaItems.push({ label: 'Period', value: escapeHtml(selectedMonthLabel) });
    metaItems.push({ label: 'Exported By', value: escapeHtml(exportedByName) });
    metaItems.push({ label: 'Export Date', value: escapeHtml(exportDateTime) });

    const signaturePreparedBy =
      viewMode === 'operator'
        ? selectedEntityName
        : viewMode === 'client'
        ? assignedSupervisorDisplay
        : hasAssignedSupervisors
        ? assignedSupervisorDisplay
        : exportedByName;

    const signatureColumns: PdfSignatureColumn[] = [
      {
        title: 'Prepared By',
        name: `<span style="font-style:italic;font-weight:bold;">${escapeHtml(
          signaturePreparedBy
        )}</span>`,
        subtitle:
          viewMode === 'operator'
            ? '(Machine Operator)'
            : '(Operations Supervisor)',
      },
      {
        title: 'Client Details &amp; Sign-off',
        name: escapeHtml(cleanClientName),
        subtitle:
          clientCityState
            ? `Site: ${escapeHtml(clientCityState)}`
            : cleanLocationLabel && cleanLocationLabel !== 'all'
            ? `Site: ${escapeHtml(cleanLocationLabel)}`
            : 'Site Representative',
      },
      {
        title: 'Verified &amp; Approved By',
        name: 'REACH INTERNATIONAL',
        subtitle: '(Operations / Service Manager)',
      },
    ];

    const kpiItems =
      viewMode === 'client'
        ? [
            { label: 'Total Shifts', value: `${activeLogs.length} Shifts` },
            {
              label: 'Operating Run',
              value: `${activeMetrics.totalRunningHours} hrs`,
              color: '#0369a1',
            },
            {
              label: 'Work Hours',
              value: `${activeMetrics.totalWorkingHours} hrs`,
              color: '#047857',
            },
            {
              label: 'Breakdown Events',
              value: String(activeMetrics.totalBreakdowns),
              color: '#be123c',
            },
          ]
        : [
            { label: 'Total Logs', value: `${activeLogs.length} Shifts` },
            {
              label: 'Operating Run',
              value: `${activeMetrics.totalRunningHours} hrs`,
              color: '#0369a1',
            },
            {
              label: 'Total Overtime',
              value: `${activeMetrics.totalOtHours} hrs`,
              color: '#b45309',
            },
            {
              label: 'Breakdown Events',
              value: String(activeMetrics.totalBreakdowns),
              color: '#be123c',
            },
          ];

    let pagesHtml = '';

    if (viewMode === 'client') {
      const logsByMachine = new Map<string, HourLogRecord[]>();
      for (const l of activeLogs) {
        const mId = l.machine_id || l.machine?.id || 'unassigned';
        const existing = logsByMachine.get(mId);
        if (existing) existing.push(l);
        else logsByMachine.set(mId, [l]);
      }

      const machineInputs: ClientMachineInputGroup<PrintableDailyGroup>[] = [];
      for (const [mId, mLogs] of logsByMachine.entries()) {
        const first = mLogs[0];
        const dailyGroups = groupLogsByDateForPdf(mLogs, cleanClientName);
        if (dailyGroups.length === 0) continue;
        machineInputs.push({
          machineId: mId,
          machineObj: {
            id: mId,
            machine_id: first?.machine_code || first?.machine?.machine_id || null,
            model: first?.machine?.model || first?.machine_code || 'Equipment',
            serial_number: first?.machine?.serial_number || null,
          },
          dailyGroups,
          sumDayRT: dailyGroups.reduce((acc, g) => acc + g.totalRunningHours, 0),
          sumWorkingHours: dailyGroups.reduce(
            (acc, g) => acc + g.totalWorkingHours,
            0
          ),
          sumBreakdownHours: dailyGroups.reduce(
            (acc, g) => acc + g.totalBreakdownHours,
            0
          ),
        });
      }

      if (machineInputs.length === 0) {
        const emptyLayout = calculateA4PrintLayout({
          rowCount: 1,
          isFirstPage: true,
          isLastPage: true,
          hasKpiStrip: false,
          hasTfoot: false,
        });
        pagesHtml = buildReportPageHtml({
          reportTitle,
          headerSubtitle,
          metaItems,
          pageNumber: 1,
          totalPages: 1,
          isFirstPage: true,
          isLastPage: true,
          signatureColumns,
          layout: emptyLayout,
          bodyHtml: buildUnifiedLogTableHtml({
            rows: [],
            viewMode: 'client',
            layout: emptyLayout,
            showTotals: false,
            totalDaysCount: 0,
            sumDayRT: 0,
            sumWorkingHours: 0,
            sumBreakdownHours: 0,
          }),
        });
      } else {
        const totalDaysByMachine = new Map<string, number>();
        for (const m of machineInputs) {
          totalDaysByMachine.set(m.machineId, m.dailyGroups.length);
        }
        const clientPages = paginateClientMachineGroups(machineInputs);
        pagesHtml = clientPages
          .map((page) => {
            const showTotals =
              page.isLastChunkOfMachine && page.dailyGroups.length > 0;
            const totalDays =
              totalDaysByMachine.get(page.machineId) ?? page.dailyGroups.length;
            const layout = calculateA4PrintLayout({
              rowCount: page.dailyGroups.length,
              isFirstPage: page.isFirstPage,
              isLastPage: page.isLastPage,
              hasKpiStrip: page.isFirstPage,
              hasMachineBanner: true,
              hasTfoot: showTotals,
            });
            return buildReportPageHtml({
              reportTitle,
              headerSubtitle,
              metaItems,
              pageNumber: page.pageNumber,
              totalPages: page.totalPages,
              isFirstPage: page.isFirstPage,
              isLastPage: page.isLastPage,
              kpiHtml: page.isFirstPage
                ? buildPdfHtmlKpiStrip(kpiItems, {
                    compact: layout.isCompactChrome,
                  })
                : undefined,
              signatureColumns,
              layout,
              bodyHtml: buildUnifiedLogTableHtml({
                rows: page.dailyGroups,
                viewMode: 'client',
                layout,
                showTotals,
                totalDaysCount: totalDays,
                sumDayRT: page.sumDayRT,
                sumWorkingHours: page.sumWorkingHours,
                sumBreakdownHours: page.sumBreakdownHours,
                machineBanner: {
                  model: String(page.machineObj.model || 'Equipment'),
                  serial: page.machineObj.serial_number || undefined,
                  badge: page.machineObj.machine_id || undefined,
                  totalDays,
                  sumDayRT: page.sumDayRT,
                  sumWorkingHours: page.sumWorkingHours,
                  sumBreakdownHours: page.sumBreakdownHours,
                },
              }),
            });
          })
          .join('\n');
      }
    } else {
      const groupedLogs = groupLogsByDateForPdf(activeLogs, cleanClientName);
      const sumDayRT = groupedLogs.reduce((acc, g) => acc + g.totalRunningHours, 0);
      const sumWorkingHours = groupedLogs.reduce(
        (acc, g) => acc + g.totalWorkingHours,
        0
      );
      const sumBreakdownHours = groupedLogs.reduce(
        (acc, g) => acc + g.totalBreakdownHours,
        0
      );
      const pages = paginateSupervisorLogGroups(groupedLogs);

      pagesHtml = pages
        .map((page) => {
          const showTotals = page.isLastPage && groupedLogs.length > 0;
          const layout = calculateA4PrintLayout({
            rowCount: page.rows.length,
            isFirstPage: page.isFirstPage,
            isLastPage: page.isLastPage,
            hasKpiStrip: page.isFirstPage,
            hasMachineBanner: false,
            hasTfoot: showTotals,
          });
          return buildReportPageHtml({
            reportTitle,
            headerSubtitle,
            metaItems,
            pageNumber: page.pageNumber,
            totalPages: page.totalPages,
            isFirstPage: page.isFirstPage,
            isLastPage: page.isLastPage,
            kpiHtml: page.isFirstPage
              ? buildPdfHtmlKpiStrip(kpiItems, {
                  compact: layout.isCompactChrome,
                })
              : undefined,
            signatureColumns,
            layout,
            bodyHtml: buildUnifiedLogTableHtml({
              rows: page.rows,
              viewMode,
              layout,
              showTotals,
              totalDaysCount: groupedLogs.length,
              sumDayRT,
              sumWorkingHours,
              sumBreakdownHours,
            }),
          });
        })
        .join('\n');
    }

    return buildPdfHtmlWrapper({
      title: escapeHtml(reportTitle),
      bodyContent: pagesHtml,
    });
  };

  const getExportFilename = (extension: 'pdf' | 'csv'): string => {
    const rawName = `ReachInternational_${viewMode}_${selectedEntityName}_${selectedMonthLabel}_${getISTDateString()}`;
    return sanitizeExportFilename(rawName, extension);
  };

  const handleExportPdf = async () => {
    try {
      setIsExportingPdf(true);
      haptics.select();
      const html = generateReportHtml();
      const { Print, Sharing, FileSystem } = loadExportNativeModules();

      if (Platform.OS === 'web') {
        await Print.printAsync({ html });
        notifyLogsPdfExported(
          activeLogs.length,
          new Set(activeLogs.map((l) => l.machine_id || l.machine_code)).size
        );
        await haptics.confirm();
        onClose();
      } else {
        const { uri } = await Print.printToFileAsync({ html });
        const filename = getExportFilename('pdf');
        const targetUri = `${FileSystem.cacheDirectory}${filename}`;

        await FileSystem.copyAsync({ from: uri, to: targetUri });

        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(targetUri, {
            mimeType: 'application/pdf',
            dialogTitle: filename,
            UTI: 'com.adobe.pdf',
          });
        } else {
          showToast('success', 'PDF Ready', `Report file created:\n${targetUri}`);
        }
        notifyLogsPdfExported(
          activeLogs.length,
          new Set(activeLogs.map((l) => l.machine_id || l.machine_code)).size
        );
        await haptics.confirm();
        onClose();
      }
    } catch (err: unknown) {
      await haptics.reject();
      console.error('[OperationsExportModal] PDF export error:', err);
      const message =
        err instanceof Error ? err.message : 'Failed to generate PDF document.';
      showToast('error', 'Export Error', message);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleCancelCsv = useCallback(() => {
    csvCancelledRef.current = true;
    haptics.warning();
    streamAbortRef.current?.abort();
    void downloadResumableRef.current?.cancelAsync().catch(() => {});
  }, []);

  const exportCsvViaApi = async (): Promise<'done' | 'cancelled' | 'fallback'> => {
    if (!fetchParams) return 'fallback';
    const appUrl = getAppUrl();
    if (!appUrl) return 'fallback';

    const queryStr = buildOperationsExportQueryString(fetchParams);
    const url = `${appUrl}/api/operations/export?${queryStr}`;

    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    const authHeaders: Record<string, string> = token
      ? { Authorization: `Bearer ${token}` }
      : {};

    const controller = new AbortController();
    streamAbortRef.current = controller;

    const head = await fetch(url, {
      method: 'HEAD',
      headers: { ...authHeaders, 'Cache-Control': 'no-store' },
      signal: controller.signal,
    });

    if (!head.ok) {
      const errRes = await fetch(url, {
        headers: authHeaders,
        signal: controller.signal,
      });
      const body = await errRes.json().catch(() => null);
      throw new Error(body?.error || `Export failed (HTTP ${head.status}).`);
    }

    const headerCount = Number(
      head.headers.get(OPERATIONS_EXPORT_ROW_COUNT_HEADER)
    );
    if (Number.isFinite(headerCount)) {
      setRemoteMatchingCount(headerCount);
    }

    const filename = getExportFilename('csv');

    if (Platform.OS === 'web') {
      const res = await fetch(url, {
        method: 'GET',
        headers: { ...authHeaders, 'Cache-Control': 'no-store' },
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `Export failed (HTTP ${res.status}).`);
      }

      const reader = res.body?.getReader();
      if (!reader) {
        const text = await res.text();
        if (!downloadFileOnWeb(text, filename, 'text/csv;charset=utf-8;')) {
          throw new Error('Unable to initiate the CSV download in this browser.');
        }
        return 'done';
      }

      let newlineTotal = 0;
      const chunks: BlobPart[] = [];
      for (;;) {
        if (csvCancelledRef.current || controller.signal.aborted) {
          return 'cancelled';
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(new Uint8Array(value));
          for (let i = 0; i < value.length; i++) {
            if (value[i] === 10) newlineTotal++;
          }
          setStreamProgressRows(Math.max(0, newlineTotal - 1));
        }
      }

      if (csvCancelledRef.current || controller.signal.aborted) {
        return 'cancelled';
      }

      const blob = new Blob(chunks, { type: 'text/csv;charset=utf-8;' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.setAttribute('download', filename);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        try {
          link.parentNode?.removeChild(link);
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore cleanup
        }
      }, 1500);
      return 'done';
    }

    const { Sharing, FileSystem } = loadExportNativeModules();
    const targetUri = `${FileSystem.cacheDirectory}${filename}`;
    const resumable = FileSystem.createDownloadResumable(
      url,
      targetUri,
      { headers: authHeaders },
      (dp) => {
        if (csvCancelledRef.current) return;
        const expectedBytes = dp.totalBytesExpectedToWrite;
        const totalHint = Number.isFinite(headerCount)
          ? headerCount
          : remoteMatchingCount;
        if (expectedBytes > 0 && totalHint && totalHint > 0) {
          const ratio = Math.min(1, dp.totalBytesWritten / expectedBytes);
          setStreamProgressRows(Math.round(ratio * totalHint));
        } else if (dp.totalBytesWritten > 0) {
          setStreamProgressRows(Math.max(1, Math.round(dp.totalBytesWritten / 180)));
        }
      }
    );
    downloadResumableRef.current = resumable;

    const result = await resumable.downloadAsync();
    downloadResumableRef.current = null;

    if (csvCancelledRef.current || !result) {
      await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => {});
      return 'cancelled';
    }

    if (result.status !== 200) {
      await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => {});
      throw new Error(`Export failed (HTTP ${result.status}).`);
    }

    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(result.uri, {
        mimeType: 'text/csv',
        dialogTitle: filename,
        UTI: 'public.comma-separated-values-text',
      });
    } else {
      showToast('success', 'CSV Saved', `Spreadsheet saved to:\n${result.uri}`);
    }
    return 'done';
  };

  const handleExportCsv = async () => {
    csvCancelledRef.current = false;
    setStreamProgressRows(0);

    try {
      setIsExportingCsv(true);
      haptics.select();

      // Stream full rows from server whenever not preloaded OR when local rows are partial.
      if (!isPreloadedMode || previewTruncated) {
        const apiOutcome = await exportCsvViaApi();
        if (apiOutcome === 'cancelled' || csvCancelledRef.current) {
          showToast(
            'warning',
            OPERATIONS_EXPORT_COPY.cancelSuccessTitle,
            OPERATIONS_EXPORT_COPY.cancelSuccessDescription
          );
          return;
        }

        if (apiOutcome === 'done') {
          const finalCount = matchingCount ?? activeLogs.length;
          const toastMsg = formatOperationsExportSuccessToast(finalCount);
          notifyLogsCsvExported(finalCount);
          showToast('success', toastMsg.title, toastMsg.description);
          await haptics.confirm();
          onClose();
          return;
        }
      }

      // Preloaded mode (or offline fallback): emit the identical 31-column RFC 4180 CSV.
      const sortedLogsForCsv = [...activeLogs].sort((a, b) => {
        const dateA = a.log_date ? new Date(a.log_date).getTime() : 0;
        const dateB = b.log_date ? new Date(b.log_date).getTime() : 0;
        if (dateA !== dateB) return dateA - dateB;
        return getShiftOrderWeight(a) - getShiftOrderWeight(b);
      });

      const exportRows: OperationsExportRow[] = sortedLogsForCsv.map((log) => {
        const logAny = log as unknown as Record<string, unknown>;
        return {
          id: log.id,
          log_date: log.log_date,
          machine_code: log.machine_code || log.machine?.machine_id || '',
          machine_model: log.machine?.model || '',
          serial_number: log.machine?.serial_number || '',
          client_name:
            log.client?.company_name ||
            (viewMode === 'client' ? selectedEntityName : '') ||
            null,
          client_code:
            ((log.client as unknown as Record<string, unknown> | undefined)
              ?.code as string) || null,
          operator_name:
            log.operator?.full_name ||
            (logAny.operator_name as string) ||
            (viewMode === 'operator' ? selectedEntityName : null),
          operator_phone:
            ((log.operator as unknown as Record<string, unknown> | undefined)
              ?.phone as string) || null,
          supervisor_name:
            ((logAny.supervisor as Record<string, unknown> | undefined)
              ?.full_name as string) ||
            supervisorName ||
            null,
          shift: log.shift || null,
          shift_code: log.shift_code || null,
          start_meter: log.start_meter ?? null,
          end_meter: log.end_meter ?? null,
          running_hours: log.running_hours ?? null,
          overtime_hours: log.overtime_hours ?? null,
          normal_working_hours: log.normal_working_hours ?? null,
          start_time: log.start_time || null,
          end_time: log.end_time || null,
          location: log.location || log.client?.city || selectedLocationLabel || null,
          site: log.location || selectedLocationLabel || null,
          machine_condition: (logAny.machine_condition as string) || null,
          is_breakdown: Boolean(log.is_breakdown),
          breakdown_start_time: (logAny.breakdown_start_time as string) || null,
          breakdown_end_time: (logAny.breakdown_end_time as string) || null,
          breakdown_duration: (logAny.breakdown_duration as string) || null,
          breakdown_hours: (logAny.breakdown_hours as number | null) ?? null,
          breakdown_minutes: (logAny.breakdown_minutes as number | null) ?? null,
          maintenance_minutes: (logAny.maintenance_minutes as number | null) ?? null,
          remarks: log.remarks || null,
          idempotency_key: (logAny.idempotency_key as string) || null,
          created_at: log.created_at || null,
        };
      });

      const filename = getExportFilename('csv');
      const csvContent =
        serializeOperationsExportCsvHeader() +
        serializeOperationsExportCsvRows(exportRows);

      if (Platform.OS === 'web') {
        const downloaded = downloadFileOnWeb(
          csvContent,
          filename,
          'text/csv;charset=utf-8;'
        );
        if (!downloaded) {
          showToast(
            'error',
            OPERATIONS_EXPORT_COPY.exportErrorTitle,
            'Unable to initiate file download in browser.'
          );
        } else {
          const toastMsg = formatOperationsExportSuccessToast(exportRows.length);
          notifyLogsCsvExported(exportRows.length);
          showToast('success', toastMsg.title, toastMsg.description);
          await haptics.confirm();
          onClose();
        }
      } else {
        const { Sharing, FileSystem } = loadExportNativeModules();
        const targetUri = `${FileSystem.cacheDirectory}${filename}`;
        await FileSystem.writeAsStringAsync(targetUri, csvContent, {
          encoding: FileSystem.EncodingType.UTF8,
        });

        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(targetUri, {
            mimeType: 'text/csv',
            dialogTitle: filename,
            UTI: 'public.comma-separated-values-text',
          });
        } else {
          showToast('success', 'CSV Saved', `Spreadsheet saved to:\n${targetUri}`);
        }
        const toastMsg = formatOperationsExportSuccessToast(exportRows.length);
        notifyLogsCsvExported(exportRows.length);
        showToast('success', toastMsg.title, toastMsg.description);
        await haptics.confirm();
        onClose();
      }
    } catch (err: unknown) {
      if (csvCancelledRef.current || isAbortError(err)) {
        showToast(
          'warning',
          OPERATIONS_EXPORT_COPY.cancelSuccessTitle,
          OPERATIONS_EXPORT_COPY.cancelSuccessDescription
        );
      } else {
        await haptics.reject();
        console.error('[OperationsExportModal] CSV export error:', err);
        const message =
          err instanceof Error
            ? err.message
            : 'Failed to generate spreadsheet file.';
        showToast('error', OPERATIONS_EXPORT_COPY.exportErrorTitle, message);
      }
    } finally {
      streamAbortRef.current = null;
      downloadResumableRef.current = null;
      setIsExportingCsv(false);
    }
  };

  const countStatusLabel = isPreloadedMode
    ? previewTruncated && matchingCount !== null
      ? `${activeLogs.length.toLocaleString('en-IN')} loaded of ${matchingCount.toLocaleString('en-IN')} rows`
      : formatOperationsExportCountLabel(activeLogs.length)
    : formatOperationsExportCountLabel(matchingCount);

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      origin={origin}
      variant="center"
      panelStyle={styles.dialogSurface}
    >
      {/* Header */}
      <View style={[styles.headerRow, { borderBottomColor: theme.colors.hairline }]}>
        <Text variant="heading" style={{ color: theme.colors.ink, flex: 1 }}>
          {getOperationsExportModalTitle(viewMode)}
        </Text>
        <Touchable
          preset="icon"
          onPress={onClose}
          style={[styles.closeBtn, { backgroundColor: theme.colors.canvas }]}
          accessibilityLabel="Close"
        >
          <X size={16} color={theme.colors.mute} />
        </Touchable>
      </View>

      <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
        {/* Hide redundant Active Filters summary in preloaded mode (filters already applied on screen). */}
        {!isPreloadedMode && (
          <View
            style={[
              styles.filtersBox,
              {
                backgroundColor: theme.colors.canvas,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            <View style={styles.filtersTopRow}>
              <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
                {OPERATIONS_EXPORT_COPY.activeFiltersTitle}
              </Text>
              <Text
                variant="mono"
                weight="semibold"
                style={{
                  color: countsExceedMaximum ? theme.colors.error : theme.colors.ink,
                }}
              >
                {countStatusLabel}
              </Text>
            </View>
            <View style={styles.filterPillsRow}>
              {filterBadges.map((badge) => (
                <View
                  key={badge.key}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor: theme.colors.canvasElevated,
                      borderColor: theme.colors.hairline,
                    },
                  ]}
                >
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    {badge.label}:{' '}
                  </Text>
                  <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
                    {badge.value}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Loading Indicator (only in remote-fetch mode) or Direct Export Actions */}
        {isLoadingLogs ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={theme.colors.link} />
            <Text variant="caption" style={[styles.loadingText, { color: theme.colors.mute }]}>
              {OPERATIONS_EXPORT_COPY.preparingCountLabel}
            </Text>
          </View>
        ) : (
          <View style={styles.actionsWrap}>
            {/* Streaming Progress + Cancel Control (remote-fetch mode only) */}
            {isExportingCsv && !isPreloadedMode && (
              <View
                style={[
                  styles.progressBox,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.primary,
                  },
                ]}
              >
                <View style={styles.progressHeader}>
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                  <Text
                    variant="caption"
                    weight="semibold"
                    style={{ color: theme.colors.ink, flex: 1 }}
                  >
                    {formatOperationsExportProgressLabel(
                      streamProgressRows,
                      matchingCount
                    )}
                  </Text>
                </View>
                <Touchable
                  preset="button"
                  onPress={handleCancelCsv}
                  style={[
                    styles.cancelBtn,
                    {
                      borderColor: theme.colors.error,
                      backgroundColor: theme.colors.canvasElevated,
                    },
                  ]}
                  accessibilityLabel={OPERATIONS_EXPORT_COPY.cancelExportLabel}
                >
                  <X size={14} color={theme.colors.error} style={{ marginRight: 6 }} />
                  <Text
                    variant="caption"
                    weight="semibold"
                    style={{ color: theme.colors.error }}
                  >
                    {OPERATIONS_EXPORT_COPY.cancelExportLabel}
                  </Text>
                </Touchable>
              </View>
            )}

            {/* 1. PDF Document Export */}
            <Touchable
              preset="button"
              onPress={handleExportPdf}
              disabled={isExportingPdf || isExportingCsv || activeLogs.length === 0}
              style={[
                styles.actionBtn,
                {
                  backgroundColor: theme.colors.primary,
                  borderColor: theme.colors.primary,
                  opacity: activeLogs.length === 0 ? 0.5 : 1,
                },
              ]}
              accessibilityLabel="Share or Save PDF Document"
            >
              {isExportingPdf ? (
                <ActivityIndicator size="small" color={theme.colors.onPrimary} />
              ) : (
                <>
                  <Printer
                    size={16}
                    color={theme.colors.onPrimary}
                    style={{ marginRight: 8 }}
                  />
                  <Text variant="label" style={{ color: theme.colors.onPrimary }}>
                    {Platform.OS === 'web'
                      ? OPERATIONS_EXPORT_COPY.printLabel
                      : OPERATIONS_EXPORT_COPY.sharePdfLabel}
                  </Text>
                </>
              )}
            </Touchable>

            {/* 2. CSV Spreadsheet Export */}
            <Touchable
              preset="button"
              onPress={handleExportCsv}
              disabled={
                isExportingPdf ||
                isExportingCsv ||
                activeLogs.length === 0 ||
                countsExceedMaximum
              }
              style={[
                styles.actionBtnSecondary,
                {
                  backgroundColor: theme.colors.canvas,
                  borderColor: theme.colors.hairline,
                  opacity:
                    activeLogs.length === 0 || countsExceedMaximum ? 0.5 : 1,
                },
              ]}
              accessibilityLabel="Export CSV File"
            >
              {isExportingCsv ? (
                <View style={styles.csvBtnInner}>
                  <ActivityIndicator size="small" color={theme.colors.ink} />
                  <Text variant="label" style={{ color: theme.colors.ink }}>
                    {OPERATIONS_EXPORT_COPY.exportingCsvLabel}
                  </Text>
                </View>
              ) : (
                <>
                  <FileSpreadsheet
                    size={16}
                    color={theme.colors.success}
                    style={{ marginRight: 8 }}
                  />
                  <Text variant="label" style={{ color: theme.colors.ink }}>
                    {OPERATIONS_EXPORT_COPY.exportCsvLabel}
                  </Text>
                </>
              )}
            </Touchable>

            {previewTruncated && !countsExceedMaximum && matchingCount !== null && (
              <Text
                variant="caption"
                style={[styles.countNote, { color: theme.colors.mute }]}
              >
                {isPreloadedMode
                  ? `Showing and exporting ${activeLogs.length.toLocaleString('en-IN')} loaded rows of ${matchingCount.toLocaleString('en-IN')} total matching rows.`
                  : formatOperationsExportPreviewNotice(
                      activeLogs.length,
                      matchingCount,
                      OPERATIONS_EXPORT_MAX_ROWS
                    )}
              </Text>
            )}
            {countsExceedMaximum && matchingCount !== null && (
              <Text
                variant="caption"
                weight="semibold"
                style={[styles.countNote, { color: theme.colors.error }]}
                accessibilityRole="alert"
              >
                {formatOperationsExportTooManyRowsMessage(
                  matchingCount,
                  OPERATIONS_EXPORT_MAX_ROWS
                )}
              </Text>
            )}
          </View>
        )}
      </ScrollView>
    </AppModal>
  );
};

const styles = StyleSheet.create({
  dialogSurface: {
    width: '100%',
    maxWidth: 440,
    padding: spacingNumeric.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacingNumeric.md,
    borderBottomWidth: 1,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filtersBox: {
    marginTop: spacingNumeric.md,
    padding: spacingNumeric.sm,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    gap: 8,
  },
  filtersTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  filterPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  loadingBox: {
    minHeight: 132,
    paddingVertical: spacingNumeric.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: {
    marginTop: 4,
  },
  countNote: {
    marginTop: spacingNumeric.xs,
    textAlign: 'center',
  },
  actionsWrap: {
    gap: 10,
    marginTop: spacingNumeric.md,
  },
  progressBox: {
    padding: spacingNumeric.sm,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    gap: 8,
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cancelBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
  },
  actionBtnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
  },
  csvBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
