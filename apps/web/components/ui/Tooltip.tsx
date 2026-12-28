"use client";

import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";

const TooltipProviderContext = React.createContext<boolean>(false);

export function TooltipProvider({
  children,
  delayDuration = 200,
  ...props
}: React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider delayDuration={delayDuration} {...props}>
      <TooltipProviderContext.Provider value={true}>
        {children}
      </TooltipProviderContext.Provider>
    </TooltipPrimitive.Provider>
  );
}
TooltipProvider.displayName = TooltipPrimitive.Provider.displayName || "TooltipProvider";

export function Tooltip({
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Root>) {
  const hasProvider = React.useContext(TooltipProviderContext);

  if (!hasProvider) {
    return (
      <TooltipPrimitive.Provider delayDuration={200}>
        <TooltipPrimitive.Root {...props}>{children}</TooltipPrimitive.Root>
      </TooltipPrimitive.Provider>
    );
  }

  return <TooltipPrimitive.Root {...props}>{children}</TooltipPrimitive.Root>;
}
Tooltip.displayName = TooltipPrimitive.Root.displayName || "Tooltip";

export const TooltipTrigger = TooltipPrimitive.Trigger;

export interface TooltipContentProps
  extends React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> {
  className?: string;
  sideOffset?: number;
}

export const TooltipContent = React.forwardRef<
  React.ComponentRef<typeof TooltipPrimitive.Content>,
  TooltipContentProps
>(({ className = "", sideOffset = 6, children, side = "top", ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      side={side}
      sideOffset={sideOffset}
      className={`z-50 overflow-hidden rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-100 dark:bg-zinc-100 dark:text-zinc-900 border border-zinc-800 dark:border-zinc-200 shadow-md animate-in fade-in-0 zoom-in-95 duration-200 ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:duration-150 data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 ${className}`}
      {...props}
    >
      {children}
      <TooltipPrimitive.Arrow className="fill-zinc-900 dark:fill-zinc-100" />
    </TooltipPrimitive.Content>
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

/**
 * Convenient wrapper for wrapping any trigger element (e.g. icon button) with a tooltip.
 */
export function TooltipWrapper({
  content,
  children,
  side = "top",
  align = "center",
  delayDuration,
  disabled = false,
  open,
  defaultOpen,
  onOpenChange,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  delayDuration?: number;
  disabled?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  if (!content || disabled) return <>{children}</>;

  return (
    <Tooltip
      delayDuration={delayDuration}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    >
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {content}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Legacy & Canonical InfoTooltip for contextual information icons
 */
export function InfoTooltip({
  content,
  children,
  position = "top",
  className = "",
}: {
  content: React.ReactNode;
  children?: React.ReactNode;
  position?: "top" | "bottom" | "left" | "right";
  className?: string;
}) {
  return (
    <TooltipWrapper content={content} side={position}>
      <span className={`inline-flex items-center ${className}`}>
        {children ? (
          children
        ) : (
          <button
            type="button"
            aria-label="More information"
            className="text-muted-foreground hover:text-foreground transition-colors p-0.5 rounded focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
          >
            <Info className="size-3.5" />
          </button>
        )}
      </span>
    </TooltipWrapper>
  );
}

/**
 * MetricTooltip for card header explanations
 */
export function MetricTooltip({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <TooltipWrapper
      content={
        <div className="max-w-xs p-1">
          <p className="font-bold text-xs">{title}</p>
          <p className="text-[11px] opacity-90 mt-0.5 leading-relaxed">{description}</p>
        </div>
      }
      side="top"
      align="start"
    >
      <div className="inline-block w-full">{children}</div>
    </TooltipWrapper>
  );
}

/**
 * SidebarTooltip for collapsed navigation items.
 * Keeps a stable Tooltip + TooltipTrigger fiber tree across collapsed/expanded toggles
 * so child controls, icons, and NotificationBell never unmount or drop CSS transitions.
 * Always passes a controlled boolean `open` prop so Radix never switches between
 * controlled and uncontrolled modes when `enabled` changes.
 */
export function SidebarTooltip({
  content,
  children,
  enabled = true,
  delayMs = 120,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  enabled?: boolean;
  delayMs?: number;
}) {
  const [open, setOpen] = React.useState(false);

  // Reset stored open state immediately when disabled so re-enabling cannot reopen a stale tooltip.
  if (!enabled && open) {
    setOpen(false);
  }

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(enabled ? nextOpen : false);
    },
    [enabled]
  );

  if (!content) return <>{children}</>;

  return (
    <Tooltip
      delayDuration={delayMs}
      open={enabled && open}
      onOpenChange={handleOpenChange}
    >
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={10}
        className="font-medium text-xs py-1.5 px-2.5 tracking-tight"
      >
        {content}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * TruncatedTooltip to wrap potentially long text strings
 */
export function TruncatedTooltip({
  text,
  className = "",
  maxLength = 30,
}: {
  text: string;
  className?: string;
  maxLength?: number;
}) {
  const isTruncated = text.length > maxLength;

  if (!isTruncated) {
    return <span className={className}>{text}</span>;
  }

  return (
    <TooltipWrapper content={text} side="top">
      <span className={`cursor-help truncate inline-block ${className}`}>
        {text}
      </span>
    </TooltipWrapper>
  );
}
