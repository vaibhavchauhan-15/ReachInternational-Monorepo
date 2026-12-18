import { z } from "zod";

export const SERVICE_EQUIPMENT_CATEGORIES = [
  "boom_lift",
  "scissor_lift",
  "vertical_mast_lift",
  "forklift",
  "reach_truck",
  "material_lift",
  "other",
] as const;

export const SERVICE_WARRANTY_STATUSES = [
  "under_warranty",
  "out_of_warranty",
  "amc_contract",
  "not_sure",
] as const;

export const SERVICE_BOOKING_TYPES = [
  "warranty_service",
  "breakdown_repair",
  "preventive_maintenance",
  "amc_enquiry",
  "commissioning_inspection",
] as const;

export const SERVICE_URGENCIES = ["standard", "urgent_breakdown"] as const;

export const serviceBookingSchema = z.object({
  customer_name: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(100, "Full name must not exceed 100 characters"),
  company_name: z
    .string()
    .trim()
    .max(150, "Company name must not exceed 150 characters")
    .optional()
    .nullable()
    .or(z.literal("")),
  phone: z
    .string()
    .trim()
    .refine((val) => {
      const cleaned = val.replace(/[\s\-()]/g, "");
      return /^(\+91|0)?[6-9]\d{9}$/.test(cleaned);
    }, "Please enter a valid 10-digit Indian mobile number"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid work email address")
    .max(150, "Email must not exceed 150 characters"),
  equipment_category: z.enum(SERVICE_EQUIPMENT_CATEGORIES, {
    error: "Please select the equipment category",
  }),
  machine_model: z
    .string()
    .trim()
    .min(2, "Machine make & model is required (e.g. JLG 450AJ, Genie GS-2646)")
    .max(150, "Machine model must not exceed 150 characters"),
  machine_serial_number: z
    .string()
    .trim()
    .max(100, "Serial number must not exceed 100 characters")
    .optional()
    .nullable()
    .or(z.literal("")),
  warranty_status: z.enum(SERVICE_WARRANTY_STATUSES, {
    error: "Please select the machine warranty status",
  }),
  service_type: z.enum(SERVICE_BOOKING_TYPES, {
    error: "Please select the type of service required",
  }),
  urgency: z.enum(SERVICE_URGENCIES).default("standard"),
  site_location: z
    .string()
    .trim()
    .min(2, "Client site city / industrial area is required")
    .max(150, "Site location must not exceed 150 characters"),
  site_address: z
    .string()
    .trim()
    .max(300, "Site address must not exceed 300 characters")
    .optional()
    .nullable()
    .or(z.literal("")),
  preferred_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Preferred date must be YYYY-MM-DD")
    .optional()
    .nullable()
    .or(z.literal("")),
  issue_description: z
    .string()
    .trim()
    .min(10, "Please describe the machine issue or service requirement (at least 10 characters)")
    .max(2000, "Description must not exceed 2000 characters"),
  source_url: z
    .string()
    .trim()
    .max(500, "Source URL must not exceed 500 characters")
    .optional()
    .nullable()
    .or(z.literal("")),
});

export type ServiceBookingInput = z.infer<typeof serviceBookingSchema>;
export type ServiceEquipmentCategory = (typeof SERVICE_EQUIPMENT_CATEGORIES)[number];
export type ServiceWarrantyStatus = (typeof SERVICE_WARRANTY_STATUSES)[number];
export type ServiceBookingType = (typeof SERVICE_BOOKING_TYPES)[number];
export type ServiceUrgency = (typeof SERVICE_URGENCIES)[number];
