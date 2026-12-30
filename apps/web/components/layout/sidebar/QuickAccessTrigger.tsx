"use client";

import { haptics } from "@/lib/haptics";

import { useSyncExternalStore } from "react";
import { AnimatedSearch } from "@/components/ui/animated-icons";
import { SidebarTooltip } from "@/components/ui";
import { useSidebar } from "@/components/ui/Sidebar";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { cn } from "@/lib/utils";

interface QuickAccessTriggerProps {
  collapsed: boolean;
  onOpenCommandPalette: () => void;
}

export function QuickAccessTrigger({ collapsed, onOpenCommandPalette }: QuickAccessTriggerProps) {
  const { isInteractive } = useSidebar();

  const isMac = useSyncExternalStore(
    () => () => {},
    () => /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent),
    () => false
  );

  const shortcutLabel = isMac ? "⌘ K" : "Ctrl K";

  return (
    <div
      className={cn(
        "relative px-3 py-2.5 border-b border-[var(--color-hairline)] shrink-0 overflow-hidden",
        collapsed ? "h-[101px]" : "h-[57px]",
        isInteractive
          ? "transition-[height] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
          : "transition-none"
      )}
    >
      {/* Quick Access Command Trigger — icon stays pinned on the 39px rail */}
      <SidebarTooltip content={`Quick Access (${shortcutLabel})`} enabled={collapsed}>
        <button
          type="button"
          onClick={() => {
            haptics.tap();
            onOpenCommandPalette();
          }}
          aria-label={collapsed ? `Quick Access (${shortcutLabel})` : undefined}
          className={cn(
            "group/search interactive-parent flex items-center h-9 rounded-lg bg-[var(--color-canvas)] border border-[var(--color-hairline)] text-[length:calc(12.5px*var(--font-scale,1))] text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:border-[var(--color-faint)] hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[var(--shadow-whisper)] active:scale-[0.98] active:bg-[var(--color-hairline)]/70 active:border-[var(--color-faint)] active:duration-[85ms] cursor-pointer overflow-hidden touch-manipulation [-webkit-tap-highlight-color:transparent] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]",
            collapsed ? "w-[39px]" : "w-[186px]",
            isInteractive
              ? "transition-[width,background-color,border-color,color,box-shadow,scale] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
              : "transition-[background-color,border-color,color,box-shadow,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          )}
        >
          <span aria-hidden="true" className="flex h-9 w-[37px] shrink-0 items-center justify-center">
            <AnimatedSearch
              size={15}
              className="text-[var(--color-mute)] group-hover/search:text-[var(--color-primary)] group-hover/search:scale-110 shrink-0 transition-[color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
          </span>

          <span
            aria-hidden={collapsed}
            className={cn(
              "flex items-center flex-1 min-w-0 -ml-1 pr-2 gap-1 whitespace-nowrap overflow-hidden text-left",
              isInteractive
                ? "transition-[opacity,translate] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
                : "transition-none",
              collapsed
                ? "opacity-0 -translate-x-2 duration-[180ms] delay-0 pointer-events-none"
                : "opacity-100 translate-x-0 duration-[260ms] delay-[80ms]"
            )}
          >
            <span className="min-w-0 truncate font-medium text-[var(--color-body)] group-hover/search:text-[var(--color-ink)] transition-colors duration-150">
              Quick Access
            </span>
            <kbd
              className="ml-auto inline-flex items-center rounded-md border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] px-1.5 py-[3px] text-[9.5px] font-mono font-medium leading-none text-[var(--color-mute)] shrink-0 transition-[background-color,border-color,color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/search:bg-[var(--color-hairline-soft-surface)] group-hover/search:border-[var(--color-faint)] group-hover/search:text-[var(--color-ink)] group-active/search:bg-[var(--color-hairline)]/80 group-active/search:border-[var(--color-faint)] group-active/search:scale-[0.98] group-active/search:duration-[85ms]"
            >
              {shortcutLabel}
            </kbd>
          </span>
        </button>
      </SidebarTooltip>

      {/* Notifications Bell — glides smoothly along the right rail into row 2 when collapsed */}
      <div
        className={cn(
          "absolute top-2.5 right-3 h-9 w-[39px]",
          isInteractive
            ? "transition-transform duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
            : "transition-none",
          collapsed ? "translate-y-[44px]" : "translate-y-0"
        )}
      >
        <SidebarTooltip content="Notifications" enabled={collapsed}>
          <div className="h-full w-full">
            <NotificationBell
              placement="sidebar"
              className="h-9 w-[39px] rounded-lg bg-[var(--color-canvas)] border border-[var(--color-hairline)] hover:border-[var(--color-faint)] hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[var(--shadow-whisper)] active:bg-[var(--color-hairline)]/70 active:border-[var(--color-faint)] text-[var(--color-mute)] hover:text-[var(--color-ink)]"
            />
          </div>
        </SidebarTooltip>
      </div>
    </div>
  );
}
