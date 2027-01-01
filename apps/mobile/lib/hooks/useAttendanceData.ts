/**
 * Native Mobile Attendance Server State & Business Logic Hook
 * Encapsulates TanStack Query caching, monthly queries, and filtering for Operator Shift Attendance.
 */

import { useMemo } from 'react';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { filterItemsBySearch, getISTYearMonthDay } from '@reachinternational/utils';
import { supabase } from '../supabase';

function extractAttendanceSearchFields(r: AttendanceEmployee) {
  return [r.full_name, r.employee_id, r.phone, r.city, r.state, r.role];
}
import {
  getAttendanceDailyDetail,
  type AttendanceDetailData,
  type AttendanceDay,
} from '../queries/attendance';

export interface AttendanceEmployee {
  employee_id: string;
  full_name: string;
  phone: string | null;
  role: string;
  city: string | null;
  state: string | null;
  shift_start_time: string | null;
  shift_end_time: string | null;
  scheduled_days: number;
  present_days: number;
  half_days: number;
  absent_days: number;
  worked_minutes: number;
  overtime_minutes: number;
  breakdown_minutes: number;
  status: 'PRESENT' | 'ABSENT' | 'HALF_DAY';
}

export interface AttendanceKpis {
  totalEmployees: number;
  presentCount: number;
  absentCount: number;
  halfDayCount: number;
  totalWorkedMinutes: number;
  totalOtMinutes: number;
}

export interface UseAttendanceDataOptions {
  month: string; // "YYYY-MM"
  searchQuery?: string;
  statusFilter?: string; // 'all' | 'PRESENT' | 'ABSENT' | 'HALF_DAY'
  overtimeFilter?: string; // 'all' | 'with_ot' | 'no_ot'
  stateFilter?: string;
  sortBy?: string;
  enabled?: boolean;
}

