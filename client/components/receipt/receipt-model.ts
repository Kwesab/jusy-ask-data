import type { ReceiptCardProps, ReceiptTone } from "./ReceiptCard";
import {
  formatDateTime,
  formatMoney,
  formatPhoneDisplay,
  maskPhoneDisplay,
} from "@/lib/format";

export type ReceiptKind = "data" | "airtime" | "qr";

export type PurchaseStatusTone = "success" | "pending" | "failed";

export interface PurchaseStatusCopy {
  tone: PurchaseStatusTone;
  /** Two or three words for the little coloured pill. */
  chip: string;
  /** The heading a buyer reads first. */
  title: string;
  /** One sentence of plain truth about where the order is. */
  detail: string;
}

/**
 * The one place that decides what a buyer is told after paying. The data
 * purchase sheet, the QR confirmation and the receipt page all read from here
 * so the same order can never be described two different ways.
 */
export function purchaseStatusCopy(status: unknown): PurchaseStatusCopy {
  switch (String(status ?? "").toLowerCase()) {
    case "completed":
    case "delivered":
      return {
        tone: "success",
        chip: "Delivered",
        title: "Delivered",
        detail: "The network confirmed your bundle. Your receipt is ready to keep.",
      };
    case "processing":
      return {
        tone: "pending",
        chip: "Processing",
        title: "Processing",
        detail:
          "Your bundle is on its way. This receipt updates the moment it is delivered.",
      };
    case "failed":
    case "rejected":
      return {
        tone: "failed",
        chip: "Not through",
        title: "This one did not go through",
        detail:
          "Your payment is safe. The office is checking it and will make it right.",
      };
    case "review":
      return {
        tone: "failed",
        chip: "Being checked",
        title: "We're checking this order",
        detail:
          "Your payment is safe. The office is looking into it — keep this reference to track it.",
      };
    default:
      return {
        tone: "pending",
        chip: "Pending",
        title: "Pending",
        detail:
          "We have your payment. Your bundle goes out shortly and this receipt updates as it moves.",
      };
  }
}

export interface ReceiptPrefs {
  showAmount: boolean;
  maskRecipient: boolean;
}

export function isReceiptKind(value: string | undefined): value is ReceiptKind {
  return value === "data" || value === "airtime" || value === "qr";
}

