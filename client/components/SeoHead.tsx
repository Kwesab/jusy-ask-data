import { useEffect } from "react";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  SITE,
  absoluteUrl,
} from "@/seo/site";

export interface SeoHeadProps {
  title?: string;
  description?: string;
  keywords?: string[];
  canonicalPath?: string;
  ogType?: string;
  ogImage?: string;
  noindex?: boolean;
  nofollow?: boolean;
  jsonLd?: object | object[];
}

const SEO_ATTR = "data-seo-managed";

function upsertMeta(
  attribute: "name" | "property",
  key: string,
  content: string,
) {
  let el = document.head.querySelector(
    `meta[${attribute}="${key}"][${SEO_ATTR}]`,
  ) as HTMLMetaElement | null;

  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attribute, key);
    el.setAttribute(SEO_ATTR, "true");
    document.head.appendChild(el);
  }

  el.content = content;
}

function upsertLink(rel: string, href: string) {
  let el = document.head.querySelector(
    `link[rel="${rel}"][${SEO_ATTR}]`,
  ) as HTMLLinkElement | null;

  if (!el) {
    el = document.createElement("link");
    el.rel = rel;
    el.setAttribute(SEO_ATTR, "true");
    document.head.appendChild(el);
  }

  el.href = href;
}

function removeManagedNodes(selector: string) {
  document.head.querySelectorAll(selector).forEach((node) => node.remove());
}

export default function SeoHead({
  title = DEFAULT_TITLE,
  description = DEFAULT_DESCRIPTION,
  keywords,
  canonicalPath,
  ogType = "website",
  ogImage = SITE.defaultOgImage,
  noindex = false,
  nofollow = false,
  jsonLd,
}: SeoHeadProps) {
  useEffect(() => {
    document.title = title;
    document.documentElement.lang = SITE.language;

    upsertMeta("name", "description", description);

    if (keywords?.length) {
      upsertMeta("name", "keywords", keywords.join(", "));
    } else {
      document.head
        .querySelectorAll(`meta[name="keywords"][${SEO_ATTR}]`)
        .forEach((node) => node.remove());
    }

    const robots = [
      noindex ? "noindex" : "index",
      nofollow ? "nofollow" : "follow",
    ].join(", ");
    upsertMeta("name", "robots", robots);

    const canonical = absoluteUrl(canonicalPath || window.location.pathname);
    upsertLink("canonical", canonical);

    upsertMeta("property", "og:title", title);
    upsertMeta("property", "og:description", description);
    upsertMeta("property", "og:type", ogType);
    upsertMeta("property", "og:url", canonical);
    upsertMeta("property", "og:site_name", SITE.name);
    upsertMeta("property", "og:locale", SITE.locale);
    upsertMeta("property", "og:image", absoluteUrl(ogImage));
    upsertMeta("property", "og:image:alt", `${SITE.name}: ${SITE.tagline}`);

    upsertMeta("name", "twitter:card", "summary_large_image");
    upsertMeta("name", "twitter:title", title);
    upsertMeta("name", "twitter:description", description);
    upsertMeta("name", "twitter:image", absoluteUrl(ogImage));

    if (SITE.twitterHandle) {
      upsertMeta("name", "twitter:site", SITE.twitterHandle);
    }

    upsertMeta("name", "theme-color", SITE.themeColor);
    upsertMeta("name", "author", SITE.name);
    upsertMeta("name", "geo.region", "GH");
    upsertMeta("name", "geo.placename", SITE.country);

    removeManagedNodes(`script[type="application/ld+json"][${SEO_ATTR}]`);

    const schemas = jsonLd
      ? Array.isArray(jsonLd)
        ? jsonLd
        : [jsonLd]
      : [];

    schemas.forEach((schema, index) => {
      const script = document.createElement("script");
      script.type = "application/ld+json";
      script.setAttribute(SEO_ATTR, "true");
      script.setAttribute("data-seo-index", String(index));
      script.textContent = JSON.stringify(schema);
      document.head.appendChild(script);
    });

    return () => {
      removeManagedNodes(`script[type="application/ld+json"][${SEO_ATTR}]`);
    };
  }, [
    title,
    description,
    keywords,
    canonicalPath,
    ogType,
    ogImage,
    noindex,
    nofollow,
    jsonLd,
  ]);

  return null;
}
