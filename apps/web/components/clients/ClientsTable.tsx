"use client";

import React, { memo } from "react";
import { Building2, Phone, Receipt, ArrowUpDown, ArrowUp, ArrowDown, MapPin } from "lucide-react";
import type { CRMClient } from "@/lib/types/database";
import { Pagination } from "@/components/ui";
import { Highlight } from "@/components/ui/Highlight";
import { ClientTableSkeletonRows } from "./ClientsSkeletons";
import { ClientRowActionsMenu } from "./ClientRowActionsMenu";

interface ClientsTableProps {
  clients: CRMClient[];
  total: number;
  page: number;
  pageSize: number;
  isPending: boolean;
  canManageClients: boolean;
  sortField: string;
  sortOrder: "asc" | "desc";
  onSortChange: (field: string) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  onViewClient: (client: CRMClient) => void;
  onEditClient: (client: CRMClient) => void;
  onDeleteClient: (client: CRMClient) => void;
  onRestoreClient?: (client: CRMClient) => void;
  onAddSiteClient?: (client: CRMClient) => void;
  onAssignMachineClient?: (client: CRMClient) => void;
  searchTerm?: string;
}

const ClientTableRow = memo(function ClientTableRow({
  client,
  canManageClients,
  searchTerm,
  onViewClient,
  onEditClient,
  onDeleteClient,
  onRestoreClient,
  onAddSiteClient,
  onAssignMachineClient,
}: {
  client: CRMClient;
  canManageClients: boolean;
  searchTerm?: string;
  onViewClient: (client: CRMClient) => void;
  onEditClient: (client: CRMClient) => void;
  onDeleteClient: (client: CRMClient) => void;
  onRestoreClient?: (client: CRMClient) => void;
  onAddSiteClient?: (client: CRMClient) => void;
  onAssignMachineClient?: (client: CRMClient) => void;
}) {
  const handleRowClick = () => {
    onViewClient(client);
  };

  return (
    <tr
      onClick={handleRowClick}
      className="hover:bg-[var(--color-hairline-soft-surface)]/60 transition-colors group cursor-pointer border-b border-[var(--color-hairline)] last:border-0"
      role="link"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleRowClick();
        }
      }}
      aria-label={`View details for ${client.company_name || client.client_name}`}
    >
      {/* Client ID */}
      <td className="py-2.5 px-4 font-mono font-bold text-sky-600 dark:text-sky-400 whitespace-nowrap">
        <span><Highlight text={client.client_id || client.code || ""} query={searchTerm || ""} /></span>
      </td>

      {/* Company, Operating Model & Tax */}
      <td className="py-2.5 px-4 max-w-[290px]">
        <div className="font-bold text-[var(--color-ink)] group-hover:text-sky-600 text-left transition-colors truncate">
          <Highlight text={client.company_name || client.client_name || ""} query={searchTerm || ""} />
        </div>
        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
          <span
            className={`font-mono text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
              client.machine_type === "variable"
                ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20"
                : "bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border-[var(--color-hairline)]"
            }`}
            title={
              client.machine_type === "variable"
                ? "Operators can select any operational rented machine of this client"
                : "Operators restricted to assigned machine(s) only"
            }
          >
            {client.machine_type === "variable" ? "Var M/C" : "Fixed M/C"}
          </span>
          <span
            className={`font-mono text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
              client.shift_type === "variable"
                ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20"
                : "bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border-[var(--color-hairline)]"
            }`}
            title={
              client.shift_type === "variable"
                ? "Variable daily start/end times entered by operator"
                : "Fixed assigned shift templates enforced"
            }
          >
            {client.shift_type === "variable" ? "Var Shift" : "Fixed Shift"}
          </span>
          {client.gstin && (
            <span className="font-mono text-[10px] bg-purple-500/10 text-purple-700 dark:text-purple-300 px-1.5 py-0.5 rounded border border-purple-500/20 font-semibold">
              GST: {client.gstin}
            </span>
          )}
          {client.pan_number && (
            <span className="font-mono text-[10px] bg-sky-500/10 text-sky-700 dark:text-sky-300 px-1.5 py-0.5 rounded border border-sky-500/20 font-semibold">
              PAN: {client.pan_number}
            </span>
          )}
        </div>
      </td>

      {/* Contact Person */}
      <td className="py-2.5 px-4 font-medium text-[var(--color-body)] whitespace-nowrap">
        <Highlight text={client.contact_person || "—"} query={searchTerm || ""} />
      </td>

      {/* Phone */}
      <td className="py-2.5 px-4 whitespace-nowrap">
        {client.phone ? (
          <div className="font-mono text-[var(--color-ink)] flex items-center gap-1">
            <Phone className="h-3 w-3 text-[var(--color-mute)]" />
            <a
              href={`tel:${client.phone}`}
              onClick={(e) => e.stopPropagation()}
              className="hover:text-sky-600"
            >
              <Highlight text={client.phone} query={searchTerm || ""} />
            </a>
          </div>
        ) : (
          <span className="text-[var(--color-mute)]">—</span>
        )}
      </td>

      {/* Site Location */}
      <td className="py-2.5 px-4 max-w-[280px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="font-medium text-[var(--color-body)] truncate" title={client.address || client.street}>
            {client.address || client.street || "—"}
          </div>
          {client.site_count && client.site_count > 1 ? (
            <span
              className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-700 dark:text-sky-300 bg-sky-500/10 px-1.5 py-0.5 rounded border border-sky-500/20 whitespace-nowrap shrink-0"
              title={`${client.site_count} operational sites saved. Click to view all sites in Client Details.`}
            >
              <MapPin className="h-3 w-3 text-sky-600 dark:text-sky-400" />
              {client.site_count} Sites
            </span>
          ) : null}
        </div>
        {client.is_billing_address_different && (
          <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
            <Receipt className="h-3 w-3" /> Separate Billing
          </span>
        )}
      </td>

      {/* Status */}
      <td className="py-2.5 px-4 whitespace-nowrap">
        {client.deleted_at ? (
          <span className="inline-flex items-center rounded-full bg-red-50 dark:bg-red-950/60 px-2 py-0.5 text-[10px] font-bold text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/80">
            SOFT DELETED
          </span>
        ) : client.status === "active" ? (
          <span className="inline-flex items-center rounded-full bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80">
            ACTIVE
          </span>
        ) : (
          <span className="inline-flex items-center rounded-full bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 text-[10px] font-bold text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700">
            INACTIVE
          </span>
        )}
      </td>

      {/* Actions */}
      <td
        className="py-2.5 px-4 text-right whitespace-nowrap"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-end">
          <ClientRowActionsMenu
            client={client}
            canManageClients={canManageClients}
            onViewDetails={onViewClient}
            onEdit={onEditClient}
            onDelete={onDeleteClient}
            onRestore={onRestoreClient}
            onAddSite={onAddSiteClient}
            onAssignMachine={onAssignMachineClient}
          />
        </div>
      </td>
    </tr>
  );
});

