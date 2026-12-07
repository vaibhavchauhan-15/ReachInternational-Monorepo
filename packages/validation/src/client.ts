import { z } from "zod";

export const CreateClientSchema = z.object({
  clientId: z.string().trim().max(50, "Client ID cannot exceed 50 characters").optional().nullable(),
  companyName: z.string().trim().min(2, "Company name must be at least 2 characters").max(100, "Company name cannot exceed 100 characters"),
  contactPerson: z.string().trim().min(1, "Contact person is required").max(100, "Contact person cannot exceed 100 characters"),
  phone: z.string().trim().min(1, "Phone number is required").max(20, "Phone number cannot exceed 20 characters"),
  gstin: z.string().trim().min(1, "GSTIN number is required").max(50, "GSTIN cannot exceed 50 characters"),
  panNumber: z.string().trim().min(1, "PAN number is required").max(50, "PAN cannot exceed 50 characters"),
  street: z.string().trim().max(500, "Street address cannot exceed 500 characters").optional().nullable().or(z.literal("")),
  address: z.string().trim().max(500, "Address cannot exceed 500 characters").optional().nullable().or(z.literal("")),
  city: z.string().trim().min(2, "City is required").max(100, "City cannot exceed 100 characters"),
  district: z.string().trim().min(1, "District is required").max(100, "District cannot exceed 100 characters"),
  state: z.string().trim().min(2, "State is required").max(100, "State cannot exceed 100 characters"),
  pincode: z.string().trim().min(1, "Pincode is required").max(20, "Pincode cannot exceed 20 characters"),
  isBillingAddressDifferent: z.boolean().default(false),
  billingAddress: z.string().trim().max(500, "Billing address cannot exceed 500 characters").optional().nullable().or(z.literal("")),
  billingCity: z.string().trim().max(100, "Billing city cannot exceed 100 characters").optional().nullable().or(z.literal("")),
  billingDistrict: z.string().trim().max(100, "Billing district cannot exceed 100 characters").optional().nullable().or(z.literal("")),
  billingState: z.string().trim().max(100, "Billing state cannot exceed 100 characters").optional().nullable().or(z.literal("")),
  billingPincode: z.string().trim().max(20, "Billing pincode cannot exceed 20 characters").optional().nullable().or(z.literal("")),
  shiftType: z.enum(["fixed", "variable"]).default("fixed"),
  machineType: z.enum(["fixed", "variable"]).default("fixed"),
  status: z.enum(["active", "inactive"]).default("active"),
  /**
   * Monthly maintenance allowance in integer minutes per machine (per calendar month).
   * 0 = no allowance (all breakdown is B/D). Max 44640 = 31 full days.
   */
  maintenanceAllowanceMinutes: z.number().int("Must be a whole number").min(0, "Cannot be negative").max(44640, "Cannot exceed 31 days (44640 minutes)").optional().default(0),
}).refine(
  (data) => Boolean((data.street && data.street.trim().length > 0) || (data.address && data.address.trim().length > 0)),
  {
    message: "Street / Site address is required",
    path: ["street"],
  }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingAddress && data.billingAddress.trim().length > 0);
  },
  { message: "Billing street / area is required", path: ["billingAddress"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingCity && data.billingCity.trim().length > 0);
  },
  { message: "Billing city is required", path: ["billingCity"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingDistrict && data.billingDistrict.trim().length > 0);
  },
  { message: "Billing district is required", path: ["billingDistrict"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingState && data.billingState.trim().length > 0);
  },
  { message: "Billing state is required", path: ["billingState"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingPincode && data.billingPincode.trim().length > 0);
  },
  { message: "Billing pincode is required", path: ["billingPincode"] }
);

export type CreateClientInput = z.infer<typeof CreateClientSchema>;

