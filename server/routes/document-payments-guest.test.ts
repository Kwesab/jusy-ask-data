import { describe, expect, it, vi, beforeEach } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────────
const { mockQuery, mockInitPaystack, mockVerifyPaystack } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockInitPaystack: vi.fn(),
  mockVerifyPaystack: vi.fn(),
}));

process.env.JWT_SECRET = "test-secret";
process.env.FRONTEND_URL = "https://jehucal.com";

// Plain `query` helper: fee lookup, payment insert/update, verify read-back.
mockQuery.mockImplementation(async (text: string, params?: any[]) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.includes("FROM platform_settings")) {
    return { rows: [{ birth_certificate_fee: 500, business_certificate_fee: 350, passport_fee: 550 }] };
  }
  if (t.startsWith("INSERT INTO document_payments")) {
    docPayments.push({
      reference: params![0],
      user_id: params![1],
      kind: params![2],
      doc_type: params![3],
      contact_email: params![6],
      amount: params![10],
    });
    lastRef = params![0];
    return { rows: [{ id: "pay-1" }], rowCount: 1 };
  }
  if (t.startsWith("UPDATE document_payments")) return { rows: [], rowCount: 1 };
  if (t.includes("FROM document_payments WHERE reference")) {
    const found = docPayments.filter((p) => p.reference === params?.[0]);
    return { rows: found.map((p) => ({ ...p, status: found[0]?.status ?? "pending" })) };
  }
  if (t.startsWith("SELECT id, phone, email, is_active FROM users")) return { rows: [] };
  return { rows: [] };
});

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: mockQuery,
  pool: {
    connect: async () => ({
      query: vi.fn(async (text: string) => {
        const t = text.replace(/\s+/g, " ").trim();
        if (/^(BEGIN|COMMIT|ROLLBACK)/.test(t)) return { rows: [] };
        if (t.includes("pg_advisory_xact_lock")) return { rows: [] };
        if (t.includes("FROM document_payments WHERE reference")) {
          return { rows: docPayments.find((p) => p.reference === lastRef) ?? [] };
        }
        if (t.startsWith("UPDATE document_payments")) return { rows: [], rowCount: 1 };
        if (t.startsWith("INSERT INTO certificate_applications")) return { rows: [{ id: "app-1" }], rowCount: 1 };
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
}));

vi.mock("../services/paystack", () => ({
  initializeTransaction: mockInitPaystack,
  verifyTransaction: mockVerifyPaystack,
}));

vi.mock("../utils/rate-limiter", () => ({
  checkRateLimitDb: async () => ({ allowed: true, retryAfterMs: 0 }),
}));

let docPayments: any[] = [];
let lastRef = "";

function mockReq(body: any, withToken = false) {
  return {
    headers: withToken ? { authorization: `Bearer ${jwt.sign({ userId: "u1" }, "test-secret")}` } : {},
    body,
    ip: "9.9.9.9",
  } as any;
}
function mockRes() {
  const res: any = { statusCode: 200 };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: any) => { res.body = b; return res; };
  return res;
}

const validBusinessForm = {
  kind: "certificate",
  type: "business",
  formData: {
    businessName1: "JEHUCAL E-Business Centre Ventures",
    bizCity: "Sunyani",
    bizRegion: "Bono",
    resCity: "Sunyani",
    resRegion: "Bono",
    firstName: "Gideon",
    surname: "Appau",
    dateOfBirth: "1995-04-12",
    phone: "055 035 6817",
    email: "applicant@example.com",
    ghanaCard: "GHA-123456789-0",
  },
  attachments: {
    ghanaCardPhoto: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
    signature: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
  },
  submittedFor: "self",
};

import jwt from "jsonwebtoken";

describe("guest document payment (no account)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    docPayments = [];
    lastRef = "";
    mockInitPaystack.mockImplementation(async (_e: any, _a: any, ref: string) => ({
      status: true,
      data: { authorization_url: "https://pay.test/checkout", reference: ref },
    }));
  });

  it("starts a card checkout for a guest with contact details, storing null user_id", async () => {
    const { initializeDocumentPayment } = await import("./document-payments");
    const res = mockRes();
    await initializeDocumentPayment(mockReq(validBusinessForm), res);

    expect(res.body.success).toBe(true);
    expect(res.body.data.authorizationUrl).toBe("https://pay.test/checkout");

    // The stored row must belong to nobody (user_id NULL).
    const insert = docPayments[0];
    expect(insert.user_id).toBeNull();
    expect(insert.contact_email).toBe("applicant@example.com");
    // Paystack gets the applicant's email for the receipt.
    expect(mockInitPaystack.mock.calls[0][0]).toBe("applicant@example.com");
  });

  it("rejects a guest with no email (phone is form-required, email is the gap)", async () => {
    const { initializeDocumentPayment } = await import("./document-payments");
    const noEmail = {
      ...validBusinessForm,
      formData: Object.fromEntries(
        Object.entries(validBusinessForm.formData).filter(([k]) => k !== "email"),
      ),
    };
    const res = mockRes();
    await initializeDocumentPayment(mockReq(noEmail), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/phone number and email/i);
    expect(mockInitPaystack).not.toHaveBeenCalled();
  });

  it("rejects an attacker-controlled callback URL before charging anything", async () => {
    const { initializeDocumentPayment } = await import("./document-payments");
    const res = mockRes();
    await initializeDocumentPayment(
      mockReq({ ...validBusinessForm, callbackUrl: "https://evil.co/phish" }),
      res,
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Invalid callback URL/i);
    expect(mockInitPaystack).not.toHaveBeenCalled();
  });
});
