"use client";

import { haptics } from "@/lib/haptics";

import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  AnimatedSearch,
  AnimatedSlidersHorizontal,
  AnimatedX,
  AnimatedRotateCcw,
} from "./animated-icons";
import { ChevronDown } from "lucide-react";

export interface FilterToolbarProps {
  /** Search query value */
  searchQuery: string;
  /** Function to update search query */
  onSearchChange: (value: string) => void;
  /** Optional callback fired on Escape/Clear click cleanly after resetting query */
  onClearSearch?: () => void;
  /** Search input placeholder text */
  placeholder?: string;
  /** Accessible label for screen readers (defaults to placeholder) */
  searchAriaLabel?: string;
  /** Number of active filters (excluding default state) */
  activeFilterCount?: number;
  /** Callback when "Reset / Clear filters" is clicked */
  onResetFilters?: () => void;
  /** Optional custom action elements on the search row */
  actions?: React.ReactNode;
  /** Placement of `actions` on mobile viewports (<640px): inline (default) or full-width row at the top above search & filter */
  actionsPosition?: "inline" | "top-mobile";
  /** Filter options/pills/dropdowns content rendered inside the expandable filter panel */
  children?: React.ReactNode;
  /** Optional default state for filter panel open/closed */
  defaultOpen?: boolean;
  /** Visual density variant (`compact` for nested/tab toolbars, `default` for full directories) */
  variant?: "default" | "compact";
  /** Optional subtle right-aligned inline hint/status inside search bar (e.g. match count or "Syncing...") */
  searchStatusHint?: string;
  /** Custom class name for outer card wrapper */
  className?: string;
  /** Custom class name for search input */
  inputClassName?: string;
  /** Optional submit handler for form submission */
  onSubmitSearch?: (e: React.FormEvent) => void;
  /** Whether search query or filter is actively loading/debouncing */
  isLoading?: boolean;
  /** Optional ref forwarded to the underlying search `<input>` */
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export function FilterToolbar({
  searchQuery,
  onSearchChange,
  onClearSearch,
  placeholder = "Search...",
  searchAriaLabel,
  activeFilterCount = 0,
  onResetFilters,
  actions,
  actionsPosition = "inline",
  children,
  defaultOpen = false,
  variant = "default",
  searchStatusHint,
  className = "",
  inputClassName = "",
  onSubmitSearch,
  isLoading = false,
  inputRef,
}: FilterToolbarProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [prevDefaultOpen, setPrevDefaultOpen] = useState(defaultOpen);
  if (defaultOpen !== undefined && defaultOpen !== prevDefaultOpen) {
    setPrevDefaultOpen(defaultOpen);
    setIsOpen(defaultOpen);
  }
  const [allowOverflow, setAllowOverflow] = useState(defaultOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement>(null);
  const resolvedInputRef = inputRef ?? localInputRef;
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterIconRef = useRef<any>(null);
  const resetIconRef = useRef<any>(null);

  useEffect(() => {
    if (transitionTimerRef.current) {
      clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }

    if (isOpen) {
      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      transitionTimerRef.current = setTimeout(() => {
        transitionTimerRef.current = null;
        setAllowOverflow(true);
      }, prefersReduced ? 0 : 400);
    }

    return () => {
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
    };
  }, [isOpen]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (onSubmitSearch) onSubmitSearch(e);
  };

  const handleClear = useCallback(() => {
    haptics.tap();
    onSearchChange("");
    onClearSearch?.();
    resolvedInputRef.current?.focus();
  }, [onSearchChange, onClearSearch, resolvedInputRef]);

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Escape" && searchQuery) {
        e.preventDefault();
        handleClear();
      }
    },
    [searchQuery, handleClear]
  );

  const toggleOpen = () => {
    haptics.tap();
    setIsOpen((prev) => {
      const next = !prev;
      if (!next) setAllowOverflow(false);
      return next;
    });
  };

  const isCompact = variant === "compact";

  return (
    <div
      className={`relative ${isOpen ? "z-20" : "z-10"} ${
        isCompact ? "p-2 sm:p-2.5" : "p-3 sm:p-3.5"
      } rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-xs transition-shadow duration-200 ${className}`}
    >
      {/* Top Toolbar Row: Search Input + Filter Toggle Button + Actions */}
      <form
        onSubmit={handleFormSubmit}
        className={`flex flex-wrap ${
          actionsPosition === "top-mobile" ? "lg:flex-nowrap" : "sm:flex-nowrap"
        } items-center gap-2 sm:gap-2.5`}
      >
        {/* Instant Search Input Bar */}
        <div className="relative flex-1 min-w-0 group">
          {isLoading ? (
            <div className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-ink)] pointer-events-none flex items-center justify-center">
              <svg
                className="animate-spin h-3.5 w-3.5 text-[var(--color-ink)]"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                />
              </svg>
            </div>
          ) : (
            <AnimatedSearch
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-mute)] group-focus-within:text-[var(--color-ink)] group-hover:text-[var(--color-ink)] transition-colors pointer-events-none"
            />
          )}
          <input
            ref={resolvedInputRef}
            type="text"
            aria-label={searchAriaLabel || placeholder}
            placeholder={placeholder}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={handleInputKeyDown}
            className={`w-full h-11 lg:h-9 pl-9 ${
              searchStatusHint ? "pr-10 sm:pr-24" : "pr-10"
            } text-[16px] sm:text-xs placeholder:text-[11px] sm:placeholder:text-xs rounded-lg border bg-[var(--color-canvas)] text-[var(--color-ink)] placeholder-[var(--color-mute)] focus:outline-none focus:border-[var(--color-ink)] focus:ring-1 focus:ring-[var(--color-ink)]/20 transition-all ${
              isLoading
                ? "border-[var(--color-ink)]/40 ring-1 ring-[var(--color-ink)]/10"
                : "border-[var(--color-hairline)]"
            } ${inputClassName}`}
          />
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
            {searchStatusHint && (
              <span
                aria-live="polite"
                className="text-[10px] font-mono font-medium text-[var(--color-mute)] select-none pointer-events-none hidden sm:inline"
              >
                {searchStatusHint}
              </span>
            )}
            {searchQuery && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear search query"
                className="p-1.5 sm:p-0.5 rounded-full hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-mute)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
                title="Clear search query (Esc)"
              >
                <AnimatedX size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Filter Toggle Button */}
        {children && (
          <button
            type="button"
            onClick={toggleOpen}
            onMouseEnter={() => filterIconRef.current?.startAnimation?.()}
            onMouseLeave={() => filterIconRef.current?.stopAnimation?.()}
            aria-expanded={isOpen}
            aria-controls="filter-panel-content"
            className={`flex items-center gap-1.5 px-3 h-11 lg:h-9 rounded-lg border text-xs font-semibold motion-press shrink-0 select-none cursor-pointer ${
              isOpen || activeFilterCount > 0
                ? "bg-[#0369a1] text-white border-[#0369a1] shadow-xs hover:bg-[#075985]"
                : "bg-[var(--color-canvas)] text-[var(--color-ink)] border-[var(--color-hairline)] hover:border-[#0284c7]/40 hover:text-[#0369a1] hover:bg-[var(--color-hairline-soft-surface)]"
            }`}
          >
            <AnimatedSlidersHorizontal ref={filterIconRef as any} size={14} className="shrink-0" />
            <span>Filter</span>
            {activeFilterCount > 0 && (
              <span
                className={`flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full text-[10px] font-bold transition-colors animate-in fade-in-0 zoom-in-95 duration-200 ${
                  isOpen || activeFilterCount > 0
                    ? "bg-white text-[#0369a1]"
                    : "bg-[#0369a1] text-white"
                }`}
              >
                {activeFilterCount}
              </span>
            )}
            <ChevronDown
              size={12}
              className={`transition-transform duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${isOpen ? "rotate-180 text-white" : ""}`}
            />
          </button>
        )}

        {/* Custom Actions (e.g. View Switcher / Custom Buttons) */}
        {actions &&
          (actionsPosition === "top-mobile" ? (
            <div className="order-first sm:order-none w-full lg:w-auto shrink-0">
              {actions}
            </div>
          ) : (
            actions
          ))}

        {/* Quick Reset Filters Button */}
        {activeFilterCount > 0 && onResetFilters && (
          <button
            type="button"
            onClick={() => {
              haptics.tap();
              onResetFilters();
            }}
            onMouseEnter={() => resetIconRef.current?.startAnimation?.()}
            onMouseLeave={() => resetIconRef.current?.stopAnimation?.()}
            className="flex items-center gap-1 px-2.5 h-11 lg:h-9 rounded-lg text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] motion-press shrink-0 cursor-pointer animate-in fade-in-0 zoom-in-95 duration-200"
            title="Reset all filters"
          >
            <AnimatedRotateCcw ref={resetIconRef as any} size={14} className="shrink-0" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        )}
      </form>

      {/* Lightweight GPU-accelerated Filter Panel Expand / Collapse */}
      {children && (
        <div
          ref={panelRef}
          id="filter-panel-content"
          aria-hidden={!isOpen}
          inert={!isOpen || undefined}
          onTransitionEnd={(e) => {
            if (e.target === panelRef.current && e.propertyName === "grid-template-rows" && isOpen) {
              setAllowOverflow(true);
            }
          }}
          className={`grid will-change-[grid-template-rows] motion-reduce:transition-none ${
            isOpen
              ? "grid-rows-[1fr] transition-[grid-template-rows] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)]"
              : "grid-rows-[0fr] pointer-events-none transition-[grid-template-rows] duration-[300ms] ease-[cubic-bezier(0.32,0.72,0,1)] delay-[40ms]"
          }`}
        >
          <div className={`min-h-0 ${allowOverflow && isOpen ? "overflow-visible" : "overflow-hidden"}`}>
            <div
              className={`pt-3 origin-top transition-[translate,scale,opacity] will-change-[translate,scale,opacity] motion-reduce:transition-none motion-reduce:translate-none motion-reduce:scale-100 ${
                isOpen
                  ? "opacity-100 translate-y-0 scale-100 duration-[320ms] ease-[cubic-bezier(0.32,0.72,0,1)] delay-[50ms]"
                  : "opacity-0 -translate-y-1.5 scale-[0.985] duration-[220ms] ease-[cubic-bezier(0.4,0,1,1)]"
              }`}
            >
              <div className="pt-3.5 border-t border-[var(--color-hairline)]">
                {children}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
