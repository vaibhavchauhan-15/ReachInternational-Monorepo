"use client";

import { AlertCircle, CheckCircle2, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";

export interface LogsheetBatchFooterProps {
  dirtyCount: number;
  errorCount: number;
  isSaving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onJumpToFirstError?: () => void;
}

export function LogsheetBatchFooter({
  dirtyCount,
  errorCount,
  isSaving,
  onSave,
  onDiscard,
  onJumpToFirstError,
}: LogsheetBatchFooterProps) {
  const hasDirty = dirtyCount > 0;
  const hasErrors = errorCount > 0;

  return (
    <div
      className={cn(
        hasDirty || hasErrors || isSaving
          ? "sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] md:bottom-3 z-20"
          : "relative md:sticky md:bottom-3 z-20",
        "rounded-xl border px-3 py-2.5 sm:px-4 sm:py-3 shadow-lg backdrop-blur-md transition-colors",
        hasErrors && hasDirty
          ? "border-rose-500/40 bg-card/95"
          : hasDirty
            ? "border-amber-500/40 bg-card/95"
            : "border-border bg-card/95"
      )}
    >
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 sm:gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!hasDirty ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <CheckCircle2
                size={14}
                className="text-emerald-600 dark:text-emerald-400 shrink-0"
              />
              No unsaved changes
            </span>
          ) : hasErrors ? (
            <>
              <span className="inline-flex items-center gap-1.5 font-medium text-rose-700 dark:text-rose-400">
                <AlertCircle size={14} className="shrink-0" />
                {dirtyCount} unsaved · {errorCount} error
                {errorCount === 1 ? "" : "s"}
              </span>
              {onJumpToFirstError && (
                <button
                  type="button"
                  onClick={onJumpToFirstError}
                  className="underline underline-offset-2 text-rose-700 dark:text-rose-400 hover:opacity-80 font-medium cursor-pointer"
                >
                  Jump to error
                </button>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
              {dirtyCount} row{dirtyCount === 1 ? "" : "s"} unsaved
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto md:pr-14">
          <Button
            type="button"
            variant="outline"
            size="sm"
            icon={<RotateCcw size={14} />}
            disabled={!hasDirty || isSaving}
            onClick={onDiscard}
            className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[36px] px-2.5 sm:px-3 whitespace-nowrap"
          >
            Discard All
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            icon={<Save size={14} />}
            loading={isSaving}
            disabled={!hasDirty || hasErrors || isSaving}
            onClick={onSave}
            className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[36px] px-2.5 sm:px-3 whitespace-nowrap"
          >
            {hasDirty ? `Save Changes (${dirtyCount})` : "Save Changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
