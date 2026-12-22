import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// ── Hoisted mocks ──────────────────────────────────────────────────────────
const { mockQuery, mockIsAvailable, mockJwtVerify } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockIsAvailable: vi.fn(() => true),
  mockJwtVerify: vi.fn(),
}));

vi.mock("../database", () => ({
  query: mockQuery,
  isDatabaseAvailable: mockIsAvailable,
}));

vi.mock("jsonwebtoken", async () => {
  const actual: any = await vi.importActual<typeof import("jsonwebtoken")>("jsonwebtoken");
  return {
    ...actual,
    default: { ...(actual.default || {}), verify: mockJwtVerify },
    verify: mockJwtVerify,
  };
});

vi.mock("../utils/rate-limiter", () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, retryAfterMs: 0 })),
  checkRateLimitDb: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));

import {
  getMaintenanceState,
  setMaintenanceCache,
  maintenanceGate,
  DEFAULT_MAINTENANCE_MESSAGE,
} from "./maintenance";
import { setMaintenanceMode, getMaintenanceStatus } from "../routes/system";

function mockReq(overrides: Partial<Request> = {}): Request {
  return {
    method: "GET",
    path: "/api/orders",
    headers: {},
    ...overrides,
  } as unknown as Request;
}

function mockRes() {
  const res: any = {};
  res.statusCode = 200;
  res.body = null;
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data: any) => {
    res.body = data;
    return res;
  };
  return res as Response & { statusCode: number; body: any };
}

describe("maintenance service (state cache)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = "test-secret";
    mockIsAvailable.mockReturnValue(true);
    setMaintenanceCache(false); // reset module cache to OFF baseline
  });

  it("reads platform_settings and caches the result (second call skips the DB)", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ enabled: true, message: "brb", updated_at: new Date() }] });
    const first = await getMaintenanceState(true);
    expect(first.enabled).toBe(true);
    expect(first.message).toBe("brb");

    const second = await getMaintenanceState();
    expect(second.enabled).toBe(true);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("defaults to OFF when there is no settings row", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const state = await getMaintenanceState(true);
    expect(state.enabled).toBe(false);
    expect(state.message).toBe(DEFAULT_MAINTENANCE_MESSAGE);
  });

  it("fails OPEN on DB errors (never locks the site because of an infra hiccup)", async () => {
    mockQuery.mockRejectedValueOnce(new Error("db down"));
    const state = await getMaintenanceState(true);
    expect(state.enabled).toBe(false);
  });

  it("keeps the last known state when the DB becomes unavailable", async () => {
    setMaintenanceCache(true, "brb");
    mockIsAvailable.mockReturnValue(false);
    const state = await getMaintenanceState(true);
    expect(state.enabled).toBe(true);
    expect(state.message).toBe("brb");
  });
});

describe("maintenanceGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = "test-secret";
    mockIsAvailable.mockReturnValue(true);
  });

  it("blocks customer APIs with 503 + MAINTENANCE_MODE code while enabled", async () => {
    setMaintenanceCache(true, "back soon");
    const res = mockRes();
    const next = vi.fn();
    await maintenanceGate(mockReq({ path: "/api/orders" }), res, next);
    expect(res.statusCode).toBe(503);
    expect((res.body as any).code).toBe("MAINTENANCE_MODE");
    expect((res.body as any).error).toBe("back soon");
    expect(next).not.toHaveBeenCalled();
  });

  it("allows health check, status, admin, and auth endpoints", async () => {
    setMaintenanceCache(true);
    for (const path of ["/api/ping", "/api/system/status", "/api/admin/support-view", "/api/auth/login", "/api/auth/verify"]) {
      const next = vi.fn();
      await maintenanceGate(mockReq({ path }), mockRes(), next);
      expect(next).toHaveBeenCalled();
    }
  });

  it("signed-in admins bypass the gate", async () => {
    setMaintenanceCache(true);
    mockJwtVerify.mockReturnValue({ userId: "admin-1", role: "admin" });
    const next = vi.fn();
    await maintenanceGate(
      mockReq({ path: "/api/orders", headers: { authorization: "Bearer good.token" } }),
      mockRes(),
      next,
    );
    expect(next).toHaveBeenCalled();
  });

  it("signed-in customers are still blocked", async () => {
    setMaintenanceCache(true);
    mockJwtVerify.mockReturnValue({ userId: "u-1", role: "customer" });
    const res = mockRes();
    const next = vi.fn();
    await maintenanceGate(
      mockReq({ path: "/api/orders", headers: { authorization: "Bearer customer.token" } }),
      res,
      next,
    );
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it("everything passes when maintenance is OFF", async () => {
    setMaintenanceCache(false);
    const next = vi.fn();
    await maintenanceGate(mockReq({ path: "/api/orders" }), mockRes(), next);
    expect(next).toHaveBeenCalled();
  });

  it("non-/api paths and CORS preflight always pass", async () => {
    setMaintenanceCache(true);
    const nextSpa = vi.fn();
    await maintenanceGate(mockReq({ path: "/dashboard" }), mockRes(), nextSpa);
    expect(nextSpa).toHaveBeenCalled();

    const nextOptions = vi.fn();
    await maintenanceGate(mockReq({ method: "OPTIONS", path: "/api/orders" }), mockRes(), nextOptions);
    expect(nextOptions).toHaveBeenCalled();
  });
});

