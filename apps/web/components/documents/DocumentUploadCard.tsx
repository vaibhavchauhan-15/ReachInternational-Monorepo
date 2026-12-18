"use client";

import React, { useState } from "react";
import type { DocType } from "@reachinternational/utils";
import type { DocumentUploadSlot } from "@/lib/hooks/useSignupDocumentUploads";
import {
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  FileCheck2,
  RefreshCw,
} from "lucide-react";
import { AnimatedUpload } from "@/components/ui/animated-icons";

export interface DocumentUploadCardProps {
  title: string;
  required?: boolean;
  helperText?: string;
  docType: DocType;
  slot: DocumentUploadSlot;
  onFileSelect: (file: File | null) => void;
  onRetry: () => void;
  fieldError?: string;
  surface?: "canvas" | "elevated";
}

export function DocumentUploadCard({
  title,
  required = false,
  helperText = "Upload a clear photo",
  docType: _docType,
  slot,
  onFileSelect,
  onRetry,
  fieldError,
  surface = "elevated",
}: DocumentUploadCardProps) {
  const [isDragging, setIsDragging] = useState(false);
  const hasError = Boolean(fieldError || (slot.status === "failed" && slot.error));
  const surfaceBg =
    surface === "elevated"
      ? "bg-[var(--color-canvas-elevated)]"
      : "bg-[var(--color-canvas)]";

  const handleDragOver = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      onFileSelect(dropped);
    }
  };

  return (
    <div id={`doc-upload-${_docType}`} className="flex flex-col gap-1.5 w-full">
      <div className="flex items-center gap-1 min-w-0">
        <span className="text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] select-none">
          {title}
        </span>
        {required && <span className="text-rose-500 font-semibold shrink-0">*</span>}
        {!required && (
          <span className="text-[11px] font-normal text-[var(--color-mute)] shrink-0">
            (Optional)
          </span>
        )}
      </div>

      {slot.status === "idle" && (
        <label
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`flex items-center justify-center gap-2.5 px-3.5 py-3 rounded-lg border border-dashed cursor-pointer transition-all group min-h-[50px] ${
            hasError
              ? "border-rose-500 dark:border-rose-400 bg-rose-500/5 dark:bg-rose-500/10"
              : isDragging
              ? "border-sky-500 dark:border-sky-400 bg-sky-500/[0.06] ring-2 ring-sky-500/15"
              : `${surfaceBg} border-[var(--color-hairline)] dark:border-[#292C2F] [html:not(.dark)_&]:border-[#D5DBE1] hover:border-sky-500/60 dark:hover:border-sky-400/60 hover:bg-sky-500/[0.02]`
          }`}
        >
          <AnimatedUpload
            size={15}
            className="h-[15px] w-[15px] text-[var(--color-mute)] group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors shrink-0"
          />
          <span className="text-[12.5px] sm:text-[13px] text-[var(--color-mute)] group-hover:text-[var(--color-ink)] transition-colors truncate">
            {helperText}
          </span>
          <input
            type="file"
            className="hidden"
            accept="image/*"
            aria-label={title}
            onChange={(e) => onFileSelect(e.target.files?.[0] || null)}
          />
        </label>
      )}

      {slot.status === "compressing" && (
        <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-sky-500/[0.06] border border-sky-500/25 min-h-[50px]">
          <Loader2 className="h-4 w-4 animate-spin text-sky-600 dark:text-sky-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-[var(--color-ink)] truncate">
              {slot.file?.name || "Optimizing photo..."}
            </p>
            <p className="text-[11px] text-sky-600 dark:text-sky-400 font-mono">
              Optimizing photo...
            </p>
          </div>
        </div>
      )}

      {slot.status === "uploading" && (
        <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-sky-500/[0.06] border border-sky-500/25 min-h-[50px]">
          <Loader2 className="h-4 w-4 animate-spin text-sky-600 dark:text-sky-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-[var(--color-ink)] truncate">
              {slot.file?.name || "Uploading document..."}
            </p>
            <p className="text-[11px] text-sky-600 dark:text-sky-400 font-mono">
              Uploading securely...
            </p>
          </div>
        </div>
      )}

      {slot.status === "ready" && (
        <div className="flex items-center gap-2.5 p-2 rounded-lg bg-sky-500/[0.05] border border-sky-500/25 min-h-[50px]">
          {slot.previewUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={slot.previewUrl}
              alt={`${title} preview`}
              className="h-9 w-9 rounded-md object-cover border border-[var(--color-hairline)] shrink-0"
            />
          ) : (
            <div className="h-9 w-9 rounded-md bg-emerald-500/10 flex items-center justify-center shrink-0">
              <FileCheck2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-[var(--color-ink)] truncate">
              {slot.file?.name || "Document attached"}
            </p>
            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono flex items-center gap-1 tabular-nums">
              <CheckCircle2 className="h-3 w-3 inline shrink-0" />
              <span>{slot.mainBlob ? `${(slot.mainBlob.size / 1024).toFixed(0)} KB · Ready` : "Ready"}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onFileSelect(null)}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md hover:bg-[var(--color-hairline)] text-[var(--color-mute)] hover:text-rose-500 transition-colors cursor-pointer shrink-0"
            title="Remove document"
            aria-label={`Remove ${title}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {slot.status === "failed" && (
        <div className="flex items-center gap-2 p-2.5 rounded-lg bg-rose-500/[0.08] border border-rose-500/25 min-h-[50px]">
          <AlertCircle className="h-4 w-4 text-rose-500 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-rose-700 dark:text-rose-400 truncate">
              {slot.file?.name || "Upload failed"}
            </p>
            <p className="text-[11px] text-rose-600 dark:text-rose-400 leading-tight truncate">
              {slot.error || "Failed to upload to storage"}
            </p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
          <button
            type="button"
            onClick={() => onFileSelect(null)}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-md hover:bg-rose-500/20 text-rose-600 hover:text-rose-700 transition-colors cursor-pointer shrink-0"
            title="Remove"
            aria-label={`Remove failed ${title}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {(fieldError || (slot.status !== "failed" && slot.error)) && (
        <p className="text-xs text-rose-500 dark:text-rose-400 font-medium flex items-center gap-1 mt-0.5">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{fieldError || slot.error}</span>
        </p>
      )}
    </div>
  );
}
