import { NextRequest } from "next/server";
import { authenticateUsersApiRequest, getUsersCorsHeaders, usersApiJson } from "@/lib/api/users-auth";
import { createManagedUserAccount } from "@/lib/data/users/user-create";
import { checkRateLimitAsync, RATE_LIMIT_PROFILES } from "@/lib/security/rate-limiter";
import { revalidatePath } from "next/cache";

export async function OPTIONS(request: NextRequest) {
  return new Response(null, {
    status: 204,
    headers: getUsersCorsHeaders(request, "POST, OPTIONS"),
  });
}

/**
 * POST /api/users
 * Fast, authenticated server-side user creation endpoint using `auth.admin.createUser`
 * with O(1) indexed uniqueness checks and automatic profile/supervisor/audit sync.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const rl = await checkRateLimitAsync(`${ip}:api:users:create`, RATE_LIMIT_PROFILES.MUTATION_API);
    if (!rl.success) {
      return usersApiJson(
        { error: "Too many requests. Please wait a moment before trying again." },
        { status: 429, request, methods: "POST, OPTIONS" }
      );
    }

    const auth = await authenticateUsersApiRequest(request);
    if (!auth) {
      return usersApiJson(
        { error: "Unauthorized: Valid active session required." },
        { status: 401, request, methods: "POST, OPTIONS" }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return usersApiJson(
        { error: "Invalid JSON request body." },
        { status: 400, request, methods: "POST, OPTIONS" }
      );
    }

    const result = await createManagedUserAccount(auth.adminSupabase, auth.caller, {
      full_name: String(body.full_name || ""),
      email: String(body.email || ""),
      phone: String(body.phone || ""),
      password: typeof body.password === "string" ? body.password : undefined,
      role: String(body.role || "operator"),
      status: body.status === "pending" ? "pending" : "active",
      street: typeof body.street === "string" ? body.street : null,
      city: String(body.city || ""),
      district: String(body.district || ""),
      state: String(body.state || ""),
      state_id:
        typeof body.state_id === "number" || typeof body.state_id === "string"
          ? body.state_id
          : null,
      supervisor_id: typeof body.supervisor_id === "string" ? body.supervisor_id : null,
      machine_category: typeof body.machine_category === "string" ? body.machine_category : null,
      monthly_salary:
        typeof body.monthly_salary === "number" || typeof body.monthly_salary === "string"
          ? body.monthly_salary
          : null,
      shift_start_time: typeof body.shift_start_time === "string" ? body.shift_start_time : null,
      shift_end_time: typeof body.shift_end_time === "string" ? body.shift_end_time : null,
      shift_time: typeof body.shift_time === "string" ? body.shift_time : null,
      aadhaar_number: typeof body.aadhaar_number === "string" ? body.aadhaar_number : null,
      license_number: typeof body.license_number === "string" ? body.license_number : null,
    });

    if (result.error) {
      return usersApiJson(
        { error: result.error, code: result.code },
        { status: result.status ?? 400, request, methods: "POST, OPTIONS" }
      );
    }

    revalidatePath("/users");

    return usersApiJson(
      {
        success: true,
        message: result.message,
        user: result.user,
        generatedPassword: result.generatedPassword,
      },
      { status: 201, request, methods: "POST, OPTIONS" }
    );
  } catch (error) {
    console.error("[POST /api/users] Unhandled error:", error);
    return usersApiJson(
      { error: "Internal server error while creating user." },
      { status: 500, request, methods: "POST, OPTIONS" }
    );
  }
}
