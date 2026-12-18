"use client";

import React from "react";
import Link from "next/link";
import { EquipmentCard } from "./EquipmentCard";
import { EmptyState } from "@/components/ui/EmptyState";
import type { FeaturedEquipmentCard } from "@/lib/queries/equipment";
import { cn } from "@/lib/utils";

export interface EquipmentCardGridProps {
  items: FeaturedEquipmentCard[];
  className?: string;
  hasActiveFilters?: boolean;
  categoryLabel?: string;
  onClearFilters?: () => void;
  onEnquireClick?: (equipmentId: string, modelName: string) => void;
}

export function EquipmentCardGrid({
  items,
  className,
  hasActiveFilters = true,
  categoryLabel,
  onClearFilters,
  onEnquireClick,
}: EquipmentCardGridProps) {
  if (items.length === 0) {
    if (!hasActiveFilters) {
      return (
        <div className="py-12 sm:py-16">
          <EmptyState
            variant="empty"
            title={categoryLabel ? `${categoryLabel} Available on Request` : "Equipment Available on Request"}
            description="We supply certified machinery in this category for short and long-term rental or outright purchase across India. Request a quote below or explore our full fleet."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <Link
                  href="/request-a-quote"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#0369a1] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#075985]"
                >
                  Request a Quote
                </Link>
                <Link
                  href="/equipment"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-neutral-300 bg-white px-4 py-2 text-xs font-semibold text-neutral-900 transition-colors hover:bg-neutral-100 dark:border-neutral-700 dark:bg-[#141414] dark:text-white dark:hover:bg-neutral-800"
                >
                  Browse All Equipment
                </Link>
              </div>
            }
          />
        </div>
      );
    }

    return (
      <div className="py-12 sm:py-16">
        <EmptyState
          variant="filtered"
          title="No Equipment Matches Your Criteria"
          description="We couldn't find any machines matching your selected filters or search terms. Try adjusting your parameters or clearing the filters."
          actionLabel={onClearFilters ? "Clear All Filters" : undefined}
          onAction={onClearFilters}
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6 lg:gap-7",
        className
      )}
    >
      {items.map((eq, idx) => (
        <EquipmentCard
          key={eq.id}
          equipment={eq}
          priorityImage={idx < 3}
          onEnquireClick={onEnquireClick}
        />
      ))}
    </div>
  );
}
