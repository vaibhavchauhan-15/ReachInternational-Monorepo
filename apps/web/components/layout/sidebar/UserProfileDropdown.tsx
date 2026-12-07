"use client";

import { useState, useEffect, useRef, useCallback, useSyncExternalStore, memo } from "react";
import { createPortal } from "react-dom";
import { ChevronsUpDown } from "lucide-react";
import type { User } from "@/lib/types/database";
import { SidebarTooltip } from "@/components/ui";
import { useSidebar } from "@/components/ui/Sidebar";
import { cn } from "@/lib/utils";
import { UserProfileCard, ROLE_CONFIG } from "@/components/profile/UserProfileCard";

interface UserProfileDropdownProps {
  user: User;
  collapsed: boolean;
}

const POPOVER_CLOSE_MS = 130;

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

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const popoverWidth = Math.min(264, viewportWidth - 24);

    if (collapsed) {
      const left = Math.max(12, Math.min(rect.right + 14, viewportWidth - popoverWidth - 12));
      const maxHeight = Math.min(360, Math.max(160, viewportHeight - 32));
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
      const spaceAbove = rect.top - 8;
      const spaceBelow = viewportHeight - rect.bottom - 8;
      const left = Math.max(12, Math.min(rect.left, viewportWidth - popoverWidth - 12));

      if (spaceAbove >= 160 || spaceAbove >= spaceBelow) {
        const maxHeight = Math.min(360, Math.max(160, spaceAbove - 16));
        const bottomOffset = viewportHeight - rect.top + 10;
        setPos({
          bottom: Math.max(12, bottomOffset),
          left,
          width: popoverWidth,
          maxHeight,
        });
      } else {
        const maxHeight = Math.min(360, Math.max(160, spaceBelow - 16));
        setPos({
          top: Math.max(12, rect.bottom + 10),
          left,
          width: popoverWidth,
          maxHeight,
        });
      }
    }
  }, [collapsed]);

  // Lightweight two-frame mount/exit lifecycle (zero Framer Motion / PopChildMeasure wrappers)
  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (open) {
      setPortalMounted(true);
      updatePosition();
      const raf = requestAnimationFrame(() => {
        setVisible(true);
      });
      return () => cancelAnimationFrame(raf);
    }

    setVisible(false);
    if (portalMounted) {
      closeTimerRef.current = setTimeout(() => {
        setPortalMounted(false);
      }, POPOVER_CLOSE_MS);
    }

    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [open, portalMounted, updatePosition]);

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
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="User profile menu"
          className={cn(
            "group/profile w-full h-10 flex items-center rounded-sm cursor-pointer text-left overflow-hidden touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]",
            open
              ? "bg-[var(--color-hairline-soft-surface)]"
              : "hover:bg-[var(--color-hairline-soft-surface)] active:bg-[var(--color-hairline)]/60"
          )}
        >
          {/* Fixed 40px rail slot keeps avatar centered at x=32px in collapsed & expanded modes */}
          <span className="flex h-10 w-10 shrink-0 items-center justify-center">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-ink)] text-[var(--color-canvas)] text-[11px] font-semibold ring-1 ring-black/5 dark:ring-white/10 transition-[transform,box-shadow] duration-150 ease-out group-hover/profile:ring-2 group-hover/profile:ring-[var(--color-primary)]/30 group-hover/profile:scale-[1.03]">
              {initial}
            </span>
          </span>

          <span
            className={cn(
              "min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left",
              isInteractive
                ? "transition-[opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                : "transition-none",
              collapsed
                ? "opacity-0 -translate-x-2 duration-100 delay-0 pointer-events-none"
                : "opacity-100 translate-x-0 duration-200 delay-[55ms]"
            )}
          >
            <span className="block text-[13px] font-medium text-[var(--color-ink)] truncate leading-4">
              {user.full_name}
            </span>
            <span className="block text-[11px] text-[var(--color-mute)] truncate leading-3.5 mt-0.5 capitalize">
              {roleMeta.label}
            </span>
          </span>

          <ChevronsUpDown
            size={14}
            aria-hidden
            className={cn(
              "mr-2.5 ml-1 text-[var(--color-mute)] group-hover/profile:text-[var(--color-ink)] shrink-0",
              isInteractive
                ? "transition-[opacity,transform,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                : "transition-none",
              collapsed ? "opacity-0 pointer-events-none" : "opacity-100 group-hover/profile:scale-110"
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
              "rounded-md border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-1.5 shadow-[var(--shadow-floating)] text-[var(--color-ink)] select-none flex flex-col overflow-y-auto overscroll-contain origin-bottom-left transition-[opacity,transform] motion-reduce:transition-none",
              visible
                ? "opacity-100 translate-y-0 scale-100 duration-[150ms] ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-auto"
                : "opacity-0 translate-y-1.5 scale-[0.98] duration-[120ms] ease-[cubic-bezier(0.3,0,0.8,0.15)] pointer-events-none"
            )}
          >
            <UserProfileCard user={user} onClose={() => setOpen(false)} />
          </div>,
          document.body
        )}
    </div>
  );
});
