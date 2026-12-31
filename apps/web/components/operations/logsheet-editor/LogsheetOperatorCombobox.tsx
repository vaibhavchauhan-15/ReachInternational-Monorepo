"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Search, X } from "lucide-react";
import { filterItemsBySearch } from "@reachinternational/utils";
import { useDynamicDropdownPosition } from "@/lib/hooks/useDynamicDropdownPosition";
import type { LogsheetOperatorCandidate } from "@/lib/data/operations/logsheet-editor";
import { cn } from "@/lib/utils";

export interface LogsheetOperatorOption extends LogsheetOperatorCandidate {
  isHistoricalInactive?: boolean;
}

export interface LogsheetOperatorComboboxProps {
  anchorEl: HTMLElement | null;
  isOpen: boolean;
  selectedOperatorId: string | null;
  operators: LogsheetOperatorOption[];
  onSelect: (operatorId: string | null) => void;
  onClose: () => void;
}

export function LogsheetOperatorCombobox({
  anchorEl,
  isOpen,
  selectedOperatorId,
  operators,
  onSelect,
  onClose,
}: LogsheetOperatorComboboxProps) {
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLElement | null>(null);

  const { mounted, position, isPositioned, portalTarget, updatePosition } =
    useDynamicDropdownPosition({
      isOpen: isOpen && Boolean(anchorEl),
      triggerRef: anchorRef,
      popoverRef,
      onClose,
      minWidth: 270,
      maxHeightCap: 320,
      matchTriggerWidth: false,
    });

  useLayoutEffect(() => {
    anchorRef.current = anchorEl;
    if (isOpen && anchorEl) {
      updatePosition();
    }
  }, [isOpen, anchorEl, updatePosition]);

  useEffect(() => {
    if (!isOpen || !anchorEl) {
      setSearch("");
      return;
    }
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [isOpen, anchorEl]);

  const filteredOperators = useMemo(() => {
    if (!search.trim()) return operators;
    return filterItemsBySearch(operators, search, (op) => [
      op.full_name,
      op.employee_id,
    ]);
  }, [operators, search]);

  if (!mounted || !portalTarget || !isOpen || !anchorEl) {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      data-portal-select="true"
      role="listbox"
      aria-label="Select Operator"
      style={{
        position: "fixed",
        top: position.top !== undefined ? `${position.top}px` : "auto",
        bottom: position.bottom !== undefined ? `${position.bottom}px` : "auto",
        left: `${position.left}px`,
        width: `${position.width}px`,
        maxHeight: `${position.maxHeight}px`,
        zIndex: 80,
        opacity: isPositioned ? 1 : 0,
      }}
      className={cn(
        "flex flex-col rounded-xl border border-border bg-card text-foreground shadow-xl",
        "overflow-hidden ring-1 ring-black/5 dark:ring-white/10"
      )}
    >
      <div className="flex items-center gap-2 border-b border-border px-2.5 py-2 bg-muted/30">
        <Search size={14} className="shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          aria-label="Search operators by name or employee ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search operator or EMP ID..."
          className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            className="text-muted-foreground hover:text-foreground"
            aria-label="Clear operator search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="max-h-60 overflow-y-auto p-1">
        {selectedOperatorId && (
          <button
            type="button"
            onClick={() => {
              onSelect(null);
              onClose();
            }}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 lg:py-1.5 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground mb-0.5 min-h-[40px] lg:min-h-[34px] cursor-pointer"
          >
            <span>Clear selection (Unassign)</span>
            <X size={12} />
          </button>
        )}

        {filteredOperators.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-muted-foreground">
            {operators.length === 0
              ? "No operators assigned to this client or its rented machines."
              : "No matching operators"}
          </div>
        ) : (
          filteredOperators.map((op) => {
            const isSelected = op.id === selectedOperatorId;
            return (
              <button
                key={op.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onSelect(op.id);
                  onClose();
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 lg:py-1.5 text-left text-xs transition-colors min-h-[40px] lg:min-h-[34px] cursor-pointer",
                  isSelected
                    ? "bg-sky-500/12 text-sky-800 dark:text-sky-300 font-medium"
                    : "text-foreground hover:bg-muted/60"
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{op.full_name}</span>
                  {op.employee_id && (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {op.employee_id}
                    </span>
                  )}
                  {op.isHistoricalInactive && (
                    <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                      Inactive
                    </span>
                  )}
                </span>
                {isSelected && <Check size={13} className="shrink-0" />}
              </button>
            );
          })
        )}
      </div>
    </div>,
    portalTarget
  );
}