describe("setMaintenanceMode (admin kill switch endpoint)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = "test-secret";
    mockIsAvailable.mockReturnValue(true);
    setMaintenanceCache(false);
  });

  it("401 without a token", async () => {
    const res = mockRes();
    await setMaintenanceMode(
      mockReq({ method: "POST", body: { enabled: true, reason: "testing maintenance mode" } }),
      res,
      vi.fn(),
    );
    expect(res.statusCode).toBe(401);
  });

  it("403 for non-admin roles", async () => {
    mockJwtVerify.mockReturnValue({ userId: "u-1", role: "customer" });
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) return { rows: [{ role: "customer", is_active: true }] };
      return { rows: [] };
    });
    const res = mockRes();
    await setMaintenanceMode(
      mockReq({ headers: { authorization: "Bearer t" }, body: { enabled: true, reason: "customer tries the switch" } }),
      res,
      vi.fn(),
    );
    expect(res.statusCode).toBe(403);
  });

  it("400 when the reason is too short", async () => {
    mockJwtVerify.mockReturnValue({ userId: "a-1", role: "admin" });
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) return { rows: [{ role: "admin", is_active: true }] };
      return { rows: [] };
    });
    const res = mockRes();
    await setMaintenanceMode(
      mockReq({ headers: { authorization: "Bearer t" }, body: { enabled: true, reason: "short" } }),
      res,
      vi.fn(),
    );
    expect(res.statusCode).toBe(400);
  });

  it("toggles ON: updates settings, warms the cache, and writes the audit log", async () => {
    mockJwtVerify.mockReturnValue({ userId: "a-1", role: "admin" });
    const calls: { text: string; params?: any[] }[] = [];
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      calls.push({ text, params });
      if (text.includes("FROM users WHERE id")) return { rows: [{ role: "admin", is_active: true }] };
      if (text.includes("SELECT id FROM platform_settings")) return { rows: [{ id: 1 }] };
      return { rows: [] };
    });

    const res = mockRes();
    await setMaintenanceMode(
      mockReq({
        method: "POST",
        headers: { authorization: "Bearer t", "user-agent": "vitest" },
        body: { enabled: true, message: "back soon!", reason: "provider maintenance window" },
      }),
      res,
      vi.fn(),
    );
    expect(res.statusCode).toBe(200);
    expect((res.body as any).data.maintenance).toBe(true);

    const update = calls.find((c) => c.text.includes("UPDATE platform_settings"));
    expect(update?.params?.[0]).toBe(true);
    expect(update?.params?.[1]).toBe("back soon!");

    const audit = calls.find((c) => c.text.includes("INSERT INTO admin_audit_logs"));
    expect(audit?.params?.[1]).toBe("maintenance_on");
    expect(String(audit?.params?.[2])).toContain("provider maintenance window");

    // cache is warmed — the public status reflects the toggle immediately
    const state = await getMaintenanceState();
    expect(state.enabled).toBe(true);
    expect(state.message).toBe("back soon!");
  });

  it("getMaintenanceStatus exposes the current state publicly", async () => {
    setMaintenanceCache(false, DEFAULT_MAINTENANCE_MESSAGE);
    const res = mockRes();
    await getMaintenanceStatus(mockReq({ path: "/api/system/status" }), res, vi.fn());
    expect((res.body as any).success).toBe(true);
    expect((res.body as any).data.maintenance).toBe(false);
  });
});
