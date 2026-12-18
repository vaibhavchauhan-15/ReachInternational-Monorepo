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
    <div className="shrink-0 flex items-center h-14 px-3 border-b border-[var(--color-hairline)] select-none overflow-hidden w-full">
      {/* Brand Wordmark — staggered reveal on expand, quick clean exit on collapse */}
      <Link
        href="/dashboard"
        aria-label="Reach International Dashboard"
        aria-hidden={collapsed}
        tabIndex={collapsed ? -1 : 0}
        className={cn(
          "flex-1 min-w-0 flex items-center overflow-hidden rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] group py-1",
          isInteractive
            ? "transition-[opacity,translate,scale] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
            : "transition-none",
          collapsed
            ? "opacity-0 -translate-x-2.5 scale-[0.97] duration-[180ms] delay-0 pointer-events-none"
            : "opacity-100 translate-x-0 scale-100 duration-[280ms] delay-[80ms]"
        )}
      >
        <ReachLogo
          height={30}
          priority
          className="shrink-0 mr-2 transition-opacity duration-150 group-hover:opacity-85"
        />
      </Link>

      {/* Collapse / Expand Toggle — pinned right when expanded, centered at x=32px when collapsed */}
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
          className="group/toggle relative flex h-9 w-10 shrink-0 items-center justify-center rounded-sm text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] hover:ring-1 hover:ring-inset hover:ring-[var(--color-hairline)] active:scale-90 transition-[background-color,color,scale,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
        >
          {/* Expanded Icon — subtle directional collapse nudge on hover */}
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,translate,scale,rotate] duration-[260ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none pointer-events-none",
              collapsed
                ? "opacity-0 scale-75 rotate-6"
                : "opacity-100 scale-100 rotate-0 group-hover/toggle:-translate-x-0.5 group-hover/toggle:scale-105"
            )}
          >
            <PanelLeftClose className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </span>

          {/* Collapsed Square Brand Emblem — recedes & tilts smoothly on hover/focus */}
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,scale,rotate] duration-[260ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none pointer-events-none",
              collapsed
                ? "opacity-100 scale-100 rotate-0 delay-[60ms] group-hover/toggle:opacity-0 group-hover/toggle:scale-[0.68] group-hover/toggle:-rotate-12 group-hover/toggle:delay-0 group-focus-visible/toggle:opacity-0 group-focus-visible/toggle:scale-[0.68] group-focus-visible/toggle:-rotate-12 group-focus-visible/toggle:delay-0"
                : "opacity-0 scale-75 -rotate-6 delay-0"
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/light-favicon.svg"
              alt=""
              width={20}
              height={20}
              className="h-5 w-5 dark:hidden select-none"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/dark-favicon.svg"
              alt=""
              width={20}
              height={20}
              className="h-5 w-5 hidden dark:block select-none"
            />
          </span>

          {/* Collapsed Hover Expand Affordance — crisp spring-in from right on hover/focus */}
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 flex items-center justify-center text-[var(--color-primary)] transition-[opacity,translate,scale] duration-[220ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none pointer-events-none",
              collapsed
                ? "opacity-0 scale-75 translate-x-1.5 delay-0 group-hover/toggle:opacity-100 group-hover/toggle:scale-100 group-hover/toggle:translate-x-0 group-hover/toggle:delay-[35ms] group-focus-visible/toggle:opacity-100 group-focus-visible/toggle:scale-100 group-focus-visible/toggle:translate-x-0 group-focus-visible/toggle:delay-[35ms]"
                : "opacity-0 scale-75 translate-x-1.5 delay-0"
            )}
          >
            <PanelLeftOpen className="h-[18px] w-[18px]" strokeWidth={1.85} />
          </span>
        </button>
      </TooltipWrapper>
    </div>
  );
}
