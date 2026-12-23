"use client";

import { memo, useCallback } from "react";
import { useRouter } from "next/navigation";
import { highlightText } from "./user-search";
import { TooltipWrapper, useToast } from "@/components/ui";
import { formatDate, maskAadhaar, formatLicenseNumber } from "@reachinternational/utils";
import { isSupervisedRole } from "@reachinternational/permissions";
import { Wrench } from "lucide-react";
import { UserRowActionsMenu } from "./UserRowActionsMenu";
import type { User, UserRole } from "@/lib/types/database";

interface UserRowProps {
  user: User;
  currentUser: User;
  isSuperAdmin: boolean;
  loadingId: { type: string; id: string } | null;
  selectable?: boolean;
  isSelected?: boolean;
  supervisors?: Array<{ value: string; label: string; description?: string }>;
  onToggleSelect?: (userId: string) => void;
  onResetPassword: (userId: string) => void;
  onToggleStatus: (userId: string) => void;
  onEdit: (user: User) => void;
  onUpdateRole: (userId: string, newRole: UserRole) => void;
  onUpdateSupervisor?: (userId: string, supervisorIds: string[] | string | null) => void;
  onDelete: (userId: string) => void;
  searchTerm?: string;
}

function getStatusBadge(status: string) {
  switch (status) {
    case "active":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
          Active
        </span>
      );
    case "inactive":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20">
          Inactive
        </span>
      );
    case "pending":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
          Pending
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-muted text-muted-foreground border border-border">
          {status}
        </span>
      );
  }
}

function getRoleBadge(role: string) {
  switch (role) {
    case "super_admin":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20">
          Super Admin
        </span>
      );
    case "admin":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
          Admin
        </span>
      );
    case "manager":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border border-indigo-500/20">
          Manager
        </span>
      );
    case "supervisor":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-teal-500/10 text-teal-700 dark:text-teal-400 border border-teal-500/20">
          Supervisor
        </span>
      );
    case "hr":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
          HR
        </span>
      );
    case "operator":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
          Operator
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-muted text-muted-foreground border border-border">
          {role}
        </span>
      );
  }
}

