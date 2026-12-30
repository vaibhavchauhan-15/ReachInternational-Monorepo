"use client";

import { haptics } from "@/lib/haptics";

import Link from "next/link";
import { PanelLeftOpen, PanelLeftClose } from "lucide-react";
import { ReachLogo } from "@/components/branding/ReachLogo";
import { TooltipWrapper } from "@/components/ui";
import { useSidebar } from "@/components/ui/Sidebar";
import { cn } from "@/lib/utils";

interface SidebarHeaderProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export function SidebarHeader({ collapsed, onToggleCollapse }: SidebarHeaderProps) {
  const { isInteractive } = useSidebar();

  return (
    <div className="shrink-0 flex items-center h-14 px-3 rounded-tr-lg border-b border-[var(--color-hairline)] select-none overflow-hidden w-full">
      {/* Collapse / Expand Toggle — pinned at the exact same left rail spot (x=12px) in both states */}
      <TooltipWrapper
        content={collapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
        side="right"
      >
        <button
          type="button"
          onClick={() => {
            haptics.tap();
            onToggleCollapse();
          }}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          className="group/toggle relative flex h-9 w-[39px] shrink-0 items-center justify-center rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-body)] hover:text-[var(--color-ink)] hover:border-[var(--color-faint)] hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[var(--shadow-whisper)] active:scale-[0.98] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] transition-[background-color,border-color,color,scale,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]"
        >
          {/* Expanded Icon */}
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,translate,scale,rotate] duration-[240ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none pointer-events-none",
              collapsed
                ? "opacity-0 scale-75 -rotate-6"
                : "opacity-100 scale-100 rotate-0 group-hover/toggle:-translate-x-0.5 group-hover/toggle:scale-105"
            )}
          >
            <PanelLeftClose className="h-4 w-4" strokeWidth={1.85} />
          </span>

          {/* Collapsed Icon — always visible at rest at the exact same spot */}
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,translate,scale,rotate,color] duration-[240ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none pointer-events-none",
              collapsed
                ? "opacity-100 scale-100 rotate-0 text-[var(--color-ink)] group-hover/toggle:text-[var(--color-primary)] group-hover/toggle:translate-x-0.5 group-hover/toggle:scale-105"
                : "opacity-0 scale-75 rotate-6"
            )}
          >
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.85} />
          </span>
        </button>
      </TooltipWrapper>

      {/* Brand Wordmark — aligned to the right, cleanly fades out on collapse */}
      <div className="flex-1 min-w-0 flex items-center justify-end overflow-hidden ml-2">
        <Link
          href="/dashboard"
          aria-label="Reach International Dashboard"
          aria-hidden={collapsed}
          tabIndex={collapsed ? -1 : 0}
          className={cn(
            "inline-flex items-center justify-center overflow-hidden rounded-lg px-2 py-1 touch-manipulation [-webkit-tap-highlight-color:transparent] hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[inset_0_0_0_1px_var(--color-hairline)] active:scale-[0.98] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] group",
            isInteractive
              ? "transition-[opacity,translate,scale,background-color,box-shadow] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none motion-reduce:active:scale-100"
              : "transition-[background-color,box-shadow,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100",
            collapsed
              ? "opacity-0 translate-x-2 scale-[0.97] duration-[160ms] delay-0 pointer-events-none"
              : "opacity-100 translate-x-0 scale-100 duration-[280ms] delay-[80ms]"
          )}
        >
          <ReachLogo
            height={30}
            priority
            className="shrink-0 transition-opacity duration-150 group-hover:opacity-85"
          />
        </Link>
      </div>
    </div>
  );
}
