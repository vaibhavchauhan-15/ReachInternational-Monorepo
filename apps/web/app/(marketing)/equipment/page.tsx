import type { Metadata } from "next";
import Link from "next/link";
import {
  getEquipmentCategories,
  getFeaturedEquipment,
} from "@/lib/queries/equipment";
import {
  EquipmentSearch,
  EquipmentCategoryCard,
  EquipmentCard,
  EquipmentEnquiryForm,
} from "@/components/equipment";
import { buildBreadcrumbJsonLd, buildEquipmentItemListJsonLd } from "@/lib/seo/jsonld";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import { ArrowRight } from "lucide-react";

export const revalidate = 3600; // 1 hour tag-invalidated ISR

export const metadata: Metadata = {
  title: "Industrial Equipment Fleet — Boom Lifts, Scissor Lifts & Forklifts | Reach International",
  description:
    "Explore professional aerial work platforms (AWP) and material handling equipment (MHE) for rental and purchase across India. Certified fleets from JLG, Genie, JCB, Toyota, Hyundai & BYD.",
  alternates: {
    canonical: "https://www.reachinternational.co.in/equipment",
  },
  openGraph: {
    title: "Industrial Equipment Fleet | Reach International",
    description:
      "Explore professional aerial work platforms and material handling equipment for rental and purchase across India.",
    url: "https://www.reachinternational.co.in/equipment",
    siteName: "Reach International",
    images: [
      {
        url: "/images/hero_boom_lift.jpg",
        width: 1200,
        height: 630,
        alt: "Reach International Equipment Fleet",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
};

export default async function EquipmentLandingPage() {
  const [categories, featured] = await Promise.all([
    getEquipmentCategories(),
    getFeaturedEquipment(6),
  ]);

  const breadcrumbsJsonLd = buildBreadcrumbJsonLd([
    { label: "Equipment", href: "/equipment" },
  ]);

  const featuredItemListJsonLd = buildEquipmentItemListJsonLd(
    "Featured Industrial Equipment",
    featured.map((m, i) => ({
      name: m.model_name,
      url: `/equipment/${m.category.slug}/${m.slug}`,
      image: m.primary_image_url,
      position: i + 1,
    }))
  );

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbsJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(featuredItemListJsonLd) }}
      />

      <div className="bg-[#fafafa] dark:bg-[#0a0a0a] min-h-screen">
        {/* Top Banner / Breadcrumbs Bar (Hidden on mobile < md, shown on tablet & desktop) */}
        <div className="hidden md:block border-b border-neutral-200/80 dark:border-neutral-800/80 bg-white dark:bg-[#0d0d0d]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5">
            <Breadcrumb items={[{ label: "Equipment" }]} showHome homeHref="/" />
          </div>
        </div>

        {/* ==================================================================== */}
        {/* Section 1: Hero Stage                                                */}
        {/* ==================================================================== */}
        <section
          aria-labelledby="hero-heading"
          className="relative pt-12 pb-16 sm:pt-20 sm:pb-24 border-b border-neutral-200/80 dark:border-neutral-800/80 overflow-hidden bg-radial-[at_top] from-sky-500/5 via-transparent to-transparent"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-3xl mx-auto">
              <h1
                id="hero-heading"
                className="text-3xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-neutral-950 dark:text-white leading-[1.1] mb-6"
              >
                The Right Equipment for Every Project.
              </h1>

              <p className="text-base sm:text-xl text-neutral-600 dark:text-neutral-300 leading-relaxed mb-8 max-w-2xl mx-auto">
                Explore professional aerial work platforms and material handling equipment for rental and purchase across India.
              </p>

              {/* Quick Segment Jump Actions */}
              <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4 mb-10">
                <Link
                  href="/equipment/awp"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold bg-[#0369a1] hover:bg-[#075985] text-white shadow-xs transition-colors"
                >
                  <span>Explore Aerial Platforms (AWP)</span>
                  <ArrowRight className="size-4" />
                </Link>

                <Link
                  href="/equipment/mhe"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold bg-white dark:bg-[#141414] hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-900 dark:text-white border border-neutral-300 dark:border-neutral-700 shadow-2xs transition-colors"
                >
                  <span>Explore Material Handling (MHE)</span>
                  <ArrowRight className="size-4" />
                </Link>
              </div>

              {/* Prominent Search Bar */}
              <EquipmentSearch />
            </div>
          </div>
        </section>

        {/* ==================================================================== */}
        {/* Section 2: Equipment Categories                                      */}
        {/* ==================================================================== */}
        <section
          aria-labelledby="categories-heading"
          className="py-16 sm:py-20 bg-white dark:bg-[#0f0f0f] border-b border-neutral-200/80 dark:border-neutral-800/80"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="mb-10">
              <h2
                id="categories-heading"
                className="text-2xl sm:text-4xl font-bold tracking-tight text-neutral-950 dark:text-white"
              >
                Explore Equipment by Category
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
              {categories.map((cat, idx) => (
                <EquipmentCategoryCard
                  key={cat.id}
                  category={cat}
                  priority={idx < 4}
                />
              ))}
            </div>
          </div>
        </section>

        {/* ==================================================================== */}
        {/* Section 3: Featured Equipment (Published Only)                       */}
        {/* ==================================================================== */}
        <section aria-labelledby="featured-heading" className="py-16 sm:py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <h2
                id="featured-heading"
                className="text-2xl sm:text-4xl font-bold tracking-tight text-neutral-950 dark:text-white"
              >
                High-Performance Machinery in Stock
              </h2>
            </div>

            <Link
              href="/equipment/awp"
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#0369a1] dark:text-[#38bdf8] hover:underline"
            >
              <span>View full inventory</span>
              <ArrowRight className="size-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-7">
            {featured.map((eq, idx) => (
              <EquipmentCard key={eq.id} equipment={eq} priorityImage={idx < 3} />
            ))}
          </div>
        </section>

        {/* ==================================================================== */}
        {/* Section 4: Equipment Assistance CTA                                  */}
        {/* ==================================================================== */}
        <section
          id="quote-assistance"
          aria-labelledby="assistance-heading"
          className="py-16 sm:py-24 bg-white dark:bg-[#0c0c0c] border-t border-neutral-200/80 dark:border-neutral-800/80"
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto mb-10">
              <span className="text-xs font-mono uppercase tracking-wider text-[#0369a1] dark:text-[#38bdf8] font-semibold block mb-1">
                Equipment Advisory
              </span>
              <h2
                id="assistance-heading"
                className="text-2xl sm:text-4xl font-bold tracking-tight text-neutral-950 dark:text-white"
              >
                Not Sure Which Equipment Is Right for Your Project?
              </h2>
              <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-300 mt-3 leading-relaxed">
                Tell us your project requirements and our equipment specialists will help you identify suitable machinery.
              </p>
            </div>

            <EquipmentEnquiryForm />
          </div>
        </section>
      </div>
    </>
  );
}
