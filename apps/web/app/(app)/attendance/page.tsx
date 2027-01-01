import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireRole, getCurrentUser } from "@/lib/dal";
import { getAttendanceSummary, type AttendanceSummaryResult } from "@/lib/data/attendance/attendance-summary";
import { getAttendanceDetail, type AttendanceDetailResult } from "@/lib/data/attendance/attendance-detail";
import { getISTYearMonthDay } from "@reachinternational/utils";
import type { User } from "@/lib/types/database";
import { AttendanceClient } from "./AttendanceClient";
import { AttendanceDetailClient } from "./[userId]/AttendanceDetailClient";
import AttendanceLoading from "./loading";

export const metadata = {
  title: "Attendance | ReachInternational",
  description: "Monthly operator attendance tracking derived from machine operation logs.",
};

interface AttendanceSearchParams {
  month?: string;
  page?: string;
  status?: string;
  search?: string;
  overtime?: string;
  state?: string;
  sortBy?: string;
}

interface AttendancePageProps {
  searchParams?: Promise<AttendanceSearchParams>;
}

export default async function AttendancePage({ searchParams }: AttendancePageProps) {
  const user = await getCurrentUser();
  if (!user || user.status !== "active") {
    redirect("/login");
  }

  const normalizedRole = (user.role || "").toLowerCase().trim();
  if (normalizedRole !== "operator") {
    await requireRole("super_admin", "admin", "hr", "manager", "supervisor");
  }

  return (
    <Suspense fallback={<AttendanceLoading />}>
      <AttendanceContent user={user} normalizedRole={normalizedRole} searchParams={searchParams} />
    </Suspense>
  );
}

async function AttendanceContent({
  user,
  normalizedRole,
  searchParams,
}: {
  user: User;
  normalizedRole: string;
  searchParams?: Promise<AttendanceSearchParams>;
}) {
  const params = searchParams ? await searchParams : {};

  const { year: currentYear, month: currentMonth } = getISTYearMonthDay();

  let year = currentYear;
  let month = currentMonth;
  if (params.month && /^\d{4}-\d{2}$/.test(params.month)) {
    const [y, m] = params.month.split("-").map(Number);
    year = y;
    month = m;
  }
  const monthStr = `${year}-${String(month).padStart(2, "0")}`;

  if (normalizedRole === "operator") {
    let initialData: AttendanceDetailResult;
    let loadError: string | null = null;
    try {
      initialData = await getAttendanceDetail(user.id, year, month);
    } catch (err: unknown) {
      console.error("[AttendancePage] Error loading operator attendance:", err);
      loadError = err instanceof Error ? err.message : "Failed to load live attendance";
      initialData = {
        employee: {
          id: user.id,
          employee_id: (user as any).employee_id || `EMP-${user.id.slice(0, 8).toUpperCase()}`,
          full_name: user.full_name || "Operator",
          email: user.email || null,
          phone: user.phone || null,
          role: "operator",
          city: user.city || null,
          district: user.district || null,
          state: user.state || null,
          shift_start_time: user.shift_start_time || "06:00:00",
          shift_end_time: user.shift_end_time || "14:00:00",
        },
        year,
        month,
        days: [],
        weekdayRollup: [],
        summary: {
          presentDays: 0,
          absentDays: 0,
          halfDays: 0,
          weekOffs: 0,
          disabledDays: 0,
          totalWorkedMinutes: 0,
          totalOtMinutes: 0,
          totalBreakdownMinutes: 0,
        },
      };
    }

    return (
      <AttendanceDetailClient
        data={initialData}
        currentMonth={monthStr}
        userRole={user.role}
        isSelf={true}
        loadError={loadError}
      />
    );
  }

  const page = Math.max(1, parseInt(params.page || "1", 10) || 1);

  let initialData: AttendanceSummaryResult;
  let loadError: string | null = null;
  try {
    initialData = await getAttendanceSummary({
      year,
      month,
      status: params.status || null,
      search: params.search || null,
      overtime: params.overtime || null,
      state: params.state || null,
      sortBy: params.sortBy || null,
      page,
      pageSize: 25,
    });
  } catch (err: unknown) {
    console.error("[AttendancePage] Error loading attendance summary:", err);
    loadError = "Unable to retrieve monthly attendance records. Please check your connection and try again.";
    initialData = {
      rows: [],
      total: 0,
      page,
      pageSize: 25,
      scheduledDays: 0,
      kpis: {
        totalEmployees: 0,
        presentCount: 0,
        absentCount: 0,
        halfDayCount: 0,
        totalWorkedMinutes: 0,
        totalOtMinutes: 0,
      },
    };
  }

  return (
    <AttendanceClient
      initialData={initialData}
      currentMonth={monthStr}
      currentPage={page}
      userRole={user.role}
      loadError={loadError}
    />
  );
}
