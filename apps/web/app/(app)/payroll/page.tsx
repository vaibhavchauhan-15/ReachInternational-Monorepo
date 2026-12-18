import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getHRPayrollSummaryData } from "@/lib/data/payroll";
import type { UserRole } from "@/lib/types/database";
import { PayrollClient } from "./PayrollClient";
import PayrollLoading from "./loading";

export const metadata = {
  title: "Payroll | ReachInternational",
  description: "Operator monthly payroll and overtime compensation calculation module.",
};

interface PayrollPageProps {
  searchParams?: Promise<{
    month?: string;
  }>;
}

export default async function PayrollPage({ searchParams }: PayrollPageProps) {
  const user = await requireRole("super_admin", "admin", "hr");

  return (
    <Suspense fallback={<PayrollLoading />}>
      <PayrollContent userRole={user.role} searchParams={searchParams} />
    </Suspense>
  );
}

async function PayrollContent({
  userRole,
  searchParams,
}: {
  userRole: UserRole;
  searchParams?: Promise<{ month?: string }>;
}) {
  const params = searchParams ? await searchParams : {};

  const now = new Date();
  const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const effectiveMonth =
    params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : currentMonthStr;

  const payrollData = await getHRPayrollSummaryData(`${effectiveMonth}-01`);

  return (
    <PayrollClient
      initialData={payrollData}
      currentMonth={effectiveMonth}
      userRole={userRole}
    />
  );
}
