import { z } from "zod";
import {
  ZERO_HMR_MIN_REMARKS_LENGTH,
  isZeroRunningHoursWithoutReason,
} from "@reachinternational/utils";
import { LOGSHEET_MACHINE_CONDITIONS } from "./logsheetImport.ts";

export const LOGSHEET_STANDBY_REASONS = [
  "weather_heavy_rain",
  "client_site_stoppage",
  "client_no_material",
  "client_requested_standby",
] as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function parseIsoCalendarDate(value: string): Date | null {
  if (!ISO_DATE_RE.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

export const AdminLogsheetQuerySchema = z
  .object({
    machineId: z.guid("Select a valid machine"),
    startDate: z
      .string()
      .regex(ISO_DATE_RE, "Start date must be YYYY-MM-DD")
      .refine((v) => parseIsoCalendarDate(v) !== null, "Invalid start date"),
    endDate: z
      .string()
      .regex(ISO_DATE_RE, "End date must be YYYY-MM-DD")
      .refine((v) => parseIsoCalendarDate(v) !== null, "Invalid end date"),
  })
  .superRefine((data, ctx) => {
    const start = parseIsoCalendarDate(data.startDate);
    const end = parseIsoCalendarDate(data.endDate);
    if (!start || !end) return;
    if (start > end) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startDate"],
        message: "Start date must be on or before end date.",
      });
    }
    const diffDays = Math.round((end.getTime() - start.getTime()) / 86_400_000);
    if (diffDays > 62) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "Date range cannot exceed 62 days in one logsheet view.",
      });
    }
  });

export type AdminLogsheetQueryInput = z.infer<typeof AdminLogsheetQuerySchema>;

export const AdminLogsheetRowMutationSchema = z
  .object({
    row_key: z.string().min(1).max(160),
    log_id: z.guid().nullable(),
    log_date: z
      .string()
      .regex(ISO_DATE_RE, "Log date must be YYYY-MM-DD")
      .refine((v) => parseIsoCalendarDate(v) !== null, "Invalid log date"),
    operator_id: z.guid("Operator must be selected before saving"),
    shift_code: z.string().trim().max(24).nullable(),
    start_time: z.string().regex(TIME_HHMM_RE, "In Time must be HH:MM"),
    end_time: z.string().regex(TIME_HHMM_RE, "Out Time must be HH:MM"),
    start_meter: z.coerce
      .number()
      .finite("Start HMR must be a valid number")
      .min(0, "Start HMR cannot be negative"),
    end_meter: z.coerce
      .number()
      .finite("Closed HMR must be a valid number")
      .min(0, "Closed HMR cannot be negative"),
    overtime_hours: z.coerce
      .number()
      .finite("OT hours must be a valid number")
      .min(0, "OT hours cannot be negative")
      .max(24, "OT hours cannot exceed 24"),
    is_breakdown: z.boolean().default(false),
    breakdown_start_time: z
      .string()
      .regex(TIME_HHMM_RE, "Breakdown start must be HH:MM")
      .nullable()
      .optional(),
    breakdown_end_time: z
      .string()
      .regex(TIME_HHMM_RE, "Breakdown end must be HH:MM")
      .nullable()
      .optional(),
    breakdown_hours: z.coerce.number().finite().min(0).max(24).default(0),
    machine_condition: z.enum(LOGSHEET_MACHINE_CONDITIONS).default("good"),
    is_standby: z.boolean().default(false),
    standby_reason: z.enum(LOGSHEET_STANDBY_REASONS).nullable().optional(),
    remarks: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((row, ctx) => {
    if (row.end_meter < row.start_meter) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["end_meter"],
        message: "Closed HMR cannot be less than Start HMR.",
      });
    }
    if (row.end_meter - row.start_meter > 24) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["end_meter"],
        message: "Running hours cannot exceed 24 hours per shift.",
      });
    }
    if (row.is_standby) {
      if (row.end_meter !== row.start_meter) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["end_meter"],
          message: "Standby rows must have Closed HMR equal to Start HMR.",
        });
      }
    } else if (row.start_time === row.end_time) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["end_time"],
        message: "Out Time cannot match In Time.",
      });
    }

    if (!row.is_standby && row.is_breakdown) {
      const hasStart = Boolean(row.breakdown_start_time);
      const hasEnd = Boolean(row.breakdown_end_time);
      if (hasStart !== hasEnd) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [hasStart ? "breakdown_end_time" : "breakdown_start_time"],
          message: "Enter breakdown times.",
        });
      } else if (!hasStart && !hasEnd && row.breakdown_hours <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["breakdown_start_time"],
          message: "Enter breakdown times.",
        });
      } else if (
        hasStart &&
        hasEnd &&
        row.breakdown_start_time === row.breakdown_end_time
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["breakdown_end_time"],
          message: "Breakdown times must differ.",
        });
      }
    }

    if (
      isZeroRunningHoursWithoutReason({
        startMeter: row.start_meter,
        endMeter: row.end_meter,
        isStandby: row.is_standby,
        isBreakdown: row.is_breakdown,
        remarks: row.remarks,
      })
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["remarks"],
        message: `Add a remark (min ${ZERO_HMR_MIN_REMARKS_LENGTH} chars) when Start and Closed HMR are identical without Breakdown or Standby.`,
      });
    }
  });

export type AdminLogsheetRowMutation = z.infer<
  typeof AdminLogsheetRowMutationSchema
>;

export const AdminLogsheetBatchSaveSchema = z.object({
  machineId: z.guid("Select a valid machine"),
  batchId: z
    .string()
    .trim()
    .min(4)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, "Invalid batch identifier")
    .optional(),
  rows: z
    .array(AdminLogsheetRowMutationSchema)
    .min(1, "No modified rows to save")
    .max(300, "Maximum 300 rows can be saved in one batch"),
});

export type AdminLogsheetBatchSaveInput = z.infer<
  typeof AdminLogsheetBatchSaveSchema
>;
