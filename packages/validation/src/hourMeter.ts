import { z } from "zod";
import {
  ZERO_HMR_MIN_REMARKS_LENGTH,
  isZeroRunningHoursWithoutReason,
  stripBreakdownPrefixForRemarks,
} from "@reachinternational/utils";

export const MACHINE_CONDITIONS = [
  "good",
  "fair",
  "needs_attention",
  "breakdown",
] as const;

export const STANDBY_REASONS = [
  "weather_heavy_rain",
  "client_site_stoppage",
  "client_no_material",
  "client_requested_standby",
] as const;

export const CreateHourLogSchema = z.object({
  machine_id: z.string().min(1, "Machine reference is required").max(100, "Machine reference cannot exceed 100 characters"),
  log_date: z.string().min(1, "Log date is required").max(50, "Log date string cannot exceed 50 characters"),
  end_date: z.string().max(50, "End date string cannot exceed 50 characters").optional().nullable(),
  start_datetime: z.string().max(100, "Start datetime cannot exceed 100 characters").optional().nullable(),
  end_datetime: z.string().max(100, "End datetime cannot exceed 100 characters").optional().nullable(),
  start_meter: z.number({ error: (issue) => issue.input === undefined ? "Start meter reading is required" : "Start meter reading must be a valid number" }).min(0, "Start meter reading must be non-negative"),
  end_meter: z.number({ error: (issue) => issue.input === undefined ? "End meter reading is required" : "End meter reading must be a valid number" }).min(0, "End meter reading must be non-negative"),
  location: z.string().max(255, "Location cannot exceed 255 characters").optional().nullable(),
  remarks: z.string().max(500, "Remarks cannot exceed 500 characters").optional().nullable(),
  shift: z.string().max(50, "Shift cannot exceed 50 characters").optional().nullable(),
  shift_code: z.string().max(20, "Shift code cannot exceed 20 characters").optional().nullable(),
  operator_id: z.guid("Invalid operator ID format").optional().nullable(),
  assignment_id: z.guid("Invalid assignment ID format").optional().nullable(),
  client_id: z.guid("Invalid client ID format").optional().nullable(),
  machine_condition: z.enum(MACHINE_CONDITIONS).optional().nullable(),
  start_time: z.string().max(20, "Start time string cannot exceed 20 characters").optional().nullable(),
  end_time: z.string().max(20, "End time string cannot exceed 20 characters").optional().nullable(),
  overtime_hours: z.number().min(0).optional().nullable(),
  normal_working_hours: z.number().min(0).optional().nullable(),
  is_breakdown: z.boolean().optional().nullable(),
  breakdown_start_time: z.string().max(20, "Breakdown start time string cannot exceed 20 characters").optional().nullable(),
  breakdown_end_time: z.string().max(20, "Breakdown end time string cannot exceed 20 characters").optional().nullable(),
  breakdown_duration: z.string().max(100, "Breakdown duration string cannot exceed 100 characters").optional().nullable(),
  breakdown_hours: z.number().min(0).optional().nullable(),
  is_standby: z.boolean().optional().nullable(),
  standby_reason: z.enum(STANDBY_REASONS).optional().nullable(),
  standby_minutes: z.number().min(0).optional().nullable(),
  ot_basis: z.enum(["stored", "daily"]).optional().nullable(),
  replaces_log_id: z.guid("Invalid replaces log ID format").optional().nullable(),
  idempotency_key: z.string().max(128, "Idempotency key cannot exceed 128 characters").optional().nullable(),
}).refine((data) => {
  if (data.is_standby) {
    return data.end_meter === data.start_meter;
  }
  return data.end_meter >= data.start_meter;
}, {
  message: "End meter reading cannot be less than start meter reading (or must match start meter on standby)",
  path: ["end_meter"],
}).refine((data) => {
  if (data.is_standby) {
    return Boolean(data.standby_reason);
  }
  return true;
}, {
  message: "Standby reason is required when equipment is idle/standby",
  path: ["standby_reason"],
}).refine((data) => (data.end_meter - data.start_meter) <= 24, {
  message: "Machine running hours cannot exceed 24 hours in a single log.",
  path: ["end_meter"],
}).refine((data) => {
  if (!data.end_datetime) return true;
  let endMs: number;
  const str = data.end_datetime.trim();
  if (!str.includes('+') && !str.endsWith('Z') && !str.match(/-\d{2}:\d{2}$/)) {
    const cleanStr = str.replace(' ', 'T');
    endMs = new Date(`${cleanStr}+05:30`).getTime();
  } else {
    endMs = new Date(str).getTime();
  }
  if (isNaN(endMs)) return true;
  // Allow 60 seconds grace period for network latency and clock skew
  return endMs <= Date.now() + 60 * 1000;
}, {
  message: "Cannot log before shift end.",
  path: ["end_datetime"],
}).refine((data) => {
  if (data.is_breakdown && typeof data.breakdown_hours === "number" && data.breakdown_hours > 0 && data.start_datetime && data.end_datetime) {
    const sMs = new Date(data.start_datetime).getTime();
    const eMs = new Date(data.end_datetime).getTime();
    if (!isNaN(sMs) && !isNaN(eMs) && eMs > sMs) {
      const shiftDurationHours = (eMs - sMs) / (1000 * 60 * 60);
      const ot = typeof data.overtime_hours === "number" && data.overtime_hours > 0 ? data.overtime_hours : 0;
      return data.breakdown_hours <= (shiftDurationHours + ot);
    }
  }
  return true;
}, {
  message: "Breakdown duration cannot exceed total shift duration.",
  path: ["breakdown_hours"],
}).refine((data) => {
  return !isZeroRunningHoursWithoutReason({
    startMeter: data.start_meter,
    endMeter: data.end_meter,
    isStandby: data.is_standby,
    isBreakdown: data.is_breakdown,
    remarks: data.remarks,
  });
}, {
  message: `When Start and End HMR are identical on a non-breakdown shift, enter a remark (at least ${ZERO_HMR_MIN_REMARKS_LENGTH} characters) or enable Standby.`,
  path: ["remarks"],
});

