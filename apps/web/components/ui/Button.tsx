"use client";

import React, { ReactNode, forwardRef, useState, useRef } from "react";
import Link from "next/link";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import {
  getWebHapticAttemptSeq,
  haptics,
  suppressWebHapticEvent,
  type HapticKind,
} from "@/lib/haptics";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "primary-sm"
  | "ghost-sm"
  | "danger"
  | "danger-sm"
  | "danger-outline"
  | "destructive"
  | "success"
  | "success-sm"
  | "outline"
  | "ghost"
  | "link";

export type ButtonSize = "sm" | "md" | "lg" | "icon";

interface BaseProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  trailingIcon?: ReactNode;
  iconPosition?: "left" | "right";
  loading?: boolean;
  fullWidth?: boolean;
  responsive?: boolean;
  mobileIconOnly?: boolean;
  /** Semantic haptic kind on click; false suppresses press-down haptic (submit buttons are silent by default). */
  haptic?: HapticKind | false;
  children?: ReactNode;
  className?: string;
}

export interface ButtonProps
  extends BaseProps,
    Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  href?: undefined;
}

export interface LinkProps
  extends BaseProps,
    Omit<
      React.AnchorHTMLAttributes<HTMLAnchorElement>,
      "href" | "children" | "className"
    > {
  href: string;
  disabled?: boolean;
  target?: string;
  rel?: string;
  title?: string;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
}

export type Props = ButtonProps | LinkProps;

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-sky-700 hover:bg-sky-800 text-white shadow-xs font-semibold motion-press cursor-pointer",
  "primary-sm":
    "bg-sky-700 hover:bg-sky-800 text-white shadow-xs text-xs font-semibold motion-press cursor-pointer",
  secondary:
    "border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] shadow-xs font-medium motion-press cursor-pointer",
  "ghost-sm":
    "border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] shadow-xs text-xs font-medium motion-press cursor-pointer",
  danger:
    "bg-rose-600 hover:bg-rose-700 text-white shadow-xs font-semibold motion-press cursor-pointer",
  "danger-sm":
    "bg-rose-600 hover:bg-rose-700 text-white shadow-xs text-xs font-semibold motion-press cursor-pointer",
  "danger-outline":
    "border border-rose-500/30 bg-rose-500/[0.07] hover:bg-rose-500/[0.13] hover:border-rose-500/45 text-rose-700 dark:text-rose-400 font-medium motion-press cursor-pointer focus-visible:ring-rose-500/40",
  destructive:
    "bg-rose-600 hover:bg-rose-700 text-white shadow-xs font-semibold motion-press cursor-pointer",
  success:
    "bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs font-semibold motion-press cursor-pointer",
  "success-sm":
    "bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs text-xs font-semibold motion-press cursor-pointer",
  outline:
    "border border-[var(--color-hairline)] bg-transparent hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] font-medium motion-press cursor-pointer",
  ghost:
    "bg-transparent hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] font-medium motion-press cursor-pointer",
  link:
    "bg-transparent hover:underline text-sky-600 dark:text-sky-400 p-0 h-auto font-medium shadow-none cursor-pointer",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8.5 sm:h-8.5 px-3 text-xs sm:text-xs font-semibold rounded-lg",
  md: "h-10 sm:h-9.5 px-4 sm:px-4 text-sm sm:text-sm font-semibold rounded-lg",
  lg: "h-12 sm:h-11.5 px-5 text-base sm:text-base font-semibold rounded-lg",
  icon: "h-9.5 sm:h-9 w-9.5 sm:w-9 p-0 rounded-lg justify-center",
};

