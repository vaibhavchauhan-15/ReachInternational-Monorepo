"use server";

import crypto from "node:crypto";
import { revalidateTag } from "next/cache";
import { headers } from "next/headers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { serviceBookingSchema } from "@reachinternational/validation";
import {
  checkRateLimitAsync,
  getClientIpFromHeaders,
  RATE_LIMIT_PROFILES,
} from "@/lib/security/rate-limiter";
import { TAGS } from "@/lib/cache";

export interface ServiceBookingActionResponse {
  success: boolean;
  bookingCode?: string;
  warrantyStatus?: "under_warranty" | "out_of_warranty" | "amc_contract" | "not_sure";
  message?: string;
  error?: string;
  fieldErrors?: Record<string, string[]>;
}

export async function bookServiceVisit(
  _prevState: unknown,
  formData: FormData
): Promise<ServiceBookingActionResponse> {
  try {
    // 1. Honeypot anti-spam check
    const honeypot = formData.get("website_url_hp")?.toString() || "";
    if (honeypot.trim().length > 0) {
      return {
        success: true,
        bookingCode: "SRV-RECEIVED",
        message:
          "Your service engineer booking request has been received. Our service dispatch desk will contact you shortly.",
      };
    }

    // 2. Parse raw form values
    const rawData = {
      customer_name: formData.get("customer_name")?.toString() || "",
      company_name: formData.get("company_name")?.toString() || null,
      phone: formData.get("phone")?.toString() || "",
      email: formData.get("email")?.toString() || "",
      equipment_category: formData.get("equipment_category")?.toString() || "",
      machine_model: formData.get("machine_model")?.toString() || "",
      machine_serial_number: formData.get("machine_serial_number")?.toString() || null,
      warranty_status: formData.get("warranty_status")?.toString() || "",
      service_type: formData.get("service_type")?.toString() || "",
      urgency: formData.get("urgency")?.toString() || "standard",
      site_location: formData.get("site_location")?.toString() || "",
      site_address: formData.get("site_address")?.toString() || null,
      preferred_date: formData.get("preferred_date")?.toString() || null,
      issue_description: formData.get("issue_description")?.toString() || "",
      source_url: formData.get("source_url")?.toString() || "/services",
    };

    // 3. Canonical Zod validation
    const parsed = serviceBookingSchema.safeParse(rawData);
    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      const firstErrorMessage =
        Object.values(flattened)[0]?.[0] || "Please check all required service booking fields.";
      return {
        success: false,
        error: firstErrorMessage,
        fieldErrors: flattened,
      };
    }

    const data = parsed.data;

    // 4. Rate limiting & anonymized client IP hash
    let clientIp = "unknown";
    let ipHash: string | null = null;
    try {
      const headerList = await headers();
      clientIp = getClientIpFromHeaders(headerList);
      if (clientIp && clientIp !== "127.0.0.1") {
        ipHash = crypto.createHash("sha256").update(clientIp).digest("hex").slice(0, 32);
      }
    } catch {
      // Fallback when headers unavailable
    }

    const rateResult = await checkRateLimitAsync(
      `${clientIp}:service_booking`,
      RATE_LIMIT_PROFILES.PUBLIC_FORM
    );
    if (!rateResult.success) {
      return {
        success: false,
        error: "Too many service booking requests. Please wait a few minutes or call our service helpline directly.",
      };
    }

    // 5. Persist booking in Supabase
    const supabase = createSupabaseAdminClient();
    const { data: inserted, error: insertError } = await supabase
      .from("service_bookings")
      .insert({
        customer_name: data.customer_name,
        company_name: data.company_name || null,
        phone: data.phone,
        email: data.email,
        equipment_category: data.equipment_category,
        machine_model: data.machine_model,
        machine_serial_number: data.machine_serial_number || null,
        warranty_status: data.warranty_status,
        service_type: data.service_type,
        urgency: data.urgency,
        site_location: data.site_location,
        site_address: data.site_address || null,
        preferred_date: data.preferred_date || null,
        issue_description: data.issue_description,
        status: "new",
        source_url: data.source_url || "/services",
        ip_hash: ipHash,
      })
      .select("booking_code")
      .single();

    if (insertError) {
      console.error("[Service Booking Action] Supabase insert failed:", insertError.message);
      return {
        success: false,
        error:
          "We could not schedule your service visit right now. Please call our service desk on +91 98677 32204.",
      };
    }

    try {
      revalidateTag(TAGS.serviceBookings, "max");
    } catch {
      // Ignore uninitialized tag cache
    }

    const isWarranty = data.warranty_status === "under_warranty";
    return {
      success: true,
      bookingCode: inserted?.booking_code || "SRV-CONFIRMED",
      warrantyStatus: data.warranty_status,
      message: isWarranty
        ? "Service engineer dispatch requested under Warranty Coverage. Engineer visit & service labor are FREE (spare parts excluded, quoted only if replacement is required)."
        : "Service engineer dispatch requested. Our field service coordinator will contact you within 2 hours to confirm engineer arrival and transparent spare/service estimates.",
    };
  } catch (err: unknown) {
    console.error("[Service Booking Action] Unexpected error:", err);
    return {
      success: false,
      error:
        "An unexpected error occurred while booking your service visit. Please try again or call +91 98677 32204.",
    };
  }
}
