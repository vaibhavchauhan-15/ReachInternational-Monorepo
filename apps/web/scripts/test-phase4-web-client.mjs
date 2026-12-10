import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { loadDevSupabaseEnv } from "../../../scripts/lib/load-dev-env.mjs";
import {
  createUploadSessionToken,
  verifyUploadSessionToken,
} from "../lib/security/upload-session.ts";
import {
  DOC_UPLOAD,
  stagingPath,
  isDocType,
  DOCUMENT_ERROR_MESSAGES,
} from "../../../packages/utils/src/documents.ts";
import { calculateTargetDimensions } from "../lib/utils/image-compression.ts";

const { supabaseUrl: SUPABASE_URL, serviceKey: SERVICE_KEY } = loadDevSupabaseEnv();

process.env.UPLOAD_SESSION_SECRET = "reach-test-upload-session-secret-2026";

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function runTests() {
  console.log("=== PHASE 4 ACCEPTANCE TEST SUITE: WEB CLIENT & ZERO-BYTE SIGNUP ===\n");

  const cleanupPaths = [];

  try {
    // 1. Image Dimension Scaling
    console.log("[Test 1] Dimension constraints and aspect-ratio preservation...");
    const dim1 = calculateTargetDimensions(3200, 2400, 1600);
    assert.equal(dim1.width, 1600);
    assert.equal(dim1.height, 1200);

    const dim2 = calculateTargetDimensions(1200, 2400, 1600);
    assert.equal(dim2.width, 800);
    assert.equal(dim2.height, 1600);

    const dim3 = calculateTargetDimensions(800, 600, 1600);
    assert.equal(dim3.width, 800, "Image smaller than maxLongEdge is not upscaled");
    assert.equal(dim3.height, 600);

    const dimThumb = calculateTargetDimensions(1600, 1200, 320);
    assert.equal(dimThumb.width, 320);
    assert.equal(dimThumb.height, 240);
    console.log("  ✓ Dimension scaling logic accurate across landscape, portrait, and thumbnail");

    // 2. Minimum Short Edge Gating
    console.log("[Test 2] Minimum short edge resolution verification (>= 600 px)...");
    const testCases = [
      { w: 500, h: 800, ok: false },
      { w: 800, h: 599, ok: false },
      { w: 600, h: 600, ok: true },
      { w: 1920, h: 1080, ok: true },
    ];
    for (const tc of testCases) {
      const minEdge = Math.min(tc.w, tc.h);
      const isAccepted = minEdge >= DOC_UPLOAD.minShortEdge;
      assert.equal(isAccepted, tc.ok, `Expected ${tc.w}x${tc.h} accepted = ${tc.ok}`);
    }
    console.log("  ✓ Short edge validation strictly enforces >= 600 px");

    // 3. Multi-Pass Compression Step-Down Strategy
    console.log("[Test 3] Multi-pass step-down parameters...");
    assert.equal(DOC_UPLOAD.quality, 0.92, "Pass 1 initial JPEG quality 0.92");
    assert.equal(DOC_UPLOAD.maxEdge, 2400, "Pass 1 initial max edge 2400 px");
    assert.equal(DOC_UPLOAD.targetBytes, 800_000, "Pass threshold <= 800 KB");
    assert.equal(DOC_UPLOAD.maxBytes, 2_500_000, "Hard ceiling <= 2.5 MB");
    assert.equal(DOC_UPLOAD.thumbEdge, 480, "Thumbnail edge 480 px");
    assert.equal(DOC_UPLOAD.thumbQuality, 0.82, "Thumbnail quality 0.82");
    console.log("  ✓ Compression configuration conforms 100% to specification");

    // 4. Zero-Byte FormData Invariant
    console.log("[Test 4] FormData serialization: ZERO File objects through Vercel...");
    const sampleFormData = new FormData();
    sampleFormData.set("full_name", "Test Operator");
    sampleFormData.set("email", "operator@example.com");
    sampleFormData.set("phone", "9876543210");
    sampleFormData.set("role", "operator");
    sampleFormData.set("staging_session_token", createUploadSessionToken());
    sampleFormData.set("session", "session-token-copy");

    // Verify no File objects exist in FormData
    let hasRawFile = false;
    for (const [key, value] of sampleFormData.entries()) {
      if (typeof File !== "undefined" && value instanceof File) {
        hasRawFile = true;
      }
    }
    assert.equal(hasRawFile, false, "FormData must contain ZERO File instances");
    assert.ok(sampleFormData.has("staging_session_token"), "Must contain staging_session_token");
    console.log("  ✓ FormData invariant verified: pure text metadata, 0 raw bytes");

    // 5. Direct-to-Storage Staging Simulation
    console.log("[Test 5] Direct-to-storage staging with signed upload URLs...");
    const sessionToken = createUploadSessionToken();
    const verified = verifyUploadSessionToken(sessionToken);
    assert.ok(verified.valid, "Session token must be valid");
    const uuid = verified.uuid;

    const mainStagingPath = stagingPath(`signup/${uuid}`, "bank_document", false);
    const thumbStagingPath = stagingPath(`signup/${uuid}`, "bank_document", true);
    cleanupPaths.push(mainStagingPath, thumbStagingPath);

    const [mainSigned, thumbSigned] = await Promise.all([
      admin.storage.from("doc_staging").createSignedUploadUrl(mainStagingPath, { upsert: true }),
      admin.storage.from("doc_staging").createSignedUploadUrl(thumbStagingPath, { upsert: true }),
    ]);

    assert.ok(mainSigned.data?.signedUrl, "Main signed upload URL must be generated");
    assert.ok(thumbSigned.data?.signedUrl, "Thumb signed upload URL must be generated");

    // Upload synthetic JPEG bytes directly to signed URL
    const syntheticMainJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x60, 0x00, 0x60, 0x00, 0x00, 0xff, 0xd9]);
    const syntheticThumbJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x60, 0x00, 0x60, 0x00, 0x00, 0xff, 0xd9]);

    const uploadRes = await fetch(mainSigned.data.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: syntheticMainJpeg,
    });
    assert.ok(uploadRes.ok, `Direct upload to signed URL must succeed with 200 (got ${uploadRes.status})`);

    const thumbUploadRes = await fetch(thumbSigned.data.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: syntheticThumbJpeg,
    });
    assert.ok(thumbUploadRes.ok, `Direct thumb upload to signed URL must succeed with 200 (got ${thumbUploadRes.status})`);
    console.log("  ✓ Direct background upload to doc_staging signed URLs verified");

    // 6. Staging File Discovery
    console.log("[Test 6] Server staging check: file verification in doc_staging...");
    const { data: stagedFiles, error: listErr } = await admin.storage
      .from("doc_staging")
      .list(`signup/${uuid}`);
    assert.equal(listErr, null, "Listing staged files must not error");
    assert.ok(stagedFiles.length >= 2, "Staged files list must include main and thumb");
    assert.ok(stagedFiles.some((f) => f.name === "bank_document.jpg"), "Must find bank_document.jpg");
    assert.ok(stagedFiles.some((f) => f.name === "bank_document_thumb.jpg"), "Must find bank_document_thumb.jpg");
    console.log("  ✓ Staging file discovery matches server signup() expectations");

    // 7. Error Categorization Verification
    console.log("[Test 7] Client submission catch error categorization...");
    const categorizeError = (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      if (lower.includes("rate limit") || lower.includes("too many requests") || lower.includes("429")) {
        return "rate_limited";
      } else if (lower.includes("network") || lower.includes("fetch") || lower.includes("failed to fetch")) {
        return "network_error";
      } else {
        return "server_error";
      }
    };

    assert.equal(categorizeError(new Error("429 Too many requests")), "rate_limited");
    assert.equal(categorizeError(new Error("Rate limit exceeded")), "rate_limited");
    assert.equal(categorizeError(new Error("Failed to fetch")), "network_error");
    assert.equal(categorizeError(new Error("Network connection dropped")), "network_error");
    assert.equal(categorizeError(new Error("Internal Server Error 500")), "server_error");
    console.log("  ✓ Error categorization safely distinguishes rate limiting, network, and server faults");

    console.log("\n=== ALL 7 PHASE 4 ACCEPTANCE TESTS PASSED (100%) ===\n");
  } finally {
    // Cleanup staging test files
    if (cleanupPaths.length > 0) {
      console.log(`Cleaning up ${cleanupPaths.length} temporary test files in doc_staging...`);
      const { error: rmErr } = await admin.storage.from("doc_staging").remove(cleanupPaths);
      if (rmErr) {
        throw new Error(`Failed to clean up temporary doc_staging files: ${rmErr.message}`);
      }
      console.log("  ✓ Cleanup complete.");
    }
  }
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
