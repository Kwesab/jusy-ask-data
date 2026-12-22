import { describe, expect, it } from "vitest";
import {
  decideWithdrawalAction,
  OPEN_WITHDRAWAL_STATUSES,
  isMaybeSentWithdrawal,
} from "./withdrawals";

describe("decideWithdrawalAction", () => {
  it("completes a withdrawal Paystack actually paid", () => {
    expect(decideWithdrawalAction("success")).toEqual({
      status: "completed",
      refund: false,
    });
  });

  it("refunds the escrow when the transfer failed, reversed or was abandoned", () => {
    expect(decideWithdrawalAction("failed")).toEqual({
      status: "failed",
      refund: true,
    });
    expect(decideWithdrawalAction("reversed")).toEqual({
      status: "failed",
      refund: true,
    });
    expect(decideWithdrawalAction("abandoned")).toEqual({
      status: "failed",
      refund: true,
    });
  });

  it("leaves in-flight transfers exactly as they are", () => {
    expect(decideWithdrawalAction("pending")).toEqual({
      status: null,
      refund: false,
    });
    expect(decideWithdrawalAction("otp")).toEqual({
      status: null,
      refund: false,
    });
    expect(decideWithdrawalAction("received")).toEqual({
      status: null,
      refund: false,
    });
    expect(decideWithdrawalAction("weird-future-status")).toEqual({
      status: null,
      refund: false,
    });
  });

  it("is tolerant about casing, padding and missing values", () => {
    expect(decideWithdrawalAction(" SUCCESS ")).toEqual({
      status: "completed",
      refund: false,
    });
    expect(decideWithdrawalAction("FAILED")).toEqual({
      status: "failed",
      refund: true,
    });
    expect(decideWithdrawalAction("")).toEqual({ status: null, refund: false });
    expect(decideWithdrawalAction(null)).toEqual({
      status: null,
      refund: false,
    });
    expect(decideWithdrawalAction(undefined)).toEqual({
      status: null,
      refund: false,
    });
  });
});

describe("OPEN_WITHDRAWAL_STATUSES", () => {
  it("matches what createWithdrawalRequest uses to block a second request", () => {
    expect([...OPEN_WITHDRAWAL_STATUSES]).toEqual(["pending", "processing"]);
  });
});

describe("isMaybeSentWithdrawal", () => {
  const base = { status: "pending", transfer_reference: "WD-1", admin_note: "Paystack error: socket hang up" };

  it("is true only for a pending withdrawal whose transfer call errored", () => {
    expect(isMaybeSentWithdrawal(base)).toBe(true);
  });

  it("is false for clear Paystack refusals, other statuses, or no reference", () => {
    expect(isMaybeSentWithdrawal({ ...base, admin_note: "Paystack insufficient balance: low" })).toBe(false);
    expect(isMaybeSentWithdrawal({ ...base, admin_note: "Paystack compliance review: starter" })).toBe(false);
    expect(isMaybeSentWithdrawal({ ...base, status: "processing" })).toBe(false);
    expect(isMaybeSentWithdrawal({ ...base, transfer_reference: null })).toBe(false);
  });
});
