"use client";

import React, { memo } from "react";
import type { NotificationItem } from "@reachinternational/types";
import { formatNotificationTimeIST } from "@reachinternational/utils";
import { resolveNotificationNav } from "@reachinternational/permissions";
import { Trash2, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSwipeToDelete } from "@/components/spectrumui/swipe-to-delete";

interface NotificationItemRowProps {
  item: NotificationItem;
  userRole?: string;
  onItemClick: (item: NotificationItem, targetUrl?: string) => void;
  onDelete?: (item: NotificationItem) => void;
}

/**
 * Priority thin color strip mapping to semantic design tokens:
 * critical / high / normal / low. All values come from
 * @reachinternational/design-tokens and expose light/dark variants
 * with ≥ 3:1 contrast against the card surface.
 */
function getPriorityColor(priority?: string): string {
  switch (priority) {
    case "critical":
      return "bg-[var(--color-priority-critical)]";
    case "high":
      return "bg-[var(--color-priority-high)]";
    case "low":
      return "bg-[var(--color-priority-low)]";
    case "normal":
    default:
      return "bg-[var(--color-priority-normal)]";
  }
}

/** Non-visual priority label kept alongside the coloured strip so priority
 *  is never conveyed by colour alone. */
function getPriorityLabel(priority?: string): string {
  switch (priority) {
    case "critical":
      return "Critical priority";
    case "high":
      return "High priority";
    case "low":
      return "Low priority";
    case "normal":
    default:
      return "Normal priority";
  }
}

export const NotificationItemRow = memo(function NotificationItemRow({
  item,
  userRole,
  onItemClick,
  onDelete,
}: NotificationItemRowProps) {
  const swipeContext = useSwipeToDelete();
  const isUnread = !item.read_at;
  const timeFormatted = formatNotificationTimeIST(item.created_at);
  const priorityColor = getPriorityColor(item.priority);
  const priorityLabel = getPriorityLabel(item.priority);

  const navTarget = resolveNotificationNav(
    item.route_key,
    item.route_params,
    userRole
  );

  const handleClick = () => {
    onItemClick(item, navTarget.webHref);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleClick();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        "group relative flex items-start py-2.5 pl-5 sm:pl-5.5 pr-3 sm:pr-3.5 border-b border-[var(--color-hairline)] transition-all duration-150 cursor-pointer text-left select-none",
        isUnread
          ? "bg-sky-500/[0.03] dark:bg-sky-400/[0.04] hover:bg-sky-500/[0.07] dark:hover:bg-sky-400/[0.08]"
          : "bg-transparent hover:bg-[var(--color-hairline-soft-surface)] dark:hover:bg-white/[0.03]"
      )}
      aria-label={`${item.title}, ${timeFormatted}. ${isUnread ? "Unread." : "Read."} ${priorityLabel}.`}
    >
      {/* Priority thin vertical strip on the left edge of every notification.
          Dedicated absolutely-positioned element: 4×12–12px capsule, fully
          rounded (9999px) on all four corners. Decorative: no pointer events,
          no press feedback. Priority is also conveyed via the aria-label. */}
      <div
        className={cn(
          "pointer-events-none absolute left-2 top-3 bottom-3 w-1 rounded-full transition-all duration-200",
          priorityColor,
          !isUnread && "opacity-45"
        )}
        aria-hidden="true"
      />

      {/* Main Content Area (Icon removed per specification) */}
      <div className="flex-1 min-w-0">
        {/* Title and Timestamp Row */}
        <div className="flex items-baseline justify-between gap-2 mb-0.5">
          <h4
            className={cn(
              "text-[13px] leading-snug truncate transition-colors",
              isUnread
                ? "font-semibold text-[var(--color-ink)] group-hover:text-sky-600 dark:group-hover:text-sky-400"
                : "font-medium text-[var(--color-ink)] opacity-85 group-hover:opacity-100"
            )}
          >
            {item.title}
          </h4>

          {/* Timestamp & subtle urgency indicator */}
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            {item.priority === "critical" && (
              <span
                className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--color-priority-critical)]"
                title="Urgent"
                aria-label="Urgent alert"
              />
            )}
            <span className="text-[11px] text-[var(--color-mute)] font-mono">
              {timeFormatted}
            </span>
          </div>
        </div>

        {/* Body Text */}
        {item.body ? (
          <p className="text-xs text-[var(--color-mute)] line-clamp-2 leading-relaxed font-normal">
            {item.body}
          </p>
        ) : null}
      </div>

      {/* Desktop Hover Delete Icon */}
      {onDelete && (
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            if (swipeContext?.triggerDelete) {
              swipeContext.triggerDelete();
            } else {
              onDelete(item);
            }
          }}
          aria-label={`Delete notification: ${item.title}`}
          title="Delete notification"
          className="opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 p-1.5 rounded-md text-[var(--color-mute)] hover:text-[var(--color-error)] dark:hover:text-[var(--color-error)] hover:bg-[var(--color-error)]/10 transition-all duration-150 cursor-pointer shrink-0 ml-1.5 self-center focus:opacity-100 focus:scale-100 active:scale-90"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Subtle deep-link chevron indicator if navigation route exists */}
      {navTarget.webHref && !onDelete && (
        <div className="flex items-center self-center pl-0.5 text-[var(--color-mute)] opacity-40 group-hover:opacity-100 group-hover:text-sky-500 group-hover:translate-x-0.5 transition-all shrink-0">
          <ChevronRight className="h-3.5 w-3.5" />
        </div>
      )}
    </div>
  );
});