export const Button = forwardRef<HTMLButtonElement, Props>(
  (props, ref) => {
    const {
      variant = "primary",
      size,
      icon,
      trailingIcon,
      iconPosition = "left",
      loading = false,
      fullWidth = false,
      responsive = false,
      mobileIconOnly = false,
      haptic,
      children,
      className = "",
      ...rest
    } = props;

    // React 19 Form Status integration for Server Action form submissions
    const formStatus = useFormStatus();
    const isSubmitType = ("type" in rest && rest.type === "submit") || Boolean((rest as any).formAction);
    const isFormPending = isSubmitType && Boolean(formStatus?.pending);

    // Internal state for async onClick handler tracking & duplicate submission locking
    const [internalLoading, setInternalLoading] = useState(false);
    const isExecutingRef = useRef(false);

    // Refs for animated icon triggers on button hover
    const iconRef = useRef<{ startAnimation?: () => void; stopAnimation?: () => void }>(null);
    const trailingIconRef = useRef<{ startAnimation?: () => void; stopAnimation?: () => void }>(null);

    const handleMouseEnter = (e: React.MouseEvent<any>) => {
      iconRef.current?.startAnimation?.();
      trailingIconRef.current?.startAnimation?.();
      if ("onMouseEnter" in rest && typeof (rest as any).onMouseEnter === "function") {
        (rest as any).onMouseEnter(e);
      }
    };

    const handleMouseLeave = (e: React.MouseEvent<any>) => {
      iconRef.current?.stopAnimation?.();
      trailingIconRef.current?.stopAnimation?.();
      if ("onMouseLeave" in rest && typeof (rest as any).onMouseLeave === "function") {
        (rest as any).onMouseLeave(e);
      }
    };

    const renderIconWithRef = (iconNode: ReactNode, targetRef: React.MutableRefObject<any>) => {
      if (!React.isValidElement(iconNode)) return iconNode;
      return React.cloneElement(iconNode as React.ReactElement<any>, {
        ref: (node: any) => {
          targetRef.current = node;
          const origRef = (iconNode as any).ref;
          if (typeof origRef === "function") origRef(node);
          else if (origRef && typeof origRef === "object") origRef.current = node;
        },
      });
    };

    const effectiveLoading = Boolean(loading || internalLoading || isFormPending);

    // Derive default size from variant if not explicitly provided
    const effectiveSize: ButtonSize =
      size ??
      (variant === "primary-sm" ||
      variant === "ghost-sm" ||
      variant === "danger-sm" ||
      variant === "success-sm"
        ? "sm"
        : "md");

    const isResponsive = responsive || mobileIconOnly;

    // Responsive padding overrides when responsive icon-only mode is active
    const responsiveClasses =
      isResponsive && icon
        ? effectiveSize === "sm"
          ? "w-8.5 sm:w-auto px-0 sm:px-3 justify-center"
          : "w-9.5 sm:w-auto px-0 sm:px-3.5 justify-center"
        : "";

    const widthClass = fullWidth ? "w-full justify-center" : "";
    const rawDisabled = ("disabled" in props && Boolean((props as any).disabled));
    const isDisabled = Boolean(rawDisabled || effectiveLoading);

    const classes = `group group/btn interactive-parent inline-flex items-center justify-center gap-1.5 shrink-0 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/30 dark:focus-visible:ring-sky-400/30 ${
      variantClasses[variant]
    } ${variant === "link" ? "" : sizeClasses[effectiveSize]} ${widthClass} ${responsiveClasses} ${
      isDisabled
        ? "!cursor-not-allowed disabled:!cursor-not-allowed opacity-50 disabled:opacity-50 hover:!opacity-50 active:scale-100"
        : ""
    } ${className}`;

    const renderLabel = () => {
      if (!children) return null;
      if (effectiveSize === "icon" && React.isValidElement(children)) {
        return renderIconWithRef(children, iconRef);
      }
      if (isResponsive && (icon || effectiveLoading)) {
        return <span className="hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap leading-none">{children}</span>;
      }
      return <span className="inline-flex items-center gap-1.5 whitespace-nowrap leading-none">{children}</span>;
    };

    const content = (
      <>
        {effectiveLoading ? (
          <span className="inline-flex items-center justify-center shrink-0">
            <Loader2 className="size-4 animate-spin" />
          </span>
        ) : iconPosition === "left" && icon ? (
          <span className="inline-flex items-center justify-center shrink-0 leading-none">
            {renderIconWithRef(icon, iconRef)}
          </span>
        ) : null}
        {renderLabel()}
        {!effectiveLoading && (iconPosition === "right" || trailingIcon) ? (
          <span className="inline-flex items-center justify-center shrink-0 leading-none">
            {renderIconWithRef(trailingIcon || icon, trailingIconRef)}
          </span>
        ) : null}
      </>
    );

    const triggerButtonHaptic = (
      e: React.MouseEvent<HTMLElement>,
      seqBefore: number,
      isOutcomeButton: boolean
    ) => {
      if (haptic === false || haptic === "none") {
        suppressWebHapticEvent(e);
        return;
      }
      if (haptic) {
        if (getWebHapticAttemptSeq() === seqBefore) {
          haptics[haptic]();
        }
        suppressWebHapticEvent(e);
        return;
      }
      if (isOutcomeButton) {
        suppressWebHapticEvent(e);
        return;
      }
      if (getWebHapticAttemptSeq() === seqBefore) {
        haptics.tap();
      } else {
        suppressWebHapticEvent(e);
      }
    };

    if ("href" in props && props.href !== undefined) {
      const { href, disabled, target, rel, title, onClick, ...linkRest } =
        rest as LinkProps;
      const handleLinkClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
        if (disabled || effectiveLoading || isExecutingRef.current) {
          e.preventDefault();
          e.stopPropagation();
          suppressWebHapticEvent(e);
          return;
        }
        const seqBefore = getWebHapticAttemptSeq();
        if (onClick) {
          try {
            const result: unknown = (onClick as (event: React.MouseEvent<HTMLAnchorElement>) => unknown)(e);
            triggerButtonHaptic(e, seqBefore, false);
            if (result && typeof (result as { then?: unknown }).then === "function") {
              isExecutingRef.current = true;
              setInternalLoading(true);
              await (result as Promise<unknown>);
            }
          } finally {
            isExecutingRef.current = false;
            setInternalLoading(false);
          }
        } else {
          triggerButtonHaptic(e, seqBefore, false);
        }
      };

      return (
        <Link
          {...linkRest}
          ref={ref as any}
          href={href}
          className={`${classes} ${disabled || effectiveLoading ? "opacity-50 pointer-events-none" : ""}`}
          target={target}
          rel={rel}
          title={title}
          onClick={handleLinkClick}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          aria-disabled={disabled || effectiveLoading}
          aria-busy={effectiveLoading}
        >
          {content}
        </Link>
      );
    }

    const { disabled, type = "button", onClick, ...buttonRest } = rest as ButtonProps;

    const handleButtonClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled || effectiveLoading || isExecutingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        suppressWebHapticEvent(e);
        return;
      }

      const seqBefore = getWebHapticAttemptSeq();
      if (onClick) {
        try {
          const result: unknown = (onClick as (event: React.MouseEvent<HTMLButtonElement>) => unknown)(e);
          triggerButtonHaptic(e, seqBefore, isSubmitType);
          if (result && typeof (result as { then?: unknown }).then === "function") {
            isExecutingRef.current = true;
            setInternalLoading(true);
            await (result as Promise<unknown>);
          }
        } finally {
          isExecutingRef.current = false;
          setInternalLoading(false);
        }
      } else {
        triggerButtonHaptic(e, seqBefore, isSubmitType);
      }
    };

    return (
      <button
        ref={ref as any}
        type={type}
        className={classes}
        disabled={isDisabled}
        onClick={handleButtonClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        aria-disabled={isDisabled}
        aria-busy={effectiveLoading}
        {...buttonRest}
      >
        {content}
      </button>
    );
  }
);

Button.displayName = "Button";
