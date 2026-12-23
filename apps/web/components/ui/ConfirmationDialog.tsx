"use client";

import { ReactNode, useState, useEffect, useRef } from "react";
import { AnimatedTrash, AnimatedAlertTriangle, AnimatedInfo } from "./animated-icons";
import { Modal } from "./Modal";
import { Button } from "./Button";
import { isRedirectError } from "@/lib/utils";

interface ConfirmationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "warning" | "info";
  loading?: boolean;
  zClassName?: string;
}

export function ConfirmationDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger",
  loading = false,
  zClassName,
}: ConfirmationDialogProps) {
  const [internalLoading, setInternalLoading] = useState(false);
  const isConfirmingRef = useRef(false);
  const isLoading = Boolean(loading || internalLoading);

  // Reset internal loading state whenever dialog closes or unmounts
  useEffect(() => {
    if (!isOpen) {
      setInternalLoading(false);
      isConfirmingRef.current = false;
    }
  }, [isOpen]);

  const iconConfig = {
    danger: {
      icon: AnimatedTrash,
      bg: "bg-[rgba(238,0,0,0.1)] text-[var(--color-error)]",
      buttonVariant: "danger" as const,
    },
    warning: {
      icon: AnimatedAlertTriangle,
      bg: "bg-[var(--color-warning-soft)] text-[var(--color-warning-deep)]",
      buttonVariant: "primary" as const,
    },
    info: {
      icon: AnimatedInfo,
      bg: "bg-[var(--color-link-soft)] text-[var(--color-link)]",
      buttonVariant: "primary" as const,
    },
  };

  const currentConfig = iconConfig[variant];
  const Icon = currentConfig.icon;

  const handleClose = () => {
    if (!isLoading) {
      onClose();
    }
  };

  const handleConfirm = async () => {
    if (isLoading || isConfirmingRef.current) return;
    isConfirmingRef.current = true;
    setInternalLoading(true);
    try {
      await onConfirm();
    } catch (error) {
      if (isRedirectError(error)) {
        throw error;
      }
    } finally {
      setInternalLoading(false);
      isConfirmingRef.current = false;
    }
  };

  return (
    <Modal
      open={isOpen}
      onClose={handleClose}
      title={title}
      size="sm"
      showCloseButton={!isLoading}
      preventClose={isLoading}
      zClassName={zClassName}
      scrimClassName="bg-black/45"
      className="sm:max-w-[440px] lg:max-w-[480px] overflow-hidden"
      bodyClassName="flex-1 overflow-y-auto p-4 sm:p-5"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col items-center text-center sm:flex-row sm:items-start sm:text-left gap-3 sm:gap-3.5">
          <div className={`p-3 sm:p-2.5 rounded-xl flex-shrink-0 ${currentConfig.bg}`}>
            <Icon size={20} />
          </div>
          <div className="text-[13px] sm:text-sm text-[var(--color-body)] leading-relaxed sm:pt-0.5 min-w-0">
            {description}
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-2.5 pt-3 border-t border-[var(--color-hairline)] mt-1">
          <Button
            variant="secondary"
            onClick={handleClose}
            disabled={isLoading}
            className="h-11 sm:h-10 min-h-[44px] sm:min-h-[40px] w-full sm:w-auto touch-manipulation cursor-pointer"
          >
            {cancelLabel}
          </Button>
          <Button
            variant={currentConfig.buttonVariant}
            onClick={handleConfirm}
            loading={isLoading}
            className="h-11 sm:h-10 min-h-[44px] sm:min-h-[40px] w-full sm:w-auto touch-manipulation cursor-pointer"
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
