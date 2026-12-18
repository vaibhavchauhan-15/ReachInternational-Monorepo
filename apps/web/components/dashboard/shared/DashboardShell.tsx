import React from "react";
import { Breadcrumb } from "@/components/ui/Breadcrumb";

interface DashboardShellProps {
  children: React.ReactNode;
  className?: string;
}

export function DashboardShell({ children, className = "" }: DashboardShellProps) {
  return (
    <div className={`w-full max-w-7xl mx-auto ${className}`}>
      <Breadcrumb items={[]} homeHref="/dashboard" className="mb-4 lg:mb-5" />
      <div className="space-y-5 sm:space-y-6 lg:space-y-7">{children}</div>
    </div>
  );
}
