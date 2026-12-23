"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { ScrollAreaProps } from "./types";
import { useScrollArea } from "./useScrollArea";

export const ScrollArea = React.forwardRef<HTMLDivElement, ScrollAreaProps>(
  function ScrollArea(
    {
      orientation = "vertical",
      visibility = "auto",
      nested = false,
      className,
      viewportClassName,
      viewportStyle,
      viewportRef: externalViewportRef,
      tabIndex,
      children,
      ...rest
    },
    forwardedRef
  ) {
    const rootRef = React.useRef<HTMLDivElement | null>(null);
    const internalViewportRef = React.useRef<HTMLDivElement | null>(null);
    const verticalTrackRef = React.useRef<HTMLDivElement | null>(null);
    const horizontalTrackRef = React.useRef<HTMLDivElement | null>(null);
    const verticalThumbRef = React.useRef<HTMLDivElement | null>(null);
    const horizontalThumbRef = React.useRef<HTMLDivElement | null>(null);
    const warnedRef = React.useRef(false);

    // Merge forwarded ref with internal root ref
    React.useImperativeHandle(forwardedRef, () => rootRef.current as HTMLDivElement);

    // Synchronize external viewport ref
    const setViewportRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        internalViewportRef.current = node;
        if (typeof externalViewportRef === "function") {
          externalViewportRef(node);
        } else if (externalViewportRef && "current" in externalViewportRef) {
          (externalViewportRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
      },
      [externalViewportRef]
    );

    const ariaLabel = rest["aria-label"];
    const ariaLabelledBy = rest["aria-labelledby"];

    // Accessibility check (WCAG 2.2 AA)
    React.useEffect(() => {
      if (process.env.NODE_ENV !== "production" && !ariaLabel && !ariaLabelledBy && !warnedRef.current) {
        warnedRef.current = true;
        console.warn(
          "ScrollArea: `aria-label` or `aria-labelledby` is required so the `region` role has an accessible name."
        );
      }
    }, [ariaLabel, ariaLabelledBy]);

    const {
      autoFocusable,
      handleVerticalPointerDown,
      handleHorizontalPointerDown,
      handleVerticalTrackClick,
      handleHorizontalTrackClick,
    } = useScrollArea({
      orientation,
      visibility,
      rootRef,
      viewportRef: internalViewportRef,
      verticalTrackRef,
      horizontalTrackRef,
      verticalThumbRef,
      horizontalThumbRef,
    });

    return (
      <div
        ref={rootRef}
        className={cn("relative group/scroll-area flex-1 min-h-0 min-w-0", className)}
        data-scroll-orientation={orientation}
        data-scroll-visibility={visibility}
        {...rest}
      >
        <div
          ref={setViewportRef}
          role="region"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          tabIndex={tabIndex ?? (autoFocusable ? 0 : undefined)}
          style={viewportStyle}
          className={cn(
            "scroll-viewport h-full w-full",
            orientation === "vertical" && "overflow-y-auto overflow-x-hidden",
            orientation === "horizontal" && "overflow-x-auto overflow-y-hidden",
            orientation === "both" && "overflow-auto",
            nested && "overscroll-contain",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link,#0284c7)] focus-visible:ring-offset-1",
            viewportClassName
          )}
        >
          {children}
        </div>

        {/* Vertical Track & Overlay Thumb */}
        {visibility !== "hidden" && (orientation === "vertical" || orientation === "both") && (
          <div
            ref={verticalTrackRef}
            className="scroll-track-vertical"
            style={{ display: "none" }}
            onClick={handleVerticalTrackClick}
          >
            <div
              ref={verticalThumbRef}
              className="scroll-thumb scroll-thumb-vertical"
              onPointerDown={handleVerticalPointerDown}
            />
          </div>
        )}

        {/* Horizontal Track & Overlay Thumb */}
        {visibility !== "hidden" && (orientation === "horizontal" || orientation === "both") && (
          <div
            ref={horizontalTrackRef}
            className="scroll-track-horizontal"
            style={{ display: "none" }}
            onClick={handleHorizontalTrackClick}
          >
            <div
              ref={horizontalThumbRef}
              className="scroll-thumb scroll-thumb-horizontal"
              onPointerDown={handleHorizontalPointerDown}
            />
          </div>
        )}
      </div>
    );
  }
);
