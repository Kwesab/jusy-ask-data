import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./provider-keys", () => ({
  getSecret: () => "tlg_test_key",
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("techlink airtime adapter", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps app network names to Techlink network codes", async () => {
    const { mapTechlinkNetwork } = await import("./techlink-api");
    expect(mapTechlinkNetwork("MTN")).toBe("MTN");
    expect(mapTechlinkNetwork("Telecel")).toBe("TELECEL");
    expect(mapTechlinkNetwork("AirtelTigo")).toBe("AT");
    expect(mapTechlinkNetwork("at")).toBe("AT");
    expect(mapTechlinkNetwork("Glo")).toBeNull();
  });

  it("posts the face value with the x-api-key header", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          success: true,
          message: "Airtime purchase successful",
          orderId: "ORD-7K2M9X4P",
          newBalance: 244.9,
        },
        201,
      ),
    );

    const { buyAirtime } = await import("./techlink-api");
    const result = await buyAirtime({
      network: "AirtelTigo",
      phone: "0240940228",
      amount: 10,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.techlinkgh.com/api/v1/airtime");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("tlg_test_key");
    expect(JSON.parse(String(init.body))).toEqual({
      network: "AT",
      phone: "0240940228",
      amount: 10,
    });
    expect(result.data.orderId).toBe("ORD-7K2M9X4P");
    expect(result.data.newBalance).toBe(244.9);
    // A 201 only means accepted; delivery is confirmed by the status call.
    expect(result.data.terminal).toBeNull();
    expect(result.data.status).toBe("processing");
  });

  it("never treats a successful POST as delivered, even if it says success", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          success: true,
          status: "success",
          message: "Airtime purchase successful",
          orderId: "ORD-7K2M9X4P",
        },
        201,
      ),
    );

    const { buyAirtime } = await import("./techlink-api");
    const result = await buyAirtime({
      network: "MTN",
      phone: "0240940228",
      amount: 10,
    });

    expect(result.data.orderId).toBe("ORD-7K2M9X4P");
    // Delivery is confirmed only by GET /orders/{id}.
    expect(result.data.terminal).toBeNull();
    expect(result.data.status).toBe("processing");
  });

  it("treats a rejected request as a definite failure", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(
      jsonResponse({ success: false, message: "Insufficient wallet balance" }, 402),
    );

    const { buyAirtime, TechlinkError } = await import("./techlink-api");
    await expect(
      buyAirtime({ network: "MTN", phone: "0241234567", amount: 10 }),
    ).rejects.toMatchObject({
      name: "TechlinkError",
      httpStatus: 402,
      ambiguous: false,
      detail: "Insufficient wallet balance",
    });
    await expect(
      buyAirtime({ network: "MTN", phone: "0241234567", amount: 10 }),
    ).rejects.toBeInstanceOf(TechlinkError);
  });

  it("treats a server error as ambiguous because the order may exist", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(jsonResponse({ message: "Server error" }, 500));

    const { buyAirtime } = await import("./techlink-api");
    await expect(
      buyAirtime({ network: "MTN", phone: "0241234567", amount: 10 }),
    ).rejects.toMatchObject({ httpStatus: 500, ambiguous: true });
  });

  it("refuses a successful answer that has no order id", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(jsonResponse({ success: true, message: "OK" }, 201));

    const { buyAirtime } = await import("./techlink-api");
    await expect(
      buyAirtime({ network: "MTN", phone: "0241234567", amount: 10 }),
    ).rejects.toMatchObject({ code: "missing_order_id", ambiguous: true });
  });

  it("parses nested order status shapes and maps terminal states", async () => {
    const { parseTechlinkOrder } = await import("./techlink-api");

    const delivered = parseTechlinkOrder({
      success: true,
      data: { order: { orderId: "ORD-1", status: "completed", phone: "0241234567" } },
    });
    expect(delivered.orderId).toBe("ORD-1");
    expect(delivered.terminal).toBe("delivered");
    expect(delivered.recipient).toBe("0241234567");

    const failed = parseTechlinkOrder({ orderId: "ORD-2", status: "refunded" });
    expect(failed.terminal).toBe("failed");

    const open = parseTechlinkOrder({ data: { id: "ORD-3", state: "processing" } });
    expect(open.orderId).toBe("ORD-3");
    expect(open.terminal).toBeNull();
  });

  it("polls the documented order route", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(
      jsonResponse({ success: true, data: { orderId: "ORD-1", status: "processing" } }),
    );

    const { getOrderStatus } = await import("./techlink-api");
    const result = await getOrderStatus("ORD-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.techlinkgh.com/api/v1/orders/ORD-1",
      expect.objectContaining({ method: "GET" }),
    );
    expect(result.data.status).toBe("processing");
    expect(result.data.terminal).toBeNull();
  });
});