export const ClientsTable = memo(function ClientsTable({
  clients,
  total,
  page,
  pageSize,
  isPending,
  canManageClients,
  sortField,
  sortOrder,
  onSortChange,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  onViewClient,
  onEditClient,
  onDeleteClient,
  onRestoreClient,
  onAddSiteClient,
  onAssignMachineClient,
  searchTerm,
}: ClientsTableProps) {
  function renderSortIcon(column: string) {
    if (sortField !== column) {
      return <ArrowUpDown className="h-3 w-3 text-[var(--color-mute)]/60" />;
    }
    return sortOrder === "asc" ? (
      <ArrowUp className="h-3 w-3 text-sky-600" />
    ) : (
      <ArrowDown className="h-3 w-3 text-sky-600" />
    );
  }

  return (
    <div className="w-full overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[11px] font-bold text-[var(--color-mute)] uppercase tracking-wider select-none">
              <th
                onClick={() => onSortChange(sortField === "code" ? "code" : "client_id")}
                className="py-2.5 px-4 cursor-pointer hover:text-[var(--color-ink)] transition-colors"
              >
                <div className="flex items-center gap-1">
                  <span>Client ID</span>
                  {renderSortIcon("client_id") || renderSortIcon("code")}
                </div>
              </th>
              <th
                onClick={() => onSortChange("company_name")}
                className="py-2.5 px-4 cursor-pointer hover:text-[var(--color-ink)] transition-colors"
              >
                <div className="flex items-center gap-1">
                  <span>Company & Tax</span>
                  {renderSortIcon("company_name")}
                </div>
              </th>
              <th
                onClick={() => onSortChange("contact_person")}
                className="py-2.5 px-4 cursor-pointer hover:text-[var(--color-ink)] transition-colors"
              >
                <div className="flex items-center gap-1">
                  <span>Contact Person</span>
                  {renderSortIcon("contact_person")}
                </div>
              </th>
              <th className="py-2.5 px-4">Phone</th>
              <th
                onClick={() => onSortChange("city")}
                className="py-2.5 px-4 cursor-pointer hover:text-[var(--color-ink)] transition-colors"
              >
                <div className="flex items-center gap-1">
                  <span>Site Location</span>
                  {renderSortIcon("city")}
                </div>
              </th>
              <th
                onClick={() => onSortChange("status")}
                className="py-2.5 px-4 cursor-pointer hover:text-[var(--color-ink)] transition-colors"
              >
                <div className="flex items-center gap-1">
                  <span>Status</span>
                  {renderSortIcon("status")}
                </div>
              </th>
              <th className="py-2.5 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-hairline)]">
            {isPending ? (
              <ClientTableSkeletonRows canManageClients={canManageClients} count={pageSize} />
            ) : clients.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-[var(--color-mute)]">
                  <Building2 className="mx-auto h-8 w-8 text-[var(--color-mute)]/60 mb-2" />
                  <p className="font-semibold text-[var(--color-ink)]">No clients found</p>
                  <p className="text-xs">Try adjusting your search query or status filter.</p>
                </td>
              </tr>
            ) : (
              clients.map((client) => (
                <ClientTableRow
                  key={client.id}
                  client={client}
                  canManageClients={canManageClients}
                  searchTerm={searchTerm}
                  onViewClient={onViewClient}
                  onEditClient={onEditClient}
                  onDeleteClient={onDeleteClient}
                  onRestoreClient={onRestoreClient}
                  onAddSiteClient={onAddSiteClient}
                  onAssignMachineClient={onAssignMachineClient}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {total > 0 && (
        <div className="px-4 py-2 border-t border-[var(--color-hairline)] bg-[var(--color-canvas)]">
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={onPageChange}
            pageSizeOptions={pageSizeOptions}
            onPageSizeChange={onPageSizeChange}
          />
        </div>
      )}
    </div>
  );
});
