# Reach International — Marketing Homepage Audit & Redesign Blueprint

**Route:** `apps/web/app/(marketing)/page.tsx` (`http://localhost:3000/`)  
**Audit Date:** 2026-12-11  
**Baseline Screenshots:** `docs/marketing/screenshots/before/home-{360,390,768,1280,1440}.png`

---

## Stage 1 — Audit

### 1.1 Real Brand & Fact Inventory (Extracted Strictly from Repo & Assets)

| Attribute | Verified Source Value | Source File(s) |
|---|---|---|
| **Company Name & Tagline** | Reach International — *Reaching All Heights* | `apps/web/components/branding/ReachLogo.tsx`, `apps/web/public/images/reach-logo-dark.png` |
| **Logo Colors (Exact Hex)** | Charcoal ink `#202329` (`#20242A`) · Brand accent blue `#007EC8` (`#0080C9`) · Dark-mode arrow `#38BDF8` · App/marketing CSS `--brand-blue: #008CFC`, `--color-primary: #0284C7`, `--text-link: #005AA3` | `apps/web/public/images/reach-logo-dark.png`, `apps/web/public/light-favicon.svg`, `apps/web/public/dark-favicon.svg`, `apps/web/app/globals.css` |
| **Existing Typefaces** | `Geist` (`--font-geist-sans`) & `Geist_Mono` (`--font-geist-mono`) via `next/font/google` | `apps/web/app/layout.tsx` |
| **Core Offerings (Verified)** | 1. **Equipment Rental (Hire):** Short-term (daily, weekly, monthly) & long-term (annual, multi-year) hire of AWP & MHE across India, with certified operators on request.<br>2. **Equipment Sales:** New and certified pre-owned AWP & MHE from authorized global OEMs.<br>3. **Service & Maintenance:** On-site diagnostics, breakdown repair, commissioning/PDI, and free service & engineer visit under active warranty (spare parts cost excluded).<br>4. **Genuine Spare Parts:** OEM filters, fluids, hoses, and calibrated replacement components sourced and billed transparently.<br>5. **Annual Maintenance Contracts (AMC):** Comprehensive and non-comprehensive annual fleet care with 250 / 500 / 1000-hour preventive maintenance schedules and priority breakdown dispatch. | `apps/web/app/(marketing)/page.tsx`, `apps/web/lib/services/content.ts`, `apps/web/lib/about/content.ts`, `apps/web/components/marketing/contact/DepartmentCard.tsx` |
| **Equipment Fleet Categories** | **AWP:** Boom Lifts (15m–48m; articulated & telescopic), Scissor Lifts (6m–18m; electric slab & rough-terrain), Vertical Mast Lifts (8m–12m), Spider Lifts (14m–32m).<br>**MHE:** Forklifts (1.5–16 Ton; diesel, LPG, electric), Reach Trucks (up to 12.5m stacking), Material Lifts, Modular Scaffolding. | `apps/web/app/(marketing)/page.tsx`, `apps/web/app/(marketing)/equipment/page.tsx` |
| **Authorized OEM Brands** | JLG, Genie, JCB, Toyota, Hyundai, BYD (6 brands) | `apps/web/components/marketing/brands/BrandsSection.tsx`, `apps/web/app/llms.txt/route.ts` |
| **Existing Published Metrics** | Breakdown rate `<5%`; service/quote review response `<2 hours` (Mon–Sat 8:00 AM–8:00 PM IST); `100%` Pre-Delivery Inspection (PDI) & certified OEM machinery. *(Note: `10+ Years Excellence` in `ClientsSection.tsx` is contradicted by `lib/about/content.ts` `[FILL: Verified years in business]` with `numbers.enabled: false` — do NOT carry unverified years forward.)* | `apps/web/app/(marketing)/page.tsx`, `apps/web/lib/about/content.ts`, `apps/web/lib/services/content.ts` |
| **Existing CTAs & Destinations** | `/request-a-quote/` (Request a Quote), `/equipment/` (Explore Fleet / Equipment), `/equipment/awp/*`, `/equipment/mhe/*`, `/services` & `/services#book-service` (Machine Service & Engineer Booking), `/about/`, `/careers`, `/contact/` | `apps/web/components/marketing/navigation/Navigation.tsx`, `apps/web/components/marketing/footer/SiteFooter.tsx`, `apps/web/app/(marketing)/page.tsx` |
| **Verified Contact Details** | **Rental Desk:** `+91 88000 40308` · `rental@reachinternational.co.in`<br>**Sales & Service Desk:** `+91 98677 32204` · `sale@reachinternational.co.in`<br>*(Legacy homepage `#quote-promo` & `StickyActionBar` also reference `+91 9910221405` / `+91 9958199513`.)* | `apps/web/components/marketing/contact/data.ts`, `apps/web/lib/services/content.ts`, `apps/web/app/llms.txt/route.ts` |
| **Verified Client Logos (27)** | Reliance, Hero MotoCorp, Saint-Gobain, Honda, P&G, Indian Oil, HUL, Nestlé, ABB, MRF, Samsung, Shapoorji Pallonji, ISRL, Maruti Suzuki, Delhi Metro (DMRC), Blue Star, Hindalco, Johnson Controls, Mitsubishi Electric, NCC, Power Mech, Tecnimont, MEIL, Batliboi, CG Power, J.K. Paper, Heritage Partner | `apps/web/components/marketing/client-logos/ClientLogos.tsx` |

