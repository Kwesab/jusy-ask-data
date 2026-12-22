import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────────
// Stub undici so no test ever touches the real provider.
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));

vi.mock("undici", () => ({
  Agent: class {
    constructor(_options?: unknown) {}
  },
  fetch: mockFetch,
}));

// The key store (provider-keys) imports the database module, which loads
// .env and would put a real key back after a test deletes it.
vi.mock("../database", () => ({ query: vi.fn(), isDatabaseAvailable: () => false }));

process.env.AFA_PORTAL_API_KEY = "test-key";
process.env.AFA_PORTAL_BASE_URL = "https://provider.test";

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

async function loadService() {
  vi.resetModules();
  return import("./afa-portal");
}

const submission = {
  fullName: "Kwame Mensah",
  phoneNumber: "024 123 4567",
  idNumber: "GHA-123456789-0",
  town: "Accra, Madina",
};

describe("afa-portal submitAfaRegistration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AFA_PORTAL_API_KEY = "test-key";
  });

  it("posts normalized fields and returns the provider reference on 201", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse(
        {
          data: { id: 123, status: "pending", fee_paid: "15.00" },
          message: "Registration submitted.",
          reference: "AFA-42-123",
        },
        201,
      ),
    );

    const result = await svc.submitAfaRegistration(submission);

    expect(result.ok).toBe(true);
    expect(result.reference).toBe("AFA-42-123");
    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://provider.test/api/v1/afa/register");
    expect(init.headers["X-API-KEY"]).toBe("test-key");
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      full_name: "Kwame Mensah",
      phone: "0241234567",
      id_card_number: "GHA-123456789-0",
      location: "Accra, Madina",
    });
  });

  it("treats a 409 duplicate as success so retried approvals converge", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({ message: "Active registration exists", reference: "AFA-1-9" }, 409),
    );

    const result = await svc.submitAfaRegistration(submission);

    expect(result.ok).toBe(true);
    expect(result.duplicate).toBe(true);
    expect(result.reference).toBe("AFA-1-9");
  });

  it("flags a 401 as an auth/config problem", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () => jsonResponse({ message: "Unauthenticated." }, 401));

    const result = await svc.submitAfaRegistration(submission);

    expect(result.ok).toBe(false);
    expect(result.authFailed).toBe(true);
  });

  it("surfaces a 402 as provider-wallet top-up guidance", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () => jsonResponse({ message: "Insufficient balance." }, 402));

    const result = await svc.submitAfaRegistration(submission);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Insufficient balance/);
  });

  it("refuses to submit without a configured key", async () => {
    delete process.env.AFA_PORTAL_API_KEY;
    const svc = await loadService();

    const result = await svc.submitAfaRegistration(submission);

    expect(result.ok).toBe(false);
    expect(result.authFailed).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects incomplete registrant details before any HTTP call", async () => {
    const svc = await loadService();

    const result = await svc.submitAfaRegistration({ ...submission, town: "  " });

    expect(result.ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("afa-portal getAfaPortalFee", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AFA_PORTAL_API_KEY = "test-key";
  });

  it("returns the tier fee on success", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({ data: { fee: "15.00", tier: "agent" } }, 200),
    );

    const result = await svc.getAfaPortalFee();

    expect(result.ok).toBe(true);
    expect(result.fee).toBe(15);
    expect(result.tier).toBe("agent");
  });
});
