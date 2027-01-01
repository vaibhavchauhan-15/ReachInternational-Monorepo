import { Suspense } from "react";
import { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { getCurrentUser, requireRole } from "@/lib/dal";
import { resolveUserId, getAuthorizedUserDetail, canInspectUserProfile } from "@/lib/data/users";
import { getAttendanceDetail, type AttendanceDetailResult } from "@/lib/data/attendance/attendance-detail";
import { getISTYearMonthDay } from "@reachinternational/utils";
import { AttendanceDetailClient } from "./AttendanceDetailClient";
import AttendanceDetailLoading from "./loading";

interface AttendanceDetailPageProps {
  params: Promise<{ userId: string }>;
  searchParams?: Promise<{ month?: string }>;
}

export async function generateMetadata(props: AttendanceDetailPageProps): Promise<Metadata> {
  const currentUser = await getCurrentUser();
  if (!currentUser) {
    return {
      title: "Attendance Detail | ReachInternational",
    };
  }

  const { userId: rawUserId } = await props.params;
  const canonicalId = await resolveUserId(decodeURIComponent(rawUserId));
  if (!canonicalId) {
    return {
      title: "Employee Not Found | ReachInternational Attendance",
    };
  }

  const normalizedRole = (currentUser.role || "").toLowerCase().trim();
  const isSelf = canonicalId.toLowerCase() === currentUser.id.toLowerCase();
  const isAuthorizedStaff = ["super_admin", "admin", "hr", "manager", "supervisor"].includes(
    normalizedRole
  );
  if ((normalizedRole === "operator" && !isSelf) || (normalizedRole !== "operator" && !isAuthorizedStaff)) {
    return {
      title: "Attendance Detail | ReachInternational",
    };
  }

  if (!(await canInspectUserProfile(currentUser, canonicalId))) {
    return {
      title: "Attendance Detail | ReachInternational",
    };
  }

  const user = await getAuthorizedUserDetail(canonicalId, currentUser);
  if (!user) {
    return {
      title: "Employee Not Found | ReachInternational Attendance",
    };
  }
  const empCode = user.employee_id || user.id.slice(0, 8) || "";
  const name = user.full_name || "Employee";

  return {
    title: `${name} (${empCode}) | Attendance Detail | ReachInternational`,
    description: `Daily attendance breakdown, punch timings, and machine telemetry logs for ${name}.`,
  };
}

export default async function AttendanceDetailPage({
  params,
  searchParams,
}: AttendanceDetailPageProps) {
  const currentUser = await getCurrentUser();
  if (!currentUser) {
    redirect("/login");
  }

  const { userId: rawUserId } = await params;
  const sp = searchParams ? await searchParams : {};

  const canonicalUserId = await resolveUserId(decodeURIComponent(rawUserId));
  const normalizedRole = (currentUser.role || "").toLowerCase().trim();

  // Strict RBAC:
  // If the user is an operator, they are strictly allowed to see ONLY their own attendance!
  if (normalizedRole === "operator") {
    if (!canonicalUserId || canonicalUserId.toLowerCase() !== currentUser.id.toLowerCase()) {
      // Operator tried to access someone else's attendance or invalid ID -> Redirect to their own attendance hub!
      const monthQuery = sp.month ? `?month=${sp.month}` : "";
      redirect(`/attendance${monthQuery}`);
    }
  } else {
    // Non-operators must be super_admin, admin, hr, manager, or supervisor
    await requireRole("super_admin", "admin", "hr", "manager", "supervisor");
  }

  if (!canonicalUserId) {
    notFound();
  }

  if (!(await canInspectUserProfile(currentUser, canonicalUserId))) {
    forbidden();
  }

  const istNow = getISTYearMonthDay();
  let year = istNow.year;
  let month = istNow.month;

  if (sp.month && /^\d{4}-\d{2}$/.test(sp.month)) {
    const [y, m] = sp.month.split("-").map(Number);
    year = y;
    month = m;
  }

  const monthStr = `${year}-${String(month).padStart(2, "0")}`;

  return (
    <Suspense fallback={<AttendanceDetailLoading />}>
      <AttendanceDetailContent
        canonicalUserId={canonicalUserId}
        year={year}
        month={month}
        monthStr={monthStr}
        currentUserRole={currentUser.role}
        isSelf={currentUser.id === canonicalUserId}
      />
    </Suspense>
  );
}

async function AttendanceDetailContent({
  canonicalUserId,
  year,
  month,
  monthStr,
  currentUserRole,
  isSelf,
}: {
  canonicalUserId: string;
  year: number;
  month: number;
  monthStr: string;
  currentUserRole: string;
  isSelf: boolean;
}) {
  let data: AttendanceDetailResult;
  let loadError: string | null = null;
  try {
    data = await getAttendanceDetail(canonicalUserId, year, month);
  } catch (err: unknown) {
    console.error("[AttendanceDetailPage] Error fetching attendance detail:", err);
    loadError = err instanceof Error ? err.message : "Failed to load live attendance";
    data = {
      employee: {
        id: canonicalUserId,
        employee_id: `EMP-${canonicalUserId.slice(0, 8).toUpperCase()}`,
        full_name: "Employee",
        email: null,
        phone: null,
        role: "operator",
        city: null,
        district: null,
        state: null,
        shift_start_time: "06:00:00",
        shift_end_time: "14:00:00",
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
      data={data}
      currentMonth={monthStr}
      userRole={currentUserRole}
      isSelf={isSelf}
      loadError={loadError}
    />
  );
}