---

### 1.2 Header & Footer Usage Audit

- **`Navigation.tsx`** (`apps/web/components/marketing/navigation/Navigation.tsx`): Used exclusively in `apps/web/app/(marketing)/layout.tsx` (shared across `/`, `/about`, `/services`, `/equipment`, `/contact`, `/careers`, `/request-a-quote`). Tested by `test-navigation-feedback.mjs` and `test-services-page.mjs`. Must remain untouched for other routes; keep `pt-[72px]` clearance and anchor compatibility (`/#awp-section`, `/#quote-promo`).
- **`SiteFooter.tsx`** (`apps/web/components/marketing/footer/SiteFooter.tsx`): Used exclusively in `apps/web/app/(marketing)/layout.tsx`. Tested by `test-services-page.mjs`. Currently renders 4 columns (`Equipment`, `Services`, `Industries`, `About`) + tagline + `"Request a Custom Quote"`, a radial blue glow blur, and no direct phone/email contact details. On `/`, we can render a homepage-aware refinement (preserving every existing link and column grouping while adding aligned Rental/Sales contact details and removing the decorative glow blur) without altering other marketing routes.
- **`StickyActionBar.tsx`**: Mobile-only fixed bottom CTA bar rendered in `(marketing)/layout.tsx`; ensure bottom clearance on `/` footer on mobile (`<1024px`).

---

### 1.3 Section-by-Section Audit of Current `/`

The current homepage renders **11 stacked sections** totaling ~9,200px on 1440px desktop and ~16,400px on 390px mobile.

