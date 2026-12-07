"use client";

import React from "react";
import { AssignOperatorToClientDialog } from "./AssignOperatorToClientDialog";
import type { ClientOperatorItem } from "@/lib/data/clients";

export interface ClientOperatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: string;
  clientName: string;
  clientShiftType?: "fixed" | "variable" | null;
  clientMachineType?: "fixed" | "variable" | null;
  onSuccess: (newAssignment: ClientOperatorItem) => void;
  onError?: (errorMessage: string) => void;
}

/**
 * Standardized ClientOperatorModal — assigns a operator to full client scope.
 * Delegates to the unified AssignOperatorToClientDialog component.
 */
export function ClientOperatorModal(props: ClientOperatorModalProps) {
  if (!props.isOpen) return null;
  return <AssignOperatorToClientDialog {...props} />;
}
