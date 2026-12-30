"use client";

import { haptics } from "@/lib/haptics";

import { useState, useRef, useEffect, useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  AnimatedCheck,
  AnimatedX,
} from "./animated-icons";
import { Search, ChevronDown, Trash2 } from "lucide-react";
import { filterItemsBySearch } from "@reachinternational/utils";
import { useDynamicDropdownPosition } from "@/lib/hooks/useDynamicDropdownPosition";
import { cn } from "@/lib/utils";

function extractClientOptionFields(c: ClientSelectItem) {
  return [
    c.client_name || c.name,
    c.company_name,
    c.client_id || c.code,
    c.city,
    c.district,
    c.state,
    c.street || c.address,
  ];
}

export interface ClientSelectItem {
  id: string;
  client_id?: string | null;
  client_name?: string | null;
  name?: string | null;
  company_name?: string | null;
  code?: string | null;
  street?: string | null;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  pincode?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  status?: string | null;
  [key: string]: any;
}

export interface ClientSelectProps {
  clients: ClientSelectItem[];
  value?: string;
  onChange: (clientId: string, client?: ClientSelectItem | null) => void;
  label?: ReactNode;
  labelRight?: ReactNode;
  count?: number;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  allowAll?: boolean;
  allLabel?: string;
  compact?: boolean;
  isLoading?: boolean;
  showLocation?: boolean;
  error?: string;
  className?: string;
  triggerClassName?: string;
}

function getFormattedClientLocation(client?: ClientSelectItem | null): string {
  if (!client) return "";
  const parts = [client.street, client.city, client.district, client.state, client.pincode]
    .filter(Boolean)
    .map((s) => String(s).trim())
    .filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  return client.address ? String(client.address).trim() : "";
}

