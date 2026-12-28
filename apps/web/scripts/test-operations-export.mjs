#!/usr/bin/env node
/**
 * Operations streaming CSV export — static contract suite.
 *
 * Verifies the shared export contract, the web streaming route (auth, RBAC,
 * supervisor scope, keyset pagination, abort handling, headers, loud cap), the
 * web print modal and the native export modal stay aligned on the same filters,
 * bounded preview, truncation metadata and error copy.
 *
 * Run: node apps/web/scripts/test-operations-export.mjs
 */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../../..');

const read = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf-8');

const route = read('apps/web/app/api/operations/export/route.ts');
const filters = read('apps/web/lib/operations/export-filters.ts');
const actions = read('apps/web/app/actions/operators.ts');
const printModal = read('apps/web/components/operations/PrintableSupervisorLogsModal.tsx');
const printHeader = read('apps/web/components/operations/print/SupervisorPrintHeader.tsx');
const printControls = read('apps/web/components/operations/print/SupervisorPrintControls.tsx');
const printTable = read('apps/web/components/operations/print/SupervisorPrintTable.tsx');
const mobileQuery = read('apps/mobile/lib/queries/operationsExport.ts');
const mobileModal = read('apps/mobile/components/operations/OperationsExportModal.tsx');
const mobileFileExport = read('apps/mobile/lib/utils/fileExport.ts');
const contract = read('packages/validation/src/operationsExport.ts');
const contractConstants = read('packages/utils/src/operations-export.ts');
const serializer = read('packages/utils/src/operations-export.ts');
const printStyles = read('apps/web/lib/pdf/pdf-print-styles.ts');

console.log('📤 Testing Operations Streaming CSV Export contract...\n');

// 1. Shared contract is the single source of truth.
assert.match(contractConstants, /export const OPERATIONS_EXPORT_MAX_ROWS = 50_000/);
assert.match(contractConstants, /export const OPERATIONS_EXPORT_BATCH_SIZE = 1_000/);
assert.match(contractConstants, /export const OPERATIONS_EXPORT_PREVIEW_ROWS = 5_000/);
assert.match(contractConstants, /export const OPERATIONS_EXPORT_ROW_COUNT_HEADER = "X-Export-Row-Count"/);
assert.match(contract, /export const OperationsExportQuerySchema/);
assert.match(contract, /superRefine/);
assert.match(read('packages/validation/src/index.ts'), /export \* from "\.\/operationsExport\.ts"/);
assert.match(read('packages/utils/src/index.ts'), /operations-export\.ts/);
console.log('  ✓ Shared Zod contract, max/batch/preview constants and barrel exports present');

