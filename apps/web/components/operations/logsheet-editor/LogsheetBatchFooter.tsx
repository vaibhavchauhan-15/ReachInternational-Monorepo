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
        "sticky bottom-3 z-20 rounded-xl border px-4 py-3 shadow-lg backdrop-blur-md transition-colors",
        hasErrors && hasDirty
          ? "border-rose-500/40 bg-card/95"
          : hasDirty
            ? "border-amber-500/40 bg-card/95"
            : "border-border bg-card/95"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {!hasDirty ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
              No pending edits. Changes you make stay in draft until you click{" "}
              <strong className="font-medium text-foreground">Save Changes</strong>.
            </span>
          ) : hasErrors ? (
            <>
              <span className="inline-flex items-center gap-1.5 font-medium text-rose-600 dark:text-rose-400">
                <AlertCircle size={14} />
                {dirtyCount} edited row{dirtyCount === 1 ? "" : "s"} staged —{" "}
                {errorCount} validation error{errorCount === 1 ? "" : "s"} must
                be fixed before saving.
              </span>
              {onJumpToFirstError && (
                <button
                  type="button"
                  onClick={onJumpToFirstError}
                  className="underline underline-offset-2 text-rose-600 dark:text-rose-400 hover:opacity-80 font-medium"
                >
                  Jump to first error
                </button>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              {dirtyCount} modified row{dirtyCount === 1 ? "" : "s"} staged locally
              (not saved to database yet).
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 pr-14">
          <Button
            type="button"
            variant="outline"
            size="sm"
            icon={<RotateCcw size={14} />}
            disabled={!hasDirty || isSaving}
            onClick={onDiscard}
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
          >
            {hasDirty
              ? `Save Changes (${dirtyCount})`
              : "Save Changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