export function ClientSelect({
  clients = [],
  value = "",
  onChange,
  label,
  labelRight,
  count,
  placeholder = "Search or select client...",
  disabled = false,
  required = false,
  clearable = false,
  allowAll = false,
  allLabel = "All Clients",
  compact = false,
  isLoading = false,
  showLocation = false,
  error,
  className = "",
  triggerClassName = "",
}: ClientSelectProps) {
  const shouldReduceMotion = Boolean(useReducedMotion());
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const { mounted, position, isPositioned, portalTarget, updatePosition } = useDynamicDropdownPosition({
    isOpen,
    triggerRef,
    popoverRef,
    onClose: () => {
      setIsOpen(false);
      setSearchQuery("");
    },
    minWidth: 260,
    maxHeightCap: 320,
    matchTriggerWidth: true,
  });

  const isAllSelected = allowAll && (value === "all" || value === "");

  const selectedClient = useMemo(() => {
    if (isAllSelected) return null;
    if (!value) return null;
    const vLower = value.toLowerCase().trim();
    return (
      clients.find(
        (c) =>
          c.id === value ||
          (c.client_id && c.client_id.toLowerCase().trim() === vLower) ||
          (c.client_name && c.client_name.toLowerCase().trim() === vLower) ||
          (c.company_name && c.company_name.toLowerCase().trim() === vLower) ||
          (c.name && c.name.toLowerCase().trim() === vLower) ||
          (c.code && c.code.toLowerCase().trim() === vLower)
      ) || null
    );
  }, [clients, value, isAllSelected]);

  const clientLocationStr = useMemo(() => {
    return getFormattedClientLocation(selectedClient);
  }, [selectedClient]);

  // Search filter matching client name, company name, code, client_id, city, state, address
  const filteredClients = useMemo(() => {
    if (!searchQuery.trim()) return clients;
    return filterItemsBySearch(clients, searchQuery, extractClientOptionFields);
  }, [clients, searchQuery]);

  const handleOpenToggle = () => {
    if (disabled) return;
    haptics.tap();
    const nextState = !isOpen;
    if (nextState) {
      updatePosition();
    }
    setIsOpen(nextState);
    if (nextState) {
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
  };

  const handleSelect = (clientId: string) => {
    haptics.select();
    if (clientId === "all") {
      onChange("all", null);
    } else {
      const target = clients.find((c) => c.id === clientId) || null;
      onChange(clientId, target);
    }
    setIsOpen(false);
    setSearchQuery("");
  };

  const handleClear = (e?: React.SyntheticEvent) => {
    if (e && "stopPropagation" in e) {
      e.stopPropagation();
    }
    haptics.tap();
    onChange(allowAll ? "all" : "", null);
    setSearchQuery("");
    // After delete show clients dropdown as requested
    updatePosition();
    setIsOpen(true);
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "Escape") {
      setIsOpen(false);
      setSearchQuery("");
    }
  };

  const clientDisplayName = selectedClient?.company_name || selectedClient?.client_name || selectedClient?.name || "";

  return (
    <div
      className={`relative flex flex-col gap-1 w-full ${className}`}
      ref={containerRef}
      onKeyDown={handleKeyDown}
    >
      {label && (
        <label className="text-[12px] sm:text-[13px] min-h-[22px] font-semibold leading-snug text-[var(--color-ink)] mb-1 flex items-center justify-between gap-2 min-w-0 select-none">
          <span className="flex items-center gap-1.5 shrink-0">
            {label} {required && <span className="text-rose-500 font-semibold">*</span>}
          </span>
          {(labelRight || count !== undefined) && (
            <span className="flex items-center gap-1.5 shrink-0 min-w-0">
              {labelRight}
              {count !== undefined && (
                <span className="text-[10px] font-mono leading-none px-1.5 py-0.5 rounded-md bg-[var(--color-canvas)] text-[var(--color-mute)] border border-[var(--color-hairline)] font-medium">
                  {count} Total
                </span>
              )}
            </span>
          )}
        </label>
      )}

      {/* Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={handleOpenToggle}
        className={cn(
          "w-full px-3 sm:px-3.5 rounded-lg border text-xs sm:text-[13px] font-medium text-[var(--color-ink)] flex items-center justify-between motion-press shadow-2xs",
          compact ? "h-[38px] min-h-[38px] py-1.5" : "h-[42px] sm:h-[44px] min-h-[42px] sm:min-h-[44px]",
          error
            ? "border-rose-500 dark:border-rose-400 bg-rose-500/5 dark:bg-rose-500/10 focus:border-rose-500"
            : isOpen
            ? "border-sky-500 dark:border-sky-400 bg-[var(--color-canvas)] ring-2 ring-sky-500/15"
            : "border-[var(--color-hairline)] dark:border-[#292C2F] [html:not(.dark)_&]:border-[#E1E5E9] bg-[var(--color-canvas)] hover:border-[#3A3E42] dark:hover:border-[#3A3E42] [html:not(.dark)_&]:hover:border-[#CBD5E1]",
          disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
          triggerClassName
        )}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <span className="truncate flex items-center gap-1.5 min-w-0 pr-1 flex-1 overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            {isAllSelected ? (
              <motion.span
                key="all"
                initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0.05 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="font-bold text-[var(--color-ink)] flex items-center gap-2 min-w-0"
              >
                <span>{allLabel}</span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--color-hairline-soft-surface)] text-[var(--color-mute)] font-mono text-[10px]">
                  {clients.length} Total
                </span>
              </motion.span>
            ) : selectedClient ? (
              <motion.div
                key={selectedClient.id}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0.05 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="min-w-0 pr-1 flex-1 text-left flex flex-col justify-center"
              >
                <span className="truncate font-bold text-[var(--color-ink)] text-xs sm:text-[13px]">
                  {clientDisplayName}
                </span>
                {(selectedClient.client_id || selectedClient.code) && (
                  <span className="text-[10px] font-mono text-sky-700 dark:text-sky-400 font-semibold truncate leading-tight">
                    {selectedClient.client_id || selectedClient.code}
                    {showLocation && clientLocationStr ? ` • ${clientLocationStr}` : ""}
                  </span>
                )}
              </motion.div>
            ) : (
              <motion.span
                key="empty"
                initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0.05 : 0.14, ease: [0.22, 1, 0.36, 1] }}
                className="text-[var(--color-mute)] font-normal"
              >
                {placeholder}
              </motion.span>
            )}
          </AnimatePresence>
        </span>

        <span className="flex items-center gap-1.5 shrink-0">
          {clearable && (selectedClient || (Boolean(value) && value !== "all")) && (
            <span
              role="button"
              tabIndex={0}
              title="Remove assigned client"
              aria-label="Remove assigned client"
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleClear(e);
                }
              }}
              className="p-1.5 rounded-md hover:bg-rose-500/10 text-[var(--color-mute)] hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer touch-manipulation flex items-center justify-center min-w-[30px] min-h-[30px]"
            >
              <Trash2 size={14} className="stroke-[2.25]" />
            </span>
          )}
          <ChevronDown
            size={16}
            className={`text-[var(--color-mute)] shrink-0 transition-transform duration-[240ms] ease-[cubic-bezier(0.32,0.72,0,1)] ${
              isOpen ? "rotate-180 text-sky-500" : ""
            }`}
          />
        </span>
      </button>

      {error && (
        <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 mt-1 flex items-center gap-1">
          {error}
        </p>
      )}

      {/* Popover Menu */}
      {mounted && portalTarget && createPortal(
        <AnimatePresence onExitComplete={() => setSearchQuery("")}>
          {isOpen && isPositioned && (
            <motion.div
              ref={popoverRef}
              key="client-select-popover"
              data-portal-dropdown="true"
              data-portal-select="true"
              initial={{
                opacity: 0,
                scale: 0.96,
                y: position.placement === "top" ? 8 : -8,
              }}
              animate={{
                opacity: 1,
                scale: 1,
                y: 0,
              }}
              exit={{
                opacity: 0,
                scale: 0.96,
                y: position.placement === "top" ? 6 : -6,
                transition: { duration: 0.16, ease: [0.4, 0, 1, 1] },
              }}
              transition={{
                duration: 0.22,
                ease: [0.32, 0.72, 0, 1],
              }}
              style={{
                position: "fixed",
                top: position.top !== undefined ? `${position.top}px` : "auto",
                bottom: position.bottom !== undefined ? `${position.bottom}px` : "auto",
                left: `${position.left}px`,
                width: `${position.width}px`,
                maxHeight: `${position.maxHeight}px`,
                zIndex: 99999,
                pointerEvents: "auto",
                transformOrigin: position.placement === "top" ? "bottom center" : "top center",
              }}
              className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-2xl overflow-hidden flex flex-col backdrop-blur-md"
            >
              {/* Search Header */}
              <div className="p-2 border-b border-[var(--color-hairline)] flex items-center gap-2 bg-[var(--color-canvas)] shrink-0">
                <Search className="h-3.5 w-3.5 text-[var(--color-mute)] shrink-0 ml-1" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by Client Name, Location..."
                  className="w-full bg-transparent text-xs text-[var(--color-ink)] focus:outline-none placeholder:text-[var(--color-mute)] py-1"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="text-[var(--color-mute)] hover:text-[var(--color-ink)] p-1 cursor-pointer"
                  >
                    <AnimatedX size={12} />
                  </button>
                )}
              </div>

              {/* Listbox */}
              <div className="overflow-y-auto overscroll-contain p-1.5 space-y-1 flex-1 min-h-0">
                {allowAll && !searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleSelect("all");
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    className={`w-full flex items-center justify-between p-2.5 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                      isAllSelected
                        ? "bg-sky-500/10 text-sky-700 dark:text-sky-400 font-semibold"
                        : "hover:bg-[var(--color-canvas)] text-[var(--color-ink)]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-bold">{allLabel}</span>
                      <span className="text-[10px] text-[var(--color-mute)] font-mono">
                        ({clients.length} clients)
                      </span>
                    </div>
                    {isAllSelected && (
                      <AnimatedCheck size={14} className="text-sky-700 dark:text-sky-400 shrink-0" />
                    )}
                  </button>
                )}

                {filteredClients.length === 0 ? (
                  <div className="py-4 text-center text-xs text-[var(--color-mute)]">
                    No matching clients found
                  </div>
                ) : (
                  filteredClients.map((c) => {
                    const isSelected =
                      c.id === value ||
                      (selectedClient ? c.id === selectedClient.id : false) ||
                      (c.client_name && c.client_name.toLowerCase().trim() === value.toLowerCase().trim()) ||
                      (c.company_name && c.company_name.toLowerCase().trim() === value.toLowerCase().trim());
                    const cName = c.company_name || c.client_name || c.name || "Client";
                    const cLoc = getFormattedClientLocation(c);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleSelect(c.id);
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        className={`w-full flex items-center justify-between p-2.5 rounded-lg text-xs text-left transition-colors cursor-pointer min-h-[44px] ${
                          isSelected
                            ? "bg-sky-500/10 text-sky-700 dark:text-sky-400 font-semibold"
                            : "hover:bg-[var(--color-canvas)] text-[var(--color-ink)]"
                        }`}
                      >
                        <div className="min-w-0 pr-2 flex-1">
                          <div className="font-bold text-[var(--color-ink)] truncate text-xs sm:text-[13px]">
                            {cName}
                          </div>
                          <div className="flex items-center gap-2 text-[10px] text-[var(--color-mute)] font-mono truncate mt-0.5">
                            {(c.client_id || c.code) && (
                              <span className="font-semibold text-sky-700 dark:text-sky-400">
                                {c.client_id || c.code}
                              </span>
                            )}
                            {(showLocation ? cLoc : c.city) && (
                              <span className="text-[var(--color-mute)] truncate">
                                {(c.client_id || c.code) ? "• " : ""}{showLocation ? cLoc : c.city}
                              </span>
                            )}
                          </div>
                        </div>
                        {isSelected && (
                          <AnimatedCheck size={14} className="text-sky-700 dark:text-sky-400 shrink-0" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        portalTarget
      )}
    </div>
  );
}
