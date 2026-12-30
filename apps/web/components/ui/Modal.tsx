"use client";

import React, { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  type DialogFrom,
} from "./Dialog";
import type { MorphOriginSource } from "./MorphSurface";
import { cn } from "@/lib/utils";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  from?: DialogFrom;
  origin?: MorphOriginSource | null;
  suppressExitMorph?: boolean;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  footerClassName?: string;
  preventAutoFocus?: boolean;
  onOpenAutoFocus?: (event: Event) => void;
  showCloseButton?: boolean;
  preventClose?: boolean;
  zClassName?: string;
  scrimClassName?: string;
}

const sizeClasses = {
  sm: "max-w-[calc(100vw-1.5rem)] sm:max-w-md",
  md: "max-w-[calc(100vw-1.5rem)] sm:max-w-lg",
  lg: "max-w-[calc(100vw-1.5rem)] sm:max-w-2xl",
  xl: "max-w-[calc(100vw-1.5rem)] sm:max-w-4xl",
};

export function Modal({
  open,
  onClose,
  title,
  description,
  headerActions,
  children,
  footer,
  size = "md",
  from = "center",
  origin,
  suppressExitMorph = false,
  className,
  headerClassName,
  bodyClassName,
  footerClassName,
  preventAutoFocus = true,
  onOpenAutoFocus,
  showCloseButton = true,
  preventClose = false,
  zClassName,
  scrimClassName,
}: ModalProps) {
  return (
    <Dialog
      open={open}
      origin={origin}
      onOpenChange={(val) => {
        if (!val && !preventClose) onClose();
      }}
    >
      <DialogContent
        from={from}
        origin={origin}
        suppressExitMorph={suppressExitMorph}
        zClassName={zClassName}
        scrimClassName={scrimClassName}
        showCloseButton={showCloseButton && !preventClose}
        className={cn(sizeClasses[size], className)}
        {...(description ? {} : { "aria-describedby": undefined })}
        onPointerDownOutside={(e) => {
          if (preventClose) {
            e.preventDefault();
          }
        }}
        onEscapeKeyDown={(e) => {
          if (preventClose) {
            e.preventDefault();
          }
        }}
        onOpenAutoFocus={(e) => {
          if (preventAutoFocus) {
            e.preventDefault();
          }
          onOpenAutoFocus?.(e);
        }}
      >
        {(title || description || headerActions) && (
          <DialogHeader className={cn(headerActions ? "pr-14 sm:pr-24" : "pr-10 sm:pr-12", headerClassName)}>
            <div className="flex items-center justify-between gap-4 w-full">
              <div className="flex flex-col space-y-1.5 min-w-0 flex-1">
                {title && (
                  typeof title === "string" ? (
                    <DialogTitle>{title}</DialogTitle>
                  ) : (
                    <DialogTitle asChild>
                      {React.isValidElement(title) && title.type !== React.Fragment ? (
                        title
                      ) : (
                        <div>{title}</div>
                      )}
                    </DialogTitle>
                  )
                )}
                {description && (
                  typeof description === "string" ? (
                    <DialogDescription>{description}</DialogDescription>
                  ) : (
                    <DialogDescription asChild>
                      {React.isValidElement(description) && description.type !== React.Fragment ? (
                        description
                      ) : (
                        <div>{description}</div>
                      )}
                    </DialogDescription>
                  )
                )}
              </div>
              {headerActions && (
                <div className="flex items-center gap-2 shrink-0">{headerActions}</div>
              )}
            </div>
          </DialogHeader>
        )}
        <div className={cn("flex-1 overflow-y-auto p-4 sm:p-5", bodyClassName)}>{children}</div>
        {footer && <DialogFooter className={footerClassName}>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}