| # | Current Section | Purpose | What Works (Keep) | What Fails | Planned Treatment |
|---|---|---|---|---|---|
| 1 | **Hero (`HeroSection.tsx`)** | First impression, value prop, primary CTAs | Real fleet photograph (`hero_fleet_desktop_v4.jpg`) showing boom lift, scissor lift, and forklift together; clear primary CTA (`/request-a-quote/`). | Text overlaps full-bleed photo behind a heavy white gradient wash (`rgba(255,255,255,0.98)`); rotating blue headline line (`for Every Height.` / `Payload.` / `Zero Downtime.`) feels template-y; on 390px mobile the hero is cramped (`446px` tall) and obscured by the photo wash; Lenis + scroll-cue bounce pill add noise. | **Redesign as asymmetric editorial split (§A):** 5-col copy on cool concrete canvas / 7-col clean unobstructed photograph bleeding right on desktop; stacked headline → 1-sentence copy → 2 CTAs → 4:5 image on mobile; static crisp headline without accented word or rotating text; factual category markers on image. |
| 2 & 3 | **AWP Cards (`#awp-section`) & MHE Cards (`#mhe-section`)** | Showcase 8 equipment categories (4 AWP + 4 MHE) | Direct links to `/equipment/awp/*` and `/equipment/mhe/*`; real working height & payload specs. | Severe image duplication (`awp_boom_lift.jpg` white-cutout JCB used 3× across Boom Lifts, Spider Lifts, and Modular Scaffolding; `awp_scissor_lift.jpg` used 2×; `mhe_forklift.jpg` used 2×); 8 identical `rounded-2xl` shadowed cards with pill badges; `mhe_forklift.jpg` shows "Godrej" branding on the machine. | **Consolidate into Equipment & Fleet Showcase (§C.2)** with consistent aspect ratio, clean names, real heights/capacities, and **only distinct genuine photos** (or clean architectural links to AWP & MHE segments/categories without white-cutout duplicates). Keep `#awp-section` anchor for navbar compatibility. |
| 4 | **Authorized OEM Partners (`BrandsSection.tsx`)** | Display 6 OEM brands (JLG, Genie, JCB, Toyota, Hyundai, BYD) | Official light/dark SVG/PNG logos (`*_v3.*`), real brand names. | Infinite vertical dual-column marquee inside rounded shadow cards with hover glow blurs (`infinite-slider.tsx`), excessive height (`930px`), decorative checkmarks. | **Integrate cleanly into Company Overview / OEM Partners strip (§C.2)** as a calm, architectural, static 6-brand monochrome/clean grid with hairline borders — zero infinite motion loops. |
| 5 | **Enterprise Clients (`ClientsSection.tsx`)** | Show enterprise trust & client roster | Authentic 27 client logos with light/dark variants. | Dual `LogoLoop` JS animation tracks (`1,371` lines of rAF JS), radial blue blur blob, unverified `10+ Years Excellence` pill badge (`CountUp` on unconfirmed number). | **Redesign as Clients / Trust strip (§C.4):** Calm, monochrome, even-optical-size grid/strip of real existing client logos on hairline dividers. Drop unverified `10+ Years Excellence` claim. |
| 6 | **Industries (`IndustriesSection.tsx`)** | Show 6 core industries served | Strongest, sharpest genuine site photos (`industry_*_card.jpg`, 1376×768); real equipment & brand pairings. | 6 tall rounded-3xl shadowed cards (`1,505px` desktop / `3,542px` mobile), uppercase mono eyebrows on every card, links point to `/industries/*` (no route exists in `app/(marketing)/` — only `#` or dead paths!). | **Repurpose best unique site photography for Solution Worlds & Company Overview;** merge key industry coverage cleanly without dead `/industries/*` links (link to `/equipment/awp` / `/equipment/mhe` or `/request-a-quote/`). |
| 7 | **Mobilization / Quote Promo (`#quote-promo`)** | Explain rental vs purchase & quick quote SLA | Clear commercial models (short-term, long-term, purchase) and `<2 Hr SLA` dispatch fact. | Generic 2-card bento grid with soft shadows and inconsistent phone numbers (`+91 9910221405` vs `+91 88000 40308`). | **Absorb commercial models into Solution Worlds (§B: Hire & Sales) & Closing Enquiry (§C.5)** while preserving `#quote-promo` anchor compatibility. |
| 8 | **Why Reach (`#why-reach`)** | 4 operational pillars | Concise, factual points (safety, support, OEM reliability, electric/lithium solutions). | Generic 4-column icon-in-circle strip buried below 7 sections. | **Redesign as disciplined architectural grid (§C.3)** with crisp rules, scannable points, and verified SLA/breakdown metrics only. |
| 9 | **Testimonials (`TestimonialsSection.tsx`)** | Social proof from project leads | Copy names real industries and equipment types. | 3 infinite scrolling columns (`TestimonialsColumn`) with generic 5-star ratings and unverified persona names/quotes ("Rajesh K. Sharma", "Amitabh Varma" etc. — synthetic placeholder testimonials in `TestimonialsSection.tsx`, not linked to verifiable case studies). | **Drop** per Truth Rule 5 (*never invent client names, testimonials, ratings*) and §4.C (*drop sections that duplicate or rely on unverified claims*). |
| 10 | **FAQ (`#faq`)** | Answer buyer questions + `FAQPage` JSON-LD | Useful B2B answers & SEO structured data (`buildFaqJsonLd`). | Centered single-column accordion cards with heavy borders. | **Refine or keep streamlined** as an editorial two-column Q&A (title left, hairline accordion right) OR keep FAQ JSON-LD + clean hairline FAQ band so SEO equity is preserved without bloat. |
| 11 | **Inverse CTA** | Final conversion prompt | High-contrast dark band with clear Request a Quote & Contact Us CTAs. | `#09101D` navy with 2 blurred radial glow orbs and dot-grid pattern. | **Redesign as Graphite Closing Enquiry (§C.5):** `#1C2126` architectural graphite surface, crisp headline, 1 sentence, direct CTAs + Rental/Sales contact details, zero orbs/blobs. |

