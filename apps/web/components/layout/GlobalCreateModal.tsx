"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AnimatedPlus,
  AnimatedUsers,
  AnimatedWrench,
  AnimatedAlertTriangle,
  AnimatedClipboardList,
  AnimatedFileText,
  AnimatedPackage,
  AnimatedX,
} from "@/components/ui/animated-icons";
import { motion, AnimatePresence } from "framer-motion";
import type { UserRole } from "@/lib/types/database";
import { Button } from "@/components/ui";
import { ScrollArea } from "@/components/ui/scroll";

interface GlobalCreateModalProps {
  userRole: UserRole;
}

interface QuickAction {
  id: string;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  href: string;
  roles?: UserRole[];
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    id: "client",
    title: "New Client",
    description: "Register a new client company & site location",
    icon: AnimatedUsers,
    color: "text-blue-500 bg-blue-500/10 border-blue-500/20",
    href: "/clients?action=create_client",
    roles: ["super_admin", "admin", "manager"],
  },
  {
    id: "machine",
    title: "New Machine",
    description: "Register a new industrial machinery unit",
    icon: AnimatedWrench,
    color: "text-sky-500 bg-sky-500/10 border-sky-500/20",
    href: "/machines?action=create",
    roles: ["super_admin", "admin", "manager"],
  },
];

export function GlobalCreateModal({ userRole }: GlobalCreateModalProps) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  const availableActions = QUICK_ACTIONS.filter(
    (action) => !action.roles || action.roles.includes(userRole)
  );

  if (availableActions.length === 0) {
    return null;
  }

  const handleSelectAction = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <Button
        variant="primary-sm"
        icon={<AnimatedPlus size={16} className="shrink-0" />}
        responsive
        onClick={() => setOpen(true)}
      >
        Create
      </Button>

      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
              className="relative z-10 w-full max-w-xl rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-5 shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-[var(--color-hairline)] pb-3 mb-4">
                <div>
                  <h3 className="text-base font-extrabold text-[var(--color-ink)]">
                    Create New Resource
                  </h3>
                  <p className="text-xs text-[var(--color-mute)] mt-0.5">
                    Select a primary action to initiate work
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 rounded-lg text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] transition-colors"
                >
                  <AnimatedX size={20} />
                </button>
              </div>

              <ScrollArea orientation="vertical" visibility="hidden" aria-label="Available quick actions" className="max-h-[65vh] pr-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {availableActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      onClick={() => handleSelectAction(action.href)}
                      className="flex items-start gap-3 p-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:border-sky-500/40 hover:bg-sky-500/5 transition-all text-left group cursor-pointer"
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${action.color} transition-transform group-hover:scale-105`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[var(--color-ink)] group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                          {action.title}
                        </p>
                        <p className="text-[11px] text-[var(--color-mute)] leading-tight mt-0.5 line-clamp-2">
                          {action.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
                </div>
              </ScrollArea>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
