"use client";

import React, { useActionState, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Wrench,
  Calendar,
  MapPin,
} from "lucide-react";
import type {
  ServiceBookingType,
  ServiceWarrantyStatus,
} from "@reachinternational/validation";
import {
  bookServiceVisit,
  type ServiceBookingActionResponse,
} from "@/app/actions/service-booking";
import {
  EQUIPMENT_CATEGORY_OPTIONS,
  SERVICE_TYPE_OPTIONS,
  WARRANTY_STATUS_OPTIONS,
} from "@/lib/services/content";
import { cn } from "@/lib/utils";
import { trackEvent } from "@/lib/analytics";

const initialState: ServiceBookingActionResponse = {
  success: false,
};

export function ServiceBookingForm() {
  const [warrantyStatus, setWarrantyStatus] =
    useState<ServiceWarrantyStatus>("under_warranty");
  const [serviceType, setServiceType] =
    useState<ServiceBookingType>("warranty_service");
  const [urgency, setUrgency] = useState<"standard" | "urgent_breakdown">("standard");
  const [formKey, setFormKey] = useState(0);
  const [dismissedSuccess, setDismissedSuccess] = useState(false);

  const [state, formAction, isPending] = useActionState(bookServiceVisit, initialState);

  // Sync service type when user clicks "Book this service" on a capability card
  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<{ serviceType?: ServiceBookingType }>;
      if (custom.detail?.serviceType) {
        setServiceType(custom.detail.serviceType);
        if (custom.detail.serviceType === "warranty_service") {
          setWarrantyStatus("under_warranty");
        } else if (custom.detail.serviceType === "amc_enquiry") {
          setWarrantyStatus("amc_contract");
        }
        setDismissedSuccess(true);
      }
    };
    window.addEventListener("reach:select-service-type", handler);
    return () => window.removeEventListener("reach:select-service-type", handler);
  }, []);

  useEffect(() => {
    if (state.success && state.bookingCode) {
      trackEvent("service_booking_submitted", {
        warranty_status: state.warrantyStatus || warrantyStatus,
        booking_code: state.bookingCode,
      });
    }
  }, [state.success, state.bookingCode, state.warrantyStatus, warrantyStatus]);

  const handleFormAction = (formData: FormData) => {
    setDismissedSuccess(false);
    return formAction(formData);
  };

  const activeWarrantyOption =
    WARRANTY_STATUS_OPTIONS.find((opt) => opt.value === warrantyStatus) ||
    WARRANTY_STATUS_OPTIONS[0];

  const showSuccess = state.success && !dismissedSuccess;

  const handleBookAnother = () => {
    setDismissedSuccess(true);
    setFormKey((k) => k + 1);
  };

  return (
    <div className="rounded-2xl sm:rounded-3xl p-6 sm:p-8 bg-white dark:bg-[#121212] border border-neutral-200/90 dark:border-neutral-800/90 shadow-sm">
      <div className="mb-6">
        <h3 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">
          Book a Service Engineer Visit
        </h3>
        <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 mt-1.5 leading-relaxed">
          Provide your sold machine details and client site location. We will assign a certified field service engineer to visit your premises.
        </p>
      </div>

      {showSuccess ? (
        <div
          data-testid="service-booking-success"
          className="p-6 sm:p-8 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-950 dark:text-emerald-100 flex flex-col items-center text-center"
        >
          <CheckCircle2 className="size-11 text-emerald-700 dark:text-emerald-400 mb-3" aria-hidden="true" />
          <span className="text-xs font-mono font-semibold uppercase tracking-wider px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 mb-3">
            Reference: {state.bookingCode}
          </span>
          <h4 className="text-lg sm:text-xl font-bold mb-2">
            Service Engineer Dispatch Requested
          </h4>
          <p className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-200 max-w-lg leading-relaxed mb-5">
            {state.message}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs font-mono text-emerald-800 dark:text-emerald-300 mb-6">
            <span>
              Service Desk: <strong>+91 98677 32204</strong>
            </span>
            <span aria-hidden="true">&bull;</span>
            <span>
              Email: <strong>sale@reachinternational.co.in</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={handleBookAnother}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-full text-xs font-semibold bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors min-h-[44px] cursor-pointer"
          >
            Book Another Service Visit
          </button>
        </div>
      ) : (
        <form key={formKey} action={handleFormAction} className="space-y-5">
          {/* Anti-spam honeypot */}
          <input
            type="text"
            name="website_url_hp"
            tabIndex={-1}
            autoComplete="off"
            className="hidden"
            aria-hidden="true"
          />
          <input type="hidden" name="source_url" value="/services" />

          {/* Error Banner */}
          {state.error && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-400 text-xs sm:text-sm flex items-start gap-2.5"
            >
              <AlertCircle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{state.error}</span>
            </div>
          )}

          {/* 1. Warranty Coverage Status Selector */}
          <div>
            <span className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-2 font-semibold">
              Machine Warranty Status *
            </span>
            <div
              role="radiogroup"
              aria-label="Machine Warranty Status"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
            >
              {WARRANTY_STATUS_OPTIONS.map((option) => {
                const selected = warrantyStatus === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setWarrantyStatus(option.value);
                      if (option.value === "under_warranty") {
                        setServiceType("warranty_service");
                      } else if (option.value === "amc_contract") {
                        setServiceType("amc_enquiry");
                      }
                    }}
                    className={cn(
                      "text-left p-3 rounded-xl border transition-all min-h-[48px] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500",
                      selected
                        ? option.value === "under_warranty"
                          ? "border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 dark:border-emerald-500"
                          : "border-sky-600 bg-sky-50/70 dark:bg-sky-950/40 dark:border-sky-500"
                        : "border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/60 hover:border-neutral-300 dark:hover:border-neutral-700"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-semibold text-neutral-900 dark:text-white">
                        {option.label}
                      </span>
                      <span
                        className={cn(
                          "size-2.5 rounded-full shrink-0",
                          selected
                            ? option.value === "under_warranty"
                              ? "bg-emerald-600 dark:bg-emerald-400"
                              : "bg-sky-600 dark:bg-sky-400"
                            : "bg-neutral-300 dark:bg-neutral-700"
                        )}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-0.5">
                      {option.shortNote}
                    </p>
                  </button>
                );
              })}
            </div>
            <input type="hidden" name="warranty_status" value={warrantyStatus} />

            {/* Live Policy Notice Banner */}
            <div
              className={cn(
                "mt-2.5 p-3 rounded-xl border text-xs leading-relaxed flex items-start gap-2",
                warrantyStatus === "under_warranty"
                  ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200"
                  : "bg-sky-50/60 dark:bg-sky-950/30 border-sky-200/80 dark:border-sky-800/60 text-neutral-700 dark:text-neutral-300"
              )}
            >
              <ShieldCheck
                className={cn(
                  "size-4 shrink-0 mt-0.5",
                  warrantyStatus === "under_warranty"
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-sky-700 dark:text-sky-400"
                )}
                aria-hidden="true"
              />
              <span>{activeWarrantyOption.detailNote}</span>
            </div>
          </div>

          {/* 2. Service Type & Urgency */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="srv_service_type"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Service Type *
              </label>
              <select
                id="srv_service_type"
                name="service_type"
                value={serviceType}
                onChange={(e) => setServiceType(e.target.value as ServiceBookingType)}
                className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]"
              >
                {SERVICE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium">
                Dispatch Urgency *
              </span>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setUrgency("standard")}
                  className={cn(
                    "min-h-[38px] py-1.5 px-2 text-xs font-semibold rounded-lg transition-all cursor-pointer",
                    urgency === "standard"
                      ? "bg-white dark:bg-[#1f1f1f] text-neutral-900 dark:text-white shadow-2xs"
                      : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                  )}
                >
                  Standard Visit
                </button>
                <button
                  type="button"
                  onClick={() => setUrgency("urgent_breakdown")}
                  className={cn(
                    "min-h-[38px] py-1.5 px-2 text-xs font-semibold rounded-lg transition-all cursor-pointer",
                    urgency === "urgent_breakdown"
                      ? "bg-amber-600 text-white shadow-2xs"
                      : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                  )}
                >
                  Urgent Breakdown
                </button>
              </div>
              <input type="hidden" name="urgency" value={urgency} />
            </div>
          </div>

          {/* 3. Contact Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="srv_customer_name"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Full Name *
              </label>
              <input
                id="srv_customer_name"
                name="customer_name"
                type="text"
                required
                placeholder="e.g. Rajesh Sharma"
                aria-invalid={Boolean(state.fieldErrors?.customer_name)}
                className={cn(
                  "w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]",
                  state.fieldErrors?.customer_name
                    ? "border-red-500"
                    : "border-neutral-300 dark:border-neutral-700"
                )}
              />
              {state.fieldErrors?.customer_name && (
                <span className="text-[11px] text-red-600 dark:text-red-400 mt-1 block">
                  {state.fieldErrors.customer_name[0]}
                </span>
              )}
            </div>

            <div>
              <label
                htmlFor="srv_company_name"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Company / Plant Name
              </label>
              <input
                id="srv_company_name"
                name="company_name"
                type="text"
                placeholder="e.g. Bharat Industrial Works"
                className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="srv_phone"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Mobile Number (10 digits) *
              </label>
              <input
                id="srv_phone"
                name="phone"
                type="tel"
                required
                placeholder="e.g. 9820123456"
                aria-invalid={Boolean(state.fieldErrors?.phone)}
                className={cn(
                  "w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]",
                  state.fieldErrors?.phone
                    ? "border-red-500"
                    : "border-neutral-300 dark:border-neutral-700"
                )}
              />
              {state.fieldErrors?.phone && (
                <span className="text-[11px] text-red-600 dark:text-red-400 mt-1 block">
                  {state.fieldErrors.phone[0]}
                </span>
              )}
            </div>

            <div>
              <label
                htmlFor="srv_email"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Work Email *
              </label>
              <input
                id="srv_email"
                name="email"
                type="email"
                required
                placeholder="e.g. maintenance@company.com"
                aria-invalid={Boolean(state.fieldErrors?.email)}
                className={cn(
                  "w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]",
                  state.fieldErrors?.email
                    ? "border-red-500"
                    : "border-neutral-300 dark:border-neutral-700"
                )}
              />
              {state.fieldErrors?.email && (
                <span className="text-[11px] text-red-600 dark:text-red-400 mt-1 block">
                  {state.fieldErrors.email[0]}
                </span>
              )}
            </div>
          </div>

          {/* 4. Machine Information */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="srv_equipment_category"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Machine Type *
              </label>
              <select
                id="srv_equipment_category"
                name="equipment_category"
                required
                defaultValue="boom_lift"
                className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]"
              >
                {EQUIPMENT_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="srv_machine_model"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Make &amp; Model *
              </label>
              <input
                id="srv_machine_model"
                name="machine_model"
                type="text"
                required
                placeholder="e.g. JLG 450AJ / Genie GS-2646"
                aria-invalid={Boolean(state.fieldErrors?.machine_model)}
                className={cn(
                  "w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]",
                  state.fieldErrors?.machine_model
                    ? "border-red-500"
                    : "border-neutral-300 dark:border-neutral-700"
                )}
              />
              {state.fieldErrors?.machine_model && (
                <span className="text-[11px] text-red-600 dark:text-red-400 mt-1 block">
                  {state.fieldErrors.machine_model[0]}
                </span>
              )}
            </div>

            <div>
              <label
                htmlFor="srv_serial_number"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                Serial No. (Optional)
              </label>
              <input
                id="srv_serial_number"
                name="machine_serial_number"
                type="text"
                placeholder="e.g. SN-030024891"
                className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm font-mono bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]"
              />
            </div>
          </div>

          {/* 5. Client Site Location & Preferred Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="srv_site_location"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  Client Site City / State *
                </span>
              </label>
              <input
                id="srv_site_location"
                name="site_location"
                type="text"
                required
                placeholder="e.g. Chakan Industrial Area, Pune"
                aria-invalid={Boolean(state.fieldErrors?.site_location)}
                className={cn(
                  "w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]",
                  state.fieldErrors?.site_location
                    ? "border-red-500"
                    : "border-neutral-300 dark:border-neutral-700"
                )}
              />
              {state.fieldErrors?.site_location && (
                <span className="text-[11px] text-red-600 dark:text-red-400 mt-1 block">
                  {state.fieldErrors.site_location[0]}
                </span>
              )}
            </div>

            <div>
              <label
                htmlFor="srv_preferred_date"
                className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="size-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  Preferred Visit Date (Optional)
                </span>
              </label>
              <input
                id="srv_preferred_date"
                name="preferred_date"
                type="date"
                className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="srv_site_address"
              className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
            >
              Client Site Address / Gate Entry Instructions (Optional)
            </label>
            <input
              id="srv_site_address"
              name="site_address"
              type="text"
              placeholder="Plot number, industrial estate, landmark, or site supervisor contact"
              className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7]"
            />
          </div>

          {/* 6. Issue Description */}
          <div>
            <label
              htmlFor="srv_issue_description"
              className="text-xs font-mono uppercase tracking-wider text-neutral-600 dark:text-neutral-300 block mb-1.5 font-medium"
            >
              Issue / Service Requirement Details *
            </label>
            <textarea
              id="srv_issue_description"
              name="issue_description"
              rows={3}
              required
              placeholder="Describe the fault code, hydraulic/electrical symptom, current hour-meter reading, or scheduled PM requirement..."
              aria-invalid={Boolean(state.fieldErrors?.issue_description)}
              className={cn(
                "w-full py-2.5 px-3.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-900/80 border text-neutral-900 dark:text-white placeholder:text-neutral-500 focus:outline-hidden focus:ring-2 focus:ring-[#0284c7] resize-y",
                state.fieldErrors?.issue_description
                  ? "border-red-500"
                  : "border-neutral-300 dark:border-neutral-700"
              )}
            />
            {state.fieldErrors?.issue_description && (
              <span className="text-[11px] text-red-600 dark:text-red-400 mt-1 block">
                {state.fieldErrors.issue_description[0]}
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={isPending}
            className="w-full min-h-[48px] py-3.5 px-6 rounded-full text-sm font-semibold bg-sky-700 hover:bg-sky-600 disabled:opacity-60 text-white shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
          >
            {isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Scheduling Service Engineer...</span>
              </>
            ) : (
              <>
                <Wrench className="size-4" aria-hidden="true" />
                <span>Book Service Engineer Dispatch</span>
              </>
            )}
          </button>
        </form>
      )}
    </div>
  );
}
