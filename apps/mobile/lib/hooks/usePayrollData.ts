/**
 * Native Mobile Payroll Server State & Business Logic Hook
 * Encapsulates TanStack Query caching, calculations, and mutations for HR Payroll.
 */

import { useState, useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import {
  calculateOperatorSalary,
  calculatePayrollKpis,
  type OperatorSalaryInput,
  type OperatorSalaryComputed,
  type PayrollSummaryKpis,
} from '@reachinternational/utils';
import type { HRPayrollSummary, HRPayrollOperator } from '@reachinternational/types';

export interface UsePayrollDataOptions {
  month: string; // "YYYY-MM"
  searchQuery?: string;
  payoutFilter?: string; // 'all' | 'pending' | 'disbursed' | 'with_ot' | 'with_deductions'
  stateFilter?: string;
  sortBy?: string; // 'sl_no' | 'name_asc' | 'name_desc' | 'highest_net' | 'highest_attended' | 'highest_ot' | 'highest_balance'
  enabled?: boolean;
}

export function usePayrollData({
  month,
  searchQuery = '',
  payoutFilter = 'all',
  stateFilter = 'all',
  sortBy = 'sl_no',
  enabled = true,
}: UsePayrollDataOptions) {
  const queryClient = useQueryClient();

  const targetDate = `${month}-01`;

  // 1. TanStack Query with caching & stale-while-revalidate
  const {
    data: payrollData,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<HRPayrollSummary>({
    queryKey: ['payroll', month],
    enabled,
    staleTime: 30 * 1000,
    queryFn: async () => {
      const { data, error: rpcError } = await supabase.rpc('get_hr_payroll_summary', {
        p_payroll_month: targetDate,
      });

      if (rpcError) {
        throw new Error(rpcError.message || 'Failed to fetch payroll data');
      }

      const rawOperators: HRPayrollOperator[] = Array.isArray(data)
        ? (data as unknown as HRPayrollOperator[])
        : data && Array.isArray((data as any).operators)
        ? (data as any).operators
        : [];

      return {
        payrollMonth: (!Array.isArray(data) && (data as any)?.payrollMonth) || month,
        regularPeriod: (!Array.isArray(data) && (data as any)?.regularPeriod) || '',
        otPeriod: (!Array.isArray(data) && (data as any)?.otPeriod) || '',
        operators: rawOperators,
      };
    },
  });

  const rawOperators = payrollData?.operators || [];

  const availableStates = useMemo(() => {
    const unique = new Set<string>();
    for (const op of rawOperators) {
      if (op.state && op.state.trim()) {
        unique.add(op.state.trim());
      }
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [rawOperators]);

  // 2. Filtered & Sorted Operators (Delegated Business Logic)
  const filteredOperators = useMemo(() => {
    let list = [...rawOperators];
    const q = searchQuery.toLowerCase().trim();

    if (q) {
      list = list.filter(
        (op) =>
          op.full_name.toLowerCase().includes(q) ||
          (op.phone && op.phone.includes(q)) ||
          (op.city && op.city.toLowerCase().includes(q)) ||
          (op.state && op.state.toLowerCase().includes(q)) ||
          (op.bank_ifsc_code && op.bank_ifsc_code.toLowerCase().includes(q)) ||
          (op.bank_account_number && op.bank_account_number.toLowerCase().includes(q))
      );
    }

    if (payoutFilter === 'pending') {
      list = list.filter((op) => (op.balance_pay || 0) > 0);
    } else if (payoutFilter === 'disbursed') {
      list = list.filter((op) => (op.balance_pay || 0) <= 0);
    } else if (payoutFilter === 'with_ot') {
      list = list.filter((op) => (op.ot_days || 0) > 0 || (op.ot_hours || 0) > 0);
    } else if (payoutFilter === 'with_deductions') {
      list = list.filter(
        (op) =>
          ((op.loan_deduction || 0) +
            (op.advance_deduction || 0) +
            (op.other_deductions || 0)) > 0
      );
    }

    if (stateFilter !== 'all') {
      const normalizedState = stateFilter.trim().toLowerCase();
      list = list.filter((op) => (op.state || '').trim().toLowerCase() === normalizedState);
    }

    list.sort((a, b) => {
      switch (sortBy) {
        case 'name_asc':
          return a.full_name.localeCompare(b.full_name);
        case 'name_desc':
          return b.full_name.localeCompare(a.full_name);
        case 'highest_net':
          return (b.net_pay || 0) - (a.net_pay || 0) || a.full_name.localeCompare(b.full_name);
        case 'highest_attended':
          return (b.attended_days || b.work_days || 0) - (a.attended_days || a.work_days || 0) || a.full_name.localeCompare(b.full_name);
        case 'highest_ot':
          return ((b.ot_hours || b.ot_days || 0) - (a.ot_hours || a.ot_days || 0)) || a.full_name.localeCompare(b.full_name);
        case 'highest_balance':
          return (b.balance_pay || 0) - (a.balance_pay || 0) || a.full_name.localeCompare(b.full_name);
        case 'sl_no':
        default:
          return (a.sl_no ?? 0) - (b.sl_no ?? 0) || a.full_name.localeCompare(b.full_name);
      }
    });

    return list;
  }, [rawOperators, searchQuery, payoutFilter, stateFilter, sortBy]);

  // 3. Domain Calculation: Summary KPIs
  const summaryKpis: PayrollSummaryKpis = useMemo(() => {
    return calculatePayrollKpis(rawOperators);
  }, [rawOperators]);

  // 4. Mutation: Save Monthly Statement
  const saveStatementMutation = useMutation({
    mutationFn: async ({
      operatorId,
      payload,
    }: {
      operatorId: string;
      payload: Record<string, any>;
    }) => {
      // Canonical RPC shared with web (p_fields jsonb); the previous
      // update_operator_monthly_salary_statement name never existed in any environment.
      const { data, error: updateError } = await supabase.rpc(
        'update_operator_salary_statement',
        {
          p_operator_id: operatorId,
          p_payroll_month: targetDate,
          p_fields: payload,
        }
      );

      if (updateError) {
        throw new Error(updateError.message || 'Failed to update statement');
      }

      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payroll', month] });
    },
  });

  return {
    payrollData,
    operators: filteredOperators,
    rawOperators,
    availableStates,
    summaryKpis,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
    saveStatement: saveStatementMutation.mutateAsync,
    isSavingStatement: saveStatementMutation.isPending,
  };
}

export { calculateOperatorSalary };
export type { OperatorSalaryInput, OperatorSalaryComputed, PayrollSummaryKpis };
