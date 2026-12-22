import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * Open every new page at the top. Without this the browser keeps the scroll
 * position of the page you came from, so tapping a card low on the homepage
 * opened the next page halfway down. Links to a "#section" keep their jump.
 */
export default function ScrollToTop() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) return;
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}
