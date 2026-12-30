"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit2,
  ExternalLink,
  History,
  Phone,
  Shield,
  SquarePen,
  Timer,
  Trash2,
  UserPlus,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { Badge } from "./Badge";
import { MorphOverlaySurface, type MorphOriginSource } from "./MorphSurface";
import { WhatsAppIcon } from "./WhatsAppIcon";
import { AnimatedMoreVertical } from "./animated-icons";
import { useIsMobileViewport } from "@/lib/navigation/menuStore";
import { haptics } from "@/lib/haptics";
import type {
  ActionDrawerConfig,
  ActionDrawerHapticKind,
  ActionDrawerIconName,
  ActionDrawerItem,
  ActionDrawerSection,
  ActionDrawerTone,
} from "@reachinternational/utils";

const SHEET_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const emptySubscribe = () => () => {};

function fireDrawerHaptic(kind: ActionDrawerHapticKind = "select") {
  if (kind === "tap") haptics.tap();
  else if (kind === "warning") haptics.warning();
  else haptics.select();
}

function renderDrawerIcon(name: ActionDrawerIconName | undefined, size = 15) {
  switch (name) {
    case "alert-circle":
      return <AlertCircle size={size} className="shrink-0" />;
    case "building2":
      return <Building2 size={size} className="shrink-0" />;
    case "check-circle2":
      return <CheckCircle2 size={size} className="shrink-0" />;
    case "edit2":
      return <Edit2 size={size} className="shrink-0" />;
    case "external-link":
      return <ExternalLink size={size} className="shrink-0" />;
    case "history":
      return <History size={size} className="shrink-0" />;
    case "phone":
      return <Phone size={size} className="shrink-0" />;
    case "shield":
      return <Shield size={size} className="shrink-0" />;
    case "square-pen":
      return <SquarePen size={size} className="shrink-0" />;
    case "timer":
      return <Timer size={size} className="shrink-0" />;
    case "trash2":
      return <Trash2 size={size} className="shrink-0" />;
    case "user-plus":
      return <UserPlus size={size} className="shrink-0" />;
    case "users":
      return <Users size={size} className="shrink-0" />;
    case "whatsapp":
      return <WhatsAppIcon size={size} color="currentColor" />;
    case "wrench":
      return <Wrench size={size} className="shrink-0" />;
    default:
      return <AlertCircle size={size} className="shrink-0" />;
  }
}

const AVATAR_TONE_CLASSES: Record<ActionDrawerTone, string> = {
  neutral: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200",
  info: "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300",
  success: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
  warning: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  error: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
  spare: "bg-cyan-100 text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-300",
  purple: "bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-300",
  teal: "bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300",
};

const ICON_SOLID_CLASSES: Record<ActionDrawerTone, string> = {
  neutral: "bg-neutral-700 dark:bg-neutral-200 text-white dark:text-neutral-900",
  info: "bg-sky-600 text-white",
  success: "bg-emerald-600 text-white",
  warning: "bg-amber-600 text-white",
  error: "bg-rose-600 text-white",
  spare: "bg-cyan-600 text-white",
  purple: "bg-purple-600 text-white",
  teal: "bg-teal-600 text-white",
};