export type CreateHourLogInput = z.infer<typeof CreateHourLogSchema>;

export const SubmitHourLogSchema = z.object({
  machineId: z.string().min(1, "Machine ID is required"),
  operatorId: z.guid("Invalid operator ID").optional().nullable(),
  assignmentId: z.guid("Invalid assignment ID").optional().nullable(),
  clientId: z.guid("Invalid client ID").optional().nullable(),
  startDate: z.string().max(50).optional().nullable(),
  logDate: z.string().max(50).optional().nullable(),
  endDate: z.string().max(50).optional().nullable(),
  startMeter: z.number({ error: (issue) => issue.input === undefined ? "Starting hour meter reading is required" : "Starting hour meter reading must be a valid number" }).min(0, "Starting hour meter reading must be non-negative"),
  endMeter: z.number({ error: (issue) => issue.input === undefined ? "Ending hour meter reading is required" : "Ending hour meter reading must be a valid number" }).min(0, "Ending hour meter reading must be non-negative"),
  startTime: z.string().max(20).optional().nullable(),
  endTime: z.string().max(20).optional().nullable(),
  overtimeHours: z.number().min(0).max(24).optional().nullable(),
  isBreakdown: z.boolean().optional().nullable(),
  breakdownStartTime: z.string().max(20).optional().nullable(),
  breakdownEndTime: z.string().max(20).optional().nullable(),
  breakdownDuration: z.string().max(100).optional().nullable(),
  breakdownHours: z.number().min(0).optional().nullable(),
  isStandby: z.boolean().optional().nullable(),
  standbyReason: z.enum(STANDBY_REASONS).optional().nullable(),
  standbyMinutes: z.number().min(0).optional().nullable(),
  otBasis: z.enum(["stored", "daily"]).optional().nullable(),
  replacesLogId: z.guid("Invalid replaces log ID format").optional().nullable(),
  shift: z.string().max(50).optional().nullable(),
  shiftCode: z.string().max(20).optional().nullable(),
  machineCondition: z.enum(MACHINE_CONDITIONS).optional().nullable(),
  location: z.string().max(255).optional().nullable(),
  remarks: z.string().max(500).optional().nullable(),
  idempotencyKey: z.string().max(128).optional().nullable(),
}).refine((data) => {
  if (data.isStandby) {
    return data.endMeter === data.startMeter;
  }
  return data.endMeter >= data.startMeter;
}, {
  message: "Ending hour meter reading cannot be less than starting hour meter reading (or must match starting meter on standby).",
  path: ["endMeter"],
}).refine((data) => {
  if (data.isStandby) {
    return Boolean(data.standbyReason);
  }
  return true;
}, {
  message: "Standby reason is required when equipment is idle/standby.",
  path: ["standbyReason"],
}).refine((data) => (data.endMeter - data.startMeter) <= 24, {
  message: "Machine running hours cannot exceed 24 hours in a single log.",
  path: ["endMeter"],
}).refine((data) => {
  if (data.isBreakdown && typeof data.breakdownHours === "number" && data.breakdownHours > 0) {
    if (data.breakdownHours > 24) return false;
  }
  return true;
}, {
  message: "Breakdown duration cannot exceed total shift duration.",
  path: ["breakdownHours"],
}).refine((data) => {
  return !isZeroRunningHoursWithoutReason({
    startMeter: data.startMeter,
    endMeter: data.endMeter,
    isStandby: data.isStandby,
    isBreakdown: data.isBreakdown,
    remarks: data.remarks,
  });
}, {
  message: `When Start and End HMR are identical on a non-breakdown shift, enter a remark (at least ${ZERO_HMR_MIN_REMARKS_LENGTH} characters) or enable Standby.`,
  path: ["remarks"],
});

