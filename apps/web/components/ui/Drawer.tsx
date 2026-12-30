"use client";

import { haptics } from "@/lib/haptics";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { AnimatedX } from "./animated-icons";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { MorphOverlaySurface, type MorphOriginSource } from "./MorphSurface";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  /**
   * - `right`: slide-over panel from right edge (default, preserves existing drawers).
   * - `bottom`: bottom sheet anchored to bottom edge.
   * - `responsive`: bottom sheet drawer on mobile (<= 639px), centered modal on tablet/desktop (>= 640px).
   */
  position?: "right" | "bottom" | "responsive";
  zClassName?: string;
  ariaLabel?: string;
  className?: string;
  hideHeader?: boolean;
  showCloseButton?: boolean;
  preventClose?: boolean;
  /** Temporarily hide the drawer panel & scrim without unmounting or losing state (e.g. while a nested confirmation modal is open). */
  suspended?: boolean;
  /** Optional trigger element / snapshot for GPU Container Transform (Origin Morph). */
  origin?: MorphOriginSource | null;
  /** Skip reverse exit morph when handing off directly to another overlay. */
  suppressExitMorph?: boolean;
  headerClassName?: string;
  bodyClassName?: string;
  footerClassName?: string;
}

const SHEET_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const PORTALED_DROPDOWN_SELECTOR =
  '[data-portal-dropdown], [data-portal-select], [data-portal-menu]';
const emptySubscribe = () => () => {};

const sizeClasses: Record<NonNullable<DrawerProps["size"]>, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-2xl",
};

const modalSizeClasses: Record<NonNullable<DrawerProps["size"]>, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-[560px]",
  xl: "sm:max-w-2xl",
};

