"use client";

import React, { useRef, useEffect, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { Bell } from "lucide-react";
import { cn } from "@/lib/utils";

export interface NotificationBellProps {
  count?: number;
  className?: string;
  onClick?: () => void;
  size?: number;
  "aria-label"?: string;
}

/**
 * SpectrumUI Reference NotificationBell Component
 * Features:
 * - Subtle bell swinging animation on genuinely new notifications
 * - Spring-based badge entry and exit
 * - Rolling unread count animation with directional odometer slide
 * - Reduced motion support
 */
export function NotificationBell({
  count = 0,
  className,
  onClick,
  size = 18,
  "aria-label": ariaLabel,
}: NotificationBellProps) {
  const shouldReduceMotion = useReducedMotion();
  const hasMountedRef = useRef(false);
  const prevCountRef = useRef(count);
  const [isSwinging, setIsSwinging] = useState(false);
  const [direction, setDirection] = useState<"up" | "down">("up");

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      prevCountRef.current = count;
      return;
    }

    if (count > prevCountRef.current) {
      setDirection("up");
      if (!shouldReduceMotion) {
        setIsSwinging(true);
        const timer = setTimeout(() => setIsSwinging(false), 700);
        return () => clearTimeout(timer);
      }
    } else if (count < prevCountRef.current) {
      setDirection("down");
    }

    prevCountRef.current = count;
  }, [count, shouldReduceMotion]);

  const displayCount = count > 99 ? "99+" : String(count);
  const accessibleLabel =
    ariaLabel ||
    `Notifications, ${count > 0 ? `${count} unread` : "no unread"}`;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      className={cn(
        "relative inline-flex items-center justify-center h-10 w-10 rounded-xl",
        "border border-neutral-200 bg-white text-neutral-700 shadow-xs transition-colors",
        "hover:bg-neutral-50 hover:text-neutral-900",
        "dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white",
        "focus:outline-none focus:ring-2 focus:ring-sky-500/30 active:scale-95 cursor-pointer select-none",
        className
      )}
    >
      {/* Swinging Bell Container */}
      <motion.div
        animate={
          isSwinging && !shouldReduceMotion
            ? {
                rotate: [0, 18, -14, 10, -6, 2, 0],
              }
            : { rotate: 0 }
        }
        transition={{
          duration: 0.65,
          ease: "easeOut",
        }}
        style={{ transformOrigin: "top center" }}
        className="flex items-center justify-center shrink-0"
      >
        <Bell style={{ width: size, height: size }} />
      </motion.div>

      {/* Spring-based Notification Badge */}
      <AnimatePresence mode="wait">
        {count > 0 && (
          <motion.div
            key="notification-badge"
            initial={
              shouldReduceMotion
                ? { opacity: 0 }
                : { scale: 0, opacity: 0 }
            }
            animate={{ scale: 1, opacity: 1 }}
            exit={
              shouldReduceMotion
                ? { opacity: 0 }
                : { scale: 0, opacity: 0 }
            }
            transition={{
              type: "spring",
              stiffness: 500,
              damping: 25,
            }}
            className="absolute -top-1 -right-1 flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-sky-500 text-[10px] font-bold text-white font-mono shadow-xs ring-2 ring-white dark:ring-neutral-900 leading-none pointer-events-none select-none"
          >
            {/* Rolling Count Animation */}
            <div className="relative overflow-hidden h-[13px] flex items-center justify-center">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={displayCount}
                  initial={
                    shouldReduceMotion
                      ? { opacity: 0 }
                      : { y: direction === "up" ? 10 : -10, opacity: 0 }
                  }
                  animate={{ y: 0, opacity: 1 }}
                  exit={
                    shouldReduceMotion
                      ? { opacity: 0 }
                      : { y: direction === "up" ? -10 : 10, opacity: 0 }
                  }
                  transition={{
                    type: "spring",
                    stiffness: 450,
                    damping: 26,
                  }}
                  className="inline-block leading-none"
                >
                  {displayCount}
                </motion.span>
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </button>
  );
}

export default NotificationBell;