*Note on `.reveal` bug observed in Stage 1:* In the existing homepage, `.reveal` ships sections at `opacity: 0` until scrolled into view, causing Playwright full-page captures (and non-scrolled sections) to appear blank until triggered. The redesign will guarantee server-rendered visibility and instant LCP painting.

---

### 1.4 Photographic & Brand Asset Inventory (`apps/web/public/images/`)

| File Path | Resolution | Aspect | Subject & Visual Quality | Suitable Redesign Slot |
|---|---|---|---|---|
| `/images/hero_fleet_desktop_v4.jpg` | `1376×768` | `16:9` | JLG S60SJ boom lift, Genie GS-2930 scissor lift, and forklift lined up on concrete logistics apron at dawn. Clean, wide, atmospheric, high contrast. | **Hero (§A, Desktop & Mobile crop)** |
| `/images/hero_fleet_mobile_v4.jpg` | `768×1376` | `9:16` | Portrait crop of same fleet apron scene with sky above and full machines below. | **Hero (§A, optional mobile fallback)** or 4:5 crop of desktop v4 |
| `/images/hero_boom_lift.jpg` | `1376×768` | `16:9` | Two technicians in harnesses & helmets inspecting a facade from a blue JLG articulated boom lift basket against daylight industrial campus. | **Solution World 3: Service & Maintenance** (real technicians at work) or **Company Overview** |
| `/images/industry_construction_card.jpg` | `1376×768` | `16:9` | Two operators in PPE performing high-rise glass facade sealing from an articulated boom lift basket. | **Solution World 1: Equipment Hire** (machinery at work on site) |
| `/images/industry_manufacturing_card.jpg` | `1376×768` | `16:9` | Clean modern manufacturing bay with Genie articulated boom lift alongside robotic assembly line. | **Company Overview (§C.1)** or **Equipment Sales** |
| `/images/industry_infrastructure_card.jpg` | `1376×768` | `16:9` | Elevated metro viaduct construction with rough-terrain boom lift supporting 3 engineers at pier cap. | **Equipment Showcase / AWP** |
| `/images/industry_warehousing_card.jpg` | `1376×768` | `16:9` | High-bay modern distribution center with narrow-aisle reach truck stacking high pallet racks. | **Equipment Showcase / MHE** |
| `/images/industry_aviation_card.jpg` | `1376×768` | `16:9` | JLG 1350SJP ultra-boom working on commercial aircraft fuselage inside a clean steel hangar. | **Equipment Showcase / High-Reach AWP** |
| `/images/industry_oil_gas_card.jpg` | `1376×768` | `16:9` | Dusk industrial refinery pipe-rack with boom lift and technicians in FR coveralls. | **Solution World 5: Annual Maintenance Contract (AMC)** (scheduled plant care) |
| `/images/industry_other_sectors_card.jpg` | `1376×768` | `16:9` | JLG 1200SJP boom lift with two engineers inspecting clean-tech plant chiller & piping. | **Company Overview / Additional Fleet Scene** |
| `/images/awp_scissor_lift.jpg` | `1200×896` | `4:3` | Blue Genie GS-3246 electric scissor lift elevated with two engineers at an industrial tech park. | **Equipment Showcase (Scissor Lifts)** |
| `/images/industry_construction.jpg` | `1200×896` | `4:3` | Operator in scissor lift platform inspecting overhead steel beam on viaduct construction. | **Backup / Equipment Detail** |
| `/images/mhe_forklift.jpg` | `1200×896` | `4:3` | Counterbalanced forklift in warehouse *(note: displays "Godrej" decal on counterweight, whereas Reach OEM list is Toyota/Hyundai/BYD — avoid prominently foregrounding brand mismatch; prefer `industry_warehousing_card.jpg` or note gap)*. | **Hold / Avoid on primary brand showcase** |
| `/images/mhe_reach_truck.jpg` | `1200×896` | `4:3` | Reach truck in narrow aisle *(also displays "Godrej" decal)*. | **Hold / Avoid on primary brand showcase** |
| `/images/awp_boom_lift.jpg` / `.webp` | Studio cutout | `~4:3` | JCB AJ48D articulated boom lift isolated on stark pure white studio background. | **Avoid in editorial sections** (white cutout breaks photographic realism; fits `/equipment` catalog only) |
| `/images/brands/*_v3.{svg,png}` | Vector / PNG | Various | Official light & dark OEM logos for JCB, Toyota, Hyundai, JLG, Genie, BYD. | **OEM Partners Strip** |
| `/images/clients/*.{svg,png}` | Vector / PNG | Various | 27 enterprise client logos with light & dark variants. | **Clients Trust Strip (§C.4)** |
| `/images/reach-logo-{dark,light}.png` | `1774×887` | `2:1` | Official Reach International master lockups. | **Header & Footer** |

