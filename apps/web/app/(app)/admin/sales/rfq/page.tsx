import { Suspense } from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/dal";
import {
  getRfqList,
  getRfqDashboardStats,
  getSalesUsers,
} from "@/lib/queries/rfq";
import { RfqDashboardClient } from "./RfqDashboardClient";
import AdminRfqLoading from "./loading";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Quote Requests — Sales Pipeline | Reach International",
  description: "Manage incoming equipment RFQs, commercial feasibility, and quotation versions.",
};

export default async function AdminRfqDashboardPage() {
  const user = await requireRole("super_admin", "admin", "sales");

  return (
    <Suspense fallback={<AdminRfqLoading />}>
      <AdminRfqDashboardContent currentRole={user.role} />
    </Suspense>
  );
}

async function AdminRfqDashboardContent({ currentRole }: { currentRole: string }) {
  const [rfqResult, stats, salesUsers] = await Promise.all([
    getRfqList({ limit: 100 }),
    getRfqDashboardStats(),
    getSalesUsers(),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <RfqDashboardClient
        initialItems={rfqResult.items}
        initialStats={stats}
        salesUsers={salesUsers}
        currentRole={currentRole}
      />
    </div>
  );
}