const ICON_SOFT_CLASSES: Record<ActionDrawerTone, string> = {
  neutral: "bg-neutral-500/15 text-neutral-700 dark:text-neutral-300",
  info: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  success: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  warning: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  error: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  spare: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
  purple: "bg-purple-500/15 text-purple-700 dark:text-purple-300",
  teal: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

const META_TEXT_CLASSES: Record<ActionDrawerTone, string> = {
  neutral: "text-[var(--color-ink)]",
  info: "text-sky-700 dark:text-sky-400",
  success: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-800 dark:text-amber-300",
  error: "text-rose-700 dark:text-rose-400",
  spare: "text-cyan-700 dark:text-cyan-400",
  purple: "text-purple-700 dark:text-purple-400",
  teal: "text-teal-700 dark:text-teal-400",
};

const BANNER_CLASSES: Record<"error" | "warning" | "info", string> = {
  error:
    "border-rose-200/90 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300",
  warning:
    "border-amber-200/90 bg-amber-50 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300",
  info: "border-cyan-200/90 bg-cyan-50 text-cyan-800 dark:border-cyan-500/25 dark:bg-cyan-500/12 dark:text-cyan-300",
};

function mapBadgeVariant(
  tone: ActionDrawerTone
): "success" | "warning" | "overdue" | "info" | "neutral" | "spare" {
  switch (tone) {
    case "error":
      return "overdue";
    case "warning":
      return "warning";
    case "success":
      return "success";
    case "info":
      return "info";
    case "spare":
      return "spare";
    default:
      return "neutral";
  }
}

export interface ActionDrawerTriggerProps {
  triggerRef?: React.Ref<HTMLButtonElement>;
  visualRef?: React.Ref<HTMLSpanElement>;
  ariaLabel: string;
  expanded: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
  className?: string;
}

/**
 * Canonical 44x44px hit-box 3-dot trigger button wrapping a 32x32px hairline icon square.
 * Safe to place inside clickable cards (stops propagation on click & pointer down).
 */
export const ActionDrawerTrigger = React.memo(function ActionDrawerTrigger({
  triggerRef,
  visualRef,
  ariaLabel,
  expanded,
  onClick,
  title = "More actions",
  className = "",
}: ActionDrawerTriggerProps) {
  return (
    <div
      className={`flex items-center justify-end relative shrink-0 ${className}`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          haptics.tap();
          onClick(e);
        }}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={expanded}
        title={title}
        className="h-11 w-11 min-h-[44px] min-w-[44px] -mr-2 -my-1.5 flex items-center justify-center rounded-xl touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer group/more focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]/60 shrink-0"
      >
        <span
          ref={visualRef}
          data-action-drawer-trigger-visual="true"
          className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-all duration-150 group-active/more:scale-95 ${
            expanded
              ? "border-[var(--color-ink)] bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]"
              : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-mute)] group-hover/more:text-[var(--color-ink)] group-hover/more:border-[var(--color-ink)]/30 group-hover/more:bg-[var(--color-hairline-soft-surface)]"
          }`}
        >
          <AnimatedMoreVertical size={16} />
        </span>
      </button>
    </div>
  );
});

const ActionDrawerTile = React.memo(function ActionDrawerTile({
  item,
  spanFull,
  isStack,
  onSelect,
}: {
  item: ActionDrawerItem;
  spanFull: boolean;
  isStack: boolean;
  onSelect: (item: ActionDrawerItem, e: React.MouseEvent) => void;
}) {
  const tone = item.tone ?? "neutral";
  const isDanger = tone === "error";
  const iconClasses = isDanger
    ? "bg-white/55 text-[#881337] dark:bg-white/[0.14] dark:text-[#ffe4e6]"
    : item.iconVariant === "solid"
      ? ICON_SOLID_CLASSES[tone]
      : ICON_SOFT_CLASSES[tone];

  return (
    <button
      type="button"
      disabled={item.disabled}
      title={item.disabled ? item.disabledReason : undefined}
      onClick={(e) => {
        e.stopPropagation();
        fireDrawerHaptic(item.haptic ?? "select");
        onSelect(item, e);
      }}
      className={`${
        isStack ? "min-h-[46px]" : "min-h-[48px]"
      } w-full flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] ${
        isDanger
          ? "border-[#fda4af] bg-[#fecdd3] text-[#881337] hover:bg-[#fbbbc4] active:bg-[#fda4af] dark:border-[#883b4a] dark:bg-[#55222b] dark:text-[#ffe4e6] dark:hover:bg-[#662a34] dark:active:bg-[#75313c] focus-visible:ring-rose-500/45"
          : "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:bg-[var(--color-hairline-soft-surface)] focus-visible:ring-[var(--color-link)]/60"
      } disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 ${
        spanFull ? "col-span-2" : ""
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${iconClasses}`}
      >
        {renderDrawerIcon(item.icon, 15)}
      </span>
      <span
        className={`text-[12.5px] sm:text-[13px] font-semibold leading-tight min-w-0 ${
          isDanger ? "text-[#881337] dark:text-[#ffe4e6]" : "text-[var(--color-ink)]"
        }`}
      >
        {item.label}
      </span>
    </button>
  );
});

export interface ActionDrawerProps {
  open: boolean;
  onClose: () => void;
  config: ActionDrawerConfig;
  onAction: (actionId: string, e: React.MouseEvent) => void;
  /** Optional trigger ref for tablet popover anchoring and focus restoration on Escape/Cancel. */
  anchorRef?: React.RefObject<HTMLElement | null>;
  /**
   * Presentation mode:
   * - `"auto"` (default): Mobile bottom sheet (<640px) + tablet anchored popover (>=640px).
   * - `"dialog"`: Universal centered Container Transform Dialog across all viewports.
   */
  variant?: "auto" | "dialog";
  /** Container Transform origin captured from the trigger (used by `variant="dialog"` or when supplied). */
  origin?: MorphOriginSource | null;
  /** Action IDs that hand off cleanly into a secondary dialog (80ms fade exit instead of reverse morph). */
  suppressExitMorphOnActionIds?: string[];
}

/**
 * Universal, lightweight, GPU-composited Action Drawer / Container-Transform Dialog.
 *
 * Reusable on ANY page: format page actions into an `ActionDrawerConfig` and handle
 * clicks in a single `onAction(actionId)` callback. Lazy-mounts the portal on first
 * open so closed cards allocate zero dialog DOM nodes.
 */
export const ActionDrawer = React.memo(function ActionDrawer({
  open,
  onClose,
  config,
  onAction,
  anchorRef,
  variant = "auto",
  origin,
  suppressExitMorphOnActionIds,
}: ActionDrawerProps) {
  const isMobileViewport = useIsMobileViewport();
  const isDialogMode = variant === "dialog" || Boolean(origin);
  const shouldReduceMotion = useReducedMotion();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [hasOpened, setHasOpened] = useState(open);
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 12,
    left: 12,
    maxHeight: 520,
  });

  const menuRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevOpenRef = useRef(open);
  const handoffExitRef = useRef(false);
  const suppressExitIdsRef = useRef(suppressExitMorphOnActionIds);
  suppressExitIdsRef.current = suppressExitMorphOnActionIds;

  if (open && !hasOpened) {
    setHasOpened(true);
  }

  useEffect(() => {
    if (open) {
      handoffExitRef.current = false;
    }
  }, [open]);

  const closeDrawer = useCallback(
    (restoreFocus: boolean, isHandoff = false) => {
      handoffExitRef.current = isHandoff;
      onClose();
      if (restoreFocus && anchorRef?.current) {
        const el = anchorRef.current;
        requestAnimationFrame(() => el.focus());
      }
    },
    [onClose, anchorRef]
  );

  const updatePosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const menuWidth = 348;
    if (!anchorRef?.current) {
      setCoords({
        top: Math.max(12, Math.round((window.innerHeight - 420) / 2)),
        left: Math.max(12, Math.round((window.innerWidth - menuWidth) / 2)),
        maxHeight: Math.min(540, window.innerHeight - 24),
      });
      return;
    }

    const rect = anchorRef.current.getBoundingClientRect();
    const estimatedHeight = Math.min(
      520,
      240 + config.sections.length * 78 + (config.primaryAction ? 56 : 0)
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpwards = spaceBelow < estimatedHeight + 16 && spaceAbove > spaceBelow;

    let left = rect.right - menuWidth;
    if (left < 12) left = 12;
    if (left + menuWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - menuWidth - 12);
    }

    let maxHeight = 520;
    let top = rect.bottom + 6;
    if (openUpwards) {
      maxHeight = Math.max(240, Math.min(spaceAbove - 16, 560));
      top = Math.max(12, rect.top - Math.min(estimatedHeight, maxHeight) - 6);
    } else {
      maxHeight = Math.max(240, Math.min(spaceBelow - 16, 560));
    }

    setCoords({ top, left, maxHeight });
  }, [anchorRef, config.sections.length, config.primaryAction]);

  // Reposition popover immediately whenever opened on tablet/desktop in auto drawer mode
  useEffect(() => {
    if (open && !prevOpenRef.current && !isDialogMode && !isMobileViewport) {
      updatePosition();
    }
    prevOpenRef.current = open;
  }, [open, isDialogMode, isMobileViewport, updatePosition]);

  // Escape, Tab focus trap, and scroll/resize repositioning
  useEffect(() => {
    if (!open) return;

    const handleScrollOrResize = () => {
      if (!isDialogMode && !isMobileViewport) updatePosition();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeDrawer(true);
        return;
      }

      if (e.key === "Tab" && menuRef.current) {
        const focusable = Array.from(
          menuRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, isDialogMode, isMobileViewport, updatePosition, closeDrawer]);

  // Initial focus transfer + modal/mobile body scroll lock
  useEffect(() => {
    if (!open) return;

    const focusTimer = requestAnimationFrame(() => {
      if ((isDialogMode || isMobileViewport) && closeBtnRef.current) {
        closeBtnRef.current.focus();
      } else {
        const firstBtn = menuRef.current?.querySelector<HTMLElement>("button:not([disabled])");
        firstBtn?.focus();
      }
    });

    if (!isDialogMode && !isMobileViewport) {
      return () => cancelAnimationFrame(focusTimer);
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(focusTimer);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, isDialogMode, isMobileViewport]);

  const handleSelectItem = useCallback(
    (item: ActionDrawerItem, e: React.MouseEvent) => {
      const isHandoff = Boolean(suppressExitIdsRef.current?.includes(item.id));
      closeDrawer(false, isHandoff);
      onAction(item.id, e);
    },
    [closeDrawer, onAction]
  );

  if (!mounted || !hasOpened) return null;

  const hasSubtitle = Boolean(config.subtitleParts && config.subtitleParts.length > 0);
  const headerBadges =
    config.badges && config.badges.length > 0
      ? config.badges
      : config.badge
        ? [config.badge]
        : [];
  const hasEyebrowRow = Boolean(config.eyebrow) || (config.titleInlineSubtitle && !config.avatar);

  const renderSection = (section: ActionDrawerSection) => {
    if (section.items.length === 0) return null;
    const isStack = section.layout === "stack";
    return (
      <div key={section.id} className="space-y-1.5">
        {section.title && (
          <p className="px-0.5 text-[11px] font-mono font-medium uppercase tracking-wider text-[var(--color-mute)]">
            {section.title}
          </p>
        )}
        <div className={isStack ? "flex flex-col gap-2" : "grid grid-cols-2 gap-2.5"}>
          {section.items.map((item, idx) => (
            <ActionDrawerTile
              key={item.id}
              item={item}
              isStack={isStack}
              spanFull={
                !isStack &&
                section.items.length % 2 === 1 &&
                idx === section.items.length - 1
              }
              onSelect={handleSelectItem}
            />
          ))}
        </div>
      </div>
    );
  };

  const drawerContent = (
    <>
      {/* Header: either Row 1 inline Model/Serial + Close and Row 2 ID (left) + Badges (right) (Machines),
          or Avatar+Title/Subtitle + Badge+Close row (Operations & general pages). */}
      {hasEyebrowRow ? (
        <div
          className={`px-4 pb-2.5 border-b border-[var(--color-hairline)] shrink-0 space-y-2 ${
            isDialogMode ? "pt-3.5 sm:pt-4" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-1.5 min-w-0 flex-1 overflow-hidden">
              <h4 className="text-[15px] font-bold text-[var(--color-ink)] leading-snug truncate shrink-0 max-w-[55%]">
                {config.title}
              </h4>
              {hasSubtitle && (
                <span className="text-xs font-mono text-[var(--color-mute)] leading-snug truncate min-w-0 flex-1">
                  <span className="mr-1.5 font-sans text-[var(--color-mute)]">·</span>
                  {config.subtitleParts!.join(" · ")}
                </span>
              )}
            </div>

            <button
              ref={closeBtnRef}
              type="button"
              onClick={() => {
                haptics.tap();
                closeDrawer(true);
              }}
              aria-label="Close actions"
              className="h-11 w-11 min-h-[44px] min-w-[44px] -mr-2.5 -my-2 flex items-center justify-center rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]/60 shrink-0 group/close"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-hairline-soft)] text-[var(--color-body)] transition-colors group-hover/close:text-[var(--color-ink)] group-active/close:scale-95">
                <X size={15} />
              </span>
            </button>
          </div>

          {(config.eyebrow || headerBadges.length > 0) && (
            <div className="flex items-center justify-between flex-wrap gap-x-2 gap-y-1.5">
              {config.eyebrow ? (
                <span className="inline-flex items-center py-0.5 px-2.5 rounded-full bg-[var(--color-hairline-soft-surface)] border border-[var(--color-hairline)] text-xs font-mono font-semibold uppercase text-[var(--color-ink)] whitespace-nowrap shrink-0">
                  {config.eyebrow}
                </span>
              ) : null}
              {headerBadges.length > 0 && (
                <div className="flex items-center flex-wrap justify-end gap-1.5 ml-auto">
                  {headerBadges.map((b) => (
                    <Badge
                      key={b.label}
                      variant={mapBadgeVariant(b.tone)}
                      dot={b.dot}
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 border-0"
                    >
                      {b.label}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div
          className={`px-4 pb-2.5 border-b border-[var(--color-hairline)] flex justify-between gap-2 shrink-0 ${
            isDialogMode ? "pt-3.5 sm:pt-4" : ""
          } ${hasSubtitle ? "items-start" : "items-center"}`}
        >
          <div
            className={`flex gap-2.5 min-w-0 flex-1 ${
              hasSubtitle ? "items-start" : "items-center"
            }`}
          >
            {config.avatar && (
              <span
                aria-hidden="true"
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold tracking-tight select-none ${
                  AVATAR_TONE_CLASSES[config.avatar.tone]
                }`}
              >
                {config.avatar.kind === "initials"
                  ? config.avatar.initials || "?"
                  : renderDrawerIcon(config.avatar.icon, 18)}
              </span>
            )}

            <div className={`min-w-0 flex-1 ${hasSubtitle ? "pt-0.5" : ""}`}>
              <h4 className="text-[15px] font-bold text-[var(--color-ink)] leading-snug line-clamp-2 break-words">
                {config.title}
              </h4>
              {hasSubtitle && (
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-[var(--color-mute)] leading-snug mt-0.5 font-mono">
                  {config.subtitleParts!.map((part, idx) => (
                    <span key={`${part}-${idx}`} className="whitespace-nowrap">
                      {part}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className={`flex items-center gap-1 shrink-0 ${hasSubtitle ? "pt-0.5" : ""}`}>
            {headerBadges.map((b) => (
              <Badge
                key={b.label}
                variant={mapBadgeVariant(b.tone)}
                dot={b.dot}
                className="text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 border-0"
              >
                {b.label}
              </Badge>
            ))}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={() => {
                haptics.tap();
                closeDrawer(true);
              }}
              aria-label="Close actions"
              className="h-11 w-11 min-h-[44px] min-w-[44px] -mr-2.5 -my-1.5 flex items-center justify-center rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]/60 shrink-0 group/close"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-hairline-soft)] text-[var(--color-body)] transition-colors group-hover/close:text-[var(--color-ink)] group-active/close:scale-95">
                <X size={15} />
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Body */}
      <div
        className={
          isDialogMode
            ? "flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-3 pb-4 space-y-3"
            : isMobileViewport
              ? "flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-1.5 space-y-3"
              : "overflow-y-auto overscroll-contain px-3.5 pt-3 pb-3 space-y-3"
        }
      >
        {/* Contextual Status Banner */}
        {config.banner && (
          <div
            role="status"
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium leading-snug ${
              BANNER_CLASSES[config.banner.tone]
            }`}
          >
            {renderDrawerIcon(config.banner.icon ?? "alert-circle", 14)}
            <span>{config.banner.text}</span>
          </div>
        )}

        {/* Recessed Metadata Card */}
        {config.metadata && (config.metadata.topRow || config.metadata.bottomRow) && (
          <div className="rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3.5 py-2.5">
            {config.metadata.topRow && (
              <div
                className={`grid grid-cols-2 items-start gap-3 ${
                  config.metadata.bottomRow
                    ? "pb-2.5 border-b border-[var(--color-hairline)]"
                    : ""
                }`}
              >
                {config.metadata.topRow.map((field) => (
                  <div key={field.label} className="min-w-0">
                    <p className="text-[11px] font-mono font-medium uppercase tracking-wider text-[var(--color-mute)]">
                      {field.label}
                    </p>
                    {field.values && field.values.length > 0 ? (
                      <div className="mt-0.5 flex flex-col gap-0.5">
                        {field.values.map((entry, idx) => (
                          <p
                            key={`${field.label}-${idx}-${entry}`}
                            className={`text-sm font-semibold leading-snug break-words ${
                              field.mono ? "font-mono tabular-nums" : ""
                            } ${META_TEXT_CLASSES[field.tone ?? "neutral"]}`}
                          >
                            {entry}
                          </p>
                        ))}
                      </div>
                    ) : (
                      <p
                        className={`text-sm font-semibold leading-snug break-words mt-0.5 ${
                          field.mono ? "font-mono tabular-nums" : ""
                        } ${META_TEXT_CLASSES[field.tone ?? "neutral"]}`}
                      >
                        {field.value}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {config.metadata.bottomRow && (
              <div className={`${config.metadata.topRow ? "pt-2.5" : ""} min-w-0`}>
                <p className="text-[11px] font-mono font-medium uppercase tracking-wider text-[var(--color-mute)]">
                  {config.metadata.bottomRow.label}
                </p>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span
                    className={`text-sm font-semibold leading-snug break-words ${
                      config.metadata.bottomRow.mono ? "font-mono tabular-nums" : ""
                    } ${META_TEXT_CLASSES[config.metadata.bottomRow.tone ?? "neutral"]}`}
                  >
                    {config.metadata.bottomRow.value}
                  </span>
                  {config.metadata.bottomRow.secondaryValue ? (
                    <span className="font-mono text-xs font-normal text-[var(--color-mute)] whitespace-nowrap">
                      {config.metadata.bottomRow.secondaryValue}
                    </span>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Action Sections */}
        {config.sections.map(renderSection)}

        {/* Bottom Action Rows (Primary CTA if any, Secondary row e.g. Delete Machine, Cancel at bottom) */}
        <div className="space-y-2 pt-0.5">
          {config.primaryAction && (
            <button
              type="button"
              data-action-drawer-primary-cta="true"
              disabled={config.primaryAction.disabled}
              title={
                config.primaryAction.disabled
                  ? config.primaryAction.disabledReason
                  : undefined
              }
              onClick={(e) => {
                e.stopPropagation();
                fireDrawerHaptic(config.primaryAction!.haptic ?? "select");
                handleSelectItem(config.primaryAction!, e);
              }}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-blue-200/90 bg-blue-50 hover:bg-blue-100/90 active:bg-blue-100 active:scale-[0.99] text-blue-700 dark:border-blue-400/25 dark:bg-blue-500/15 dark:hover:bg-blue-500/22 dark:active:bg-blue-500/28 dark:text-blue-300 text-sm font-semibold px-4 transition-colors cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/45 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-canvas-elevated)]"
            >
              {renderDrawerIcon(config.primaryAction.icon, 17)}
              <span>{config.primaryAction.label}</span>
            </button>
          )}

          {config.secondaryAction && (
            <ActionDrawerTile
              item={config.secondaryAction}
              isStack
              spanFull={false}
              onSelect={handleSelectItem}
            />
          )}

          <button
            type="button"
            onClick={() => {
              haptics.tap();
              closeDrawer(true);
            }}
            className="w-full min-h-[46px] flex items-center justify-center rounded-xl border border-rose-200/90 bg-rose-50 hover:bg-rose-100/90 active:bg-rose-100 active:scale-[0.99] text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/15 dark:hover:bg-rose-500/22 dark:active:bg-rose-500/28 dark:text-rose-300 text-sm font-semibold px-4 transition-colors cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/45 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-canvas-elevated)]"
          >
            {config.cancelLabel ?? "Cancel"}
          </button>
        </div>
      </div>
    </>
  );

  return createPortal(
    <AnimatePresence>
      {open &&
        (isDialogMode ? (
          <div
            key="morph-action-dialog"
            data-portal-container="true"
            className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-5"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Flat lightweight scrim: opacity only, zero backdrop-blur */}
            <motion.div
              data-action-drawer-scrim="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.16, ease: "linear" }}
              className="fixed inset-0 bg-black/45 will-change-[opacity]"
              onClick={() => closeDrawer(true)}
              aria-hidden="true"
            />

            {/* Container Transform Centered Action Dialog (GPU transform + clip-path) */}
            <MorphOverlaySurface
              ref={menuRef}
              role="dialog"
              aria-modal="true"
              aria-label={config.ariaLabel}
              origin={origin}
              suppressExitMorphRef={handoffExitRef}
              fallbackInitial={
                shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 8 }
              }
              fallbackAnimate={{ opacity: 1, scale: 1, y: 0 }}
              fallbackExit={
                shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 8 }
              }
              fallbackTransition={{
                duration: shouldReduceMotion ? 0.1 : 0.2,
                ease: [0.16, 1, 0.3, 1],
              }}
              data-portal-container="true"
              data-action-dialog="true"
              onClick={(e) => e.stopPropagation()}
              style={{ borderRadius: "var(--radius-lg, 16px)" }}
              className="relative z-10 w-full max-w-[calc(100vw-1.5rem)] sm:max-w-[440px] max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,640px)] rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] shadow-2xl flex flex-col overflow-hidden focus:outline-none"
            >
              {drawerContent}
            </MorphOverlaySurface>
          </div>
        ) : isMobileViewport ? (
          <div
            key="mobile-action-drawer"
            className="fixed inset-0 z-[60] flex items-end justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Flat lightweight scrim: opacity only, zero backdrop-blur */}
            <motion.div
              data-action-drawer-scrim="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.16, ease: "linear" }}
              className="fixed inset-0 bg-black/45 will-change-[opacity]"
              onClick={() => closeDrawer(true)}
              aria-hidden="true"
            />

            {/* Single GPU-composited bottom sheet layer */}
            <motion.div
              ref={menuRef}
              role="dialog"
              aria-modal="true"
              aria-label={config.ariaLabel}
              initial={shouldReduceMotion ? { opacity: 0 } : { y: "100%" }}
              animate={shouldReduceMotion ? { opacity: 1 } : { y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { y: "100%" }}
              transition={
                shouldReduceMotion
                  ? { duration: 0.1 }
                  : { duration: 0.22, ease: SHEET_EASE }
              }
              style={{ contain: "layout style paint" }}
              onClick={(e) => e.stopPropagation()}
              className="relative z-10 w-full max-w-lg transform-gpu will-change-transform rounded-t-[24px] border-t border-x border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] shadow-lg flex flex-col max-h-[92dvh] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              <div className="pt-2 pb-1.5 flex justify-center shrink-0" aria-hidden="true">
                <span className="h-1 w-9 rounded-full bg-[var(--color-hairline)] dark:bg-neutral-700" />
              </div>
              {drawerContent}
            </motion.div>
          </div>
        ) : (
          <div key="tablet-action-popover" className="fixed inset-0 z-50 pointer-events-none">
            <div
              className="fixed inset-0 pointer-events-auto"
              onClick={(e) => {
                e.stopPropagation();
                closeDrawer(false);
              }}
            />
            <motion.div
              ref={menuRef}
              role="dialog"
              aria-modal="false"
              aria-label={config.ariaLabel}
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.15, ease: SHEET_EASE }}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: "fixed",
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                width: "348px",
                maxHeight: `${coords.maxHeight}px`,
                contain: "layout style paint",
              }}
              className="pointer-events-auto z-50 overflow-y-auto overscroll-contain transform-gpu will-change-transform bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-2xl shadow-lg pt-3 text-left text-[var(--color-ink)]"
            >
              {drawerContent}
            </motion.div>
          </div>
        ))}
    </AnimatePresence>,
    document.body
  );
});