export type SubmitHourLogInput = z.infer<typeof SubmitHourLogSchema>;

export const UpdateHourLogSchema = z.object({
  logId: z.guid("Invalid log ID format"),
  machineId: z.guid("Invalid machine ID format").optional().nullable(),
  operatorId: z.guid("Invalid operator ID format").optional().nullable(),
  clientId: z.guid("Invalid client ID format").optional().nullable(),
  startDate: z.string().max(50).optional().nullable(),
  endDate: z.string().max(50).optional().nullable(),
  startMeter: z.number().min(0, "Start meter reading must be non-negative").optional().nullable(),
  endMeter: z.number().min(0, "End meter reading must be non-negative").optional().nullable(),
  startTime: z.string().max(20).optional().nullable(),
  endTime: z.string().max(20).optional().nullable(),
  overtimeHours: z.number().min(0).max(24).optional().nullable(),
  isBreakdown: z.boolean().optional().nullable(),
  breakdownStartTime: z.string().max(20).optional().nullable(),
  breakdownEndTime: z.string().max(20).optional().nullable(),
  breakdownDuration: z.string().max(100).optional().nullable(),
  breakdownHours: z.number().min(0).optional().nullable(),
  shift: z.string().max(50).optional().nullable(),
  shiftCode: z.string().max(50).optional().nullable(),
  machineCondition: z.enum(MACHINE_CONDITIONS).optional().nullable(),
  location: z.string().max(255).optional().nullable(),
  remarks: z.string().max(500).optional().nullable(),
}).refine((data) => {
  if (data.startMeter !== undefined && data.startMeter !== null && data.endMeter !== undefined && data.endMeter !== null) {
    return data.endMeter >= data.startMeter;
  }
  return true;
}, {
  message: "Ending hour meter reading cannot be less than starting hour meter reading.",
  path: ["endMeter"],
}).refine((data) => {
  if (data.startMeter !== undefined && data.startMeter !== null && data.endMeter !== undefined && data.endMeter !== null) {
    return (data.endMeter - data.startMeter) <= 24;
  }
  return true;
}, {
  message: "Machine running hours cannot exceed 24 hours in a single log.",
  path: ["endMeter"],
}).refine((data) => {
  if (
    data.startMeter !== undefined &&
    data.startMeter !== null &&
    data.endMeter !== undefined &&
    data.endMeter !== null &&
    Math.abs(data.endMeter - data.startMeter) < 0.0001 &&
    data.isBreakdown === false
  ) {
    return stripBreakdownPrefixForRemarks(data.remarks).length >= ZERO_HMR_MIN_REMARKS_LENGTH;
  }
  return true;
}, {
  message: `When Start and End HMR are identical on a non-breakdown shift, enter a remark (at least ${ZERO_HMR_MIN_REMARKS_LENGTH} characters).`,
  path: ["remarks"],
});

export type UpdateHourLogInput = z.infer<typeof UpdateHourLogSchema>;

export const DeleteHourLogSchema = z.object({
  logId: z.guid("Invalid log ID format"),
  reason: z.string().max(255).optional().nullable(),
});

export type DeleteHourLogInput = z.infer<typeof DeleteHourLogSchema>;

export const ReviewMachineLogSchema = z.object({
  logId: z.guid("Invalid log ID format"),
  status: z.enum(["approved", "rejected"]),
  notes: z.string().max(1000, "Notes cannot exceed 1000 characters").optional().nullable(),
});

export type ReviewMachineLogInput = z.infer<typeof ReviewMachineLogSchema>;

export const SetClientShiftTypeSchema = z.object({
  clientId: z.guid("Invalid client ID format"),
  shiftType: z.enum(["fixed", "variable"]),
});

export type SetClientShiftTypeInput = z.infer<typeof SetClientShiftTypeSchema>;

export const SetClientOperatingModelSchema = z
  .object({
    clientId: z.guid("Invalid client ID format"),
    shiftType: z.enum(["fixed", "variable"]).optional(),
    machineType: z.enum(["fixed", "variable"]).optional(),
  })
  .refine((val) => val.shiftType !== undefined || val.machineType !== undefined, {
    message: "At least one operating model mode (shiftType or machineType) must be provided.",
  });

export type SetClientOperatingModelInput = z.infer<typeof SetClientOperatingModelSchema>;

