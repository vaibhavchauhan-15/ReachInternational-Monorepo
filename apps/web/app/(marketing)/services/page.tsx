import type { Metadata } from "next";
import {
  ServicesScrollWrapper,
  ServicesHero,
  WarrantyCoverage,
  ServiceCapabilitiesStack,
  ServiceDispatchProcess,
  ServiceBookingSection,
  ServiceFaq,
  ServiceCTA,
} from "@/components/marketing/services";
import { servicesContent } from "@/lib/services/content";
import {
  buildBreadcrumbJsonLd,
  buildFaqJsonLd,
  buildServiceJsonLd,
} from "@/lib/seo/jsonld";

export const revalidate = 86400; // 24 hours ISR

export const metadata: Metadata = {
  title: "Machine Service, Warranty & Engineer Dispatch | REACH INTERNATIONAL — Reaching All Heights",
  description:
    "Full on-site service and maintenance for machines sold by Reach International across India. Free service under warranty (spare parts cost excluded). Book a certified service engineer at your client location.",
  alternates: {
    canonical: "https://www.reachinternational.co.in/services",
  },
  openGraph: {
    title: "After-Sales Machine Service & Field Engineer Dispatch | Reach International",
    description:
      "Free on-site service & engineer visit for sold machines under warranty (excluding spare parts cost), plus out-of-warranty repair and AMC across India.",
    url: "https://www.reachinternational.co.in/services",
    siteName: "Reach International",
    type: "website",
    locale: "en_IN",
    images: [
      {
        url: "/images/hero_boom_lift.jpg",
        width: 1200,
        height: 630,
        alt: "Reach International On-Site Machine Service & Engineer Dispatch",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "After-Sales Machine Service & Engineer Dispatch | Reach International",
    description:
      "Full service on sold machines. Free service under warranty (parts excluded). Book a service engineer to your site across India.",
    images: ["/images/hero_boom_lift.jpg"],
  },
};

export default function ServicesPage() {
  const breadcrumbsJsonLd = buildBreadcrumbJsonLd([
    { label: "Services", href: "/services" },
  ]);

  const serviceJsonLd = buildServiceJsonLd(
    "After-Sales Machine Service, Warranty Support & Field Engineer Dispatch",
    "Full on-site servicing for boom lifts, scissor lifts, forklifts, and material handling equipment sold by Reach International. Machines under warranty receive free service & engineer visits (spare parts cost excluded).",
    "/services"
  );

  const faqJsonLd = buildFaqJsonLd(servicesContent.faqs);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbsJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(serviceJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />

      <ServicesScrollWrapper>
        <div className="relative min-h-[100svh] bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-50">
          {/* 1. Animated Hero */}
          <ServicesHero />

          {/* 2. Warranty Coverage & Transparent Pricing */}
          <WarrantyCoverage />

          {/* 3. Stacking Service Capabilities (Desktop GSAP Sticky Stack + Mobile Reveal) */}
          <ServiceCapabilitiesStack />

          {/* 4. On-Site Engineer Dispatch Process */}
          <ServiceDispatchProcess />

          {/* 5. Interactive Book Service Engineer Form */}
          <ServiceBookingSection />

          {/* 6. Service & Warranty FAQs */}
          <ServiceFaq />

          {/* 7. Closing Inverse CTA */}
          <ServiceCTA />
        </div>
      </ServicesScrollWrapper>
    </>
  );
}
