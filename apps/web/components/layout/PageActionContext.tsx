"use client";

import React, { createContext, useContext, useState, useCallback, useEffect } from "react";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";

export interface PageCustomAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  run: () => void | Promise<void>;
  variant?: "default" | "danger" | "warning";
  disabled?: boolean;
}

export interface PageActions {
  /** Custom Page Title override for mobile header */
  pageTitle?: string;

  /** Primary Add (+) action */
  onAdd?: (origin?: MorphOriginSource | null) => void | Promise<void>;
  addLabel?: string;

  /** Export Actions */
  onExportExcel?: (origin?: MorphOriginSource | null) => void | Promise<void>;
  onExportCSV?: (origin?: MorphOriginSource | null) => void | Promise<void>;
  onExportPDF?: (origin?: MorphOriginSource | null) => void | Promise<void>;
  /** Print / Export modal trigger */
  onPrint?: (origin?: MorphOriginSource | null) => void | Promise<void>;

  /**
   * When true alongside `onPrint`, renders a single direct Export button in the
   * mobile header instead of the 3-dot More menu with split Excel/CSV/Print rows.
   */
  unifiedExportAction?: boolean;

  /** Refresh Data */
  onRefresh?: () => void | Promise<void>;

  /** Quick Operations Action (e.g. Assign Operator) */
  onQuickAssign?: (origin?: MorphOriginSource | null) => void | Promise<void>;

  /** Additional Contextual Menu Actions */
  customActions?: PageCustomAction[];
}

interface PageActionContextValue {
  actions: PageActions | null;
  registerActions: (actions: PageActions) => () => void;
}

const PageActionContext = createContext<PageActionContextValue>({
  actions: null,
  registerActions: () => () => {},
});

export function PageActionProvider({ children }: { children: React.ReactNode }) {
  const [actions, setActions] = useState<PageActions | null>(null);

  const registerActions = useCallback((newActions: PageActions) => {
    setActions(newActions);
    return () => {
      setActions((prev) => (prev === newActions ? null : prev));
    };
  }, []);

  return (
    <PageActionContext.Provider value={{ actions, registerActions }}>
      {children}
    </PageActionContext.Provider>
  );
}

/**
 * Hook for layout/header components to consume active page actions.
 */
export function usePageActions(): PageActionContextValue {
  return useContext(PageActionContext);
}

/**
 * Hook for client pages to register their actions with automatic lifecycle unregistration.
 */
export function useRegisterPageActions(actions: PageActions | null) {
  const { registerActions } = usePageActions();

  useEffect(() => {
    if (!actions) return;
    const unregister = registerActions(actions);
    return unregister;
  }, [registerActions, actions]);
}