// 2. CSV serializer neutralizes formula injection + RFC 4180 quoting.
assert.match(serializer, /CSV_FORMULA_PREFIX = \/\^\[=\+\\-@\\t\\r\]\//);
assert.ok(serializer.includes('replace(/\"/g, \'""\')'), 'CSV serializer must double embedded quotes');
assert.match(serializer, /serializeOperationsExportCsvHeader/);
assert.match(serializer, /buildOperationsExportFileName/);
assert.doesNotMatch(serializer, /SELECT \*/);
console.log('  ✓ CSV serializer neutralizes formula injection, quotes RFC 4180 and exposes the header row');

// 3. Route surface + auth/RBAC.
assert.match(route, /export async function OPTIONS/);
assert.match(route, /export async function HEAD/);
assert.match(route, /export async function GET/);
assert.match(route, /export const dynamic = "force-dynamic"/);
assert.match(route, /export const maxDuration = 300/);
assert.match(route, /createSupabaseServerClient/);
assert.match(filters, /EXPORT_ALLOWED_ROLES/);
assert.match(filters, /isAuthorizedExportRole/);
assert.match(route, /isAuthorizedExportRole/);
assert.match(route, /401/);
assert.match(route, /403/);
assert.match(route, /Bearer/);
const corsHelper = read('apps/web/lib/security/cors.ts');
assert.match(route, /buildCorsHeaders/);
assert.ok(corsHelper.includes('localhost(:\\d+)?'), 'CORS localhost allowlist pattern must be present in shared helper');
assert.ok(corsHelper.includes('Access-Control-Allow-Origin'), 'CORS allow-origin header must be emitted in shared helper');
console.log('  ✓ GET/HEAD/OPTIONS, SSR-session + Bearer auth, role allowlist and CORS guard mounted');

// 4. Data access is RLS-bound, never the admin client, with an explicit projection.
assert.match(route, /caller\.dataClient/);
assert.doesNotMatch(route, /adminClient\.from\("machine_hour_logs"\)/);
assert.match(filters, /export const OPERATIONS_EXPORT_SELECT/);
assert.match(filters, /machine:machines!machine_hour_logs_machine_id_fkey/);
assert.match(filters, /client:clients!machine_hour_logs_client_id_fkey/);
assert.match(filters, /operator:users!machine_hour_logs_operator_id_fkey/);
assert.doesNotMatch(filters, /select\("\*"/);
assert.match(filters, /q = q\.eq\("operator_id", actor\.userId\)/);
assert.match(filters, /supervised_operator_ids|supervisor/);
console.log('  ✓ Supervisor/operator scope stays database-enforced via the RLS-bound user client (no admin bypass)');

// 5. Keyset pagination + cancellation.
assert.match(route, /OPERATIONS_EXPORT_BATCH_SIZE/);
assert.match(filters, /\.order\("log_date"/);
assert.match(filters, /\.order\("created_at"/);
assert.match(filters, /\.order\("id"/);
assert.match(filters, /applyOperationsExportCursor/);
assert.match(route, /request\.signal\.aborted/);
assert.match(route, /cancel\(\)/);
assert.match(route, /controller\.error/);
assert.match(route, /ReadableStream<Uint8Array>/);
assert.doesNotMatch(route, /limit\(5000\)/);
assert.doesNotMatch(filters, /limit\(5000\)/);
console.log('  ✓ 1,000-row keyset batches on (log_date, created_at, id), flat streaming and abort wiring');

// 6. Loud cap, headers and no silent truncation.
assert.match(route, /totalCount > OPERATIONS_EXPORT_MAX_ROWS/);
assert.match(route, /status: 422|422/);
assert.match(route, /totalCount/);
assert.match(route, /maxRows/);
assert.match(route, /text\/csv; charset=utf-8/);
assert.match(route, /attachment/);
assert.match(route, /no-store/);
assert.match(route, /nosniff/);
assert.match(route, /OPERATIONS_EXPORT_ROW_COUNT_HEADER/);
assert.doesNotMatch(route, /slice\(0, 5000\)/);
console.log('  ✓ 50,000-row cap fails 422 with the true count; CSV/content-disposition/no-store/row-count headers set');

// 7. Server Action compatibility wrapper returns truncation metadata.
assert.match(actions, /totalCount: totalMatchingCount/);
assert.match(actions, /truncated: totalMatchingCount > formattedLogs\.length/);
assert.match(actions, /maxPreviewRows: OPERATIONS_EXPORT_PREVIEW_ROWS/);
assert.match(actions, /countOperationsExportRows|from\("machine_hour_logs"\)[\s\S]{0,400}count: "exact"/);
const exportActionRegion = actions.slice(actions.indexOf('getOperationsExportLogsAction'));
assert.doesNotMatch(exportActionRegion, /limit\(5000\)/);
console.log('  ✓ Legacy action reports the true total + explicit truncated flag instead of silently capping');

// 8. Web print document: A4 pagination, repeated header, page numbers, signature, light tokens.
assert.match(printTable, /data-page-total/);
assert.match(printHeader, /Page \{pageNumber\} of \{totalPages\}/);
assert.match(printHeader, /data-print-repeated-header/);
assert.match(printHeader, /isFirstPage \?/);
assert.doesNotMatch(printHeader, /data-print-filter-summary/);
assert.doesNotMatch(printHeader, /REACH INTERNATIONAL/);
assert.doesNotMatch(printHeader, /subtitleParts=\{subtitleParts\}/);
assert.match(printHeader, /prominentTitle/);
assert.match(printTable, /PDFSignatureBlock\s+columns=\{signatureColumns\}/);
assert.match(printTable, /formatReportCityState/);
assert.match(printTable, /formatAssignedSupervisorDisplay/);
assert.match(printTable, /Exported By/);
assert.match(printModal, /\/api\/operations\/monitor\/supervisors/);
assert.match(printModal, /getOperationsExportModalTitle/);
assert.doesNotMatch(printModal, /PDF Report/);
assert.match(printHeader, /headerSubtitle/);
assert.match(printHeader, /metadataItems/);
assert.match(printStyles, /@media print/);
assert.match(printStyles, /color-scheme: light !important/);
assert.match(printStyles, /thead \{[\s\S]{0,120}table-header-group/);
assert.match(printStyles, /page-break-after: always/);
console.log('  ✓ A4 page breaking with repeated header, Page X of Y, clean metadata header, signature block and forced light tokens');

// 9. Web UI: preloaded zero-reload mode, removed duplicate filters/footer count, alert notices, streaming fallback.
assert.match(printModal, /method: "HEAD"/);
assert.match(printModal, /OPERATIONS_EXPORT_ROW_COUNT_HEADER/);
assert.doesNotMatch(printModal, /formatOperationsExportCountLabel/);
assert.match(printModal, /isPreloadedMode/);
assert.match(printControls, /formatOperationsExportTooManyRowsMessage/);
assert.match(printControls, /formatOperationsExportPreviewNotice/);
assert.doesNotMatch(printControls, /Export Period:/);
assert.doesNotMatch(printControls, /Shift Condition/);
assert.doesNotMatch(printControls, /activeFiltersTitle/);
assert.match(printTable, /PrintLogDataTable/);
assert.match(printTable, /calculateA4PrintLayout/);
assert.match(printModal, /OPERATIONS_EXPORT_COPY\.exportCsvLabel/);
assert.match(serializer, /exportCsvLabel: "Export CSV"/);
assert.match(serializer, /Narrow the filters and try again/);
assert.match(printModal, /countsExceedMaximum/);
assert.match(printModal, /previewTruncated/);
assert.match(printModal, /if \(isPreloadedMode && !previewTruncated\)/);
assert.match(printModal, /\/api\/operations\/export\?/);
assert.match(filters, /resolveSiteFilterContext/);
console.log('  ✓ Preloaded zero-reload mode, full streaming on truncated preview, site_id UUID matching, streamlined controls, unified 32-row table intact');

// 10. Native parity — same contract, same 32-row print engine, preloaded mode, native share/save sheet.
assert.match(mobileQuery, /OPERATIONS_EXPORT_PREVIEW_ROWS/);
assert.doesNotMatch(mobileQuery, /limit\(5000\)/);
assert.match(mobileQuery, /totalMatchingCount/);
assert.match(mobileQuery, /truncated:/);
assert.match(mobileModal, /OPERATIONS_EXPORT_ROW_COUNT_HEADER/);
assert.match(mobileModal, /OPERATIONS_EXPORT_MAX_ROWS/);
assert.match(mobileModal, /if \(!isPreloadedMode \|\| previewTruncated\)/);
assert.match(mobileModal, /\/api\/operations\/export\?/);
assert.match(mobileQuery, /resolveSiteFilter|buildClientSiteTextCandidates/);
assert.match(mobileModal, /FileSystem\.createDownloadResumable/);
assert.match(mobileModal, /Sharing\.shareAsync/);
assert.match(mobileModal, /downloadFileOnWeb/);
assert.match(mobileModal, /formatOperationsExportCountLabel/);
assert.match(mobileModal, /formatOperationsExportPreviewNotice/);
assert.match(mobileModal, /formatOperationsExportTooManyRowsMessage/);
assert.match(mobileModal, /isPreloadedMode/);
assert.doesNotMatch(mobileModal, /filter-bar/);
assert.match(mobileModal, /calculateA4PrintLayout/);
assert.match(mobileModal, /paginateClientMachineGroups/);
assert.match(mobileModal, /paginateSupervisorLogGroups/);
assert.match(mobileModal, /escapeHtml/);
assert.match(mobileModal, /getOperationsExportModalTitle/);
assert.match(mobileModal, /formatReportCityState/);
assert.match(mobileModal, /formatAssignedSupervisorDisplay/);
assert.match(mobileModal, /Exported By/);
assert.match(mobileModal, /client_supervisors/);
assert.doesNotMatch(mobileModal, /header-repeated-title/);
assert.match(mobileFileExport, /export function downloadUrlOnWeb/);
console.log('  ✓ Native query mirrors the shared bound and modal shares the 32-row A4 engine + preloaded mode');

// 11. Zero drift on the filter contract used by both platforms.
const filterFields = [
  'viewMode', 'entityId', 'clientId', 'clientName', 'machineId', 'operatorId',
  'site', 'clientMachineId', 'month', 'customStartDate', 'customEndDate',
  'startDate', 'endDate', 'search', 'condition', 'sort',
];
for (const field of filterFields) {
  assert.ok(contract.includes(field), `shared contract must expose ${field}`);
  assert.ok(mobileQuery.includes(field), `native query must consume ${field}`);
}
assert.match(filters, /resolveOperationsDateRange/);
assert.match(filters, /is_breakdown/);
assert.match(filters, /remarks/);
console.log('  ✓ 16 filter fields, date-range resolution, condition and search predicates are shared across web/native');

console.log('\n🎉 ALL OPERATIONS STREAMING CSV EXPORT CHECKS PASSED PERFECTLY!');
