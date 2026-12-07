import type { UserRole } from "@reachinternational/types";

/**
 * Role-Permission Matrix mapping all 14 system roles to granular permissions
 */
export const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  super_admin: ["*"],

  admin: [
    "machine.view", "machine.fleet_view", "machine.create", "machine.edit", "machine.edit_specs",
    "machine.import", "machine.logs_import", "machine.delete", "machine.assign", "machine.assign_supervisor",
    "machine.status_update", "machine.assign_operator", "machine.assign_client",
    "machine.rental_rates_view", "machine.audit_view", "machine.export",
    "complaint.view", "complaint.create", "complaint.assign", "complaint.update", "complaint.close",
    "service.view", "service.plan", "service.create", "service.assign", "service.update", "service.close",
    "fsr.view", "fsr.create", "fsr.update", "fsr.review", "fsr.approve",
    "inventory.view", "inventory.create", "inventory.stock_in", "inventory.stock_out", "inventory.adjust", "inventory.transfer", "inventory.approve_transfer", "inventory.request", "part_request.approve",
    "employee.view", "employee.create", "employee.edit", "employee.salary.view", "hr.payroll.view", "hr.payroll.manage",
    "attendance.view",
    "hiring.view", "hiring.manage", "hiring.applications",
    "equipment.view", "equipment.manage", "equipment.publish", "equipment.enquiries",
    "rental.view", "rental.create", "rental.edit", "rental.approve", "rental.dispatch", "rental.return",
    "sales.view", "sales.create", "sales.edit",
    "finance.view",
    "operator.view", "operator.assign", "operator.log_approve", "operator.log_create", "operator.log_edit",
    "notification.view", "notification.send",
    "user.view", "user.create", "user.edit", "user.assign_role", "user.activate", "user.assign_supervisor", "user.bulk_manage",
    "client.view", "client.create", "client.edit", "client.delete",
    "client.assign_supervisor", "client.remove_supervisor",
    "profile.edit_self", "profile.approve_changes",
    "report.view", "report.export", "audit.view", "settings.view"
  ],

  manager: [
    "machine.view", "machine.fleet_view", "machine.create", "machine.edit", "machine.edit_specs",
    "machine.import", "machine.delete", "machine.assign", "machine.assign_supervisor",
    "machine.status_update", "machine.assign_operator", "machine.assign_client",
    "machine.rental_rates_view", "machine.audit_view", "machine.export",
    "complaint.view", "complaint.create", "complaint.assign", "complaint.update", "complaint.close",
    "service.view", "service.plan", "service.create", "service.assign", "service.update", "service.close",
    "fsr.view", "fsr.create", "fsr.update", "fsr.review", "fsr.approve",
    "inventory.view", "inventory.create", "inventory.edit", "inventory.stock_in", "inventory.stock_out", "inventory.adjust", "inventory.transfer", "inventory.approve_transfer", "inventory.request", "part_request.create", "part_request.view", "part_request.approve", "part_request.reject",
    "po.view", "po.create", "po.edit", "po.approve", "po.cancel",
    "challan.view", "challan.create", "challan.edit", "challan.approve", "challan.cancel",
    "supplier.view", "supplier.create", "supplier.edit",
    "employee.view", "employee.create", "employee.edit", "employee.salary.view", "attendance.view",
    "hiring.view",
    "equipment.view", "equipment.manage", "equipment.publish", "equipment.enquiries",
    "rental.view", "rental.create", "rental.edit", "rental.approve", "rental.dispatch", "rental.return", "rental.inspect", "rental.damage_report", "rental.extend", "rental.cancel",
    "sales.view", "sales.create", "sales.edit", "sales.quotation", "sales.lead_manage", "sales.customer_manage", "sales.opportunity_manage", "sales.order_manage",
    "finance.view", "finance.invoice", "finance.invoice.create", "finance.invoice.edit", "finance.payment", "finance.expense.manage", "finance.report",
    "operator.view", "operator.assign", "operator.log_approve", "operator.log_create", "operator.log_edit",
    "notification.view", "notification.send",
    "user.view", "user.create", "user.edit",
    "client.view", "client.create", "client.edit", "client.delete",
    "client.assign_supervisor", "client.remove_supervisor",
    "profile.edit_self", "profile.approve_changes",
    "report.view", "report.export", "audit.view", "settings.view"
  ],

  supervisor: [
    "machine.view", "machine.fleet_view", "machine.status_update", "machine.assign_operator",
    "machine.assign_client", "machine.audit_view", "machine.export",
    "complaint.view", "complaint.create",
    "service.view",
    "operator.view", "operator.assign", "operator.log_approve", "operator.create", "operator.salary_manage",
    "operator.log_create", "operator.log_edit",
    "attendance.view",
    "site_movement.view", "site_movement.manage",
    "client.view",
    "user.view",
    "profile.edit_self",
    "notification.view", "notification.send"
  ],

  hr: [
    "operator.view", "operator.log_approve",
    "employee.view", "employee.create", "employee.edit", "employee.delete", "employee.onboard", "employee.status_change",
    "employee.salary.view", "employee.salary.create", "employee.salary.edit", "hr.payroll.view", "hr.payroll.manage",
    "attendance.view",
    "hiring.view", "hiring.manage", "hiring.applications",
    "department.manage", "designation.manage",
    "employee.document.manage",
    "user_request.create", "user_request.view", "user.view", "user.create", "user.edit", "user.activate",
    "notification.view", "notification.send",
    "profile.edit_self", "profile.approve_changes",
    "report.view", "report.export",
    "settings.view", "settings.edit"
  ],

  operator: [
    "machine.view", "machine.operator_view",
    "complaint.view",
    "complaint.create",
    "operator.view",
    "operator.log_create",
    "operator.log_edit",
    "attendance.view_self",
    "profile.edit_self",
    "notification.view",
    "notification.send",
  ],

  sales: [
    "rfq.view", "rfq.manage", "quotation.view", "quotation.manage", "client.view",
    "machine.view", "profile.view", "profile.edit",
  ],

  marketing: [
    "equipment.view", "equipment.edit", "equipment.manage", "equipment.publish", "equipment.enquiries",
    "profile.view", "profile.edit",
  ],
};

