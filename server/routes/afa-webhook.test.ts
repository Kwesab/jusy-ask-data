import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

const { mockQuery, mockApply, mockRecheck } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockApply: vi.fn(async () => ({ previousStatus: "processing", status: "completed" })),
  mockRecheck: vi.fn(async () => "delivered"),
}));

vi.mock("../database", () => ({ query: mockQuery, isDatabaseAvailable: () => true }));
vi.mock("./data-orders", () => ({ applyProviderStatus: mockApply, recheckFailedOrder: mockRecheck }));

process.env.AFA_PORTAL_WEBHOOK_SECRET = "whsec_test";

import { handleAfaPortalWebhook } from "./afa-webhook";

function call(body: object, opts: { secret?: string; t?: number } = {}) {
  const raw = Buffer.from(JSON.stringify(body));
  const t = opts.t ?? Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", opts.secret ?? "whsec_test").update(`${t}.${raw.toString()}`).digest("hex");
  const headers: Record<string, string> = { "x-afaportal-signature": `t=${t},v1=${v1}` };
  const req: any = { body: raw, get: (h: string) => headers[h.toLowerCase()] };
  const res: any = { statusCode: 200, body: null };
  res.status = (c: number) => ((res.statusCode = c), res);
  res.json = (b: any) => ((res.body = b), res);
  return handleAfaPortalWebhook(req, res).then(() => res);
}

const delivered = { event: "data.order.delivered", data: { reference: "DT-1", client_reference: "order-1", status: "completed" } };

beforeEach(() => vi.clearAllMocks());

describe("AFA Portal callback", () => {
  it("re-checks the order with AFA Portal instead of trusting the message", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "order-1", external_provider: "afaportal", external_reference: "DT-1" }] });
    const res = await call(delivered);
    expect(res.statusCode).toBe(200);
    expect(mockApply).toHaveBeenCalledWith("order-1");
  });

  it("re-checks a failed order still being watched", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "order-2", external_provider: null, external_reference: null, failed_provider: "afaportal", failed_reference: "DT-1" }] });
    await call(delivered);
    expect(mockRecheck).toHaveBeenCalledWith("order-2");
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("refuses a bad signature without touching any order", async () => {
    const res = await call(delivered, { secret: "whsec_wrong" });
    expect(res.statusCode).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers 200 for an unknown order so AFA Portal stops retrying", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await call(delivered);
    expect(res.statusCode).toBe(200);
    expect(res.body.ignored).toBe("unknown order");
  });

  it("answers 500 when handling fails, so AFA Portal retries", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "order-1", external_provider: "afaportal", external_reference: "DT-1" }] });
    mockApply.mockRejectedValueOnce(new Error("AFA Portal down"));
    const res = await call(delivered);
    expect(res.statusCode).toBe(500);
  });
});
