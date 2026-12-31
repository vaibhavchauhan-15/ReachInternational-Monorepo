import "server-only";

import React from "react";
import { getTodayShiftMonitorPage } from "@/lib/data/operations/today-shift-monitor";
import { getClientOptions } from "@/lib/queries/clients";
import { getISTDateString } from "@reachinternational/utils";
import { MONITOR_PAGE_SIZE, type MonitorUrlState } from "@/lib/operations/monitor-state";
import type { User } from "@/lib/types/database";
import { TodayShiftMonitorTab } from "../TodayShiftMonitorTab";

export interface MonitorSectionProps {
  user: User;
  userRole: string;
  state: MonitorUrlState;
}

/**
 * Server Component: validates the URL tuple (already parsed by the page), performs the
 * single paginated roster read through the DAL, and hands serializable data to the
 * presentational client view. Streamed inside a Suspense boundary keyed by the tuple.
 */
export async function MonitorSection({ user, userRole, state }: MonitorSectionProps) {
  const [page, allClients] = await Promise.all([
    getTodayShiftMonitorPage({
      actorId: user.id,
      logDate: state.date || getISTDateString(),
      endDate: state.endDate,
      search: state.q || undefined,
      clientId: state.client,
      shiftCode: state.shift,
      status: state.status,
      sort: state.sort,
      page: state.page,
      pageSize: MONITOR_PAGE_SIZE,
    }),
    getClientOptions(),
  ]);

  const activeClients = allClients
    .filter((client) => (client.status ?? "active") !== "inactive")
    .map((client) => ({
      id: client.id,
      company_name: client.company_name,
      code: client.code ?? null,
      status: client.status ?? "active",
    }));

  return (
    <TodayShiftMonitorTab
      user={user}
      userRole={userRole}
      state={state}
      page={page}
      clients={activeClients}
    />
  );
}
