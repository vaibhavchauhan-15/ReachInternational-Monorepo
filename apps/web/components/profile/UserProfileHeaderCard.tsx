"use client";

import { memo } from "react";
import Link from "next/link";
import { ChevronRight, Shield } from "lucide-react";
import { ROLE_CONFIG } from "@/components/profile/UserProfileCard";
import type { User as UserType } from "@/lib/types/database";

export interface UserProfileHeaderCardProps {
  user: Omit<Partial<UserType>, "role"> & {
    full_name?: string | null;
    email?: string | null;
    role?: string | null;
  };
  className?: string;
  onEditSuccess?: () => void;
}

export const UserProfileHeaderCard = memo(function UserProfileHeaderCard({
  user,
  className = "",
}: UserProfileHeaderCardProps) {
  const fullName = user?.full_name || "User";
  const email = user?.email || "";
  const roleKey = (user?.role || "operator").toLowerCase();
  const initial = fullName.charAt(0).toUpperCase() || "U";

  const roleMeta = ROLE_CONFIG[roleKey] || {
    label: roleKey.replace("_", " "),
    badgeClass:
      "bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border-neutral-500/20",
    icon: Shield,
  };
  const RoleIcon = roleMeta.icon;

  return (
    <div
      className={`group/header p-4 sm:p-5 border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] rounded-lg shadow-[var(--shadow-whisper)] hover:border-[var(--color-faint)]/60 hover:shadow-[var(--shadow-floating)] transition-[border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${className}`}
    >
      <div className="flex items-center gap-3 sm:gap-4">
        {/* Initial-letter Avatar (links to /profile) */}
        <Link
          href="/profile"
          aria-label={`View profile for ${fullName}`}
          className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-full bg-[var(--color-ink)] text-[var(--color-canvas)] text-sm sm:text-base font-semibold ring-1 ring-black/5 dark:ring-white/10 hover:scale-[1.04] hover:ring-2 hover:ring-[var(--color-primary)]/35 active:scale-95 transition-[transform,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
        >
          {initial}
        </Link>

        {/* User Details (links to /profile) */}
        <Link
          href="/profile"
          className="min-w-0 flex-1 group"
          aria-label={`View profile details for ${fullName}`}
        >
          <p className="text-sm sm:text-base font-semibold text-[var(--color-ink)] group-hover:text-[var(--color-primary)] truncate leading-tight transition-colors duration-150">
            {fullName}
          </p>
          {email ? (
            <p className="text-xs text-[var(--color-mute)] truncate mt-0.5 select-text">
              {email}
            </p>
          ) : null}
          <div className="mt-1.5 flex items-center">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${roleMeta.badgeClass}`}
            >
              <RoleIcon size={10.5} className="shrink-0" />
              <span>{roleMeta.label}</span>
            </span>
          </div>
        </Link>

        {/* View Profile Link (Navigates to /profile where user can edit) */}
        <Link
          href="/profile"
          aria-label="View Profile"
          title="View Profile"
          className="group/btn flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-sm border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] hover:border-[var(--color-faint)] text-[var(--color-mute)] hover:text-[var(--color-primary)] active:scale-95 transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
        >
          <ChevronRight size={16} className="shrink-0 transition-transform duration-150 group-hover/btn:translate-x-0.5" />
        </Link>
      </div>
    </div>
  );
});
