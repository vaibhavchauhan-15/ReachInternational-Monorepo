import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  View,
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

/**
 * Export-only native modules (expo-print / expo-sharing / expo-file-system) are resolved
 * lazily on first export. Importing them at module scope registers their native modules and
 * buffers during app start even though the Operations screen never prints on open.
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
import {
  formatDate,
  formatTo12Hour,
  parseBreakdownString,
  getISTDateString,
  buildOperationsExportFilterBadges,
  buildOperationsExportQueryString,
  formatOperationsExportCountLabel,
  formatOperationsExportFilterSummaryText,
  formatOperationsExportPreviewNotice,
  formatOperationsExportProgressLabel,
  formatOperationsExportSuccessToast,
  formatOperationsExportTooManyRowsMessage,
  isAbortError,
  OPERATIONS_EXPORT_COPY,
  serializeOperationsExportCsvHeader,
  serializeOperationsExportCsvRows,
  type OperationsExportRow,
} from '@reachinternational/utils';
import { notifyLogsPdfExported, notifyLogsCsvExported } from '../../lib/notifications';
import {
  buildPdfHtmlHeader,
  buildPdfHtmlKpiStrip,
  buildPdfHtmlSignatureBlock,
  buildPdfHtmlWrapper,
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

export interface OperationsExportModalProps {
  visible: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  logs?: HourLogRecord[];
  fetchParams?: MobileExportLogsParams;
  viewMode: 'all' | 'machine' | 'client' | 'operator';
  selectedEntityName: string;
  selectedMonthLabel: string;
  selectedLocationLabel?: string;
  selectedMachineLabel?: string;
  totalRunningHours?: number;
  totalOtHours?: number;
  totalBreakdowns?: number;
  supervisorName?: string;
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
  const rounded = Math.abs(val - Math.round(val)) < 0.05 ? Math.round(val) : Math.round(val * 10) / 10;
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
};

const calculateShiftBreakdownHours = (log: HourLogRecord): number => {
  if (!log.is_breakdown) return 0;
  if ((log as any).breakdown_hours != null && Number((log as any).breakdown_hours) > 0) {
    return Number((log as any).breakdown_hours);
  }
  if ((log as any).breakdown_minutes != null && Number((log as any).breakdown_minutes) > 0) {
    return Number((log as any).breakdown_minutes) / 60;
  }
  const parsed = parseBreakdownString((log as any).breakdown_duration || log.remarks);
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
  const s = (log.shift_code || log.shift || '').toLowerCase();
  if (s.includes('s1') || s.includes('morning') || s.includes('day')) return 1;
  if (s.includes('s2') || s.includes('afternoon')) return 2;
  if (s.includes('s3') || s.includes('evening')) return 3;
  if (s.includes('s4') || s.includes('night')) return 4;
  return 5;
};

export const OperationsExportModal: React.FC<OperationsExportModalProps> = ({
  visible,
  onClose,
  origin,
  logs: initialLogs = [],
  fetchParams,
  viewMode,
  selectedEntityName,
  selectedMonthLabel,
  selectedLocationLabel,
  selectedMachineLabel,
  totalRunningHours: initialRunHours,
  totalOtHours: initialOtHours,
  totalBreakdowns: initialBreakdowns,
  supervisorName = 'Operations Supervisor',
}) => {
  const { theme } = useTheme();
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingCsv, setIsExportingCsv] = useState(false);
  const [streamProgressRows, setStreamProgressRows] = useState(0);
  // Exact matching row count for the active filter selection. The preview is
  // bounded, but truncation is always surfaced — never silent.
  const [matchingCount, setMatchingCount] = useState<number | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const downloadResumableRef = useRef<{ cancelAsync: () => Promise<void> } | null>(null);
  const csvCancelledRef = useRef(false);

  // Dynamic logs state (if fetchParams provided, fetches complete unpaginated dataset)
  const [fetchedLogs, setFetchedLogs] = useState<HourLogRecord[]>(initialLogs);
  const [isLoadingLogs, setIsLoadingLogs] = useState<boolean>(Boolean(fetchParams));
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

    if (fetchParams) {
      let isCancelled = false;
      setIsLoadingLogs(true);
      setMatchingCount(null);

      fetchOperationsExportLogs(fetchParams)
        .then((res) => {
          if (!isCancelled) {
            if (res.success && res.logs) {
              setFetchedLogs(res.logs);
              setMatchingCount(
                typeof res.totalCount === 'number' ? res.totalCount : res.logs.length
              );
              setFetchedMetrics({
                totalRunningHours: res.summary.totalRunningHours,
                totalOtHours: res.summary.totalOtHours,
                totalBreakdowns: res.summary.totalBreakdowns,
                totalWorkingHours: res.summary.totalWorkingHours,
              });
            } else {
              setFetchedLogs(initialLogs);
              setMatchingCount(initialLogs.length);
            }
          }
        })
        .catch((err) => {
          console.error('[OperationsExportModal] Fetch export logs error:', err);
          if (!isCancelled) {
            setFetchedLogs(initialLogs);
            setMatchingCount(initialLogs.length);
          }
        })
        .finally(() => {
          if (!isCancelled) {
            setIsLoadingLogs(false);
          }
        });

      return () => {
        isCancelled = true;
      };
    } else {
      setFetchedLogs(initialLogs);
      setMatchingCount(initialLogs.length);
      setIsLoadingLogs(false);
    }
  }, [visible, fetchParams, initialLogs]);

  const activeLogs = fetchedLogs;
  const countsExceedMaximum =
    matchingCount !== null && matchingCount > OPERATIONS_EXPORT_MAX_ROWS;
  const previewTruncated =
    matchingCount !== null && activeLogs.length < matchingCount;

  const filterBadges = useMemo(
    () =>
      buildOperationsExportFilterBadges({
        viewMode,
        entityName: selectedEntityName,
        clientName: viewMode === 'client' ? selectedEntityName : fetchParams?.clientName,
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
      viewMode,
      selectedEntityName,
      fetchParams,
      selectedLocationLabel,
      selectedMachineLabel,
      selectedMonthLabel,
    ]
  );

  const filterSummaryText = useMemo(
    () =>
      formatOperationsExportFilterSummaryText({
        viewMode,
        entityName: selectedEntityName,
        clientName: viewMode === 'client' ? selectedEntityName : fetchParams?.clientName,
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
      viewMode,
      selectedEntityName,
      fetchParams,
      selectedLocationLabel,
      selectedMachineLabel,
      selectedMonthLabel,
    ]
  );

  // Aggregate Metrics
  const activeMetrics = useMemo(() => {
    if (fetchParams && !isLoadingLogs) {
      return fetchedMetrics;
    }

    let runHours = 0;
    let otHours = 0;
    let breakdowns = 0;
    let workHours = 0;

    activeLogs.forEach((l) => {
      const sMtr = l.start_meter ?? 0;
      const eMtr = l.end_meter ?? sMtr;
      runHours += l.running_hours ?? Math.max(0, Math.round((eMtr - sMtr) * 10) / 10);
      otHours += l.overtime_hours ?? 0;
      workHours += calculateShiftWorkHours(l);
      if (l.is_breakdown) breakdowns += 1;
    });

    return {
      totalRunningHours: Math.round(runHours * 10) / 10,
      totalOtHours: Math.round(otHours * 10) / 10,
      totalBreakdowns: breakdowns,
      totalWorkingHours: Math.round(workHours * 10) / 10,
    };
  }, [activeLogs, fetchParams, isLoadingLogs, fetchedMetrics]);

  // Generate Base HTML matching PrintableSupervisorLogsModal.tsx & pdf-html-templates.ts
  const generateReportHtml = (): string => {
    const reportTitle =
      viewMode === 'operator'
        ? 'OPERATOR DAILY MACHINE LOG REPORT'
        : viewMode === 'client'
        ? 'SITE MACHINE RUNNING HOURS REPORT'
        : 'MACHINE RUNNING HOURS REPORT';

    const now = new Date();
    const exportDateTime = `${formatDate(now.toISOString().split('T')[0])}, ${formatTo12Hour(
      `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    )}`;

    const isUuid = (val?: string | null): boolean =>
      Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));

    // Resolve client name cleanly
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
    const cleanLocationLabel = (selectedLocationLabel || '').trim().replace(/[,:\s]+$/, '');

    // Sort logs chronologically by date and shift
    const sortedLogs = [...activeLogs].sort((a, b) => {
      const dateA = a.log_date ? new Date(a.log_date).getTime() : 0;
      const dateB = b.log_date ? new Date(b.log_date).getTime() : 0;
      if (dateA !== dateB) return dateA - dateB;
      return getShiftOrderWeight(a) - getShiftOrderWeight(b);
    });

    let tbodyRowsHtml = '';
    let sumTotalRT = 0;
    let sumTotalWork = 0;
    let sumTotalBkd = 0;

    if (viewMode === 'operator') {
      // Operator Mode: Full individual shift log rows for precise meter & timing transparency
      tbodyRowsHtml = sortedLogs
        .map((log, idx) => {
          const formattedDate = formatExcelDate(log.log_date || '');
          const sMtr = Number(log.start_meter ?? 0);
          const eMtr = Number(log.end_meter ?? sMtr);
          const rt = Number(log.running_hours ?? Math.max(0, Math.round((eMtr - sMtr) * 10) / 10));
          const wh = calculateShiftWorkHours(log);
          const bkd = calculateShiftBreakdownHours(log);

          sumTotalRT += rt;
          sumTotalWork += wh;
          sumTotalBkd += bkd;

          const machInfo = log.machine?.model
            ? `${log.machine.model}${log.machine.serial_number ? ` (SN: ${log.machine.serial_number})` : ''}`
            : log.machine_code || 'Machine';

          const clientInfo = log.client?.company_name || log.client?.client_name || log.client?.name || 'Base Yard';
          const shiftStr = log.shift_code || log.shift || 'Shift';
          const timingStr = log.start_time && log.end_time
            ? `${formatTo12Hour(log.start_time)} – ${formatTo12Hour(log.end_time)}`
            : '—';

          const bkdMin = Math.round(bkd * 60);
          const bdCell = bkdMin > 0
            ? `<span style="color:#be123c; font-weight:bold;">${Math.floor(bkdMin / 60)}h ${bkdMin % 60}m</span>`
            : `<span style="color:#737373;">0h</span>`;

          return `
            <tr style="border-bottom: 1px solid #ebebeb; font-size: 8px; line-height: 1.25;">
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace; font-weight: bold;">${formattedDate}</td>
              <td style="padding: 4px 2px; text-align: left; vertical-align: middle; font-weight: 600;">${machInfo}</td>
              <td style="padding: 4px 2px; text-align: left; vertical-align: middle; color: #525252;">${clientInfo}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace; font-weight: 700; color: #0369a1;">${shiftStr}</td>
              <td style="padding: 4px 2px; text-align: right; vertical-align: middle; font-family: monospace;">${sMtr.toFixed(1)}</td>
              <td style="padding: 4px 2px; text-align: right; vertical-align: middle; font-family: monospace; font-weight: bold;">${eMtr.toFixed(1)}</td>
              <td style="padding: 4px 2px; text-align: right; vertical-align: middle; font-family: monospace; font-weight: 700; color: #0284c7;">+${rt.toFixed(1)}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace;">${timingStr}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace;">${bdCell}</td>
            </tr>
          `;
        })
        .join('');
    } else {
      // Machine & Client Mode: Date-grouped rows with aggregated RT / WH / BD
      const dateGroupsMap = new Map<string, HourLogRecord[]>();
      sortedLogs.forEach((log) => {
        const key = log.log_date ? log.log_date.split('T')[0] : 'unknown';
        if (!dateGroupsMap.has(key)) {
          dateGroupsMap.set(key, []);
        }
        dateGroupsMap.get(key)!.push(log);
      });

      tbodyRowsHtml = Array.from(dateGroupsMap.entries())
        .map(([dateKey, groupLogs]) => {
          const formattedDate = formatExcelDate(dateKey);
          let dayRT = 0;
          let dayWork = 0;
          let dayBkd = 0;

          groupLogs.forEach((l) => {
            const sMtr = l.start_meter ?? 0;
            const eMtr = l.end_meter ?? sMtr;
            dayRT += l.running_hours ?? Math.max(0, Math.round((eMtr - sMtr) * 10) / 10);
            dayWork += calculateShiftWorkHours(l);
            dayBkd += calculateShiftBreakdownHours(l);
          });

          dayRT = Math.round(dayRT * 10) / 10;
          dayWork = Math.round(dayWork * 10) / 10;
          dayBkd = Math.round(dayBkd * 10) / 10;

          sumTotalRT += dayRT;
          sumTotalWork += dayWork;
          sumTotalBkd += dayBkd;

          const firstLog = groupLogs[0];
          const clientOrMachine =
            viewMode === 'client'
              ? (firstLog?.machine?.model ? `${firstLog.machine.model}${firstLog.machine.serial_number ? ` (${firstLog.machine.serial_number})` : ''}` : firstLog?.machine_code || 'Machine')
              : (firstLog?.client?.company_name || cleanClientName || 'Client');

          const shiftsStr = groupLogs
            .map((l) => l.shift_code || l.shift || 'S1')
            .join('/');

          const operatorsStr = groupLogs
            .map((l) => l.operator?.full_name || 'Unassigned')
            .join('/');

          const totalBdMin = Math.round(dayBkd * 60);
          const bdCellHtml = totalBdMin > 0
            ? `<span style="color:#be123c; font-weight:bold;">${Math.floor(totalBdMin / 60)}h ${totalBdMin % 60}m</span>`
            : `<span style="color:#737373;">0h</span>`;

          return `
            <tr style="border-bottom: 1px solid #ebebeb; font-size: 8px; line-height: 1.25;">
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace; font-weight: bold;">${formattedDate}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-weight: 600;">${clientOrMachine}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace; font-weight: 700; color: #0369a1;">${shiftsStr}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-weight: 500;">${operatorsStr}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace; font-weight: 700; color: #0284c7;">${formatHoursWithUnit(dayRT)}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace; font-weight: 700;">${formatHoursWithUnit(dayWork)}</td>
              <td style="padding: 4px 2px; text-align: center; vertical-align: middle; font-family: monospace; font-weight: 700;">${bdCellHtml}</td>
            </tr>
          `;
        })
        .join('');
    }

    const headerHtml = buildPdfHtmlHeader({
      title: reportTitle,
      subtitle:
        viewMode === 'operator'
          ? `<span style="display: inline-block;">OPERATOR: <strong>${selectedEntityName.toUpperCase()}</strong></span>${selectedMachineLabel ? ` <span style="color:#a3a3a3; margin: 0 4px;">|</span> <span>EQUIPMENT: <strong>${selectedMachineLabel.toUpperCase()}</strong></span>` : ''}`
          : viewMode === 'client'
          ? `<span style="display: inline-block;">CLIENT: <strong>${cleanClientName.toUpperCase()}</strong></span>${cleanLocationLabel && cleanLocationLabel !== 'all' ? ` <span style="color:#a3a3a3; margin: 0 4px;">|</span> <span>LOCATION: <strong>${cleanLocationLabel.toUpperCase()}</strong></span>` : ''}`
          : `<span style="display: inline-block;">EQUIPMENT: <strong>${selectedEntityName.toUpperCase()}</strong></span>${cleanLocationLabel && cleanLocationLabel !== 'all' ? ` <span style="color:#a3a3a3; margin: 0 4px;">|</span> <span>LOCATION: <strong>${cleanLocationLabel.toUpperCase()}</strong></span>` : ''}`,
      metaItems: [
        { label: 'Period', value: selectedMonthLabel },
        { label: viewMode === 'operator' ? 'Operator' : 'Supervisor', value: viewMode === 'operator' ? selectedEntityName : supervisorName },
        { label: 'Export Date', value: exportDateTime },
        { label: 'Total Records', value: `${activeLogs.length} Shifts` },
      ],
    });

    const kpiStripHtml = buildPdfHtmlKpiStrip([
      { label: 'Total Logs', value: `${activeLogs.length} Shifts` },
      { label: 'Operating Run', value: `${activeMetrics.totalRunningHours} hrs`, color: '#0369a1' },
      { label: 'Total Overtime', value: `${activeMetrics.totalOtHours} hrs`, color: '#b45309' },
      { label: 'Breakdown Events', value: String(activeMetrics.totalBreakdowns), color: '#be123c' },
    ]);

    const tableHeaderHtml =
      viewMode === 'operator'
        ? `
          <tr style="background-color: #f5f5f5; font-size: 8.5px; text-transform: uppercase; font-weight: 800; border-bottom: 2px solid #171717;">
            <th style="width: 11%; text-align: center; padding: 4px 2px;">Date</th>
            <th style="width: 18%; text-align: left; padding: 4px 2px;">Machine</th>
            <th style="width: 17%; text-align: left; padding: 4px 2px;">Client / Site</th>
            <th style="width: 8%; text-align: center; padding: 4px 2px;">Shift</th>
            <th style="width: 8%; text-align: right; padding: 4px 2px;">Start</th>
            <th style="width: 8%; text-align: right; padding: 4px 2px;">End</th>
            <th style="width: 9%; text-align: right; padding: 4px 2px;">RT (hrs)</th>
            <th style="width: 13%; text-align: center; padding: 4px 2px;">Timing</th>
            <th style="width: 8%; text-align: center; padding: 4px 2px;">Fault</th>
          </tr>
        `
        : `
          <tr style="background-color: #f5f5f5; font-size: 8.5px; text-transform: uppercase; font-weight: 800; border-bottom: 2px solid #171717;">
            <th style="width: 12%; text-align: center; padding: 4px 2px;">Date</th>
            <th style="width: 18%; text-align: center; padding: 4px 2px;">${viewMode === 'client' ? 'Machine' : 'Client'}</th>
            <th style="width: 9%; text-align: center; padding: 4px 2px;">Shift</th>
            <th style="width: 35%; text-align: center; padding: 4px 2px;">OPERATOR NAME</th>
            <th style="width: 9%; text-align: center; padding: 4px 2px;">M/C RT</th>
            <th style="width: 9%; text-align: center; padding: 4px 2px;">WH</th>
            <th style="width: 8%; text-align: center; padding: 4px 2px;">B/D</th>
          </tr>
        `;

    const colspan = viewMode === 'operator' ? 9 : 7;

    const tableHtml = `
      <table>
        <thead>
          ${tableHeaderHtml}
        </thead>
        <tbody>
          ${tbodyRowsHtml || `<tr><td colspan="${colspan}" style="text-align:center; padding: 16px; color:#737373;">No machine shift logs found for active filters.</td></tr>`}
        </tbody>
        ${activeLogs.length > 0 ? `
        <tfoot>
          <tr style="border-top: 2px solid #171717; font-weight: 800; font-size: 8px;">
            <td colspan="${colspan}" style="padding: 4px 2px; text-align: center; vertical-align: middle;">Total Operational Summary</td>
          </tr>
          <tr style="border-bottom: 2px solid #171717; font-family: monospace; font-weight: 700; font-size: 8px;">
            <td style="padding: 4px 2px; text-align: center;">${activeLogs.length} shifts</td>
            <td></td>
            <td></td>
            <td></td>
            ${viewMode === 'operator' ? '<td></td><td></td>' : ''}
            <td style="padding: 4px 2px; text-align: right; color: #0369a1;">${formatHoursWithUnit(sumTotalRT)}</td>
            <td style="padding: 4px 2px; text-align: center;">${formatHoursWithUnit(sumTotalWork)}</td>
            <td style="padding: 4px 2px; text-align: center;">${formatHoursWithUnit(sumTotalBkd)}</td>
          </tr>
        </tfoot>
        ` : ''}
      </table>
    `;

    const signaturesHtml = buildPdfHtmlSignatureBlock([
      {
        title: 'Prepared By',
        name: `<span style="font-style: italic; font-weight: bold;">${viewMode === 'operator' ? selectedEntityName : supervisorName}</span>`,
        subtitle: viewMode === 'operator' ? '(Machine Operator)' : '(Operations Supervisor)',
      },
      {
        title: 'Client Details &amp; Sign-off',
        name: cleanClientName,
        subtitle: cleanLocationLabel && cleanLocationLabel !== 'all' ? `Site: ${cleanLocationLabel}` : 'Site Representative',
      },
      {
        title: 'Verified &amp; Approved By',
        name: 'REACH INTERNATIONAL',
        subtitle: '(Operations / Service Manager)',
      },
    ]);

    return buildPdfHtmlWrapper({
      title: reportTitle,
      bodyContent: `${headerHtml}
      <div style="margin:6px 0;padding:4px 8px;background:#f3f4f6;border:1px solid #d4d4d4;border-radius:4px;font-size:8.5px;color:#171717;">
        <strong>Active Filters:</strong> ${filterSummaryText}
      </div>
      ${kpiStripHtml}\n${tableHtml}\n${signaturesHtml}`,
    });
  };

  const getExportFilename = (extension: 'pdf' | 'csv'): string => {
    const rawName = `ReachInternational_${viewMode}_${selectedEntityName}_${selectedMonthLabel}_${getISTDateString()}`;
    return sanitizeExportFilename(rawName, extension);
  };

  // Handler 1: Export PDF & Share (Web & Native Resilient)
  const handleExportPdf = async () => {
    try {
      setIsExportingPdf(true);
      haptics.select();
      const html = generateReportHtml();
      const { Print, Sharing, FileSystem } = loadExportNativeModules();

      if (Platform.OS === 'web') {
        // On Web: launch the print dialog directly with "Save as PDF" capability
        await Print.printAsync({ html });
        notifyLogsPdfExported(activeLogs.length, new Set(activeLogs.map((l) => l.machine_id || l.machine_code)).size);
        await haptics.confirm();
        onClose();
      } else {
        // On Native (iOS / Android): compile PDF file, copy to cache, and open system Share sheet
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
        notifyLogsPdfExported(activeLogs.length, new Set(activeLogs.map((l) => l.machine_id || l.machine_code)).size);
        await haptics.confirm();
        onClose();
      }
    } catch (err: any) {
      await haptics.reject();
      console.error('[OperationsExportModal] PDF export error:', err);
      showToast('error', 'Export Error', err?.message || 'Failed to generate PDF document.');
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

  // Server-streamed CSV export used by both platforms so web and native clients
  // always emit the identical row set for the identical filters.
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

    // Preflight: exact count + loud failure instead of a silently truncated file.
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
      setMatchingCount(headerCount);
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

    // Native iOS / Android: cancelable resumable download with live progress + Share sheet.
    const { Sharing, FileSystem } = loadExportNativeModules();
    const targetUri = `${FileSystem.cacheDirectory}${filename}`;
    const resumable = FileSystem.createDownloadResumable(
      url,
      targetUri,
      { headers: authHeaders },
      (dp) => {
        if (csvCancelledRef.current) return;
        const expectedBytes = dp.totalBytesExpectedToWrite;
        const totalHint = Number.isFinite(headerCount) ? headerCount : matchingCount;
        if (expectedBytes > 0 && totalHint && totalHint > 0) {
          const ratio = Math.min(1, dp.totalBytesWritten / expectedBytes);
          setStreamProgressRows(Math.round(ratio * totalHint));
        } else if (dp.totalBytesWritten > 0) {
          // Estimate ~180 bytes per row when Content-Length is omitted for chunked streaming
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

  // Handler 2: Export CSV Spreadsheet (Web & Native Resilient)
  const handleExportCsv = async () => {
    csvCancelledRef.current = false;
    setStreamProgressRows(0);

    try {
      setIsExportingCsv(true);
      haptics.select();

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

      // Offline fallback ONLY: emit the identical 31-column RFC 4180 CSV schema.
      const sortedLogsForCsv = [...activeLogs].sort((a, b) => {
        const dateA = a.log_date ? new Date(a.log_date).getTime() : 0;
        const dateB = b.log_date ? new Date(b.log_date).getTime() : 0;
        if (dateA !== dateB) return dateA - dateB;
        return getShiftOrderWeight(a) - getShiftOrderWeight(b);
      });

      const exportRows: OperationsExportRow[] = sortedLogsForCsv.map((log) => ({
        id: log.id,
        log_date: log.log_date,
        machine_code: log.machine_code || log.machine?.machine_id || '',
        machine_model: log.machine?.model || '',
        serial_number: log.machine?.serial_number || '',
        client_name:
          log.client?.company_name ||
          (viewMode === 'client' ? selectedEntityName : '') ||
          null,
        client_code: (log.client as any)?.code || null,
        operator_name:
          log.operator?.full_name ||
          (log as any).operator_name ||
          (viewMode === 'operator' ? selectedEntityName : null),
        operator_phone: (log.operator as any)?.phone || null,
        supervisor_name: (log as any).supervisor?.full_name || supervisorName || null,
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
        machine_condition: (log as any).machine_condition || null,
        is_breakdown: Boolean(log.is_breakdown),
        breakdown_start_time: (log as any).breakdown_start_time || null,
        breakdown_end_time: (log as any).breakdown_end_time || null,
        breakdown_duration: (log as any).breakdown_duration || null,
        breakdown_hours: (log as any).breakdown_hours ?? null,
        breakdown_minutes: (log as any).breakdown_minutes ?? null,
        maintenance_minutes: (log as any).maintenance_minutes ?? null,
        remarks: log.remarks || null,
        idempotency_key: (log as any).idempotency_key || null,
        created_at: log.created_at || null,
      }));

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
    } catch (err: any) {
      if (csvCancelledRef.current || isAbortError(err)) {
        showToast(
          'warning',
          OPERATIONS_EXPORT_COPY.cancelSuccessTitle,
          OPERATIONS_EXPORT_COPY.cancelSuccessDescription
        );
      } else {
        await haptics.reject();
        console.error('[OperationsExportModal] CSV export error:', err);
        showToast(
          'error',
          OPERATIONS_EXPORT_COPY.exportErrorTitle,
          err?.message || 'Failed to generate spreadsheet file.'
        );
      }
    } finally {
      streamAbortRef.current = null;
      downloadResumableRef.current = null;
      setIsExportingCsv(false);
    }
  };

  return (
    <AppModal visible={visible} onClose={onClose} origin={origin} variant="center">
      <View
        style={[
          styles.card,
          {
            backgroundColor: theme.colors.canvasElevated,
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        {/* Header */}
        <View style={[styles.headerRow, { borderBottomColor: theme.colors.hairline }]}>
          <Text variant="heading" style={{ color: theme.colors.ink }}>
            {OPERATIONS_EXPORT_COPY.modalTitle}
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

        {/* Active Filters Summary + Pre-Export Count */}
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
              {formatOperationsExportCountLabel(matchingCount)}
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

        {/* Loading Indicator or Actions */}
        {isLoadingLogs ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={theme.colors.link} />
            <Text variant="caption" style={[styles.loadingText, { color: theme.colors.mute }]}>
              {OPERATIONS_EXPORT_COPY.preparingCountLabel}
            </Text>
          </View>
        ) : (
          <View style={styles.actionsWrap}>
            {/* Streaming Progress + Cancel Control */}
            {isExportingCsv && (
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
                    {formatOperationsExportProgressLabel(streamProgressRows, matchingCount)}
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
                  <Text variant="caption" weight="semibold" style={{ color: theme.colors.error }}>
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
                  <Printer size={16} color={theme.colors.onPrimary} style={{ marginRight: 8 }} />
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
                  opacity: activeLogs.length === 0 || countsExceedMaximum ? 0.5 : 1,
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
                  <FileSpreadsheet size={16} color={theme.colors.success} style={{ marginRight: 8 }} />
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
                {formatOperationsExportPreviewNotice(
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
      </View>
    </AppModal>
  );
};

const styles = StyleSheet.create({
  card: {
    width: '100%',
    maxWidth: 440,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: spacingNumeric.lg,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 10,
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
    paddingVertical: spacingNumeric.xl,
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