export function useAttendanceData({
  month,
  searchQuery = '',
  statusFilter = 'all',
  overtimeFilter = 'all',
  stateFilter = 'all',
  sortBy = 'name_asc',
  enabled = true,
}: UseAttendanceDataOptions) {
  const targetDate = `${month}-01`;

  // 1. Fetch Monthly Attendance via RPC or fallback
  const {
    data: attendanceResult = { rows: [], scheduledDays: 30 },
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['attendance', month],
    enabled,
    staleTime: 30 * 1000,
    queryFn: async () => {
      const [yStr, mStr] = month.split('-');
      const istNow = getISTYearMonthDay();
      const pYear = parseInt(yStr, 10) || istNow.year;
      const pMonth = parseInt(mStr, 10) || istNow.month;

      const { data, error: rpcErr } = await supabase.rpc('get_attendance_monthly_summary', {
        p_year: pYear,
        p_month: pMonth,
        p_page: 1,
        p_page_size: 200,
      });

      if (rpcErr) {
        throw new Error(rpcErr.message || 'Failed to fetch attendance data');
      }

      const rows: AttendanceEmployee[] = Array.isArray(data)
        ? [...data]
        : (data && Array.isArray((data as any).rows) ? [...(data as any).rows] : []);

      const total = !Array.isArray(data) && typeof (data as any)?.total === 'number'
        ? (data as any).total
        : rows.length;
      let nextPage = 2;
      while (rows.length < total && nextPage <= 10) {
        const { data: extraData, error: extraErr } = await supabase.rpc('get_attendance_monthly_summary', {
          p_year: pYear,
          p_month: pMonth,
          p_page: nextPage,
          p_page_size: 200,
        });
        if (extraErr) break;
        const extraRows = Array.isArray(extraData)
          ? extraData
          : (extraData && Array.isArray((extraData as any).rows) ? (extraData as any).rows : []);
        if (extraRows.length === 0) break;
        const seenIds = new Set(rows.map((r) => r.employee_id));
        for (const r of extraRows) {
          if (r?.employee_id && !seenIds.has(r.employee_id)) {
            seenIds.add(r.employee_id);
            rows.push(r);
          }
        }
        nextPage += 1;
      }

      return {
        rows,
        scheduledDays: (data && !Array.isArray(data) && (data as any).scheduledDays) || 30,
      };
    },
  });

  const allRows = attendanceResult.rows;

  const availableStates = useMemo(() => {
    const unique = new Set<string>();
    for (const r of allRows) {
      if (r.state && r.state.trim()) {
        unique.add(r.state.trim());
      }
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [allRows]);

  // 2. Filter & Sort Attendance Rows (0ms pre-indexed multi-token + digit search)
  const filteredRows = useMemo(() => {
    let result = searchQuery.trim()
      ? filterItemsBySearch(allRows, searchQuery, extractAttendanceSearchFields)
      : [...allRows];

    if (statusFilter !== 'all') {
      const normalizedStatus = statusFilter.toLowerCase();
      if (normalizedStatus === 'present') {
        result = result.filter((r) => r.status === 'PRESENT');
      } else if (normalizedStatus === 'absent') {
        result = result.filter((r) => r.status === 'ABSENT');
      } else if (normalizedStatus === 'half_day') {
        result = result.filter((r) => r.status === 'HALF_DAY');
      } else if (normalizedStatus === 'has_absences') {
        result = result.filter((r) => (r.absent_days || 0) > 0);
      } else if (normalizedStatus === 'perfect') {
        result = result.filter((r) => (r.absent_days || 0) === 0 && (r.present_days || 0) > 0);
      } else {
        result = result.filter((r) => r.status === statusFilter);
      }
    }

    if (overtimeFilter === 'with_ot') {
      result = result.filter((r) => (r.overtime_minutes || 0) > 0);
    } else if (overtimeFilter === 'no_ot' || overtimeFilter === 'without_ot') {
      result = result.filter((r) => (r.overtime_minutes || 0) === 0);
    }

    if (stateFilter !== 'all') {
      const normalizedState = stateFilter.trim().toLowerCase();
      result = result.filter((r) => (r.state || '').trim().toLowerCase() === normalizedState);
    }

    result.sort((a, b) => {
      switch (sortBy) {
        case 'name_asc':
          return a.full_name.localeCompare(b.full_name);
        case 'name_desc':
          return b.full_name.localeCompare(a.full_name);
        case 'highest_present':
        case 'present_desc':
          return (b.present_days || 0) - (a.present_days || 0) || a.full_name.localeCompare(b.full_name);
        case 'highest_absent':
        case 'absent_desc':
          return (b.absent_days || 0) - (a.absent_days || 0) || a.full_name.localeCompare(b.full_name);
        case 'highest_ot':
        case 'ot_desc':
          return (b.overtime_minutes || 0) - (a.overtime_minutes || 0) || a.full_name.localeCompare(b.full_name);
        case 'highest_hours':
        case 'worked_desc':
          return (b.worked_minutes || 0) - (a.worked_minutes || 0) || a.full_name.localeCompare(b.full_name);
        default:
          return a.full_name.localeCompare(b.full_name);
      }
    });

    return result;
  }, [allRows, searchQuery, statusFilter, overtimeFilter, stateFilter, sortBy]);

  // 3. Domain KPIs Calculation
  const kpis: AttendanceKpis = useMemo(() => {
    let presentCount = 0;
    let absentCount = 0;
    let halfDayCount = 0;
    let totalWorkedMinutes = 0;
    let totalOtMinutes = 0;

    for (const r of allRows) {
      if (r.status === 'PRESENT') presentCount++;
      else if (r.status === 'ABSENT') absentCount++;
      else if (r.status === 'HALF_DAY') halfDayCount++;

      totalWorkedMinutes += r.worked_minutes || 0;
      totalOtMinutes += r.overtime_minutes || 0;
    }

    return {
      totalEmployees: allRows.length,
      presentCount,
      absentCount,
      halfDayCount,
      totalWorkedMinutes,
      totalOtMinutes,
    };
  }, [allRows]);

  return {
    allRows,
    rows: filteredRows,
    availableStates,
    totalCount: filteredRows.length,
    scheduledDays: attendanceResult.scheduledDays,
    kpis,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  };
}

export interface UseOperatorAttendanceOptions {
  employeeId?: string | null;
  year: number;
  month: number;
  pageSize?: number;
  enabled?: boolean;
}

/**
 * High-performance operator attendance infinite query with TanStack Query caching.
 * - Paginated server-side daily records (e.g. 10 days per chunk)
 * - Complete monthly summary computed in DB CTE without historical overhead
 * - Scope-aware cache key deduplication
 * - 60s stale time / 10m cache retention for instant month navigation
 */
export function useOperatorAttendanceInfiniteQuery({
  employeeId,
  year,
  month,
  pageSize = 10,
  enabled = true,
}: UseOperatorAttendanceOptions) {
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;

  const query = useInfiniteQuery<AttendanceDetailData, Error>({
    queryKey: ['attendance', 'detail', employeeId, monthStr, pageSize],
    enabled: Boolean(enabled && employeeId),
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage?.hasMore) {
        return allPages.length + 1;
      }
      return undefined;
    },
    queryFn: async ({ pageParam = 1 }) => {
      if (!employeeId) throw new Error('Employee ID required for attendance detail');
      return getAttendanceDailyDetail(employeeId, year, month, pageParam as number, pageSize);
    },
  });

  const days: AttendanceDay[] = useMemo(() => {
    if (!query.data?.pages) return [];
    return query.data.pages.flatMap((page) => page.days || []);
  }, [query.data?.pages]);

  const summary = query.data?.pages?.[0]?.summary || null;
  const employee = query.data?.pages?.[0]?.employee || null;
  const totalDays = query.data?.pages?.[0]?.totalDays || days.length;
  const hasMore = query.data?.pages?.[query.data.pages.length - 1]?.hasMore ?? false;

  return {
    ...query,
    days,
    summary,
    employee,
    totalDays,
    hasMore,
    isEmpty: !query.isLoading && days.length === 0,
  };
}

export interface UseAttendanceDetailQueryOptions {
  employeeId?: string | null;
  year: number;
  month: number;
  enabled?: boolean;
}

/**
 * Dedicated cached query for employee detail modals (managers / supervisors / admins).
 */
export function useAttendanceDetailQuery({
  employeeId,
  year,
  month,
  enabled = true,
}: UseAttendanceDetailQueryOptions) {
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;

  return useQuery({
    queryKey: ['attendance', 'detail-full', employeeId, monthStr],
    enabled: Boolean(enabled && employeeId),
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    queryFn: async () => {
      if (!employeeId) throw new Error('Employee ID required for attendance detail');
      return getAttendanceDailyDetail(employeeId, year, month, 1, 31);
    },
  });
}

