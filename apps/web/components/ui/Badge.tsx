import { ReactNode } from "react";

type BadgeVariant =
  | "default"
  | "success"
  | "warning"
  | "error"
  | "info"
  | "neutral"
  | "active"
  | "inactive"
  | "overdue"
  | "today"
  | "tomorrow"
  | "upcoming"
  | "spare";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
  dot?: boolean;
}

const variantClasses: Record<BadgeVariant, string> = {
  default: "bg-muted text-foreground border border-transparent",
  success: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-transparent",
  warning: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-transparent",
  error: "bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-transparent",
  info: "bg-sky-500/10 text-sky-700 dark:text-sky-400 border border-transparent",
  neutral: "bg-muted text-muted-foreground border border-transparent",
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-transparent",
  inactive: "bg-muted text-muted-foreground border border-transparent",
  overdue: "bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-transparent",
  today: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-transparent",
  tomorrow: "bg-sky-500/10 text-sky-700 dark:text-sky-400 border border-transparent",
  upcoming: "bg-muted text-muted-foreground border border-transparent",
  spare: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border border-transparent",
};

const dotColors: Record<BadgeVariant, string> = {
  default: "bg-muted-foreground",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  error: "bg-rose-500",
  info: "bg-sky-500",
  neutral: "bg-muted-foreground",
  active: "bg-emerald-500",
  inactive: "bg-muted-foreground",
  overdue: "bg-rose-500",
  today: "bg-amber-500",
  tomorrow: "bg-sky-500",
  upcoming: "bg-muted-foreground",
  spare: "bg-cyan-500",
};

export function Badge({
  variant = "default",
  children,
  className = "",
  dot = false,
  ...props
}: BadgeProps) {
  return (
    <span className={`badge-base font-semibold ${variantClasses[variant]} ${className}`} {...props}>
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${dotColors[variant]}`} />}
      {children}
    </span>
  );
}