"use client";

import React from "react";
import { Breadcrumb, Button, type BreadcrumbItem } from "@/components/ui";
import { captureMorphOrigin, type MorphOriginSource } from "@/components/ui/MorphSurface";
import { Download, UserPlus, FileSpreadsheet } from "lucide-react";

export interface OperationsHeaderProps {
  onOpenPrintModal?: (origin?: MorphOriginSource | null) => void;
  onAssignOperator?: () => void;
  onImportLogsheet?: () => void;
  title?: string;
  breadcrumbs?: BreadcrumbItem[];
}

export const OperationsHeader = React.memo(function OperationsHeader({
  onOpenPrintModal,
  onAssignOperator,
  onImportLogsheet,
  title = "Fleet Operations",
  breadcrumbs = [],
}: OperationsHeaderProps) {
  return (
    <div className="hidden md:flex flex-col gap-2">
      {breadcrumbs.length > 0 && (
        <Breadcrumb items={breadcrumbs} homeHref="/dashboard" />
      )}

      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[var(--color-ink)]">
            {title}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
        {onImportLogsheet && (
          <Button
            variant="ghost"
            onClick={onImportLogsheet}
            icon={<FileSpreadsheet size={14} className="w-3.5 h-3.5 shrink-0 text-emerald-500" />}
            className="h-9 px-3.5 font-bold inline-flex flex-row items-center justify-center gap-1.5 text-xs sm:text-sm whitespace-nowrap cursor-pointer shadow-xs border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-canvas)] text-[var(--color-ink)]"
            title="Import Logsheet (Excel)"
            aria-label="Import Logsheet (Excel)"
          >
            Import Logsheet (Excel)
          </Button>
        )}

        {onAssignOperator && (
          <Button
            variant="primary"
            onClick={onAssignOperator}
            onMouseEnter={() => {
              void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                m.prefetchAssignDrawer()
              );
            }}
            onFocus={() => {
              void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                m.prefetchAssignDrawer()
              );
            }}
            onTouchStart={() => {
              void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                m.prefetchAssignDrawer()
              );
            }}
            icon={<UserPlus size={14} className="w-3.5 h-3.5 shrink-0" />}
            className="h-9 px-3.5 font-semibold inline-flex flex-row items-center justify-center gap-1.5 text-xs sm:text-sm whitespace-nowrap cursor-pointer shadow-xs"
            title="Assign Operator"
            aria-label="Assign Operator"
          >
            Assign Operator
          </Button>
        )}

        {onOpenPrintModal && (
          <Button
            variant="secondary"
            onClick={(e) => onOpenPrintModal(captureMorphOrigin(e))}
            icon={<Download size={14} className="w-3.5 h-3.5 shrink-0 text-sky-500" />}
            className="h-9 px-3.5 font-bold inline-flex flex-row items-center justify-center gap-1.5 text-xs sm:text-sm whitespace-nowrap cursor-pointer shadow-xs border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-canvas)] text-[var(--color-ink)]"
            title="Export Report"
            aria-label="Export Report"
          >
            Export Report
          </Button>
        )}
        </div>
      </div>
    </div>
  );
});
