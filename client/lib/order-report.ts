/**
 * The missing-order report an admin pastes into a chat.
 *
 * The wording is deliberate and comes from the office. Do not "improve" the
 * grammar - it is sent as-is.
 */
import { EM_DASH, formatReportDate, formatReportTime } from "./format";

export interface OrderReportInput {
  phoneNumber?: string | null;
  packageSize?: string | null;
  packageName?: string | null;
  status?: string | null;
  createdAt?: string | Date | null;
}

export const MISSING_ORDER_REPORT_HEADER =
  "Hello, I need help with my order customer has not received";

/** `rejected` is the API's refunded state; the office wording has only `fail`. */
function reportStatus(status: string | null | undefined): string {
  if (!status) return "-";
  return status === "rejected" ? "failed" : status;
}

export function buildMissingOrderReport(order: OrderReportInput): string {

  const date = formatReportDate(order.createdAt);
  const time = formatReportTime(order.createdAt);

  return [
    MISSING_ORDER_REPORT_HEADER,
    "",
    `NUMBER: ${order.phoneNumber || "-"}`,
    `DATA AND GB: ${order.packageSize || order.packageName || "-"}`,
    `DATA STATUS: ${reportStatus(order.status)}`,
    `ORDER DATE: ${date === EM_DASH ? "-" : date + ","}`,
    `ORDER TIME: ${time}`,
  ].join("\n");
}
