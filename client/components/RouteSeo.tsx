import { useLocation } from "react-router-dom";
import SeoHead from "./SeoHead";
import { getRouteSeo } from "@/seo/routes";

/** Applies route-aware SEO metadata on every navigation. */
export default function RouteSeo() {
  const { pathname } = useLocation();
  const seo = getRouteSeo(pathname);

  return (
    <SeoHead
      title={seo.title}
      description={seo.description}
      keywords={seo.keywords}
      canonicalPath={seo.path}
      ogType={seo.ogType}
      noindex={seo.noindex}
      nofollow={seo.nofollow}
      jsonLd={seo.jsonLd}
    />
  );
}