export const UpdateClientSchema = z.object({
  id: z.guid("Invalid client ID"),
  companyName: z.string().trim().min(2, "Company name must be at least 2 characters").max(100, "Company name cannot exceed 100 characters"),
  contactPerson: z.string().trim().min(1, "Contact person is required").max(100, "Contact person cannot exceed 100 characters"),
  phone: z.string().trim().min(1, "Phone number is required").max(20, "Phone number cannot exceed 20 characters"),
  gstin: z.string().trim().min(1, "GSTIN number is required").max(50, "GSTIN cannot exceed 50 characters"),
  panNumber: z.string().trim().min(1, "PAN number is required").max(50, "PAN cannot exceed 50 characters"),
  street: z.string().trim().max(500, "Street address cannot exceed 500 characters").optional().nullable().or(z.literal("")),
  address: z.string().trim().max(500, "Address cannot exceed 500 characters").optional().nullable().or(z.literal("")),
  city: z.string().trim().min(2, "City is required").max(100, "City cannot exceed 100 characters"),
  district: z.string().trim().min(1, "District is required").max(100, "District cannot exceed 100 characters"),
  state: z.string().trim().min(2, "State is required").max(100, "State cannot exceed 100 characters"),
  pincode: z.string().trim().min(1, "Pincode is required").max(20, "Pincode cannot exceed 20 characters"),
  isBillingAddressDifferent: z.boolean().default(false),
  billingAddress: z.string().trim().max(500, "Billing address cannot exceed 500 characters").optional().nullable().or(z.literal("")),
  billingCity: z.string().trim().max(100, "Billing city cannot exceed 100 characters").optional().nullable().or(z.literal("")),
  billingDistrict: z.string().trim().max(100, "Billing district cannot exceed 100 characters").optional().nullable().or(z.literal("")),
  billingState: z.string().trim().max(100, "Billing state cannot exceed 100 characters").optional().nullable().or(z.literal("")),
  billingPincode: z.string().trim().max(20, "Billing pincode cannot exceed 20 characters").optional().nullable().or(z.literal("")),
  shiftType: z.enum(["fixed", "variable"]).default("fixed"),
  machineType: z.enum(["fixed", "variable"]).default("fixed"),
  status: z.enum(["active", "inactive"]).default("active"),
  /** Monthly maintenance allowance in integer minutes per machine (per calendar month). 0 = no allowance. */
  maintenanceAllowanceMinutes: z.number().int("Must be a whole number").min(0, "Cannot be negative").max(44640, "Cannot exceed 31 days (44640 minutes)").optional().default(0),
}).refine(
  (data) => Boolean((data.street && data.street.trim().length > 0) || (data.address && data.address.trim().length > 0)),
  {
    message: "Street / Site address is required",
    path: ["street"],
  }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingAddress && data.billingAddress.trim().length > 0);
  },
  { message: "Billing street / area is required", path: ["billingAddress"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingCity && data.billingCity.trim().length > 0);
  },
  { message: "Billing city is required", path: ["billingCity"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingDistrict && data.billingDistrict.trim().length > 0);
  },
  { message: "Billing district is required", path: ["billingDistrict"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingState && data.billingState.trim().length > 0);
  },
  { message: "Billing state is required", path: ["billingState"] }
).refine(
  (data) => {
    if (!data.isBillingAddressDifferent) return true;
    return Boolean(data.billingPincode && data.billingPincode.trim().length > 0);
  },
  { message: "Billing pincode is required", path: ["billingPincode"] }
);

export type UpdateClientInput = z.infer<typeof UpdateClientSchema>;

export const UpsertClientShiftCodeSchema = z.object({
  id: z.guid().optional(),
  clientId: z.guid("Valid client ID is required"),
  code: z.string().trim().min(1, "Shift code is required").max(10, "Code max 10 chars").toUpperCase(),
  name: z.string().trim().max(100).optional().nullable(),
  startTime: z.string().trim().min(1, "Start time is required"),
  endTime: z.string().trim().min(1, "End time is required"),
  crossesMidnight: z.boolean().default(false),
  scheduledMinutes: z.number().int().positive("Scheduled minutes must be greater than 0"),
  normalMinutes: z.number().int().min(0, "Normal minutes must be 0 or greater"),
  displayOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
}).refine(
  (data) => data.normalMinutes <= data.scheduledMinutes,
  {
    message: "Normal working minutes cannot exceed total scheduled minutes",
    path: ["normalMinutes"],
  }
);

export type UpsertClientShiftCodeInput = z.infer<typeof UpsertClientShiftCodeSchema>;

export const AssignClientSupervisorSchema = z.object({
  clientId: z.guid("Invalid client ID"),
  supervisorId: z.guid("Invalid supervisor ID"),
});

export type AssignClientSupervisorInput = z.infer<typeof AssignClientSupervisorSchema>;

export const RemoveClientSupervisorSchema = z.object({
  clientId: z.guid("Invalid client ID"),
  supervisorId: z.guid("Invalid supervisor ID"),
});

export type RemoveClientSupervisorInput = z.infer<typeof RemoveClientSupervisorSchema>;

export const AssignClientOperatorSchema = z.object({
  clientId: z.guid("Invalid client ID"),
  operatorId: z.guid("Invalid operator ID"),
  shiftCode: z.string().trim().max(10).optional().nullable(),
  shiftStartTime: z.string().trim().optional().nullable(),
  shiftEndTime: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export type AssignClientOperatorInput = z.infer<typeof AssignClientOperatorSchema>;

export const RemoveClientOperatorSchema = z.object({
  assignmentId: z.guid("Invalid assignment ID"),
  clientId: z.guid("Invalid client ID"),
});

export type RemoveClientOperatorInput = z.infer<typeof RemoveClientOperatorSchema>;
