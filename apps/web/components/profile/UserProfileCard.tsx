"use client";

import { haptics } from "@/lib/haptics";

import { memo } from "react";
import Link from "next/link";
import {
  AnimatedShield,
  AnimatedShieldCheck,
  AnimatedShieldAlert,
} from "@/components/ui/animated-icons";
import { LogOut, ChevronRight } from "lucide-react";
import type { ClientShellUser } from "@/lib/auth/client-shell-user";
import { logout } from "@/app/actions/auth";

export const ROLE_CONFIG: Record<
  string,
  { label: string; badgeClass: string; icon: React.ComponentType<{ size?: number; className?: string }> }
> = {
  super_admin: {
    label: "Super Admin",
    badgeClass: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/20",
    icon: AnimatedShieldAlert,
  },
  admin: {
    label: "Admin",
    badgeClass: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/20",
    icon: AnimatedShieldCheck,
  },
  manager: {
    label: "Manager",
    badgeClass: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20",
    icon: AnimatedShield,
  },
  supervisor: {
    label: "Supervisor",
    badgeClass: "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/20",
    icon: AnimatedShield,
  },
  hr: {
    label: "HR",
    badgeClass: "bg-pink-500/10 text-pink-700 dark:text-pink-300 border-pink-500/20",
    icon: AnimatedShield,
  },
  operator: {
    label: "Operator",
    badgeClass: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20",
    icon: AnimatedShield,
  },
};

export function invalidateUserProfileCardCache() {
  // Retained for backward compatibility
}

export interface UserProfileCardProps {
  user: ClientShellUser;
  onClose?: () => void;
  isMobileDrawer?: boolean;
}

export const UserProfileCard = memo(function UserProfileCard({
  user,
  onClose,
}: UserProfileCardProps) {
  const roleMeta = ROLE_CONFIG[user.role] || {
    label: user.role.replace("_", " "),
    badgeClass: "bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border-neutral-500/20",
    icon: AnimatedShield,
  };
  const RoleIcon = roleMeta.icon;
  const fullName = user.full_name?.trim() || "User";
  const initial = fullName.charAt(0).toUpperCase() || "U";

  return (
    <div className="flex flex-col w-full text-[var(--color-ink)] select-none">
      {/* Identity Header — avatar & name linked directly to /profile */}
      <div className="p-1.5 bg-[var(--color-canvas)]">
        <div className="flex items-center justify-between gap-2 px-2 pt-1.5 pb-1.5">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--color-mute)] leading-none">
            Account
          </span>
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border leading-none shrink-0 ${roleMeta.badgeClass}`}
          >
            <RoleIcon size={10} />
            {roleMeta.label}
          </span>
        </div>

        <Link
          href="/profile"
          onClick={() => {
            haptics.tap();
            onClose?.();
          }}
          aria-label={`View profile for ${fullName}`}
          className="group/identity flex items-center gap-2.5 px-3 py-2 rounded-lg min-w-0 cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[inset_0_0_0_1px_var(--color-hairline)] active:scale-[0.98] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] transition-[background-color,box-shadow,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-ink)] text-[var(--color-canvas)] text-xs font-semibold ring-1 ring-black/5 dark:ring-white/10 transition-[scale,box-shadow] duration-150 ease-out group-hover/identity:scale-[1.04] group-hover/identity:ring-2 group-hover/identity:ring-[var(--color-primary)]/30">
            {initial}
          </span>

          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold text-[var(--color-ink)] group-hover/identity:text-[var(--color-primary)] truncate leading-snug transition-colors duration-150">
              {fullName}
            </span>
            {user.email ? (
              <span className="block text-[11.5px] text-[var(--color-mute)] truncate mt-0.5 leading-snug">
                {user.email}
              </span>
            ) : null}
          </span>

          <ChevronRight
            size={14}
            aria-hidden
            className="text-[var(--color-mute)] group-hover/identity:text-[var(--color-ink)] group-hover/identity:translate-x-0.5 transition-[color,translate] duration-150 shrink-0"
          />
        </Link>
      </div>

      {/* Sign Out Action */}
      <div className="p-1.5 border-t border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)]">
        <form action={logout} className="w-full">
          <button
            type="submit"
            className="group w-full flex items-center gap-2.5 min-h-9 py-1 px-3 rounded-lg text-[13px] font-medium text-[var(--color-error)] dark:text-[#f87171] touch-manipulation [-webkit-tap-highlight-color:transparent] hover:bg-[#ee0000]/[0.07] dark:hover:bg-[#f87171]/[0.12] hover:shadow-[inset_0_0_0_1px_rgba(238,0,0,0.18)] dark:hover:shadow-[inset_0_0_0_1px_rgba(248,113,113,0.25)] active:scale-[0.98] active:bg-[#ee0000]/[0.14] dark:active:bg-[#f87171]/[0.20] active:duration-[85ms] transition-[background-color,box-shadow,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-error)]"
          >
            <LogOut
              size={15}
              className="shrink-0 transition-transform duration-150 group-hover:-translate-x-0.5"
            />
            <span>Sign Out</span>
          </button>
        </form>
      </div>
    </div>
  );
});
