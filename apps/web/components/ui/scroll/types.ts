import * as React from "react";

export type ScrollOrientation = "vertical" | "horizontal" | "both";
export type ScrollVisibility = "auto" | "always" | "hidden";

export interface ScrollAreaProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Which axes may scroll.
   * - "vertical": clips X, native scroll on Y.
   * - "horizontal": clips Y, native scroll on X.
   * - "both": native scroll on both axes.
   * @default "vertical"
   */
  orientation?: ScrollOrientation;

  /**
   * Scrollbar indicator visibility policy:
   * - "auto": hidden at idle, reveals on scroll/hover/focus-within, fades out ~600ms after last interaction.
   * - "always": always visible (print/edge cases).
   * - "hidden": permanently hidden indicator (for touch-pan strips with custom affordances).
   * @default "auto"
   */
  visibility?: ScrollVisibility;

  /**
   * Accessible label for the scrollable region (WCAG 2.2 AA).
   */
  "aria-label": string;

  /**
   * Optional alternative accessible label identifier.
   */
  "aria-labelledby"?: string;

  /**
   * Prevents parent scroll chaining when nested in modals/dropdowns.
   * @default false
   */
  nested?: boolean;

  /**
   * Optional class name applied to the scrollable viewport element.
   */
  viewportClassName?: string;

  /**
   * Optional inline styles applied to the scrollable viewport element.
   */
  viewportStyle?: React.CSSProperties;

  /**
   * Optional ref to access the scrollable viewport DOM element directly.
   */
  viewportRef?: React.Ref<HTMLDivElement>;

  /**
   * Children content to render inside the scrollable region.
   */
  children?: React.ReactNode;
}
