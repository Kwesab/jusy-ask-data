import { LANDING_FAQ } from "./faq";
import { SITE, absoluteUrl } from "./site";

export function buildOrganizationSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE.name,
    url: SITE.url,
    logo: absoluteUrl("/og-image.svg"),
    description: "Mobile data bundles for MTN, Telecel, and AirtelTigo in Ghana.",
    areaServed: {
      "@type": "Country",
      name: SITE.country,
    },
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: SITE.email,
      availableLanguage: ["English"],
    },
  };
}

export function buildWebSiteSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE.name,
    url: SITE.url,
    description:
      "Buy affordable MTN, Telecel, and AirtelTigo data bundles in Ghana with Mobile Money.",
    inLanguage: SITE.language,
    publisher: {
      "@type": "Organization",
      name: SITE.name,
    },
  };
}

export function buildServiceSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: "Mobile Data Bundle Delivery",
    provider: {
      "@type": "Organization",
      name: SITE.name,
      url: SITE.url,
    },
    areaServed: {
      "@type": "Country",
      name: SITE.country,
    },
    serviceType: "Mobile data top-up",
    description:
      "MTN, Telecel, and AirtelTigo data bundles paid via Mobile Money.",
    offers: {
      "@type": "Offer",
      priceCurrency: SITE.currency,
      availability: "https://schema.org/InStock",
    },
  };
}

export function buildFaqSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: LANDING_FAQ.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
}

export function buildHomeStructuredData() {
  return [
    buildOrganizationSchema(),
    buildWebSiteSchema(),
    buildServiceSchema(),
    buildFaqSchema(),
  ];
}

export function buildWebPageSchema(options: {
  title: string;
  description: string;
  path: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: options.title,
    description: options.description,
    url: absoluteUrl(options.path),
    isPartOf: {
      "@type": "WebSite",
      name: SITE.name,
      url: SITE.url,
    },
  };
}
