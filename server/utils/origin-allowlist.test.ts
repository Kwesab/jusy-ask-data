import { describe, it, expect } from "vitest";
import {
  buildAllowedOrigins,
  isOriginAllowed,
  normalizeOrigin,
} from "./origin-allowlist";

const PRODUCTION_ORIGINS = buildAllowedOrigins({
  frontendUrl: "https://jehucal.com,https://www.jehucal.com",
  nodeEnv: "production",
});

describe("normalizeOrigin", () => {
  it("lower-cases the origin and drops trailing slashes", () => {
    expect(normalizeOrigin("HTTPS://JEHUCAL.com/")).toBe(
      "https://jehucal.com",
    );
    expect(normalizeOrigin(" https://www.jehucal.com// ")).toBe(
      "https://www.jehucal.com",
    );
  });
});

describe("buildAllowedOrigins", () => {
  it("splits comma-separated FRONTEND_URL and ALLOWED_ORIGINS values", () => {
    expect(
      buildAllowedOrigins({
        frontendUrl: "https://jehucal.com, https://www.jehucal.com",
        allowedOriginsEnv: "https://admin.jehucal.com",
        nodeEnv: "production",
      }),
    ).toEqual([
      "https://jehucal.com",
      "https://www.jehucal.com",
      "https://admin.jehucal.com",
    ]);
  });

  it("omits localhost origins in production but keeps them in development", () => {
    const production = buildAllowedOrigins({
      frontendUrl: "https://jehucal.com",
      nodeEnv: "production",
    });
    const development = buildAllowedOrigins({
      frontendUrl: "https://jehucal.com",
      nodeEnv: "development",
    });

    expect(production).not.toContain("http://localhost:8080");
    expect(development).toContain("http://localhost:8080");
    expect(development).toContain("http://localhost:5173");
  });

  it("deduplicates repeated entries and drops blanks", () => {
    expect(
      buildAllowedOrigins({
        frontendUrl: "https://jehucal.com,,",
        allowedOriginsEnv: "https://jehucal.com,   ",
        nodeEnv: "production",
      }),
    ).toEqual(["https://jehucal.com"]);
  });
});

describe("isOriginAllowed", () => {
  it("accepts either production host, ignoring case and a trailing slash", () => {
    expect(isOriginAllowed("https://jehucal.com", PRODUCTION_ORIGINS)).toBe(true);
    expect(isOriginAllowed("https://www.jehucal.com", PRODUCTION_ORIGINS)).toBe(true);
    expect(isOriginAllowed("https://jehucal.com/", PRODUCTION_ORIGINS)).toBe(true);
  });

  it("rejects origins that merely start with an allowed one", () => {
    expect(isOriginAllowed("https://jehucal.com.evil.example", PRODUCTION_ORIGINS)).toBe(
      false,
    );
    expect(isOriginAllowed("https://www.jehucal.com.evil.example", PRODUCTION_ORIGINS)).toBe(
      false,
    );
    expect(isOriginAllowed("https://billiontechnest.co", PRODUCTION_ORIGINS)).toBe(false);
    expect(isOriginAllowed("https://jehucal.com:8443", PRODUCTION_ORIGINS)).toBe(false);
  });

  it("rejects unlisted hosts, the retired Netlify host and missing origins", () => {
    expect(isOriginAllowed("https://admin.jehucal.com", PRODUCTION_ORIGINS)).toBe(false);
    expect(isOriginAllowed("https://billiontechnest.netlify.app", PRODUCTION_ORIGINS)).toBe(false);
    expect(isOriginAllowed("https://data-site-lzls.onrender.com", PRODUCTION_ORIGINS)).toBe(false);
    expect(isOriginAllowed(undefined, PRODUCTION_ORIGINS)).toBe(false);
    expect(isOriginAllowed("", PRODUCTION_ORIGINS)).toBe(false);
  });
});
