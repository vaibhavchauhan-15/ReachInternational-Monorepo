import { z } from "zod";
import {
  OPERATIONS_EXPORT_BATCH_SIZE,
  OPERATIONS_EXPORT_CONDITIONS,
  OPERATIONS_EXPORT_GENERATED_AT_HEADER,
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_MAX_ROWS_HEADER,
  OPERATIONS_EXPORT_MONTH_VALUES,
  OPERATIONS_EXPORT_PREVIEW_ROWS,
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
  OPERATIONS_EXPORT_SORTS,
  OPERATIONS_EXPORT_VIEW_MODES,
  normalizeOptionalExportId,
  normalizeOptionalExportText,
} from "@reachinternational/utils";

/**
 * Shared operations export contract.
 *
 * Canonical constants live in `@reachinternational/utils` and are re-exported
 * here so callers importing from `@reachinternational/validation` keep a single
 * shared definition without circular workspace dependencies.
 */
export {
  OPERATIONS_EXPORT_BATCH_SIZE,
  OPERATIONS_EXPORT_CONDITIONS,
  OPERATIONS_EXPORT_GENERATED_AT_HEADER,
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_MAX_ROWS_HEADER,
  OPERATIONS_EXPORT_MONTH_VALUES,
  OPERATIONS_EXPORT_PREVIEW_ROWS,
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
  OPERATIONS_EXPORT_SORTS,
  OPERATIONS_EXPORT_VIEW_MODES,
};

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (v) => {
      if (typeof v !== "string") return v;
      const trimmed = v.trim();
      return trimmed.length === 0 ? undefined : trimmed;
    },
    z.string().max(max).optional()
  );

const optionalSentinelText = (max: number) =>
  z.preprocess(
    (v) => normalizeOptionalExportText(v),
    z.string().max(max).optional()
  );

const optionalSentinelGuid = () =>
  z.preprocess((v) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === "string") {
      const trimmed = v.trim();
      const lower = trimmed.toLowerCase();
      if (!trimmed || lower === "all" || lower === "null" || lower === "undefined") {
        return undefined;
      }
      return trimmed;
    }
    return v;
  }, z.guid().optional());

const optionalIsoDate = () =>
  z.preprocess(
    (v) => {
      if (typeof v !== "string") return v;
      const trimmed = v.trim();
      return trimmed.length === 0 ? undefined : trimmed;
    },
    z.string().regex(ISO_DATE_REGEX, "Date must use YYYY-MM-DD").optional()
  );

export const OperationsExportQuerySchema = z
  .object({
    viewMode: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.enum(OPERATIONS_EXPORT_VIEW_MODES).default("all")
    ),
    entityId: optionalSentinelText(128),
    clientId: optionalSentinelGuid(),
    clientName: optionalTrimmedString(200),
    machineId: optionalSentinelGuid(),
    operatorId: optionalSentinelGuid(),
    site: optionalSentinelText(200),
    clientMachineId: optionalSentinelGuid(),
    month: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z
        .string()
        .trim()
        .max(10)
        .default("all")
        .refine(
          (value) =>
            (OPERATIONS_EXPORT_MONTH_VALUES as readonly string[]).includes(value) ||
            /^\d{4}-(0[1-9]|1[0-2])$/.test(value),
          "Invalid month filter"
        )
    ),
    customStartDate: optionalIsoDate(),
    customEndDate: optionalIsoDate(),
    startDate: optionalIsoDate(),
    endDate: optionalIsoDate(),
    search: optionalTrimmedString(200),
    condition: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.enum(OPERATIONS_EXPORT_CONDITIONS).default("all")
    ),
    sort: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.enum(OPERATIONS_EXPORT_SORTS).default("date-asc")
    ),
  })
  .superRefine((value, ctx) => {
    const start = value.customStartDate || value.startDate;
    const end = value.customEndDate || value.endDate;

    if (value.month === "custom") {
      if (!start) {
        ctx.addIssue({
          code: "custom",
          path: ["customStartDate"],
          message: "Start date is required for a custom export range",
        });
      }
      if (!end) {
        ctx.addIssue({
          code: "custom",
          path: ["customEndDate"],
          message: "End date is required for a custom export range",
        });
      }
    }

    if (start && end && start > end) {
      ctx.addIssue({
        code: "custom",
        path: ["customEndDate"],
        message: "End date cannot be before the start date",
      });
    }

    // Ensure entityId in specific viewModes is either a valid UUID or non-UUID legacy label only where safe
    if (value.entityId && !normalizeOptionalExportId(value.entityId)) {
      // Allow legacy non-UUID only if explicit UUID field is already provided
      if (!value.clientId && !value.machineId && !value.operatorId) {
        ctx.addIssue({
          code: "custom",
          path: ["entityId"],
          message: "Invalid identifier format",
        });
      }
    }
  });

export type OperationsExportQuery = z.infer<typeof OperationsExportQuerySchema>;

/**
 * Parses URLSearchParams (or a plain record) into the canonical export contract.
 * Unknown parameters are ignored so the route contract can only ever widen by
 * explicit schema changes.
 */
export function parseOperationsExportQuery(
  input: URLSearchParams | Record<string, string | string[] | undefined> | undefined
): OperationsExportQuery {
  const record: Record<string, unknown> = {};

  if (input instanceof URLSearchParams) {
    for (const key of input.keys()) {
      record[key] = input.get(key) ?? undefined;
    }
  } else if (input) {
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) {
        record[key] = Array.isArray(value) ? value[0] : value;
      }
    }
  }

  return OperationsExportQuerySchema.parse(record);
}
