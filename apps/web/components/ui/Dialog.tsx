"use client";

import { haptics } from "@/lib/haptics";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { AnimatedX } from "@/components/ui/animated-icons";
import { cn } from "@/lib/utils";
import { TooltipWrapper } from "@/components/ui/Tooltip";
import { MorphOverlaySurface, type MorphOriginSource } from "./MorphSurface";

export type DialogFrom = "top" | "bottom" | "left" | "right" | "center";

export interface DialogContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  from?: DialogFrom;
  origin?: MorphOriginSource | null;
  suppressExitMorph?: boolean;
  showCloseButton?: boolean;
  zClassName?: string;
  scrimClassName?: string;
}

const DialogContext = React.createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
  origin?: MorphOriginSource | null;
}>({
  open: false,
  setOpen: () => {},
  origin: null,
});

export const Dialog = ({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  origin,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & {
  origin?: MorphOriginSource | null;
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const setOpen = React.useCallback(
    (value: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(value);
      }
      onOpenChange?.(value);
    },
    [isControlled, onOpenChange]
  );

  return (
    <DialogContext.Provider value={{ open, setOpen, origin }}>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen} {...props}>
        {children}
      </DialogPrimitive.Root>
    </DialogContext.Provider>
  );
};

export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;
export const DialogOverlay = DialogPrimitive.Overlay;

const getAnimationVariants = (from: DialogFrom = "center") => {
  switch (from) {
    case "top":
      return {
        initial: { opacity: 0, y: -24, scale: 0.97 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, y: -20, scale: 0.97 },
      };
    case "bottom":
      return {
        initial: { opacity: 0, y: 24, scale: 0.97 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, y: 20, scale: 0.97 },
      };
    case "left":
      return {
        initial: { opacity: 0, x: -24, scale: 0.97 },
        animate: { opacity: 1, x: 0, scale: 1 },
        exit: { opacity: 0, x: -20, scale: 0.97 },
      };
    case "right":
      return {
        initial: { opacity: 0, x: 24, scale: 0.97 },
        animate: { opacity: 1, x: 0, scale: 1 },
        exit: { opacity: 0, x: 20, scale: 0.97 },
      };
    case "center":
    default:
      return {
        initial: { opacity: 0, scale: 0.95, y: 8 },
        animate: { opacity: 1, scale: 1, y: 0 },
        exit: { opacity: 0, scale: 0.95, y: 8 },
      };
  }
};

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      className,
      children,
      from = "center",
      origin: originProp,
      suppressExitMorph = false,
      showCloseButton = true,
      zClassName = "z-50",
      scrimClassName,
      style,
      onPointerDownOutside,
      onInteractOutside,
      onEscapeKeyDown,
      ...props
    },
    ref
  ) => {
    const { open, origin: contextOrigin } = React.useContext(DialogContext);
    const resolvedOrigin = originProp !== undefined ? originProp : contextOrigin;
    const shouldReduceMotion = useReducedMotion();
    const variants = getAnimationVariants(from);
    /** Selector for interactive elements that live outside the dialog's scroll flow
     *  (portaled dropdowns, popper menus, listboxes) and must not dismiss the dialog. */
    const PORTALED_INTERACTION_SELECTOR =
      '[data-portal-dropdown], [data-portal-select], [data-portal-menu], [data-radix-popper-content-wrapper], [role="listbox"], [role="option"], [style*="z-index: 99999"], [style*="z-index:99999"], [style*="99999"]';

    return (
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className={cn(
                  "fixed inset-0 bg-black/45",
                  !resolvedOrigin && "sm:backdrop-blur-[2px]",
                  scrimClassName,
                  zClassName
                )}
              />
            </DialogPrimitive.Overlay>

            <div className={cn("fixed inset-0 flex items-center justify-center p-3 sm:p-5", zClassName)}>
              <DialogPrimitive.Content
                ref={ref}
                asChild
                forceMount
                data-portal-container="true"
                onPointerDownOutside={(e) => {
                  const target = e.target as Element | null;
                  if (target?.closest?.(PORTALED_INTERACTION_SELECTOR)) {
                    e.preventDefault();
                  }
                  onPointerDownOutside?.(e);
                }}
                onInteractOutside={(e) => {
                  const target = e.target as Element | null;
                  if (target?.closest?.(PORTALED_INTERACTION_SELECTOR)) {
                    e.preventDefault();
                  }
                  onInteractOutside?.(e);
                }}
                onEscapeKeyDown={(e) => {
                  // If a dropdown popover rendered inside this dialog card is open, Escape
                  // must close only the dropdown (handled by the dropdown itself) and never
                  // dismiss the dialog, which would discard in-progress edits.
                  if (
                    typeof document !== "undefined" &&
                    document.querySelector('[data-portal-dropdown], [data-portal-select]')
                  ) {
                    e.preventDefault();
                  }
                  onEscapeKeyDown?.(e);
                }}
                {...props}
              >
                <MorphOverlaySurface
                  origin={resolvedOrigin}
                  suppressExitMorph={suppressExitMorph}
                  fallbackInitial={
                    shouldReduceMotion ? { opacity: 0 } : variants.initial
                  }
                  fallbackAnimate={
                    shouldReduceMotion ? { opacity: 1 } : variants.animate
                  }
                  fallbackExit={
                    shouldReduceMotion ? { opacity: 0 } : variants.exit
                  }
                  fallbackTransition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  data-portal-container="true"
                  style={{ borderRadius: "var(--radius-lg)", ...style }}
                  className={cn(
                    "relative z-10 w-full card-elevated flex flex-col max-h-[calc(100dvh-1.5rem)] sm:max-h-[90dvh] rounded-2xl focus:outline-none",
                    className
                  )}
                >
                  {children}
                  {showCloseButton && (
                    <TooltipWrapper content="Close modal (Esc)" side="left">
                      <DialogPrimitive.Close
                        onClick={() => haptics.tap()}
                        className="motion-press absolute right-3 top-3 sm:right-4 sm:top-3.5 h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-full text-[var(--color-mute)] transition-colors hover:bg-[var(--color-hairline-soft-surface)] hover:text-[var(--color-ink)] focus:outline-none cursor-pointer touch-manipulation"
                      >
                        <AnimatedX size={16} />
                        <span className="sr-only">Close</span>
                      </DialogPrimitive.Close>
                    </TooltipWrapper>
                  )}
                </MorphOverlaySurface>
              </DialogPrimitive.Content>
            </div>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    );
  }
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

export const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 px-5 py-3.5 sm:px-6 sm:py-4 border-b border-[var(--color-hairline)] shrink-0 rounded-t-[calc(1rem-1px)] bg-[var(--color-canvas-elevated)]",
      className
    )}
    {...props}
  />
);
DialogHeader.displayName = "DialogHeader";

export const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end gap-3 px-5 py-3.5 sm:px-6 sm:py-4 border-t border-[var(--color-hairline)] shrink-0 rounded-b-[calc(1rem-1px)] bg-[var(--color-canvas)]",
      className
    )}
    {...props}
  />
);
DialogFooter.displayName = "DialogFooter";

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("heading-md text-[var(--color-ink)]", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("body-md text-[var(--color-body)]", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;