export const UserRow = memo(function UserRow({
  user,
  currentUser,
  isSuperAdmin,
  loadingId,
  selectable = false,
  isSelected = false,
  supervisors = [],
  onToggleSelect,
  onResetPassword,
  onToggleStatus,
  onEdit,
  onUpdateRole,
  onUpdateSupervisor,
  onDelete,
  searchTerm,
}: UserRowProps) {
  const router = useRouter();

  const canViewContactInfo = (targetUser: User) => {
    if (currentUser.role === "super_admin" || currentUser.role === "admin") return true;
    if (targetUser.id === currentUser.id) return true;
    if (currentUser.role === "supervisor") {
      const isAssigned =
        targetUser.supervisor_id === currentUser.id ||
        (targetUser.supervisor_ids && targetUser.supervisor_ids.includes(currentUser.id));
      if (isAssigned) return true;
    }
    return false;
  };

  const { toast } = useToast();

  const handleCopy = useCallback(
    async (text: string, key: string, e?: { stopPropagation: () => void }) => {
      if (e) e.stopPropagation();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        toast("success", `${key} copied to clipboard`);
      } catch {
        toast("error", `Failed to copy ${key}`);
      }
    },
    [toast]
  );

  const assignedSupervisors = user.supervisors && user.supervisors.length > 0
    ? user.supervisors
    : user.supervisor
    ? [user.supervisor]
    : [];

  const userDetailUrl = `/users/${user.employee_id || user.id}`;

  return (
    <tr
      onClick={() => {
        router.push(userDetailUrl);
      }}
      className={`transition-colors border-b border-[var(--color-hairline)] last:border-0 cursor-pointer group ${
        isSelected
          ? "bg-[var(--color-link-soft)]/25 dark:bg-[var(--color-link)]/15"
          : "hover:bg-[var(--color-hairline-soft-surface)]"
      }`}
    >
      {/* 0. Selection Checkbox */}
      {selectable && (
        <td className="py-3 px-3 w-10 text-center" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect && onToggleSelect(user.id)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Select ${user.full_name}`}
            className="h-4 w-4 rounded-[4px] border-[var(--color-hairline)] text-[var(--color-ink)] focus:ring-[var(--color-link)] cursor-pointer transition-all accent-[var(--color-ink)]"
          />
        </td>
      )}

      {/* 1. User Name & Employee ID (Feedback 1: show the emp id below the user's name with small text) */}
      <td className="py-3 px-4">
        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-1.5">
            <TooltipWrapper content="Click to Copy" side="top">
              <span
                onClick={(e) => handleCopy(user.full_name, "Name", e)}
                className="text-sm font-semibold text-[var(--color-ink)] group-hover:text-[var(--color-link)] transition-colors truncate max-w-[180px] min-w-0 cursor-pointer select-none"
                title={user.full_name}
              >
                {highlightText(user.full_name, searchTerm)}
              </span>
            </TooltipWrapper>
          </div>
          {user.employee_id ? (
            <div className="flex items-center gap-1.5">
              <TooltipWrapper content="Click to Copy" side="top">
                <span
                  onClick={(e) => handleCopy(user.employee_id ?? "", "Employee ID", e)}
                  className="font-mono text-[11px] text-[var(--color-mute)] tracking-tight cursor-pointer select-none"
                >
                  {highlightText(user.employee_id, searchTerm)}
                </span>
              </TooltipWrapper>
            </div>
          ) : (
            <span className="text-[11px] text-[var(--color-mute)] italic">—</span>
          )}
        </div>
      </td>

      {/* 2. Contact Phone & Email */}
      <td className="py-3 px-4">
        {canViewContactInfo(user) ? (
          <div className="flex flex-col gap-0.5 text-xs">
            {user.phone ? (
              <div className="flex items-center gap-1.5">
                <TooltipWrapper content="Click to Copy" side="top">
                  <span
                    onClick={(e) => handleCopy(user.phone ?? "", "Phone", e)}
                    className="text-[var(--color-ink)] font-mono font-medium whitespace-nowrap cursor-pointer select-none"
                  >
                    {highlightText(user.phone, searchTerm)}
                  </span>
                </TooltipWrapper>
              </div>
            ) : (
              <span className="text-[var(--color-mute)] italic">No Phone</span>
            )}
            {user.email ? (
              <div className="flex items-center gap-1.5">
                <TooltipWrapper content="Click to Copy" side="top">
                  <span
                    onClick={(e) => handleCopy(user.email, "Email", e)}
                    className="text-[var(--color-mute)] block max-w-[180px] truncate min-w-0 cursor-pointer select-none"
                    title={user.email}
                  >
                    {user.email.length > 20 ? `${user.email.slice(0, 20)}…` : highlightText(user.email, searchTerm)}
                  </span>
                </TooltipWrapper>
              </div>
            ) : (
              <span className="text-[var(--color-mute)] italic">No Email</span>
            )}
          </div>
        ) : (
          <span className="text-xs text-[var(--color-mute)] italic">Contact Info Restricted</span>
        )}
      </td>

      {/* 3. Role & Permissions */}
      <td className="py-3 px-4 whitespace-nowrap">
        {getRoleBadge(user.role)}
      </td>

      {/* 4. Supervisor (Plain text — no chips/icons per UI feedback) */}
      <td className="py-3 px-4 hidden xl:table-cell">
        {isSupervisedRole(user.role) ? (
          assignedSupervisors.length > 0 ? (
            <span
              className="text-xs font-medium text-[var(--color-ink)] truncate block max-w-[160px]"
              title={assignedSupervisors.map((s) => s.full_name).join(", ")}
            >
              {assignedSupervisors.map((s) => s.full_name).join(", ")}
            </span>
          ) : (
            <span className="text-xs text-[var(--color-mute)] font-mono">Unassigned</span>
          )
        ) : (
          <span className="text-xs text-[var(--color-mute)] font-normal">—</span>
        )}
      </td>

      {/* 5. Machine Category (Feedback 2: machine category for the operator so we can know that which machine they operate) */}
      <td className="py-3 px-4 whitespace-nowrap hidden 2xl:table-cell">
        {user.role === "operator" ? (
          user.machine_category ? (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/20 max-w-[150px] truncate"
              title={user.machine_category}
            >
              <Wrench size={11} className="shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate">{user.machine_category}</span>
            </span>
          ) : (
            <span className="text-xs text-[var(--color-mute)] italic">Unassigned</span>
          )
        ) : (
          <span className="text-xs text-[var(--color-mute)] font-normal">—</span>
        )}
      </td>

      {/* 6. Identity / KYC (Feedback 2: Aadhaar and driving licence number) */}
      <td className="py-3 px-4 hidden min-[1900px]:table-cell">
        {user.aadhaar_number || user.license_number ? (
          <div className="flex flex-col gap-0.5 text-xs font-mono leading-tight">
            <div className="flex items-center gap-1.5 text-[var(--color-ink)]">
              {user.aadhaar_number ? (
                <>
                  <TooltipWrapper content="Click to Copy" side="top">
                    <span
                      onClick={(e) => handleCopy(maskAadhaar(user.aadhaar_number), "Aadhaar", e)}
                      className="font-medium whitespace-nowrap cursor-pointer select-none"
                    >
                      {maskAadhaar(user.aadhaar_number)}
                    </span>
                  </TooltipWrapper>
                </>
              ) : (
                <span className="text-[var(--color-mute)] italic font-sans font-normal">—</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[var(--color-mute)] text-[11px]">
              <span className="text-[10px] uppercase font-bold text-[var(--color-mute)] font-sans">DL:</span>
              {user.license_number ? (
                <>
                  <TooltipWrapper content="Click to Copy" side="top">
                    <span
                      onClick={(e) => handleCopy(formatLicenseNumber(user.license_number), "Licence", e)}
                      className="truncate max-w-[130px] whitespace-nowrap min-w-0 cursor-pointer select-none"
                      title={user.license_number}
                    >
                      {formatLicenseNumber(user.license_number)}
                    </span>
                  </TooltipWrapper>
                </>
              ) : (
                <span className="italic font-sans font-normal">—</span>
              )}
            </div>
          </div>
        ) : (
          <span className="text-xs text-[var(--color-mute)] font-normal">—</span>
        )}
      </td>

      {/* 7. Location (Feedback 3: in the location column show the user city+state name, above show city and below show state) */}
      <td className="py-3 px-4 hidden 2xl:table-cell">
        {user.city || user.state || user.location ? (
          <div className="flex flex-col min-w-0 leading-tight">
            <span
              className="text-xs font-semibold text-[var(--color-ink)] truncate block max-w-[140px]"
              title={(user.city || user.location) ?? undefined}
            >
              {user.city || user.location || "—"}
            </span>
            <span
              className="text-[11px] text-[var(--color-mute)] truncate block max-w-[140px]"
              title={user.state ?? undefined}
            >
              {user.state || "—"}
            </span>
          </div>
        ) : (
          <span className="text-xs text-[var(--color-mute)] font-normal">—</span>
        )}
      </td>

      {/* 8. Status Badge */}
      <td className="py-3 px-4 whitespace-nowrap">
        {getStatusBadge(user.status)}
      </td>

      {/* 9. Created Date */}
      <td suppressHydrationWarning className="py-3 px-4 text-xs font-mono text-[var(--color-mute)] whitespace-nowrap hidden min-[1900px]:table-cell">
        {formatDate(user.created_at)}
      </td>

      {/* 7. Actions Menu — hidden entirely for read-only viewers (e.g. supervisor) since they cannot perform any action */}
      <td className="py-3 px-3 text-right" onClick={(e) => e.stopPropagation()}>
        <UserRowActionsMenu
          user={user}
          currentUser={currentUser}
          isSuperAdmin={isSuperAdmin}
          loadingId={loadingId}
          supervisors={supervisors}
          onResetPassword={onResetPassword}
          onToggleStatus={onToggleStatus}
          onEdit={onEdit}
          onUpdateRole={onUpdateRole}
          onUpdateSupervisor={onUpdateSupervisor}
          onDelete={onDelete}
          variant="table"
        />
      </td>
    </tr>
  );
});
