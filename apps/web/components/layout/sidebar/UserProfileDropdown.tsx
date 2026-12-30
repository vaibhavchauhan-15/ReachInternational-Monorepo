"use client";

import { haptics } from "@/lib/haptics";

import { useState, useEffect, useRef, useCallback, useSyncExternalStore, memo } from "react";
import { createPortal } from "react-dom";
import { ChevronsUpDown } from "lucide-react";
import type { ClientShellUser } from "@/lib/auth/client-shell-user";
import { SidebarTooltip } from "@/components/ui";
import { useSidebar } from "@/components/ui/Sidebar";
import { cn } from "@/lib/utils";
import { UserProfileCard, ROLE_CONFIG } from "@/components/profile/UserProfileCard";
import { SIDEBAR_WIDTH_COLLAPSED } from "@/components/ui/Sidebar";

interface UserProfileDropdownProps {
  user: ClientShellUser;
  collapsed: boolean;
}

const POPOVER_CLOSE_MS = 170;

export const UserProfileDropdown = memo(function UserProfileDropdown({
  user,
  collapsed,
}: UserProfileDropdownProps) {
  const { isInteractive } = useSidebar();
  const [open, setOpen] = useState(false);
  const [portalMounted, setPortalMounted] = useState(false);
  const [visible, setVisible] = useState(false);

  const isClient = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({ left: 12, width: 244, maxHeight: 360 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const portalMountedRef = useRef(false);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;

    if (collapsed) {
      const popoverWidth = Math.min(256, viewportWidth - 24);
      const preferredLeft = Math.max(rect.right + 10, SIDEBAR_WIDTH_COLLAPSED + 8);
      const left = Math.max(12, Math.min(preferredLeft, viewportWidth - popoverWidth - 12));
      const maxHeight = Math.min(360, Math.max(160, viewportHeight - 24));
      const bottomOffset = viewportHeight - rect.bottom;

      if (bottomOffset + maxHeight > viewportHeight - 12) {
        setPos({
          top: Math.max(12, viewportHeight - maxHeight - 12),
          left,
          width: popoverWidth,
          maxHeight,
        });
      } else {
        setPos({
          bottom: Math.max(12, bottomOffset),
          left,
          width: popoverWidth,
          maxHeight,
        });
      }
    } else {
      const popoverWidth = Math.min(Math.max(rect.width, 232), viewportWidth - 24);
      const spaceAbove = rect.top - 8;
      const spaceBelow = viewportHeight - rect.bottom - 8;
      const left = Math.max(12, Math.min(rect.left, viewportWidth - popoverWidth - 12));

      if (spaceAbove >= 160 || spaceAbove >= spaceBelow) {
        const maxHeight = Math.min(360, Math.max(160, spaceAbove - 12));
        const bottomOffset = viewportHeight - rect.top + 8;
        setPos({
          bottom: Math.max(12, bottomOffset),
          left,
          width: popoverWidth,
          maxHeight,
        });
      } else {
        const maxHeight = Math.min(360, Math.max(160, spaceBelow - 12));
        setPos({
          top: Math.max(12, rect.bottom + 8),
          left,
          width: popoverWidth,
          maxHeight,
        });
      }
    }
  }, [collapsed]);

  // Guaranteed double-frame mount/exit lifecycle so initial state always paints before CSS transition
  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (open) {
      portalMountedRef.current = true;
      setPortalMounted(true);
      updatePosition();
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    }

    setVisible(false);
    if (portalMountedRef.current) {
      closeTimerRef.current = setTimeout(() => {
        portalMountedRef.current = false;
        setPortalMounted(false);
      }, POPOVER_CLOSE_MS);
    }

    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [open, updatePosition]);

  // Reposition on viewport resize/scroll while open
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  // Outside click & Escape dismissal
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [open]);

  const roleMeta = ROLE_CONFIG[user.role] || {
    label: user.role.replace("_", " "),
    badgeClass: "bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border-neutral-500/20",
  };

  const initial = user.full_name?.trim()?.charAt(0)?.toUpperCase() || "U";

  return (
    <div className="relative">
      <SidebarTooltip content={`${user.full_name} (${roleMeta.label})`} enabled={collapsed && !open}>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            haptics.tap();
            setOpen((prev) => !prev);
          }}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={collapsed ? `${user.full_name} (${roleMeta.label}) — User profile menu` : undefined}
          className={cn(
            "group/profile w-full min-h-11 h-11 py-1 flex items-center rounded-lg cursor-pointer text-left overflow-hidden touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[background-color,color,box-shadow,scale,padding] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]",
            collapsed ? "pr-0" : "pr-3",
            open
              ? "bg-[var(--color-hairline-soft-surface)] shadow-[inset_0_0_0_1px_var(--color-hairline)]"
              : "hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[inset_0_0_0_1px_var(--color-hairline)]"
          )}
        >
          {/* Fixed 39px rail slot keeps avatar centered at x=31.5px in collapsed & expanded modes */}
          <span aria-hidden="true" className="flex h-9 w-[39px] shrink-0 items-center justify-center">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-ink)] text-[var(--color-canvas)] text-[11px] font-semibold ring-1 ring-black/5 dark:ring-white/10 transition-[scale,box-shadow] duration-150 ease-out group-hover/profile:ring-2 group-hover/profile:ring-[var(--color-primary)]/30 group-hover/profile:scale-[1.03]">
              {initial}
            </span>
          </span>

          <span
            className={cn(
              "min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left",
              isInteractive
                ? "transition-[opacity,translate] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
                : "transition-none",
              collapsed
                ? "opacity-0 -translate-x-2 duration-[180ms] delay-0 pointer-events-none"
                : "opacity-100 translate-x-0 duration-[260ms] delay-[80ms]"
            )}
          >
            <span className="block text-[13px] font-medium text-[var(--color-ink)] truncate leading-snug">
              {user.full_name}
            </span>
            <span className="block text-[11px] text-[var(--color-mute)] truncate leading-snug mt-0.5 capitalize">
              {roleMeta.label}
            </span>
            <span className="sr-only"> — User profile menu</span>
          </span>

          <ChevronsUpDown
            size={14}
            aria-hidden
            className={cn(
              "ml-2 text-[var(--color-mute)] group-hover/profile:text-[var(--color-ink)] shrink-0",
              isInteractive
                ? "transition-[opacity,scale,color] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
                : "transition-none",
              collapsed ? "opacity-0 scale-75 pointer-events-none" : "opacity-100 scale-100 delay-[80ms] group-hover/profile:scale-110"
            )}
          />
        </button>
      </SidebarTooltip>

      {/* Lightweight GPU-Composited Portal Popover */}
      {isClient &&
        portalMounted &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Account menu"
            onTransitionEnd={(e) => {
              if (e.target === e.currentTarget && !open) {
                portalMountedRef.current = false;
                setPortalMounted(false);
              }
            }}
            style={{
              position: "fixed",
              left: `${pos.left}px`,
              ...(pos.top !== undefined ? { top: `${pos.top}px` } : {}),
              ...(pos.bottom !== undefined ? { bottom: `${pos.bottom}px` } : {}),
              width: `${pos.width}px`,
              maxHeight: `${pos.maxHeight}px`,
              zIndex: 70,
            }}
            className={cn(
              "rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-[var(--shadow-floating)] text-[var(--color-ink)] select-none flex flex-col overflow-hidden overflow-y-auto overscroll-contain transition-[opacity,translate,scale] motion-reduce:transition-none",
              pos.top !== undefined ? "origin-top-left" : "origin-bottom-left",
              visible
                ? "opacity-100 translate-y-0 scale-100 duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] pointer-events-auto"
                : "opacity-0 translate-y-2 scale-[0.96] duration-[160ms] ease-[cubic-bezier(0.4,0,1,1)] pointer-events-none"
            )}
          >
            <UserProfileCard user={user} onClose={() => setOpen(false)} />
          </div>,
          document.body
        )}
    </div>
  );
});
