"use client";

import { memo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AnimatedShield,
  AnimatedShieldCheck,
  AnimatedShieldAlert,
} from "@/components/ui/animated-icons";
import { LogOut, Settings, ChevronRight } from "lucide-react";
import type { User as UserType } from "@/lib/types/database";
import { logout } from "@/app/actions/auth";

export const ROLE_CONFIG: Record<
  string,
  { label: string; badgeClass: string; icon: React.ComponentType<{ size?: number; className?: string }> }
> = {
  super_admin: {
    label: "Super Admin",
    badgeClass: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20",
    icon: AnimatedShieldAlert,
  },
  admin: {
    label: "Admin",
    badgeClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
    icon: AnimatedShieldCheck,
  },
  manager: {
    label: "Manager",
    badgeClass: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20",
    icon: AnimatedShield,
  },
  supervisor: {
    label: "Supervisor",
    badgeClass: "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20",
    icon: AnimatedShield,
  },
  hr: {
    label: "HR",
    badgeClass: "bg-pink-500/10 text-pink-600 dark:text-pink-400 border-pink-500/20",
    icon: AnimatedShield,
  },
  operator: {
    label: "Operator",
    badgeClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
    icon: AnimatedShield,
  },
};

export function invalidateUserProfileCardCache() {
  // Retained for backward compatibility
}

export interface UserProfileCardProps {
  user: UserType;
  onClose?: () => void;
  isMobileDrawer?: boolean;
}

export const UserProfileCard = memo(function UserProfileCard({
  user,
  onClose,
}: UserProfileCardProps) {
  const router = useRouter();

  const roleMeta = ROLE_CONFIG[user.role] || {
    label: user.role.replace("_", " "),
    badgeClass: "bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border-neutral-500/20",
    icon: AnimatedShield,
  };
  const RoleIcon = roleMeta.icon;

  const handleCardClick = () => {
    router.push("/profile");
    onClose?.();
  };

  return (
    <div className="flex flex-col w-full text-[var(--color-ink)] select-none">
      {/* Profile Summary & /profile Destination */}
      <button
        type="button"
        onClick={handleCardClick}
        aria-label={`View profile for ${user.full_name}`}
        className="w-full flex items-center justify-between gap-2.5 p-2 rounded-sm hover:bg-[var(--color-hairline-soft-surface)] transition-colors duration-150 cursor-pointer group text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-ink)] text-[var(--color-canvas)] text-xs font-semibold ring-1 ring-black/5 dark:ring-white/10">
            {user.full_name?.trim()?.charAt(0)?.toUpperCase() || "U"}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-[var(--color-ink)] group-hover:text-[var(--color-primary)] truncate leading-4 transition-colors">
              {user.full_name}
            </p>
            <p className="text-[11px] text-[var(--color-mute)] truncate mt-0.5 leading-3.5">
              {user.email || "View profile"}
            </p>
            <div className="mt-1.5 flex items-center">
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border leading-none ${roleMeta.badgeClass}`}
              >
                <RoleIcon size={10} />
                {roleMeta.label}
              </span>
            </div>
          </div>
        </div>

        <ChevronRight
          size={14}
          className="text-[var(--color-mute)] group-hover:text-[var(--color-ink)] group-hover:translate-x-0.5 transition-all shrink-0"
        />
      </button>

      <div className="my-1.5 h-px bg-[var(--color-hairline)]" />

      {/* Settings Link */}
      <Link
        href="/settings"
        onClick={() => onClose?.()}
        className="w-full flex items-center justify-between h-9 px-2.5 rounded-sm hover:bg-[var(--color-hairline-soft-surface)] text-[13px] font-medium text-[var(--color-body)] hover:text-[var(--color-ink)] transition-colors group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
      >
        <span className="flex items-center gap-2.5">
          <Settings size={15} className="text-[var(--color-mute)] group-hover:text-[var(--color-ink)] transition-colors shrink-0" />
          Settings
        </span>
        <ChevronRight size={13} className="text-[var(--color-mute)] shrink-0" />
      </Link>

      <div className="my-1.5 h-px bg-[var(--color-hairline)]" />

      {/* Sign Out Action */}
      <form action={logout} className="w-full">
        <button
          type="submit"
          className="w-full flex items-center gap-2.5 h-9 px-2.5 rounded-sm text-[13px] font-medium text-[var(--color-error)] hover:bg-[#ee0000]/[0.07] dark:hover:bg-[#f87171]/[0.12] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-error)]"
        >
          <LogOut size={15} className="shrink-0" />
          <span>Sign Out</span>
        </button>
      </form>
    </div>
  );
});
