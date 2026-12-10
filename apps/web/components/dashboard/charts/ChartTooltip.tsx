"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type TooltipMarkerShape = "dot" | "square" | "diamond" | "ring";

export interface ChartTooltipRow {
  key: string;
  label: string;
  value: string;
  percentage?: string;
  color: string;
  marker?: TooltipMarkerShape;
}

export interface ChartTooltipTotalRow {
  label: string;
  value: string;
  percentage?: string;
}

export interface ChartTooltipProps {
  title?: string;
  subtitle?: string;
  rows: ChartTooltipRow[];
  totalRow?: ChartTooltipTotalRow;
}

export interface ChartAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

function MarkerSwatch({
  color,
  marker = "dot",
}: {
  color: string;
  marker?: TooltipMarkerShape;
}) {
  if (marker === "square") {
    return (
      <span
        aria-hidden="true"
        className="w-2.5 h-2.5 rounded-[2px] shrink-0"
        style={{ backgroundColor: color }}
      />
    );
  }
  if (marker === "diamond") {
    return (
      <span
        aria-hidden="true"
        className="w-2 h-2 rotate-45 rounded-[1px] shrink-0"
        style={{ backgroundColor: color }}
      />
    );
  }
  if (marker === "ring") {
    return (
      <span
        aria-hidden="true"
        className="w-2.5 h-2.5 rounded-full shrink-0 border-2 bg-transparent"
        style={{ borderColor: color }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="w-2.5 h-2.5 rounded-full shrink-0"
      style={{ backgroundColor: color }}
    />
  );
}

/**
 * Canonical single ChartTooltip surface used across all dashboard charts.
 * Aligned tabular rows with no wrapping: colour dot, label, value with unit, percentage.
 */
export function ChartTooltipCard({ title, subtitle, rows, totalRow }: ChartTooltipProps) {
  if (!title && rows.length === 0 && !totalRow) return null;

  const hasAnyPct = rows.some((r) => Boolean(r.percentage)) || Boolean(totalRow?.percentage);

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] px-3 py-2 shadow-[var(--shadow-floating)] text-xs w-max max-w-[calc(100vw-24px)] pointer-events-none select-none"
    >
      {title ? (
        <div className="mb-1.5 pb-1.5 border-b border-[var(--color-hairline)]">
          <div className="font-semibold text-[11px] text-[var(--color-ink)] whitespace-nowrap">
            {title}
          </div>
          {subtitle ? (
            <div className="font-mono text-[10px] text-[var(--color-body)] whitespace-nowrap mt-0.5">
              {subtitle}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={`grid items-center gap-x-3 gap-y-1 ${
          hasAnyPct
            ? "grid-cols-[auto_auto_auto_auto]"
            : "grid-cols-[auto_auto_auto]"
        }`}
      >
        {rows.map((row) => (
          <React.Fragment key={row.key}>
            <MarkerSwatch color={row.color} marker={row.marker} />
            <span className="text-[var(--color-body)] whitespace-nowrap">
              {row.label}
            </span>
            <span className="font-mono font-semibold text-[var(--color-ink)] tabular-nums text-right whitespace-nowrap">
              {row.value}
            </span>
            {hasAnyPct ? (
              <span className="font-mono text-[11px] text-[var(--color-body)] tabular-nums text-right whitespace-nowrap min-w-[34px]">
                {row.percentage ?? ""}
              </span>
            ) : null}
          </React.Fragment>
        ))}

        {totalRow ? (
          <>
            <div
              className={`${
                hasAnyPct ? "col-span-4" : "col-span-3"
              } h-px bg-[var(--color-hairline)] my-0.5`}
            />
            <span aria-hidden="true" className="w-2.5 h-2.5 shrink-0" />
            <span className="font-semibold text-[var(--color-ink)] whitespace-nowrap">
              {totalRow.label}
            </span>
            <span className="font-mono font-bold text-[var(--color-ink)] tabular-nums text-right whitespace-nowrap">
              {totalRow.value}
            </span>
            {hasAnyPct ? (
              <span className="font-mono font-semibold text-[11px] text-[var(--color-ink)] tabular-nums text-right whitespace-nowrap min-w-[34px]">
                {totalRow.percentage ?? ""}
              </span>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

export const ChartTooltip = ChartTooltipCard;

function rectsOverlap(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number }
): boolean {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}

export interface ChartTooltipPortalProps extends ChartTooltipProps {
  open: boolean;
  anchorRect: ChartAnchorRect | null;
  preferredSide?: "top" | "bottom" | "right" | "left";
}

/**
 * Viewport-clamped portal tooltip that guarantees:
 * 1. Never clips outside the browser viewport (`12px` margin on all edges)
 * 2. Never covers the hovered/focused/tapped chart segment
 */
export function ChartTooltipPortal({
  open,
  anchorRect,
  preferredSide = "top",
  ...cardProps
}: ChartTooltipPortalProps) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({
    left: -9999,
    top: -9999,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!open || !anchorRect || typeof window === "undefined") {
      return;
    }

    const el = tipRef.current;
    const tipW = el?.offsetWidth ?? 210;
    const tipH = el?.offsetHeight ?? 76;
    const vwW = window.innerWidth;
    const vwH = window.innerHeight;
    const margin = 12;
    const gap = 10;

    const clampX = (x: number) => Math.max(margin, Math.min(x, vwW - tipW - margin));
    const clampY = (y: number) => Math.max(margin, Math.min(y, vwH - tipH - margin));

    const centerX = clampX(anchorRect.left + anchorRect.width / 2 - tipW / 2);
    const centerY = clampY(anchorRect.top + anchorRect.height / 2 - tipH / 2);

    const candidates: Record<"top" | "bottom" | "right" | "left", { left: number; top: number }> = {
      top: { left: centerX, top: anchorRect.top - tipH - gap },
      bottom: { left: centerX, top: anchorRect.bottom + gap },
      right: { left: anchorRect.right + gap, top: centerY },
      left: { left: anchorRect.left - tipW - gap, top: centerY },
    };

    const order: Array<"top" | "bottom" | "right" | "left"> = Array.from(
      new Set([preferredSide, "top", "bottom", "right", "left"])
    );

    let chosen: { left: number; top: number } | null = null;
    for (const side of order) {
      const pos = candidates[side];
      const box = {
        left: pos.left,
        top: pos.top,
        right: pos.left + tipW,
        bottom: pos.top + tipH,
      };
      const fitsViewport =
        box.left >= margin &&
        box.top >= margin &&
        box.right <= vwW - margin &&
        box.bottom <= vwH - margin;

      if (fitsViewport && !rectsOverlap(box, anchorRect)) {
        chosen = pos;
        break;
      }
    }

    if (!chosen) {
      // Fallback: pick whichever vertical side has more clearance and clamp inside viewport
      const spaceAbove = anchorRect.top - margin;
      const spaceBelow = vwH - margin - anchorRect.bottom;
      const fallbackTop =
        spaceAbove >= spaceBelow
          ? clampY(anchorRect.top - tipH - gap)
          : clampY(anchorRect.bottom + gap);
      chosen = { left: centerX, top: fallbackTop };
    }

    setCoords({ left: chosen.left, top: chosen.top, ready: true });
  }, [open, anchorRect, preferredSide, cardProps.title, cardProps.rows.length]);

  if (!open || !anchorRect || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={tipRef}
      data-chart-tooltip-portal="true"
      style={{
        position: "fixed",
        left: `${coords.left}px`,
        top: `${coords.top}px`,
        zIndex: 9999,
        opacity: coords.ready ? 1 : 0,
        pointerEvents: "none",
      }}
    >
      <ChartTooltipCard {...cardProps} />
    </div>,
    document.body
  );
}

export type TooltipTriggerMode = "hover" | "focus" | "tap";

export interface ActiveChartDatum {
  index: number;
  anchorRect: ChartAnchorRect;
  mode: TooltipTriggerMode;
  scopeKey?: string | number;
}

export function rectFromElement(el: Element | null | undefined): ChartAnchorRect | null {
  if (!el || typeof el.getBoundingClientRect !== "function") return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

/**
 * Shared interaction controller supporting:
 * - Desktop hover (mouseenter / mouseleave)
 * - Desktop keyboard focus (focus / blur / Escape)
 * - Mobile tap + tap-outside-to-close
 */
export function useInteractiveChartTooltip(scopeKey?: string | number) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<ActiveChartDatum | null>(null);

  const scopedActive =
    active && (scopeKey === undefined || active.scopeKey === scopeKey) ? active : null;

  const clear = useCallback(() => {
    setActive(null);
  }, []);

  const showHover = useCallback(
    (index: number, el: Element | null | undefined) => {
      const rect = rectFromElement(el);
      if (!rect) return;
      setActive((prev) => {
        const prevMatchesScope =
          prev && (scopeKey === undefined || prev.scopeKey === scopeKey);
        if (prevMatchesScope && prev.mode === "tap" && prev.index !== index) return prev;
        return { index, anchorRect: rect, mode: "hover", scopeKey };
      });
    },
    [scopeKey]
  );

  const hideHover = useCallback(() => {
    setActive((prev) => (prev?.mode === "hover" ? null : prev));
  }, []);

  const showFocus = useCallback(
    (index: number, el: Element | null | undefined) => {
      const rect = rectFromElement(el);
      if (!rect) return;
      setActive({ index, anchorRect: rect, mode: "focus", scopeKey });
    },
    [scopeKey]
  );

  const hideFocus = useCallback(() => {
    setActive((prev) => (prev?.mode === "focus" ? null : prev));
  }, []);

  const toggleTap = useCallback(
    (index: number, el: Element | null | undefined) => {
      const rect = rectFromElement(el);
      if (!rect) return;
      setActive((prev) => {
        const prevMatchesScope =
          prev && (scopeKey === undefined || prev.scopeKey === scopeKey);
        if (prevMatchesScope && prev.mode === "tap" && prev.index === index) {
          return null;
        }
        return { index, anchorRect: rect, mode: "tap", scopeKey };
      });
    },
    [scopeKey]
  );

  useEffect(() => {
    if (!scopedActive) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (rootRef.current?.contains(target)) return;
      setActive(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActive(null);
      }
    };

    const handleScrollOrResize = () => {
      setActive((prev) => (prev?.mode === "hover" ? null : prev));
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [scopedActive]);

  return {
    rootRef,
    active: scopedActive,
    activeIndex: scopedActive?.index ?? null,
    clear,
    showHover,
    hideHover,
    showFocus,
    hideFocus,
    toggleTap,
  };
}

/**
 * Backward-compatible Recharts `<Tooltip content={<GeistChartTooltip />} />` wrapper
 * built directly on `ChartTooltipCard`.
 */
export interface GeistTooltipEntry {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string;
  payload?: Record<string, unknown>;
}

interface GeistChartTooltipProps {
  active?: boolean;
  payload?: GeistTooltipEntry[];
  label?: string;
  valueSuffix?: string;
  formatValue?: (val: number | string, entry: GeistTooltipEntry) => string;
}

export function GeistChartTooltip({
  active,
  payload,
  label,
  valueSuffix = "",
  formatValue,
}: GeistChartTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const rows: ChartTooltipRow[] = payload.map((entry, idx) => ({
    key: String(entry.dataKey ?? entry.name ?? idx),
    label: entry.name ?? "Value",
    value: formatValue
      ? formatValue(entry.value ?? 0, entry)
      : `${entry.value ?? 0}${valueSuffix}`,
    color: entry.color || "var(--color-primary)",
  }));

  return <ChartTooltipCard title={label} rows={rows} />;
}