**Identified Asset Gaps (for §5 Missing-Asset Fallback):**
1. **Equipment Sales** (`Solution World 2`): No dedicated showroom / brand-new OEM handover or pre-delivery inspection bay photo exists without duplicating hero/industry shots (`industry_manufacturing_card.jpg` shows an indoor plant, not a sales handover/new fleet bay; `awp_boom_lift.webp` is a white cutout). → Use `industry_aviation_card.jpg` or **render §5 typographic graphite panel fallback** if keeping every slot cleanly distinct. Wait: let's evaluate carefully in Stage 2 which genuine photos map 1-to-1 with zero reuse vs which slots need the §5 typographic graphite panel!
2. **Genuine Spare Parts** (`Solution World 4`): **Zero genuine photos** exist of OEM spare parts, hydraulic filters, valves, seal kits, or parts inventory shelves. → **Must use §5 typographic graphite panel fallback** (min 2400px long edge recommended for future photography).
3. **MHE Forklift / Reach Truck without competitor decal**: Existing `mhe_forklift.jpg` and `mhe_reach_truck.jpg` carry a non-partner ("Godrej") decal, while `industry_warehousing_card.jpg` shows a clean unbranded/neutral reach truck inside a high-bay warehouse.

---

## Stage 2 — Design Blueprint

### 2.1 Scoped Color Palette (`[data-surface="marketing-home"]`)

Derived directly from the Reach International logo (`#202329` charcoal ink, `#007EC8` brand blue, `#38BDF8` dark-mode accent):

