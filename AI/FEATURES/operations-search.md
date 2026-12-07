# Operations Log Search — Canonical Semantics

Status: implemented (Web + Native + export), Dev migration applied.
Owner: `@reachinternational/utils` `src/search.ts`.

## One rule set

| Rule | Value |
|---|---|
| Fields | `remarks`, `location`, `shift`, `shift_code`, plus resolved `machine_id`, `operator_id`, `client_id` |
| Boolean | The term is OR-ed across every field (legacy entity `in.(...)` lists preserved) |
| Case | Case-insensitive via SQL `ILIKE`; diacritics are **not** folded |
| Minimum length | 2 characters after normalisation; blank / 1-char / whitespace-only is a no-op |
| Whitespace | Runs collapse to one space; newlines/tabs/control chars become spaces |
| Escaping | `,` `(` `)` `"` `\\` `%` `_` `*` are replaced with spaces, never interpolated into PostgREST or LIKE |
| Ranking | None (no relevance ordering); results keep the existing date/sort order |
| Paging | Unchanged keyset/range paging and exact counts |

Shared helpers: `normalizeOperationsSearchTerm`, `operationsSearchPattern`,
`buildOperationsSearchOrClause`, `OPERATIONS_SEARCH_MIN_LENGTH`,
`OPERATIONS_SEARCH_CANDIDATE_LIMIT`.

## Consumers

- Web log views: `apps/web/lib/data/operations/operations-search.ts` (cached entity resolution) →
  `operations-{operator,machine,client}-logs.ts`.
- Web legacy page query: `apps/web/lib/queries/operators.ts` `getOperationsLogsPage` (3×50 cap removed,
  `searchTruncated` returned).
- Web export/print: `apps/web/lib/operations/export-filters.ts` (shared normaliser; view `search_text` now
  includes `shift`/`shift_code` via migration 279).
- Native operator history: `apps/mobile/lib/hooks/useOperationsData.ts` (same builder + same entity
  lookups; previously direct-columns-only).
- Native export: `apps/mobile/lib/queries/operationsExport.ts` (sanitises through the same normaliser).

## Evidenced plans (Dev, `vlmxciuogczumumrwyot`, 20 000 synthetic rows)

Before the shift trigram indexes (remarks/location indexed, shift/shift_code not):

```
Seq Scan on bench_logs  (cost=0.00..797.00 rows=6) (actual time=90.401..90.406 rows=1)
  Filter: ((remarks ~~* '%bench pump 19999%') OR (location ~~* ...) OR (shift ~~* ...) OR (shift_code ~~* ...))
  Rows Removed by Filter: 19999
  Execution Time: 90.435 ms
```

After migration 280 (four GIN trigram indexes):

```
Bitmap Heap Scan on bench_logs  (cost=199.23..205.88 rows=6) (actual time=1.359..1.361 rows=1)
  Recheck Cond: (remarks ~~* ... OR location ~~* ... OR shift ~~* ... OR shift_code ~~* ...)
  ->  BitmapOr
        ->  Bitmap Index Scan on bench_remarks_trgm      (rows=11)
        ->  Bitmap Index Scan on bench_location_trgm
        ->  Bitmap Index Scan on bench_shift_trgm
        ->  Bitmap Index Scan on bench_shift_code_trgm
  Execution Time: 1.405 ms
```

The real 117-row Dev table still chooses a seq scan (0.6 ms) because it is below the index crossover;
that is correct planner behaviour. Broad terms (e.g. "Pune", 65 matches) scan the 20k rows once and
encode `BitmapOr` only when selective.

## Index rationale

Already present: `idx_mhl_remarks_trgm`, `idx_mhl_location_trgm`, machine
`machine_id/model/serial_number` trigram, `clients.company_name/code` trigram, `users.full_name`
trigram. Added in migration 280: `idx_mhl_shift_trgm`, `idx_mhl_shift_code_trgm` — without them the
OR cannot use a BitmapOr (90 ms seq scan at 20k). `search_text` on the export view is a computed
expression over four joined tables and **cannot** be indexed; export still filters through it and is
bounded by the existing 5 000-row preview + explicit `truncated` flag.

## Verification

- `packages/utils/src/operations-search.test.ts` — 7 tests: blank no-op, 2-char minimum, whitespace
  collapse, injection payload, field parity, id de-duplication.
- Live Dev REST: `Pune` → 65 matches, 65 rows returned with a 1000-row range (no 50 cap);
  injection payload `x,remarks.ilike.%zzz%),location.ilike.%zzz%"\npa(ren)` → HTTP 200, 0 rows,
  normalised to `x remarks.ilike. zzz location.ilike. zzz pa ren`.
- `getOperationsExportLogsAction` keeps `OPERATIONS_EXPORT_PREVIEW_ROWS = 5 000` + `truncated`.