/** `mtn` / `MTN` / `airteltigo` -> the name people recognise. */
export function networkLabel(network: unknown): string {
  const value = String(network ?? "").trim();
  if (!value) return "Mobile";
  const lower = value.toLowerCase();
  if (lower === "mtn") return "MTN";
  if (lower.includes("telecel") || lower === "vodafone") return "Telecel";
  if (lower.includes("airteltigo") || lower === "at" || lower.includes("tigo"))
    return "AirtelTigo";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function recipientLabel(raw: unknown, prefs: ReceiptPrefs): string {
  return prefs.maskRecipient
    ? maskPhoneDisplay(raw)
    : formatPhoneDisplay(raw);
}

export function dataReceipt(order: any, prefs: ReceiptPrefs): ReceiptCardProps {
  const status = String(order.status || "pending");
  const delivered = status === "completed";
  const refunded = status === "rejected";
  const failed = status === "failed" || refunded;

  const tone: ReceiptTone = delivered ? "success" : failed ? "failed" : "pending";
  const statusLabel = delivered
    ? "Delivered"
    : refunded
      ? "Refunded"
      : status === "failed"
        ? "Failed"
        : status === "processing"
          ? "Processing"
          : "Pending";

  const network = networkLabel(order.network);
  const size = order.package_size || order.size || "";
  const phone = recipientLabel(order.phone_number, prefs);
  const amount = Number(order.amount) || 0;
  const paidWith =
    order.payment_method === "paystack"
      ? "Paystack"
      : order.payment_method === "cash"
        ? "Cash"
        : "Wallet balance";
  const reference = order.external_reference || order.transaction_id || null;

  return {
    tone,
    statusLabel,
    amountLabel: prefs.showAmount ? "Amount paid" : "Data bundle",
    amountPaid: prefs.showAmount ? amount : null,
    amountText: size || "Data bundle",
    network,
    title: `${network} Data Bundle`,
    subtitle: [size, `to ${phone}`].filter(Boolean).join(" "),
    price: amount,
    fee: 0,
    total: amount,
    details: [
      { label: "Service", value: `${network} Data Bundle` },
      { label: "Bundle", value: size || "—" },
      { label: "Delivered to", value: phone },
      { label: "Order ID", value: order.id, mono: true },
      { label: "Date", value: formatDateTime(order.created_at) },
      ...(order.completed_at
        ? [{ label: "Delivered", value: formatDateTime(order.completed_at) }]
        : []),
      { label: "Paid from", value: paidWith },
      {
        label: "Reference",
        value: reference || "—",
        mono: Boolean(reference),
      },
    ],
    issuedAt: formatDateTime(new Date()),
  };
}

export function airtimeReceipt(
  order: any,
  prefs: ReceiptPrefs,
): ReceiptCardProps {
  const status = String(order.status || "pending");
  const delivered = status === "delivered";
  const failed = status === "failed" || status === "refunded";

  const tone: ReceiptTone = delivered ? "success" : failed ? "failed" : "pending";
  const statusLabel = delivered
    ? "Delivered"
    : status === "refunded"
      ? "Refunded"
      : status === "failed"
        ? "Failed"
        : "Processing";

  const network = networkLabel(order.network);
  const phone = recipientLabel(order.phoneNumber || order.phone_number, prefs);
  const faceValue = Number(order.faceValue) || 0;
  const fee = Number(order.fee) || 0;
  const total = Number(order.amountCharged) || 0;
  const reference = order.providerOrderId || order.id;

  return {
    tone,
    statusLabel,
    amountLabel: prefs.showAmount ? "Amount paid" : "Top-up",
    amountPaid: prefs.showAmount ? total : null,
    amountText: "Airtime",
    network,
    title: `${network} Airtime`,
    subtitle: prefs.showAmount
      ? `${formatMoney(faceValue)} airtime to ${phone}`
      : `Airtime to ${phone}`,
    price: faceValue,
    fee,
    total,
    details: [
      { label: "Service", value: `${network} Airtime` },
      { label: "Delivered to", value: phone },
      { label: "Order ID", value: order.id, mono: true },
      { label: "Date", value: formatDateTime(order.createdAt) },
      {
        label: "Delivered",
        value: order.completedAt ? formatDateTime(order.completedAt) : "—",
      },
      { label: "Paid from", value: "Wallet balance" },
      { label: "Reference", value: reference, mono: true },
    ],
    issuedAt: formatDateTime(new Date()),
  };
}

/**
 * A sale that came through an agent's QR link. The buyer is usually a guest,
 * so the payment reference is the only handle they have — the public status
 * endpoint is what proves the order, and this maps its view into the same
 * till-slip as a signed-in purchase.
 */
export function qrReceipt(view: any, prefs: ReceiptPrefs): ReceiptCardProps {
  return dataReceipt(
    {
      id: view.orderId,
      network: view.network,
      package_size: view.packageSize,
      phone_number: view.recipientPhone,
      amount: view.amount,
      status: view.status,
      created_at: view.createdAt,
      completed_at: view.completedAt,
      external_reference: view.reference,
      payment_method: "paystack",
    },
    prefs,
  );
}

export function buildReceiptModel(
  kind: ReceiptKind,
  order: any,
  prefs: ReceiptPrefs,
): ReceiptCardProps {
  if (kind === "qr") return qrReceipt(order, prefs);
  return kind === "data"
    ? dataReceipt(order, prefs)
    : airtimeReceipt(order, prefs);
}

/** The short reference shown in the page header and used in the file name. */
export function receiptReference(
  kind: ReceiptKind,
  order: any,
): string | undefined {
  if (kind === "qr") {
    return (
      order.reference ||
      String(order.orderId || "").slice(0, 8).toUpperCase() ||
      undefined
    );
  }
  if (kind === "data") {
    return (
      order.external_reference ||
      order.transaction_id ||
      String(order.id || "").slice(0, 8).toUpperCase() ||
      undefined
    );
  }
  return (
    order.providerOrderId ||
    String(order.id || "").slice(0, 8).toUpperCase() ||
    undefined
  );
}
