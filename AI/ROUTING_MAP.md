# Routing Map — ReachInternational

## Public Routes
| Route | Page File | Access | Description |
|---|---|---|---|
| `/` | `app/(marketing)/page.tsx` | Public | Marketing Landing Page (Hero, AWP/MHE Fleet, OEMs, Clients, Industries, Quote CTA) |
| `/about` | `app/(marketing)/about/page.tsx` | Public | Company overview, mission/vision/values, safety standards & leadership |
| `/services` | `app/(marketing)/services/page.tsx` | Public | After-sales service details, warranty policy (free labor, parts excluded) & service engineer booking |
| `/equipment` | `app/(marketing)/equipment/page.tsx` | Public | Public AWP & MHE equipment catalogue |
| `/equipment/[...slug]` | `app/(marketing)/equipment/[...slug]/page.tsx` | Public | Equipment segment/category listings and individual model specifications |
| `/contact` | `app/(marketing)/contact/page.tsx` | Public | Rental & Sales contact desks and FAQs |
| `/careers` | `app/(marketing)/careers/page.tsx` | Public | Public careers listings (`[slug]`, `[slug]/apply`, `apply/success`, `preview/[token]`) |
| `/request-a-quote` | `app/(marketing)/request-a-quote/page.tsx` | Public (ISR `3600s`) | Multi-item commercial RFQ submission form (client URL prefill via `useSearchParams`) |
| `/download-app` | `app/(marketing)/download-app/page.tsx` | Public (ISR `3600s`) | Dedicated Android mobile app (`Reach Ops`, `com.reachinternational.app`) landing page & Google Play CTA |
| `/login` | `app/login/page.tsx` | Public | User authentication login page |
| `/signup` | `app/signup/page.tsx` | Public | User registration & onboarding |
| `/forgot-password` | `app/forgot-password/page.tsx` | Public | Password recovery request & link generation |
| `/reset-password` | `app/reset-password/page.tsx` | Public | Password reset completion |
| `/privacy` | `app/privacy/page.tsx` | Public | Enterprise data protection & privacy policy |
| `/terms` | `app/terms/page.tsx` | Public | Fleet operations terms of service & equipment custody |
| `/account-deletion-guide` | `app/account-deletion-guide/page.tsx` | Public | Statutory compliance guide & warnings prior to account deletion |
| `/delete-account` | `app/delete-account/page.tsx` | Public | Self-service account deletion request portal |
| `/onboarding` | `app/onboarding/page.tsx` | Authenticated | Profile completion gate for new users |

## Edge Redirects & Error Boundaries
- **Edge `next.config.ts` Permanent/Temporary Redirects**: `/signin` → `/login`, `/account-deletion` & `/account-deletion/guide` → `/account-deletion-guide`, `/hr` → `/payroll`, `/home` → `/dashboard`, `/user` → `/users`, `/machine` → `/machines`, `/operation` → `/operations`, `/client` → `/clients`, `/setting` & `/setting/:slug*` → `/settings`, `/settings/{notifications,preferences,prefrence,accounts,about}` → `/settings/{notification,preference,account,aboutapp}` (plus `preferences/:path*`, `accounts/:path*`, `about/:path*`), `/service` → `/services`, `/industries` & `/industries/:slug*` → `/#industries`, `/admin/marketing/equipment/*` → `/marketing/equipment/*`.
- **Single-Hop `proxy.ts` Alias & Deprecated Redirects**: Unauthenticated protected/deprecated paths redirect directly to `/login`; unauthorized roles redirect directly to `roleHome`; authorized aliases redirect in 1 hop (`/rfq*` & `/admin` & `/admin/sales` → `/admin/sales/rfq`, `/dashboard/logs*` → `/operations`, `/hiring` → `/hiring/jobs`, `/marketing` → `/marketing/equipment`, deprecated routes like `/notifications` & `/notification` → `roleHome`).
- **404 / 403 / Error Boundaries**: Context-aware root `app/not-found.tsx` (public Home `/` + `/equipment` vs authenticated `/dashboard`), in-shell `app/(app)/not-found.tsx`, `app/forbidden.tsx` & `app/(app)/forbidden.tsx` (`experimental.authInterrupts: true`), and segment `error.tsx` boundaries across `(marketing)` and `(app)`.

## Authenticated App Routes `(app)`
All routes inside `(app)` require an active session and inherit layout from `app/(app)/layout.tsx`.

