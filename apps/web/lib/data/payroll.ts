import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { HRPayrollSummary, HRPayrollOperator } from "@/lib/types/database";

/**
 * Pure server-side DAL read for the HR monthly payroll summary.
 * Shared by `/payroll` SSR streaming and `getHRPayrollData` Server Action.
 */
export async function getHRPayrollSummaryData(payrollMonth?: string): Promise<HRPayrollSummary> {
  const supabase = await createSupabaseServerClient();

  let targetDate: string;
  if (payrollMonth && /^\d{4}-\d{2}/.test(payrollMonth)) {
    const parts = payrollMonth.split("-");
    targetDate = `${parts[0]}-${parts[1].padStart(2, "0")}-01`;
  } else {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    targetDate = `${year}-${month}-01`;
  }

  const { data, error } = await supabase.rpc("get_hr_payroll_summary", {
    p_payroll_month: targetDate,
  });

  if (error) {
    console.error("[getHRPayrollSummaryData] Error calling get_hr_payroll_summary:", error);
    throw new Error("Failed to load payroll data.");
  }

  const rawOperators: HRPayrollOperator[] = Array.isArray(data)
    ? (data as unknown as HRPayrollOperator[])
    : data && Array.isArray((data as { operators?: unknown[] }).operators)
    ? ((data as { operators: HRPayrollOperator[] }).operators)
    : [];

  const wrapper = data && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  const monthStr = (wrapper?.payrollMonth as string | undefined) || targetDate.slice(0, 7);
  const regPeriod = (wrapper?.regularPeriod as string | undefined) || "";
  const otPeriod = (wrapper?.otPeriod as string | undefined) || "";

  return {
    payrollMonth: monthStr,
    regularPeriod: regPeriod,
    otPeriod: otPeriod,
    operators: rawOperators,
  };
}
