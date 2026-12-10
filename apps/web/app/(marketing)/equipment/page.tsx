import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import {
  getEquipmentCategories,
  getEquipmentBrands,
  getFeaturedEquipment,
} from "@/lib/queries/equipment";
import {
  EquipmentSearch,
  EquipmentCategoryCard,
  EquipmentCard,
  EquipmentEnquiryForm,
} from "@/components/equipment";
import { primaryIndustries } from "@/lib/data/industries";
import { buildBreadcrumbJsonLd, buildEquipmentItemListJsonLd } from "@/lib/seo/jsonld";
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
  const [categories, brands, featured] = await Promise.all([
    getEquipmentCategories(),
    getEquipmentBrands(),
    getFeaturedEquipment(6),
  ]);

  const breadcrumbsJsonLd = buildBreadcrumbJsonLd([
    { label: "Equipment Catalogue", href: "/equipment" },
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
        {/* Section 4: Authorized OEM Brands                                     */}
        {/* ==================================================================== */}
        <section aria-labelledby="brands-heading" className="py-16 sm:py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <span className="text-xs font-mono uppercase tracking-wider text-[#0369a1] dark:text-[#38bdf8] font-semibold block mb-1">
              Authorized Partnerships
            </span>
            <h2
              id="brands-heading"
              className="text-2xl sm:text-4xl font-bold tracking-tight text-neutral-950 dark:text-white"
            >
              World-Class Machinery Manufacturers
            </h2>
            <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400 mt-2">
              Every machine in our catalogue is sourced from certified global OEMs with genuine parts and safety compliance.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {brands.map((b) => (
              <div
                key={b.id}
                className="p-5 rounded-2xl bg-white dark:bg-[#141414] border border-neutral-200/90 dark:border-neutral-800/90 shadow-2xs flex flex-col items-center justify-center text-center gap-2 group hover:border-[#0284c7]/40 transition-colors"
              >
                <div className="relative h-10 w-24">
                  <Image
                    src={b.logo_url || "/images/brands/jcb.svg"}
                    alt={`${b.name} logo`}
                    fill
                    className="object-contain dark:hidden"
                  />
                  <Image
                    src={b.dark_logo_url || b.logo_url || "/images/brands/jcb_dark.svg"}
                    alt={`${b.name} logo`}
                    fill
                    className="object-contain hidden dark:block"
                  />
                </div>
                <span className="text-xs font-bold text-neutral-900 dark:text-white">
                  {b.name}
                </span>
                <span className="text-[10px] font-mono text-neutral-600 dark:text-neutral-400">
                  {b.models_count} {b.models_count === 1 ? "Model" : "Models"}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* ==================================================================== */}
        {/* Section 8: Industry Applications                                     */}
        {/* ==================================================================== */}
        <section
          aria-labelledby="applications-heading"
          className="py-16 sm:py-20 bg-white dark:bg-[#0f0f0f] border-t border-neutral-200/80 dark:border-neutral-800/80"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto mb-12">
              <span className="text-xs font-mono uppercase tracking-wider text-[#0369a1] dark:text-[#38bdf8] font-semibold block mb-1">
                Verified Deployments
              </span>
              <h2
                id="applications-heading"
                className="text-2xl sm:text-4xl font-bold tracking-tight text-neutral-950 dark:text-white"
              >
                Engineered for Critical Industries
              </h2>
              <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-400 mt-2">
                Certified heavy access platforms and material handling equipment deployed across high-rise infrastructure, automated logistics, and continuous plant turnarounds across India.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {primaryIndustries.map((ind) => (
                <div
                  key={ind.id}
                  className="group relative rounded-2xl bg-neutral-50 dark:bg-[#141414] border border-neutral-200/80 dark:border-neutral-800 p-6 flex flex-col justify-between hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors shadow-2xs"
                >
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#0369a1] dark:text-[#38bdf8] font-semibold block mb-1">
                      {ind.eyebrow}
                    </span>
                    <h3 className="text-lg font-bold text-neutral-950 dark:text-white mb-2 group-hover:text-[#0284c7] transition-colors">
                      {ind.label}
                    </h3>
                    <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed mb-4">
                      {ind.desc}
                    </p>
                    <div className="flex flex-wrap gap-1.5 mb-4">
                      {ind.equipment.map((eq) => (
                        <span
                          key={eq}
                          className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-200/60 dark:border-neutral-700"
                        >
                          {eq}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="pt-3 border-t border-neutral-200/60 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500">
                    <span className="font-mono text-[11px] text-[#0369a1] dark:text-[#38bdf8]">{ind.stats}</span>
                    <span className="font-semibold text-neutral-800 dark:text-neutral-200">{ind.brands.join(", ")}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ==================================================================== */}
        {/* Section 9: Equipment Assistance CTA                                  */}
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