export function Drawer({
  open,
  onClose,
  title,
  description,
  headerActions,
  children,
  footer,
  size = "md",
  position = "right",
  zClassName = "z-50",
  ariaLabel,
  className = "",
  hideHeader = false,
  showCloseButton = true,
  preventClose = false,
  suspended = false,
  origin,
  suppressExitMorph = false,
  headerClassName,
  bodyClassName,
  footerClassName,
}: DrawerProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const [hasOpened, setHasOpened] = useState(open);
  const shouldReduceMotion = useReducedMotion();
  const isMobileViewport = useMediaQuery("(max-width: 639px)");
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const prevSuspendedRef = useRef(suspended);
  const [resumedFromSuspend, setResumedFromSuspend] = useState(false);

  if (open && !hasOpened) {
    setHasOpened(true);
  }

  useEffect(() => {
    if (!open) {
      setResumedFromSuspend(false);
    } else if (prevSuspendedRef.current && !suspended) {
      setResumedFromSuspend(true);
    }
    prevSuspendedRef.current = suspended;
  }, [open, suspended]);

  const effectiveOrigin = resumedFromSuspend ? null : (origin ?? null);
  const resolvedPosition: "right" | "bottom" | "modal" =
    position === "responsive"
      ? effectiveOrigin || !isMobileViewport
        ? "modal"
        : "bottom"
      : position;
  const isBottom = resolvedPosition === "bottom";
  const isModal = resolvedPosition === "modal";
  const useMorphOverlay = Boolean(effectiveOrigin) && isModal;

  const handleClose = useCallback(() => {
    if (preventClose) return;
    onClose();
  }, [onClose, preventClose]);

  // Preserve trigger focus and body scroll lock across temporary `suspended` states
  useEffect(() => {
    if (!open) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prevOverflow;
      const prevEl = previousFocusRef.current;
      if (prevEl && typeof prevEl.focus === "function" && prevEl.isConnected) {
        requestAnimationFrame(() => prevEl.focus({ preventScroll: true }));
      }
    };
  }, [open]);

  // Move focus into panel and attach Escape (respecting portaled dropdowns) & Tab trap while visible
  useEffect(() => {
    if (!open || suspended) return;

    const focusTimer = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const initialTarget =
        panel.querySelector<HTMLElement>("[data-autofocus]") ||
        panel.querySelector<HTMLElement>(
          'button[aria-label="Close drawer"]:not([disabled]), button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
        );
      initialTarget?.focus({ preventScroll: true });
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Close portaled dropdowns inside this drawer first without dismissing the drawer itself
        if (document.querySelector(PORTALED_DROPDOWN_SELECTOR)) {
          return;
        }
        if (!preventClose) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
        return;
      }

      if (e.key === "Tab" && panelRef.current) {
        // Let portaled dropdowns handle Tab navigation freely
        if (document.querySelector(PORTALED_DROPDOWN_SELECTOR)) return;

        const focusable = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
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

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, suspended, onClose, preventClose]);

  if (!mounted || !hasOpened || suspended) return null;

  const computedAriaLabel =
    ariaLabel || (typeof title === "string" ? title : undefined) || "Panel";

  const panelInnerContent = (
    <>
      {/* Mobile Bottom Sheet Grab Handle */}
      {isBottom && (
        <div className="pt-2 pb-1 flex justify-center shrink-0" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-[var(--color-hairline)] dark:bg-neutral-700" />
        </div>
      )}

      {/* Pinned Single-Row Header */}
      {!hideHeader && (
        <div
          className={cn(
            "flex items-center justify-between gap-3 px-4 py-3 sm:px-5 sm:py-3.5 border-b border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shrink-0",
            headerClassName
          )}
        >
          <div className="flex flex-col space-y-0.5 min-w-0 flex-1">
            {title && (
              <h3 className="text-[15px] sm:text-base font-bold text-[var(--color-ink)] leading-snug truncate">
                {title}
              </h3>
            )}
            {description && (
              <p className="text-xs text-[var(--color-mute)] leading-snug line-clamp-2">
                {description}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {headerActions}
            {showCloseButton && (
              <button
                type="button"
                disabled={preventClose}
                onClick={() => {
                  haptics.tap();
                  handleClose();
                }}
                className="h-11 w-11 min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]/60 group/close shrink-0"
                aria-label="Close drawer"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-hairline-soft)] text-[var(--color-body)] transition-colors group-hover/close:text-[var(--color-ink)] group-hover/close:bg-[var(--color-hairline-soft-surface)] group-active/close:scale-95">
                  <AnimatedX size={15} />
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Single Scrollable Body */}
      <div
        className={
          bodyClassName ||
          "flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5"
        }
      >
        {children}
      </div>

      {/* Sticky Footer */}
      {footer && (
        <div
          className={cn(
            "px-4 py-3 sm:px-5 sm:py-3.5 border-t border-[var(--color-hairline)] bg-[var(--color-canvas)] shrink-0 flex items-center justify-end gap-2",
            footerClassName
          )}
        >
          {footer}
        </div>
      )}
    </>
  );

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          key={`drawer-${resolvedPosition}`}
          data-portal-container="true"
          className={cn(
            "fixed inset-0 flex",
            isBottom
              ? "items-end justify-center"
              : isModal
                ? "items-center justify-center p-3 sm:p-6"
                : "items-stretch justify-end",
            zClassName
          )}
          role="dialog"
          aria-modal="true"
          aria-label={computedAriaLabel}
        >
          {/* Crisp flat non-blur scrim: zero ghostly blurred background card overlap */}
          <motion.div
            data-drawer-scrim="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: shouldReduceMotion ? 0 : useMorphOverlay ? 0.14 : 0.16,
              ease: "linear",
            }}
            onClick={handleClose}
            className="fixed inset-0 bg-black/45 will-change-[opacity]"
            aria-hidden="true"
          />

          {/* Single GPU-composited Drawer Panel */}
          {useMorphOverlay ? (
            <MorphOverlaySurface
              ref={panelRef}
              origin={effectiveOrigin}
              targetBorderRadius={16}
              suppressExitMorph={suppressExitMorph}
              data-drawer-panel="true"
              data-drawer-position={resolvedPosition}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "relative z-10 w-full flex flex-col overflow-hidden bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] rounded-2xl border border-[var(--color-hairline)] shadow-2xl max-h-[min(90dvh,780px)]",
                modalSizeClasses[size],
                className
              )}
            >
              {panelInnerContent}
            </MorphOverlaySurface>
          ) : (
            <motion.div
              ref={panelRef}
              data-drawer-panel="true"
              data-drawer-position={resolvedPosition}
              initial={
                shouldReduceMotion
                  ? { opacity: 0 }
                  : isBottom
                    ? { y: "100%" }
                    : isModal
                      ? { opacity: 0, scale: 0.96, y: 10 }
                      : { x: "100%" }
              }
              animate={
                shouldReduceMotion
                  ? { opacity: 1 }
                  : { x: 0, y: 0, scale: 1, opacity: 1 }
              }
              exit={
                shouldReduceMotion
                  ? { opacity: 0 }
                  : isBottom
                    ? { y: "100%" }
                    : isModal
                      ? { opacity: 0, scale: 0.97, y: 8 }
                      : { x: "100%" }
              }
              transition={
                shouldReduceMotion
                  ? { duration: 0.12 }
                  : { duration: isModal ? 0.2 : 0.22, ease: SHEET_EASE }
              }
              style={{ contain: "layout style paint" }}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "relative z-10 w-full flex flex-col overflow-hidden transform-gpu will-change-transform bg-[var(--color-canvas-elevated)] text-[var(--color-ink)]",
                isBottom
                  ? "max-w-xl rounded-t-[24px] border-t border-x border-[var(--color-hairline)] shadow-xl max-h-[92dvh] pb-[env(safe-area-inset-bottom)]"
                  : isModal
                    ? cn(
                        "rounded-2xl border border-[var(--color-hairline)] shadow-2xl max-h-[min(90dvh,780px)]",
                        modalSizeClasses[size]
                      )
                    : cn(
                        "ml-auto h-full max-h-[100dvh] border-l border-[var(--color-hairline)] shadow-xl",
                        sizeClasses[size]
                      ),
                className
              )}
            >
              {panelInnerContent}
            </motion.div>
          )}
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