| Token | Light Value | Dark Value (`.dark`) | Usage & WCAG AA Check |
|---|---|---|---|
| `--hm-canvas` | `#EEF0F1` | `#111519` | Primary page canvas (cool concrete) |
| `--hm-surface` | `#FFFFFF` | `#181D22` | Alternating editorial bands & crisp surfaces |
| `--hm-ink` | `#14181C` | `#F2F4F6` | Headings, primary text (`15.60:1` on canvas, `17.84:1` on surface) |
| `--hm-graphite` | `#1C2126` | `#1C2126` | High-contrast dark sections & missing-asset panels (`#FFFFFF` = `16.22:1`) |
| `--hm-steel` | `#5E6770` | `#A4ADB6` | Secondary prose & metadata (`5.03:1` on canvas, `5.75:1` on surface) |
| `--hm-hairline` | `#D5D9DC` | `#2A3038` | `1px` architectural grid rules & dividers |
| `--hm-accent` | `#007EC8` | `#38BDF8` | Exact Reach logo blue — focus rings, active markers, hairline indicators |
| `--hm-accent-ink` | `#0066A4` | `#38BDF8` | Primary CTA fill (`#FFFFFF` text = `6.11:1`) & inline text links (`5.34:1` on canvas) |

*Rule:* Accent blue is strictly for CTAs, links, focus rings, and active index states — never section backgrounds or decorative blobs.

---

### 2.2 Typography & Scale (`next/font/google`, Latin, `display: swap`, Scoped to `/`)

- **Display:** `Archivo` (variable, `axes: ['wdth']`), rendered at `font-weight: 600` and `font-variation-settings: "wdth" 114` for wide architectural presence.
- **Body:** `IBM Plex Sans` (`400`, `500`, `600`), body measure `≤ 68ch`.
- **Technical Mono:** `IBM Plex Mono` (`400`, `500`), reserved strictly for real technical specs (working heights, payloads, SLA metrics, model ranges).

| Role | Clamp Scale (Mobile → Desktop) | Line Height | Tracking |
|---|---|---|---|
| Hero `h1` | `clamp(2.5rem, 1.5rem + 4.2vw, 5.25rem)` (`40px → 84px`) | `0.97` | `-0.03em` |
| Section `h2` | `clamp(2rem, 1.45rem + 2.2vw, 3.5rem)` (`32px → 56px`) | `1.04` | `-0.025em` |
| Sub-heading `h3` | `clamp(1.375rem, 1.15rem + 0.9vw, 2.125rem)` (`22px → 34px`) | `1.15` | `-0.02em` |
| Body lead / standard | `clamp(1rem, 0.95rem + 0.25vw, 1.125rem)` (`16px → 18px`) | `1.6` | `0` |
| Small / Meta | `0.875rem – 0.9375rem` (`14px – 15px`) | `1.5` | `0` |

---

### 2.3 Grid, Rhythm & Section Cadence

- **Container:** 12-column CSS Grid, max width `1320px`, horizontal gutters `clamp(20px, 4vw, 48px)`.
- **Vertical padding:** `clamp(80px, 10vw, 144px)`, 8-pt spacing rhythm, `1px` hairlines instead of shadows.
- **Surface alternation (never two dark sections in a row):**
  1. **§A Hero** — Canvas (`#EEF0F1`), asymmetric full-bleed right image
  2. **§B Solution Worlds (5 offerings)** — Surface (`#FFFFFF`), sticky image stage on desktop
  3. **§C.1 Company Overview** — Canvas (`#EEF0F1`), editorial split + 1 subtle parallax image
  4. **§C.2 Equipment & OEM Partners** — Surface (`#FFFFFF`), 4 distinct fleet photos + 6 OEM marks
  5. **§C.3 Why Reach International** — Canvas (`#EEF0F1`), 4-col hairline grid of verified metrics
  6. **§C.4 Clients & Buyer Questions** — Surface (`#FFFFFF`), monochrome client logos + editorial FAQ
  7. **§C.5 Closing Enquiry** — Graphite (`#1C2126`), dark focal conversion band
  8. **Footer** — Canvas (`#EEF0F1`) on `/` with `1px` hairline top rule, preserving all links + aligned Rental & Sales contact details

---

### 2.4 ASCII Wireframes (Desktop `≥1024px` & Mobile `390px`)

