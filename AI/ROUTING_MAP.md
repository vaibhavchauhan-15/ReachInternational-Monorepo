# Routing Map — ReachInternational

## Public Routes
| Route | Page File | Access | Description |
|---|---|---|---|
| `/` | `app/page.tsx` | Public | SaaS Landing Page (Hero, Features, Pricing, Testimonials) |
| `/login` | `app/login/page.tsx` | Public | User authentication login page |
| `/signup` | `app/signup/page.tsx` | Public | User registration & onboarding |
| `/forgot-password` | `app/forgot-password/page.tsx` | Public | Password recovery request & link generation |
| `/privacy` | `app/privacy/page.tsx` | Public | Enterprise data protection & privacy policy |
| `/terms` | `app/terms/page.tsx` | Public | Fleet operations terms of service & equipment custody |
| `/account-deletion` | `app/account-deletion/page.tsx` | Public | Self-service account deletion request portal |
| `/onboarding` | `app/onboarding/page.tsx` | Authenticated | Profile completion gate for new users |

## Authenticated App Routes `(app)`
All routes inside `(app)` require an active session and inherit layout from `app/(app)/layout.tsx`.

| Route | Page File | Allowed Roles | Primary Purpose |
|---|---|---|---|
| `/dashboard` | `app/(app)/dashboard/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `hr`, `operator` | Operations overview, running metrics & fleet statistics |
| `/machines` | `app/(app)/machines/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `operator` | Fleet machinery directory, 24h shift assignments, HMR logs |
| `/machines/[id]` | `app/(app)/machines/[id]/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `operator` | Machine detail, 24h personnel assignments, HMR history, audit trail |
| `/clients` | `app/(app)/clients/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor` | Client CRM, site locations, equipment deployments, contact/tax info |
| `/operations` | `app/(app)/operations/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `operator` | Today's shift log monitor (management) & operator single-shift fast entry |
| `/running-logs` | `app/(app)/running-logs/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `hr` | Dedicated daily running hour logs summary, machine/client/operator historical views & exports (Operator strictly disallowed) |
| `/users` | `app/(app)/users/page.tsx` | `super_admin`, `admin`, `manager`, `supervisor`, `hr` | Employee & account management, approvals, profile change diffs |
| `/audit` | `app/(app)/audit/page.tsx` | `super_admin`, `admin`, `manager`, `hr` | Immutable security audit logs, state mutations, before/after diffs |
| `/audit/[id]` | `app/(app)/audit/[id]/page.tsx` | `super_admin`, `admin`, `manager`, `hr` | Detailed audit log event view & before/after JSON diff |
| `/hiring` | `app/(app)/hiring/page.tsx` | `super_admin`, `admin`, `hr` | Recruitment overview, active requisitions, applicant pipeline |
| `/hiring/jobs` | `app/(app)/hiring/jobs/page.tsx` | `super_admin`, `admin`, `hr` | Job requisition directory, lifecycle transitions, search & filters |
| `/hiring/jobs/new` | `app/(app)/hiring/jobs/new/page.tsx` | `super_admin`, `admin`, `hr` | Create new job posting |
| `/hiring/jobs/[id]` | `app/(app)/hiring/jobs/[id]/page.tsx` | `super_admin`, `admin`, `hr` | Job requisition details & attached applicants |
| `/hiring/jobs/[id]/edit` | `app/(app)/hiring/jobs/[id]/edit/page.tsx` | `super_admin`, `admin`, `hr` | Edit existing job requisition |
| `/hiring/applications` | `app/(app)/hiring/applications/page.tsx` | `super_admin`, `admin`, `hr` | Candidate application queue, stage updates & resume review |
| `/rfq` | `app/(app)/rfq/page.tsx` | `super_admin`, `admin`, `manager`, `sales` | Quote Requests landing redirect to `/admin/sales/rfq` |
| `/admin/sales/rfq` | `app/(app)/admin/sales/rfq/page.tsx` | `super_admin`, `admin`, `manager`, `sales` | Sales RFQ workbench & quote request list |
| `/admin/sales/rfq/[id]` | `app/(app)/admin/sales/rfq/[id]/page.tsx` | `super_admin`, `admin`, `manager`, `sales` | Quote request review, line items & workflow status updates |
| `/admin/sales/rfq/clients` | `app/(app)/admin/sales/rfq/clients/page.tsx` | `super_admin`, `admin`, `manager`, `sales` | RFQ client accounts & linked requests |
| `/admin/sales/rfq/new` | `app/(app)/admin/sales/rfq/new/page.tsx` | `super_admin`, `admin`, `manager`, `sales` | Manual quote request creation (`submit_manual_rfq`) |
| `/admin/sales/rfq/settings` | `app/(app)/admin/sales/rfq/settings/page.tsx` | `super_admin`, `admin`, `manager`, `sales` | Quote notification emails, SLA & pipeline settings |
| `/marketing` | `app/(app)/marketing/page.tsx` | `super_admin`, `admin`, `manager`, `marketing` | Marketing overview redirect to `/marketing/equipment` |
| `/marketing/equipment` | `app/(app)/marketing/equipment/page.tsx` | `super_admin`, `admin`, `manager`, `marketing` | Equipment Fleet catalog management & publish status |
| `/marketing/equipment/enquiries` | `app/(app)/marketing/equipment/enquiries/page.tsx` | `super_admin`, `admin`, `manager`, `marketing` | Website equipment enquiries inbox & status tracking |
| `/marketing/equipment/new` | `app/(app)/marketing/equipment/new/page.tsx` | `super_admin`, `admin`, `manager`, `marketing` | Create public catalog equipment model |
| `/marketing/equipment/settings` | `app/(app)/marketing/equipment/settings/page.tsx` | `super_admin`, `admin`, `manager`, `marketing` | Equipment categories, specifications & catalog settings |
| `/marketing/equipment/[id]` | `app/(app)/marketing/equipment/[id]/page.tsx` | `super_admin`, `admin`, `manager`, `marketing` | Edit/publish equipment model, specs, media & documents |

## Canonical Roles
The platform strictly supports 6 canonical roles across web, mobile, shared packages, and database:
1. `super_admin`: Full platform control, security governance, user administration.
2. `admin`: Global organizational management, fleet & client administration, user management.
3. `manager`: Operations & business oversight, fleet management, client contracts, running hour logs.
4. `supervisor`: Field site supervision, machine HMR entry, operator assignment management.
5. `hr`: Human resources, personnel lifecycle, profile change requests, user records.
6. `operator`: Daily machine operation, HMR meter logging (`/operations?tab=entry`), shift execution.

### Additional Domain Roles
7. `sales`: Quote Request (RFQ) workbench (`/admin/sales/rfq/*`) and read-only Client directory access (`/clients`).
8. `marketing`: Equipment Fleet catalog publishing, specifications, media, documents, and enquiry management (`/marketing/equipment/*`).
