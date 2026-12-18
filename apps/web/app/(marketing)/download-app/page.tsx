import type { Metadata } from "next";
import { DownloadAppLanding } from "@/components/app-promotion/DownloadAppLanding";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import {
  ANDROID_APP_INFO,
  DOWNLOAD_APP_FAQS,
} from "@/lib/app-promotion/config";
import {
  buildBreadcrumbJsonLd,
  buildFaqJsonLd,
  buildMobileAppJsonLd,
} from "@/lib/seo/jsonld";

export const revalidate = 3600;

const BASE_URL =
  process.env.NEXT_PUBLIC_APP_URL || "https://www.reachinternational.co.in";
const CANONICAL_URL = `${BASE_URL}${ANDROID_APP_INFO.downloadPagePath}`;

export const metadata: Metadata = {
  title: "Download Reach Ops Android App | Reach International",
  description:
    "Download the official Reach International Android app (Reach Ops) from Google Play to manage daily shift logs, fleet machines, running hours, and site attendance on the go.",
  alternates: {
    canonical: CANONICAL_URL,
  },
  openGraph: {
    title: "Download Reach Ops Android App | Reach International",
    description:
      "Manage your industrial equipment operations, shift logs, and field teams from your Android device with Reach Ops on Google Play.",
    url: CANONICAL_URL,
    siteName: "Reach International",
    images: [
      {
        url: ANDROID_APP_INFO.iconPath,
        width: 512,
        height: 512,
        alt: "Reach Ops Official Android App Icon",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "Download Reach Ops Android App | Reach International",
    description:
      "Get the official Reach International Android app on Google Play for fleet, shift, and field operations.",
    images: [ANDROID_APP_INFO.iconPath],
  },
};

export default function DownloadAppPage() {
  const breadcrumbsJsonLd = buildBreadcrumbJsonLd([
    { label: "Download App", href: ANDROID_APP_INFO.downloadPagePath },
  ]);

  const mobileAppJsonLd = buildMobileAppJsonLd({
    name: ANDROID_APP_INFO.name,
    packageId: ANDROID_APP_INFO.packageId,
    version: ANDROID_APP_INFO.version,
    description:
      "Official Reach International Android field and fleet operations application on Google Play.",
    downloadUrl: ANDROID_APP_INFO.playStoreUrl,
    iconUrl: ANDROID_APP_INFO.iconPath,
    pageUrl: ANDROID_APP_INFO.downloadPagePath,
  });

  const faqJsonLd = buildFaqJsonLd([...DOWNLOAD_APP_FAQS]);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbsJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(mobileAppJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />

      <div className="hidden md:block border-b border-border bg-elevated">
        <div className="mx-auto max-w-7xl px-4 py-3.5 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[{ label: "Download App" }]}
            showHome
            homeHref="/"
          />
        </div>
      </div>

      <DownloadAppLanding />
    </>
  );
}
