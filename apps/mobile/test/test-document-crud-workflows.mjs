/**
 * Test Suite: Document Upload, Fetch, Replace & Delete Workflows Verification
 * Validates:
 * - Storage RLS lockdown (Migration 194 revokes direct client writes to user_files)
 * - Phase 7 doc_staging signed-URL pipeline in Profile (/(app)/profile & /(app)/profile/documents)
 * - Server-signed profile upload URLs (/api/documents/profile-upload-url) for ProfileEditForm & onboarding
 * - Web & Mobile parity across upload/delete storage boundaries
 */

import fs from 'fs';
import path from 'path';
import assert from 'assert';
import { fileURLToPath } from 'url';
import { resolveMigrationPath } from '../../../scripts/lib/migration-path.mjs';

const __filename = fileURLToPath(import.meta.url);
const mobileDir = path.resolve(path.dirname(__filename), '..');
const rootDir = path.resolve(mobileDir, '../..');

const documentsFile = fs.readFileSync(
  path.join(mobileDir, 'lib/documents.ts'),
  'utf8'
);

const mobileMyDocsSectionFile = fs.readFileSync(
  path.join(mobileDir, 'components/documents/MobileMyDocumentsSection.tsx'),
  'utf8'
);

const profileIndexFile = fs.readFileSync(
  path.join(mobileDir, 'app/(app)/profile/index.tsx'),
  'utf8'
);

const profileDocsFile = fs.readFileSync(
  path.join(mobileDir, 'app/(app)/profile/documents.tsx'),
  'utf8'
);

const utilsDocumentsFile = fs.readFileSync(
  path.join(rootDir, 'packages/utils/src/documents.ts'),
  'utf8'
);

const profileUploadRouteFile = fs.readFileSync(
  path.join(rootDir, 'apps/web/app/api/documents/profile-upload-url/route.ts'),
  'utf8'
);

const webUploadFile = fs.readFileSync(
  path.join(rootDir, 'apps/web/lib/upload.ts'),
  'utf8'
);

const webDocActionsFile = fs.readFileSync(
  path.join(rootDir, 'apps/web/app/actions/documents.ts'),
  'utf8'
);

const migration174File = fs.readFileSync(
  resolveMigrationPath('174_fix_user_documents_rls_and_storage_policies.sql', rootDir),
  'utf8'
);

const migration194File = fs.readFileSync(
  resolveMigrationPath('194_phase1_storage_and_document_foundation.sql', rootDir),
  'utf8'
);

console.log('[Test Suite]: Document Upload, Fetch, Replace & Delete Workflows Verification');

// 1. Storage & Database RLS Boundaries (Migrations 174 & 194)
assert(
  migration174File.includes('CREATE OR REPLACE FUNCTION public.upsert_user_document'),
  'Migration 174 provides atomic upsert_user_document RPC'
);
assert(
  migration174File.includes('CREATE OR REPLACE FUNCTION public.delete_user_document'),
  'Migration 174 provides atomic delete_user_document RPC'
);
assert(
  migration194File.includes('DROP POLICY IF EXISTS "Users manage own files in user_files" ON storage.objects'),
  'Migration 194 revokes direct authenticated client write policy on user_files'
);
console.log('  ✓ Storage RLS lockdown and RPC boundaries verified');

// 2. Shared Utility & Server-Signed Profile Upload URL Route
assert(
  utilsDocumentsFile.includes('export async function fetchProfileDocumentUploadUrl'),
  'packages/utils exports fetchProfileDocumentUploadUrl'
);
assert(
  utilsDocumentsFile.includes('/api/documents/profile-upload-url'),
  'fetchProfileDocumentUploadUrl targets /api/documents/profile-upload-url'
);
assert(
  profileUploadRouteFile.includes('createSupabaseAdminClient()'),
  'profile-upload-url route signs upload URLs using admin client'
);
assert(
  profileUploadRouteFile.includes('checkRateLimitAsync'),
  'profile-upload-url route enforces per-user rate limiting'
);
assert(
  profileUploadRouteFile.includes('.from("user_files")') &&
    profileUploadRouteFile.includes('.createSignedUploadUrl(storagePath'),
  'profile-upload-url issues scoped signed upload URLs in user_files'
);
assert(
  profileUploadRouteFile.includes('documents/${user.id}/'),
  'profile-upload-url scopes storage paths strictly to authenticated caller directory'
);
console.log('  ✓ Shared utility and /api/documents/profile-upload-url route verified');

