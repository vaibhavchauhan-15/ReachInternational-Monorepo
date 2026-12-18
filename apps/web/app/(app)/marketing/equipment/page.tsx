import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import {
  getEquipmentAdminSummary,
  getEquipmentAdminList,
  getEquipmentFilterOptions,
} from "@/lib/data/equipment-admin";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import { EquipmentAdminNavTabs } from "@/components/equipment-admin/EquipmentAdminNavTabs";
import { EquipmentAdminKpiStrip } from "@/components/equipment-admin/EquipmentAdminKpiStrip";
import { EquipmentAdminTableClient } from "@/components/equipment-admin/EquipmentAdminTableClient";
import type { PowerType } from "@reachinternational/types";
import MarketingLoading from "../loading";

interface EquipmentSearchParams {
  status?: string;
  category_id?: string;
  brand_id?: string;
  power?: string;
  search?: string;
  sort?: string;
  page?: string;
  pageSize?: string;
}

interface EquipmentPageProps {
  searchParams: Promise<EquipmentSearchParams>;
}

export default async function EquipmentAdminListPage({ searchParams }: EquipmentPageProps) {
  await requireRole("super_admin", "admin", "manager", "marketing");

  return (
    <Suspense fallback={<MarketingLoading />}>
      <EquipmentAdminContent searchParams={searchParams} />
    </Suspense>
  );
}

async function EquipmentAdminContent({
  searchParams,
}: {
  searchParams: Promise<EquipmentSearchParams>;
}) {
  const resolved = await searchParams;
  const page = parseInt(resolved.page || "1", 10);
  const pageSize = parseInt(resolved.pageSize || "10", 10);
  const status = resolved.status || "all";
  const search = resolved.search || "";
  const category_id = resolved.category_id || undefined;
  const brand_id = resolved.brand_id || undefined;
  const power = (resolved.power as PowerType) || undefined;
  const sort = resolved.sort || "updated_desc";

  const [summary, listData, filterOptions] = await Promise.all([
    getEquipmentAdminSummary(),
    getEquipmentAdminList({
      page,
      pageSize,
      status,
      search,
      category_id,
      brand_id,
      power,
      sort,
    }),
    getEquipmentFilterOptions(),
  ]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col gap-2">
        <Breadcrumb items={[{ label: "Equipment Fleet" }]} homeHref="/dashboard" />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[var(--color-ink)]">
              Equipment Fleet Management
            </h1>
            <p className="text-xs text-[var(--color-mute)] mt-0.5">
              Administer industrial access platforms, material handling machinery, specifications, and public publishing.
            </p>
          </div>

          <EquipmentAdminNavTabs
            totalModels={summary.total_models}
            totalEnquiries={summary.total_enquiries}
            newEnquiries={summary.new_enquiries}
          />
        </div>
      </div>

      {/* KPI Strip */}
      <EquipmentAdminKpiStrip summary={summary} />

      {/* Main Table */}
      <EquipmentAdminTableClient
        items={listData.items}
        total={listData.total}
        page={listData.page}
        pageSize={listData.pageSize}
        totalPages={listData.totalPages}
        brands={filterOptions.brands}
        categories={filterOptions.categories}
        currentStatus={status}
      />
    </div>
  );
}