/**
 * Check if a role has a specific permission string
 */
export function roleHasPermission(role: UserRole, permission: string): boolean {
  if (role === "super_admin") return true;
  const permissions = ROLE_PERMISSIONS[role] || [];
  if (permissions.includes("*")) return true;

  // Direct match
  if (permissions.includes(permission)) return true;

  // Normalize colon to dot
  const normalized = normalizePermissionKey(permission);
  if (permissions.includes(normalized)) return true;

  return false;
}

export function hasAnyPermission(role: UserRole, permissions: string[]): boolean {
  return permissions.some((perm) => roleHasPermission(role, perm));
}

export function hasAllPermissions(role: UserRole, permissions: string[]): boolean {
  return permissions.every((perm) => roleHasPermission(role, perm));
}

function normalizePermissionKey(perm: string): string {
  const map: Record<string, string> = {
    "machine:read": "machine.view",
    "machine:create": "machine.create",
    "machine:update": "machine.edit",
    "machine:delete": "machine.delete",
    "machine:edit_specs": "machine.edit_specs",
    "machine:import": "machine.import",
    "machine:logs_import": "machine.logs_import",
    "machine:view_rates": "machine.rental_rates_view",
    "machine:view_audit": "machine.audit_view",
    "service:read": "service.view",
    "service:create": "service.create",
    "service:update": "service.update",
    "service:approve": "fsr.approve",
    "complaint:read": "complaint.view",
    "complaint:create": "complaint.create",
    "complaint:update": "complaint.update",
    "complaint:close": "complaint.close",
    "inventory:read": "inventory.view",
    "inventory:create": "inventory.create",
    "inventory:stock_in": "inventory.stock_in",
    "inventory:stock_out": "inventory.stock_out",
    "inventory:transfer": "inventory.transfer",
    "employee:read": "employee.view",
    "employee:create": "employee.create",
    "employee:update": "employee.edit",
    "hr:read_salary": "employee.salary.view",
    "rental:read": "rental.view",
    "rental:create": "rental.create",
    "sales:read": "sales.view",
    "finance:read": "finance.view",
    "user:read": "user.view",
    "user:create": "user.create",
    "audit:read": "audit.view",
  };
  return map[perm] || perm;
}