// 3. apps/mobile/lib/documents.ts No Longer Writes Directly to user_files
assert(
  !documentsFile.includes("supabase.storage\n        .from('user_files')\n        .upload") &&
    !documentsFile.includes(".from('user_files').upload("),
  'documents.ts must never perform direct authenticated client uploads to user_files'
);
assert(
  !documentsFile.includes(".from('user_files').remove(") &&
    !documentsFile.includes(".from('user_files')\n        .remove"),
  'documents.ts must never call direct client storage remove on user_files'
);
assert(
  documentsFile.includes('uploadViaSignedProfileUrl') &&
    documentsFile.includes('fetchProfileDocumentUploadUrl') &&
    documentsFile.includes('uploadToSignedUrl'),
  'documents.ts streams onboarding/profile-edit binaries via server-signed URLs'
);
assert(
  documentsFile.includes("status: 'pending'") &&
    documentsFile.includes("verification_status: 'pending'"),
  'uploadUserDocumentDirect marks newly uploaded onboarding docs as pending (never client-verified)'
);
assert(
  documentsFile.includes("commonExts = ['png', 'jpg', 'jpeg', 'pdf', 'webp']"),
  'fetchUserDocuments retains self-healing alternate extension resolution'
);
assert(
  documentsFile.includes('signed_url: signedUrl'),
  'fetchUserDocuments returns signed_url property'
);
console.log('  ✓ apps/mobile/lib/documents.ts signed-URL upload and fetch verified');

// 4. Profile & My Documents Screens Use Phase 7 Pipeline via MobileMyDocumentsSection
assert(
  !profileIndexFile.includes('uploadUserDocumentDirect') &&
    !profileIndexFile.includes('deleteUserDocument'),
  'profile/index.tsx must not invoke legacy direct upload/delete helpers'
);
assert(
  profileIndexFile.includes('<MobileMyDocumentsSection'),
  'profile/index.tsx renders reusable MobileMyDocumentsSection component'
);
assert(
  profileIndexFile.includes('MOBILE_MY_DOCUMENTS_QUERY_KEY'),
  'profile/index.tsx invalidates MOBILE_MY_DOCUMENTS_QUERY_KEY on pull-to-refresh'
);
assert(
  profileDocsFile.includes('<MobileMyDocumentsSection'),
  'profile/documents.tsx renders shared MobileMyDocumentsSection component'
);
assert(
  mobileMyDocsSectionFile.includes('useMobileMyDocuments') &&
    mobileMyDocsSectionFile.includes('pickMobileDocumentImage') &&
    mobileMyDocsSectionFile.includes('MobileDocumentViewerModal'),
  'MobileMyDocumentsSection integrates Phase 7 compression, staging replacement, and viewer modal'
);
assert(
  mobileMyDocsSectionFile.includes('minHeight: 44') &&
    mobileMyDocsSectionFile.includes('minHeight: 48'),
  'MobileMyDocumentsSection enforces >= 44px touch targets'
);
assert(
  !mobileMyDocsSectionFile.includes('fontSize:'),
  'MobileMyDocumentsSection contains zero raw typography fontSize rules'
);
console.log('  ✓ Profile and My Documents screen parity & touch/typography compliance verified');

// 5. Web Parity (uploadFileWithProgress & deleteDocumentAction)
assert(
  webUploadFile.includes('bucket === "user_files"') &&
    webUploadFile.includes('fetchProfileDocumentUploadUrl'),
  'apps/web/lib/upload.ts routes user_files uploads through server-signed /api/documents/profile-upload-url'
);
assert(
  webDocActionsFile.includes('createSupabaseAdminClient'),
  'apps/web/app/actions/documents.ts uses admin client when deleting user_files objects'
);
console.log('  ✓ Web parity for server-signed upload and admin-scoped storage deletion verified');

console.log('\nResults: All Document Upload, Fetch, Replace & Delete workflow assertions verified successfully!');