| Route | Page File | Allowed Roles | Primary Purpose |
|---|---|---|---|
| `/dashboard` | `app/(app)/dashboard/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `hr`, `operator`, `sales`, `marketing` | Role-scoped Home dashboard overview, KPIs & fleet statistics |
| `/machines` | `app/(app)/machines/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `operator` | Fleet machinery directory, 24h shift assignments, HMR logs |
| `/machines/[...id]` | `app/(app)/machines/[...id]/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `operator` | Machine detail (supports multi-segment codes like `M/C-0001`), personnel assignments, HMR history |
| `/clients` | `app/(app)/clients/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `sales` | Client CRM directory, site locations, deployments, compliance info |
| `/clients/[id]` | `app/(app)/clients/[id]/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor` (assigned), `sales` | Client detail overview, fleet, assignments & running logs |
| `/operations` | `app/(app)/operations/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `operator` | Today's shift log monitor (management) & operator single-shift fast entry |
| `/operations/logsheeteditor` | `app/(app)/operations/logsheeteditor/page.tsx` | `super_admin`, `admin` | Desktop Monthly Machine Logsheet Editor for shift/HMR batch reconciliation |
| `/running-logs` | `app/(app)/running-logs/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `hr` | Daily running hour logs summary, machine/client/operator views & exports (Operator disallowed) |
| `/users` | `app/(app)/users/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `hr` | Employee & account management |
| `/users/[id]` | `app/(app)/users/[id]/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `hr` (or self) | Employee profile, KYC documents, assignments & running telemetry |
| `/approvals` | `app/(app)/approvals/page.tsx` | `super_admin`, `admin` | Universal queue for document verification, registrations, and profile changes |
| `/attendance` | `app/(app)/attendance/page.tsx` | `super_admin`, `admin`, `hr`, `manager`, `supervisor`, `operator` | Attendance tracking & monthly muster overview |
| `/attendance/[userId]` | `app/(app)/attendance/[userId]/page.tsx` | `super_admin`, `admin`, `hr`, `manager`, `supervisor` (or self) | Individual daily attendance calendar & punch telemetry |
| `/payroll` | `app/(app)/payroll/page.tsx` | `super_admin`, `admin`, `hr` | Operator monthly salary & overtime compensation |
| `/audit` | `app/(app)/audit/page.tsx` | `super_admin`, `admin`, `manager` | Immutable security audit logs, state mutations, before/after diffs |
| `/audit/[id]` | `app/(app)/audit/[id]/page.tsx` | `super_admin`, `admin`, `manager` | Detailed audit log event view |
| `/hiring/jobs` | `app/(app)/hiring/jobs/page.tsx` | `super_admin`, `admin`, `hr`, `manager` | Job requisition directory (`new`, `[id]`, `[id]/edit`) |
| `/hiring/applications` | `app/(app)/hiring/applications/page.tsx` | `super_admin`, `admin`, `hr`, `manager` | Candidate application queue, stage updates & resume review |
| `/admin/sales/rfq` | `app/(app)/admin/sales/rfq/page.tsx` | `super_admin`, `admin`, `sales` | Sales RFQ workbench (`[id]`, `clients`, `new`, `settings`) |
| `/marketing/equipment` | `app/(app)/marketing/equipment/page.tsx` | `super_admin`, `admin`, `manager`, `marketing` | Equipment Fleet catalog management (`enquiries`, `new`, `settings`, `[id]`) |
| `/profile` | `app/(app)/profile/page.tsx` | All authenticated roles | User profile hub (`documents`, `edit`) |
| `/settings` | `app/(app)/settings/page.tsx` | All authenticated roles | Categorized settings hub (`account` + `change-password`/`forgot-password`/`change-email`, `notification`, `preference` + `font-size`, `aboutapp` + `whats-new`/`about-us`/`app-info`/`cookies`/`support`) |

## Canonical & Domain Roles
1. `super_admin`: Full platform control, security governance, user administration.
2. `admin`: Global organizational management, fleet & client administration, user management.
3. `manager`: Operations & business oversight, fleet management, client contracts, running hour logs.
4. `supervisor`: Field site supervision, machine HMR entry, operator assignment management.
5. `hr`: Human resources, personnel lifecycle, profile change requests, user records, payroll.
6. `operator`: Daily machine operation, HMR meter logging (`/operations`), shift execution.
7. `sales`: Quote Request (RFQ) workbench (`/admin/sales/rfq/*`) and Client directory access (`/clients`).
8. `marketing`: Equipment Fleet catalog publishing, specifications, media, documents, and enquiry management (`/marketing/equipment/*`).