```text
§A HERO
Desktop (12 cols, full-bleed right):
+------------------------------------+------------------------------------------+
| [5 cols, canvas #EEF0F1]           | [7 cols, bleed to right viewport edge]   |
|                                    |                                          |
| The right equipment.               |  [hero_fleet_desktop_v4.jpg]             |
| The right support.                 |  JLG S60SJ + Genie GS-2930 + Forklift    |
| At every stage.                    |                                          |
|                                    |                                          |
| One-sentence offering summary.     |                                          |
| [Explore solutions] [Talk to team] |  [AWP · 15m–48m]   [MHE · 1.5T–16T]      |
+------------------------------------+------------------------------------------+

Mobile (390px):
+------------------------------------+
| The right equipment.               |
| The right support.                 |
| At every stage.                    |
| One-sentence offering summary.     |
| [Explore solutions] [Talk to team] |  <-- All CTAs above fold (y < 844px)
| +--------------------------------+ |
| | [hero_fleet_desktop_v4, 4:5]   | |
| +--------------------------------+ |
+------------------------------------+

§B SOLUTION WORLDS (5 Offerings)
Desktop (12 cols, 2-col split):
+------------------------------------+------------------------------------------+
| [5 cols]                           | [7 cols, position: sticky top: 104px]    |
| Five ways we keep your             | +--------------------------------------+ |
| operations moving                  | | Active Solution Image (16:10)        | |
|                                    | | (clip-path crossfade + scale 1.04→1) | |
| ---------------------------------- | | or §5 Graphite Panel for Spare Parts | |
| Equipment Hire                     | +--------------------------------------+ |
| 2–3 line description + link ->     | [1 Hire][2 Sales][3 Service][4 Parts][5] |
| ---------------------------------- |                                          |
| Equipment Sales                    |                                          |
| ...                                |                                          |
| Service & Maintenance              |                                          |
| Genuine Spare Parts                |                                          |
| Annual Maintenance Contract (AMC)  |                                          |
+------------------------------------+------------------------------------------+

Mobile (<1024px, vertical sequence):
+------------------------------------+
| Five ways we keep your operations  |
| moving                             |
| [16:10 Image] -> Title -> Copy ->  |
| Link (repeated for each offering)  |
+------------------------------------+

§C.1 COMPANY OVERVIEW               §C.2 EQUIPMENT & OEM PARTNERS
Desktop:                             Desktop:
[5 cols Heading] | [6 cols Story]    4-col consistent 16:10 fleet grid
[12 cols full-bleed/framed photo     -------------------------------------------
 with <=8% scroll transform]         6 OEM logos on clean hairline cells

§C.3 WHY REACH INTERNATIONAL         §C.4 CLIENTS & BUYER FAQ
Desktop:                             Desktop:
4-col hairline-divided grid          Monochrome client marks (even optical size)
(no icon circles, verified facts)    -------------------------------------------
                                     [4 cols FAQ title] | [8 cols Accordion]

§C.5 CLOSING ENQUIRY (Graphite #1C2126)
+------------------------------------------------------------------------------+
| [7 cols]                                        | [5 cols]                   |
| Specify the right fleet for your site.          | Rental: +91 88000 40308    |
| 1 sentence + [Request a Quote] [Contact Us]     | Sales:  +91 98677 32204    |
+------------------------------------------------------------------------------+
```

---

### 2.5 Pre-Build Self-Check (Anti-Template Audit)

- **Eyebrow cap (≤ 2 on page):** Used only twice — `SOLUTION WORLDS` on §B and `FREQUENTLY ASKED` (or none at all on FAQ, keeping `SOLUTION WORLDS` and `AUTHORIZED OEMS` only). Zero eyebrows on Hero, Overview, Why Reach, Clients, or Closing Enquiry.
- **`01 / 02 / 03` numbering:** Removed from decorative headers; used only in §B's 5-part index switcher (`01`–`05`) where items are navigable chapters.
- **No generic card defaults:** Zero rounded-3xl drop shadows, zero hover lift on non-clickable cards, zero radial blur orbs, zero glassmorphism, zero infinite marquee loops, zero accented words in headlines.
- **LCP & SSR safety:** Hero text and image ship at `opacity: 1`; entrance motion uses transform/clip-path with `data-motion="ready"` hydration gating and `MotionConfig reducedMotion="user"`.

