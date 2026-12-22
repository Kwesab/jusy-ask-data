import { useState, useEffect } from "react";
import { formatDateTime, formatMoney } from "@/lib/format";
import { buildMissingOrderReport } from "@/lib/order-report";
import ReceiptDownloadButton from "@/components/receipt/ReceiptDownloadButton";
import { useConfirm } from "@/components/app/ConfirmDialog";
import { notify } from "@/components/app/notify";
import { Link, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  PaginationEllipsis,
} from "@/components/ui/pagination";
import AdminLayout from "@/components/AdminLayout";
import { getApiUrl } from "@/utils/api-config";
import { canCheckOnMtn, checkOrderOnMtn } from "@/utils/mtn-check";
import MtnCheckPanel from "@/components/app/MtnCheckPanel";
import { toast } from "react-toastify";
import {
  Search,
  Download,
  RefreshCw,
  CheckCircle,
  XCircle,
  Clock,
  Smartphone,
  DollarSign,
  TrendingUp,
  MessageSquare,
  Copy,
  AlertTriangle,
  Wifi,
  Users,
  Sparkles,
  BadgeCheck,
  BadgeDollarSign,
  QrCode,
  Zap,
  Hand,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

type OrderState = { status: string; externalProvider?: string | null; needsManualReview?: boolean; mayStillDeliver?: boolean };

/**
 * Already sent to a provider and waiting for the network — nothing to send
 * again. Unless it's flagged (e.g. not delivered after hours): then an admin
 * decides — Confirm Fulfilled if it arrived, or Reject to refund.
 */
const isWithProvider = (o: OrderState) =>
  Boolean(o.externalProvider) && (o.status === "pending" || o.status === "processing") && !o.needsManualReview;

/** Still needs an admin: send it, retry it, confirm it or refund it. */
const needsAdmin = (o: OrderState) =>
  !isWithProvider(o) && (o.status === "pending" || o.status === "processing" || o.status === "failed");

/** Complete/Retry places a provider order — only for orders not already placed. */
const canSend = (o: OrderState) => needsAdmin(o) && o.status !== "processing" && !o.mayStillDeliver;

/**
 * The provider said failed but has not refunded it, so it may still deliver.
 * The server re-checks it for 2 days and refuses Retry and Reject meanwhile.
 */
const mayStillDeliver = (order: any) =>
  Boolean(order.failed_reference) &&
  Boolean(order.failed_at) &&
  Date.now() - new Date(order.failed_at).getTime() < 2 * 24 * 60 * 60 * 1000;

const providerName = (p?: string | null) =>
  p === "bisdel-gh" ? "Bisdel GH" : p === "databosshub" ? "DataBossHub" : p === "afaportal" ? "AFA Portal" : p || "the provider";

/** MTN orders: what the number check said, which decided the provider. */
const NUMBER_CHECK: Record<string, { text: string; className: string }> = {
  verified: { text: "number verified", className: "text-emerald-700" },
  not_verified: { text: "number not verified", className: "text-red-700" },
  unchecked: { text: "number not checked", className: "text-neutral-500" },
};

function NumberCheckNote({ check }: { check?: string | null }) {
  const note = check ? NUMBER_CHECK[check] : undefined;
  if (!note) return null;
  return <> · <span className={`font-medium ${note.className}`}>{note.text}</span></>;
}

/** "Placed 25 Oct 2026, 13:12 · DataBossHub" — for telling orders apart at a glance. */
function OrderMeta({ order }: { order: any }) {
  return (
    <p className="text-xs text-neutral-500 mt-1">
      Placed {formatDateTime(order.createdAt)}
      {order.completedAt && order.status === "completed" && <> · Delivered {formatDateTime(order.completedAt)}</>}
      {" · "}
      {order.externalProvider ? (
        <span className="font-medium text-neutral-700">{providerName(order.externalProvider)}</span>
      ) : (
        <span className="italic">{order.status === "completed" ? "sent by hand" : "not sent to a provider"}</span>
      )}
      <NumberCheckNote check={order.mtnNumberCheck} />
    </p>
  );
}

export default function AdminOrders() {
  const confirm = useConfirm();
  const [user, setUser] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchParams] = useSearchParams();
  const [filterStatus, setFilterStatus] = useState(searchParams.get("status") || "all");
  const [filterNetwork, setFilterNetwork] = useState(searchParams.get("network") || "all");
  // Automatic: orders go straight to the provider. Manual: admins send them.
  const [mode, setMode] = useState<{ auto: boolean; forcedByServer: boolean; loaded: boolean }>({
    auto: true,
    forcedByServer: false,
    loaded: false,
  });
  const [savingMode, setSavingMode] = useState(false);

  useEffect(() => {
    fetch(getApiUrl("/admin/order-fulfilment"), {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    })
      .then((r) => r.json())
      .then((d) => d?.success && setMode({ ...d.data, loaded: true }))
      .catch(() => {});
  }, []);

  const handleToggleMode = async (auto: boolean) => {
    const ok = await confirm({
      title: auto ? "Send orders automatically?" : "Switch to manual sending?",
      description: auto
        ? "New paid orders go straight to the provider. You'll only see the ones that fail. Orders already waiting for more than 30 minutes move to the failed list, so you can confirm any you've already sent by hand."
        : "New paid orders will wait as pending until you send them (Complete) or send them by hand and Confirm Fulfilled. Orders already with a provider aren't affected.",
      confirmLabel: auto ? "Turn on automatic" : "Switch to manual",
    });
    if (!ok) return;
    setSavingMode(true);
    try {
      const res = await fetch(getApiUrl("/admin/order-fulfilment"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` },
        body: JSON.stringify({ auto }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      setMode({ ...data.data, loaded: true });
      notify.success(auto ? "Orders are now sent automatically." : "Manual mode. New orders wait for you to send them.");
    } catch (error: any) {
      notify.error(`Couldn't change it: ${error.message}`);
    } finally {
      setSavingMode(false);
    }
  };

  /** Orders an admin has to act on: failures, flagged open orders, plus unsent ones in manual mode. */
  const needsAction = (o: any) =>
    o.status === "failed" ||
    (o.needsManualReview && (o.status === "pending" || o.status === "processing")) ||
    // Held for manual sending (the mode was Manual when it was paid). Show it
    // whatever the mode is now, so switching back to automatic can never hide
    // an order that still needs a person.
    (o.heldManual && o.status === "pending" && !o.externalProvider && !o.copiedAt) ||
    (!mode.auto && o.status === "pending" && !o.externalProvider && !copiedOrders.includes(o.id));
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  // "Change number" for orders that haven't gone out (e.g. a mistyped number).
  const [numberFor, setNumberFor] = useState<any>(null);
  const [newNumber, setNewNumber] = useState("");
  const [numberError, setNumberError] = useState<string | null>(null);
  const [savingNumber, setSavingNumber] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [pendingNotifications, setPendingNotifications] = useState(0);
  const [orders, setOrders] = useState<any[]>([]);
  /**
   * Orders copied for sending by hand. Derived from the server (`copied_at`),
   * so the list survives a reload and every admin sees the same thing.
   */
  const copiedOrders = orders
    .filter(
      (o: any) =>
        o.copiedAt &&
        !o.externalProvider &&
        (o.status === "pending" || o.status === "processing"),
    )
    .map((o: any) => o.id);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDownloadingPhones, setIsDownloadingPhones] = useState(false);
  // Orders export by day (any past days, with the bundle bought).
  const todayIso = new Date().toISOString().slice(0, 10);
  const [showDayExport, setShowDayExport] = useState(false);
  const [dayExportFrom, setDayExportFrom] = useState(todayIso);
  const [dayExportTo, setDayExportTo] = useState(todayIso);
  const [dayExportStatus, setDayExportStatus] = useState<"all" | "completed">("all");
  const [isDayExporting, setIsDayExporting] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [showCommissionAudit, setShowCommissionAudit] = useState(false);
  const [commissionAudit, setCommissionAudit] = useState<any>(null);
  const [isAuditing, setIsAuditing] = useState(false);
  const [dataSource, setDataSource] = useState<"api" | "demo" | "none">("none");
  const [apiCallInProgress, setApiCallInProgress] = useState(false);
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);
  const [approvingOrderId, setApprovingOrderId] = useState<string | null>(null);
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(50);

  useEffect(() => {
    // Get admin user from localStorage
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }

    // Load real orders from API
    loadOrders();
  }, []);

  const openCommissionAudit = async () => {
    setShowCommissionAudit(true);
    if (isAuditing) return;
    setIsAuditing(true);
    try {
      const response = await fetch(getApiUrl("/admin/commission-audit?days=3650&limit=500"), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) throw new Error(body.error || "Could not audit commissions");
      setCommissionAudit(body.data);
    } catch (error: any) {
      toast.error(error?.message || "Could not audit commissions");
      setShowCommissionAudit(false);
    } finally {
      setIsAuditing(false);
    }
  };

  const REASON_LABEL: Record<string, string> = {
    owes_commission: "Owed",
    price_below_base: "Below base",
    missing_package: "No package",
    no_agent_price: "No agent price",
    needs_review: "Needs review",
    by_design: "No commission due",
  };

  const handleReconcileCommissions = async () => {    if (isReconciling) return;
    setIsReconciling(true);
    try {
      const response = await fetch(getApiUrl("/data-orders/admin/reconcile-commissions"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ days: 7, limit: 200 }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) {
        toast.success(data.message || "Commission recheck complete.");
      } else {
        toast.error(data.error || "Could not recheck commissions. Please try again.");
      }
    } catch (error) {
      toast.error("Network problem. Check your connection and try again.");
    } finally {
      setIsReconciling(false);
    }
  };

  const loadOrders = async () => {
    // Prevent multiple simultaneous API calls
    if (apiCallInProgress || isLoadingOrders) {
      console.log("API call already in progress, skipping...");
      return;
    }

    setIsLoadingOrders(true);
    setApiCallInProgress(true);

    // Check if we're in a valid environment for API calls
    if (typeof window === "undefined" || !window.fetch) {
      console.warn("Fetch not available, loading fallback data");
      loadFallbackOrders();
      setIsLoadingOrders(false);
      setApiCallInProgress(false);
      return;
    }

    try {
      console.log("🔍 AdminOrders: Starting to load orders...");
      console.log("🔑 Auth token exists:", !!localStorage.getItem("token"));
      console.log("👤 Current user:", user);

      // Add timeout to prevent hanging requests
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        console.warn("Request timeout, aborting...");
        controller.abort();
      }, 20000); // 20 second timeout (up to 1,000 orders)

      let response;
      try {
        console.log("📡 Making API call to /api/data-orders/admin/all");
        response = await fetch(getApiUrl("/data-orders/admin/all"), {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        console.log("📋 API Response status:", response.status);
      } catch (fetchError) {
        clearTimeout(timeoutId);
        const errorMsg = fetchError.message || "Network connection failed";
        console.warn("Network fetch failed:", errorMsg);
        setConnectionError(`API Connection Failed: ${errorMsg}`);
        // Immediately load fallback data instead of throwing error
        console.log("🔄 Loading fallback data due to network error...");
        loadFallbackOrders();
        setIsLoadingOrders(false);
        setApiCallInProgress(false);
        return;
      }

      if (response.ok) {
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const data = await response.json();
          if (data.success && Array.isArray(data.data)) {
            const transformedOrders = data.data.map((order: any) => ({
              id: order.id,
              userId: order.user_id,
              customerName:
                order.first_name && order.last_name
                  ? `${order.first_name} ${order.last_name}`
                  : "Unknown Customer",
              customerPhone: order.user_phone || "N/A",
              network: order.network,
              packageName: order.package_name,
              packageSize: order.package_size || order.package_name,
              amount: Number(order.amount),
              status: order.status,
              paymentMethod: order.payment_method,
              adminNotes: order.admin_notes,
              createdAt: order.created_at,
              completedAt: order.completed_at || null,
              phoneNumber: order.phone_number,
              externalReference: order.external_reference || null,
              externalProvider: order.external_provider || null,
              mtnNumberCheck: order.mtn_number_check || null,
              needsManualReview: Boolean(order.needs_manual_review),
              reviewReason: order.review_reason || null,
              mayStillDeliver: mayStillDeliver(order),
              failedProvider: order.failed_provider || null,
              mtnCheckResult: order.mtn_check_result || null,
              mtnCheckMessage: order.mtn_check_message || null,
              copiedAt: order.copied_at || null,
              heldManual: Boolean(order.held_manual),
            }));

            setOrders(transformedOrders);
            setPendingNotifications(
              transformedOrders.filter((o: any) => o.status === "failed")
                .length,
            );
            setDataSource("api");
            setConnectionError(null); // Clear any previous errors
            console.log(
              `✅ Loaded ${transformedOrders.length} orders from API`,
            );
          } else {
            console.warn("Invalid API response format:", data);
            loadFallbackOrders();
          }
        } else {
          console.warn("API returned non-JSON response");
          loadFallbackOrders();
        }
      } else {
        console.warn(`Orders API responded with status: ${response.status}`);
        loadFallbackOrders();
      }
    } catch (error) {
      if (error.name === "AbortError") {
        console.warn("Orders request timed out");
      } else {
        console.error("Error loading orders:", error);
      }
      loadFallbackOrders();
    } finally {
      setIsLoadingOrders(false);
      setApiCallInProgress(false);
    }
  };

  // Fallback function to load demo orders when API fails
  const loadFallbackOrders = () => {
    console.log("📦 Loading fallback orders...");

    // No demo data - show empty state when API is unavailable
    setOrders([]);
    setPendingNotifications(0);
    setDataSource("none");
  };

  // Copy order details (and park it as being sent by hand on the server, so
  // the automatic sender can't pick it up while the admin sends it).
  const markOrderCopied = async (orderId: string) => {
    const res = await fetch(getApiUrl(`/data-orders/admin/copy/${orderId}`), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localStorage.getItem("token")}`,
      },
      body: JSON.stringify({ copyFormat: "manual" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
  };

  // Copy order functionality
  const handleChangeNumber = async () => {
    if (!numberFor) return;
    setSavingNumber(true);
    setNumberError(null);
    try {
      const res = await fetch(getApiUrl(`/data-orders/admin/${numberFor.id}/recipient`), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` },
        body: JSON.stringify({ phone: newNumber }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setNumberError(data.error || `HTTP ${res.status}`);
        return;
      }
      const phone = data.data.phoneNumber;
      setOrders((prev) => prev.map((o) => (o.id === numberFor.id ? { ...o, phoneNumber: phone } : o)));
      notify.success(`Number changed to ${phone}. You can retry the order now.`);
      setNumberFor(null);
    } catch {
      setNumberError("Network problem. Check your connection and try again.");
    } finally {
      setSavingNumber(false);
    }
  };

  const handleCopyOrder = async (order: any) => {
    try {
      // Mark it on the server first: if that fails the order is still open for
      // the automatic sender, and handing the admin details to send by hand
      // would risk delivering the data twice.
      await markOrderCopied(order.id);

      // Extract data size number from package (e.g., "2GB" -> "2")
      const dataSizeMatch = String(order.packageSize || "").match(/(\d+)/);
      const dataSize = dataSizeMatch ? dataSizeMatch[1] : "1";
      const orderText = `${order.phoneNumber}   ${dataSize}`;

      try {
        await navigator.clipboard.writeText(orderText);
        toast.success(`${order.phoneNumber} copied. Confirm Fulfilled once you've sent the data.`);
      } catch {
        notify.error("Order marked as being sent, but the browser blocked copying. Copy the number from the order.");
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id ? { ...o, status: "processing", copiedAt: new Date().toISOString() } : o,
        ),
      );
    } catch (error: any) {
      console.error("Failed to copy order:", error);
      toast.error(`Couldn't mark this order as being sent: ${error.message}`);
    }
  };

  // Support report for one order. Raph's wording is deliberate: it is pasted
  // into a chat as-is, so the fields and the am/pm time must not change.
  const buildOrderReport = (order: any) =>
    buildMissingOrderReport({
      phoneNumber: order.phoneNumber,
      packageSize: order.packageSize,
      packageName: order.packageName,
      status: order.status,
      createdAt: order.createdAt,
    });

  const copyText = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* fall through to the textarea method */
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      area.setAttribute("readonly", "");
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(area);
      return copied;
    } catch {
      return false;
    }
  };

  const handleCopyOrderReport = async (order: any) => {
    const copied = await copyText(buildOrderReport(order));
    if (copied) {
      toast.success(`Report for ${order.phoneNumber || order.id.slice(0, 8)} copied.`);
    } else {
      notify.error("Couldn't copy automatically. Select the text and copy it yourself.");
    }
  };

  // Filter orders based on search and filters
  const filteredOrders = orders.filter((order) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      order.customerName.toLowerCase().includes(q) ||
      order.customerPhone.includes(searchQuery) ||
      String(order.phoneNumber || "").includes(searchQuery) ||
      String(order.externalReference || "").toLowerCase().includes(q) ||
      order.id.toLowerCase().includes(q);

    const matchesStatus =
      filterStatus === "all" || order.status === filterStatus;
    const matchesNetwork =
      filterNetwork === "all" ||
      order.network === filterNetwork ||
      // "AT" covers every AirtelTigo product (at-ishare, at-bigtime, …)
      (filterNetwork === "at" && /^(at|airtel)/i.test(String(order.network)));

    return matchesSearch && matchesStatus && matchesNetwork;
  });

  // Pagination logic
  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage);
  const paginatedOrders = filteredOrders.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage,
  );

  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterStatus, filterNetwork]);

  // Group orders by network for the networks tab
  const ordersByNetwork = filteredOrders.reduce((groups: any, order) => {
    const network = order.network;
    if (!groups[network]) {
      groups[network] = [];
    }
    groups[network].push(order);
    return groups;
  }, {});

  // Orders to act on by network, for sending by hand
  const failedOrdersByNetwork = orders
    .filter((o) => needsAction(o) && !copiedOrders.includes(o.id))
    .reduce((acc: any, order) => {
      const network = order.network;
      if (!acc[network]) {
        acc[network] = { orders: [], count: 0 };
      }
      acc[network].orders.push(order);
      acc[network].count++;
      return acc;
    }, {});

  const handleApproveOrder = async (orderId: string) => {
    const controller = new AbortController();
    // Backstop so the UI never hangs past the gateway (server calls now time
    // out at 25s each; 60s here covers retries + DB work).
    const timeoutId = setTimeout(() => controller.abort(), 60000);
    try {
      console.log("✅ Attempting to approve order:", orderId);
      setApprovingOrderId(orderId);

      const response = await fetch(
        getApiUrl(`/data-orders/admin/complete/${orderId}`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          signal: controller.signal,
        },
      );

      console.log("📡 Order approval API response status:", response.status);

      if (response.ok) {
        const data = await response.json();
        console.log("✅ Order approval API response:", data);

        if (data.success) {
          // "processing" = the provider accepted it; delivery is confirmed later.
          const newStatus = data.status || "completed";
          setOrders((prev) =>
            prev.map((order) =>
              order.id === orderId ? { ...order, status: newStatus } : order,
            ),
          );
          toast.success(
            newStatus === "processing"
              ? "Processing. It will show as delivered once it arrives."
              : "Order completed.",
          );

          // Refresh orders to verify persistence
          setTimeout(() => {
            loadOrders();
          }, 1000);
        } else {
          throw new Error(data.error || "API returned success:false");
        }
      } else {
        const errorData = await response.text();
        console.error("❌ API error response:", errorData);
        throw new Error(`HTTP ${response.status}: ${errorData}`);
      }
    } catch (error: any) {
      console.error("❌ Failed to approve order:", error);
      if (error?.name === "AbortError") {
        toast.error("Request timed out. Check the order status before retrying (it may have been locked as processing).");
      } else {
        toast.error(`Failed to approve order: ${error.message}`);
      }
    } finally {
      clearTimeout(timeoutId);
      setApprovingOrderId((current) => (current === orderId ? null : current));
    }
  };

  // Confirm manual fulfilment: admin copied details, sent data outside the
  // system (provider dashboard/USSD), now taps confirmed — no API call.
  const handleConfirmManual = async (order: any) => {
    const ok = await confirm({
      title: "Confirm manual fulfilment?",
      description: `${order.packageName} → ${order.phoneNumber} (${formatMoney(order.amount)}). Only confirm if you already sent the data yourself. This marks the order completed without calling the provider, and credits commission.`,
      confirmLabel: "I sent it, mark completed",
    });
    if (!ok) return;
    try {
      setConfirmingOrderId(order.id);
      const response = await fetch(
        getApiUrl(`/data-orders/admin/confirm-manual/${order.id}`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || `HTTP ${response.status}`);
      }
      setOrders((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, status: "completed" } : o))
      );
      toast.success("Order confirmed as manually fulfilled!");
      setTimeout(() => loadOrders(), 1000);
    } catch (error: any) {
      console.error("❌ Failed to confirm manual fulfilment:", error);
      toast.error(`Failed to confirm: ${error.message}`);
    } finally {
      setConfirmingOrderId((current) => (current === order.id ? null : current));
    }
  };

  const handleRejectOrder = async () => {
    if (!selectedOrder || !rejectionReason.trim()) {
      toast.error("Please provide a rejection reason");
      return;
    }

    try {
      console.log("❌ Attempting to reject order:", selectedOrder.id);

      const response = await fetch(
        getApiUrl(`/data-orders/admin/reject/${selectedOrder.id}`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({
            rejectionReason: rejectionReason,
          }),
        },
      );

      console.log("📡 Order rejection API response status:", response.status);

      if (response.ok) {
        const data = await response.json();
        console.log("✅ Order rejection API response:", data);

        if (data.success) {
          // Update local state to reflect rejection
          setOrders((prev) =>
            prev.map((order) =>
              order.id === selectedOrder.id
                ? { ...order, status: "rejected", rejectionReason }
                : order,
            ),
          );

          console.log("✅ Order rejected and updated in database");

          setShowRejectDialog(false);
          setSelectedOrder(null);
          setRejectionReason("");

          toast.success("Order rejected. Refund processed to user wallet.");

          // Refresh orders to verify persistence
          setTimeout(() => {
            loadOrders();
          }, 1000);
        } else {
          throw new Error(data.error || "API returned success:false");
        }
      } else {
        const errorData = await response.text();
        console.error("❌ API error response:", errorData);
        throw new Error(`HTTP ${response.status}: ${errorData}`);
      }
    } catch (error) {
      console.error("❌ Failed to reject order:", error);
      toast.error(`Failed to reject order: ${error.message}`);
      setShowRejectDialog(false);
      setSelectedOrder(null);
      setRejectionReason("");
    }
  };

  // "Check on MTN": AFA Portal asks MTN what it delivered to the number.
  const [mtnCheckingId, setMtnCheckingId] = useState<string | null>(null);
  const handleMtnCheck = async (orderId: string) => {
    setMtnCheckingId(orderId);
    const outcome = await checkOrderOnMtn(orderId);
    setMtnCheckingId(null);
    if (!outcome.ok) {
      toast.error(outcome.message);
      return;
    }
    if (outcome.result === "found") toast.success(outcome.message);
    else if (outcome.result === "maybe") toast.warning(outcome.message);
    else toast.info(outcome.message);
    if (outcome.status) {
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: outcome.status } : o)));
    }
  };

  const handleSyncOrderStatus = async (orderId: string) => {
    try {
      setSyncingOrderId(orderId);

      const response = await fetch(
        getApiUrl(`/data-orders/${orderId}/status-sync`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error("❌ Status sync API error:", errorText);
        toast.error(
          `Failed to sync status from provider (HTTP ${response.status})`,
        );
        return;
      }

      const data = await response.json();
      console.log("✅ Status sync response:", data);

      if (!data.success) {
        toast.error(data.error || "Failed to sync status from provider");
        return;
      }

      const result = data.data || {};
      if (result.status) {
        setOrders((prev) =>
          prev.map((order) => (order.id === orderId ? { ...order, status: result.status } : order)),
        );
      }
      const said = result.providerStatus ? `${result.provider} says "${result.providerStatus}"` : `${result.provider} gave no clear status`;
      if (result.flaggedForReview) {
        toast.warning(`${said}, which contradicts our ${result.status} status. Flagged for review.`);
      } else if (result.changed) {
        toast.success(
          `${said} → ${result.previousStatus} → ${result.status}` +
            (result.refunded > 0 ? ` (refunded GHS ${Number(result.refunded).toFixed(2)})` : ""),
        );
      } else {
        toast.info(`${said}. No change (${result.status}).`);
      }
    } catch (error: any) {
      console.error("❌ Failed to sync order status:", error);
      toast.error(
        error.message || "Failed to sync order status from provider.",
      );
    } finally {
      setSyncingOrderId(null);
    }
  };

  const handleCopyNetworkOrders = async (network: string) => {
    const networkOrders = failedOrdersByNetwork[network]?.orders || [];

    console.log("🔍 Copy Debug Info:");
    console.log("Network:", network);
    console.log("Failed orders by network:", failedOrdersByNetwork);
    console.log("Network orders found:", networkOrders);
    console.log("Number of orders:", networkOrders.length);

    if (networkOrders.length === 0) {
      notify.info("No failed orders for this network.");
      return;
    }

    // Generate copy text in the format: phone number   data_size_number
    let ordersText = "";
    networkOrders.forEach((order, index) => {
      const packageNumber = getPackageNumber(order.packageSize);
      const orderLine = `${order.phoneNumber}   ${packageNumber}`;
      ordersText += orderLine;
      if (index < networkOrders.length - 1) {
        ordersText += "\n";
      }
      console.log(`📋 Order ${index + 1}:`, orderLine);
    });

    console.log("📋 Final copy text:", ordersText);

    let copySuccess = false;

    try {
      // Method 1: Modern Clipboard API
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(ordersText.trim());
        copySuccess = true;
      }
    } catch (err) {
      console.log("Clipboard API failed, trying fallback method");
    }

    // Method 2: Fallback using textarea
    if (!copySuccess) {
      try {
        const textArea = document.createElement("textarea");
        textArea.value = ordersText.trim();
        textArea.style.position = "absolute";
        textArea.style.left = "-9999px";
        textArea.style.top = "-9999px";
        textArea.style.opacity = "0";
        textArea.style.pointerEvents = "none";
        textArea.setAttribute("readonly", "");
        textArea.setAttribute("contenteditable", "true");

        document.body.appendChild(textArea);

        // Select the text
        if (navigator.userAgent.match(/ipad|ipod|iphone/i)) {
          // iOS specific selection
          textArea.contentEditable = "true";
          textArea.readOnly = false;
          const range = document.createRange();
          range.selectNodeContents(textArea);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          textArea.setSelectionRange(0, 999999);
        } else {
          textArea.select();
          textArea.setSelectionRange(0, 999999);
        }

        // Execute copy command
        copySuccess = document.execCommand("copy");
        document.body.removeChild(textArea);
      } catch (err) {
        console.error("Fallback copy method failed:", err);
      }
    }

    // Method 3: Final fallback - show text in alert/prompt
    if (!copySuccess) {
      notify.error("Couldn't copy automatically. Select the text and copy it yourself.");
    }

    if (copySuccess) {
      // Park every copied order as "being sent by hand" on the server, so the
      // automatic sender can't pick them up while the admin sends them.
      const marked = await Promise.allSettled(
        networkOrders.map((o: any) => markOrderCopied(o.id)),
      );
      const failed = marked.filter((r) => r.status === "rejected").length;

      // Reset notifications for visited network
      setPendingNotifications(0);
      setTimeout(() => loadOrders(), 800);

      if (failed === 0) {
        toast.success(
          `📋 ${networkOrders.length} orders copied to clipboard for ${network.toUpperCase()}!`,
        );
      } else {
        toast.error(
          `Copied ${networkOrders.length}, but ${failed} could not be locked for manual sending. Don't send those until they show under Copied.`,
        );
      }
    }
  };

  // Export orders to Excel (CSV format)
  const handleExportOrders = async () => {
    setIsExporting(true);
    try {
      // Prepare CSV data
      const csvHeaders = [
        "Order ID",
        "Customer Name",
        "Customer Phone",
        "Recipient Phone",
        "Network",
        "Package Name",
        "Package Size",
        "Amount (GHS)",
        "Status",
        "Created Date",
        "Created Time",
      ];

      const csvData = filteredOrders.map((order) => {
        const createdDate = new Date(order.createdAt);
        return [
          order.id,
          order.customerName,
          order.customerPhone,
          order.phoneNumber || "N/A",
          order.network.toUpperCase(),
          order.packageName,
          order.packageSize,
          order.amount.toFixed(2),
          order.status.charAt(0).toUpperCase() + order.status.slice(1),
          createdDate.toLocaleDateString("en-GB"),
          createdDate.toLocaleTimeString("en-GB"),
        ];
      });

      // Convert to CSV format
      const csvContent = [
        csvHeaders.join(","),
        ...csvData.map((row) =>
          row
            .map((cell) =>
              // Escape cells that contain commas, quotes, or newlines
              typeof cell === "string" &&
              (cell.includes(",") || cell.includes('"') || cell.includes("\n"))
                ? `"${cell.replace(/"/g, '""')}"`
                : cell,
            )
            .join(","),
        ),
      ].join("\n");

      // Create blob and download
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);

      // Create download link
      const link = document.createElement("a");
      link.href = url;

      // Generate filename with current date
      const now = new Date();
      const dateStr = now.toISOString().split("T")[0]; // YYYY-MM-DD format
      const timeStr = now.toTimeString().split(" ")[0].replace(/:/g, "-"); // HH-MM-SS format
      link.download = `orders_export_${dateStr}_${timeStr}.csv`;

      // Trigger download
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Clean up blob URL
      URL.revokeObjectURL(url);

      toast.success(
        `Successfully exported ${filteredOrders.length} orders to Excel format!`,
      );
    } catch (error) {
      console.error("Export failed:", error);
      notify.error("Failed to export orders. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  // Orders placed on the chosen days, from the server (not limited to the loaded list).
  const handleDayExport = async (format: "xlsx" | "csv") => {
    setIsDayExporting(true);
    try {
      const params = new URLSearchParams({ from: dayExportFrom, to: dayExportTo, status: dayExportStatus, format });
      const res = await fetch(getApiUrl(`/admin/orders/export?${params.toString()}`), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const match = (res.headers.get("Content-Disposition") || "").match(/filename="?([^"]+)"?/);
      a.download = match ? match[1] : `orders_${dayExportFrom}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Orders downloaded");
      setShowDayExport(false);
    } catch (e: any) {
      toast.error(e?.message || "Could not download the orders");
    } finally {
      setIsDayExporting(false);
    }
  };

  // Copy "0553055056   3" lines (number and GB) for the chosen days.
  const handleDayCopy = async () => {
    setIsDayExporting(true);
    try {
      const params = new URLSearchParams({ from: dayExportFrom, to: dayExportTo, status: dayExportStatus, format: "lines" });
      const res = await fetch(getApiUrl(`/admin/orders/export?${params.toString()}`), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const text = await res.text();
      const count = text ? text.split("\n").length : 0;
      if (!count) {
        toast.info("No orders on those days.");
        return;
      }
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      toast.success(`Copied ${count} order${count === 1 ? "" : "s"} (number and GB).`);
    } catch (e: any) {
      toast.error(e?.message || "Could not copy the orders");
    } finally {
      setIsDayExporting(false);
    }
  };

  // Download all recipient phone numbers where data was sent (completed orders) - CSV/XLSX
  const handleDownloadPhones = async (format: "csv" | "xlsx" = "csv") => {
    setIsDownloadingPhones(true);
    try {
      const token = localStorage.getItem("token");
      const url = getApiUrl(`/admin/phone-numbers/export?status=completed&format=${format}`);
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = downloadUrl;
      const dispo = res.headers.get("Content-Disposition") || "";
      const fileMatch = dispo.match(/filename="?([^"]+)"?/);
      a.download = fileMatch ? fileMatch[1] : `phone_numbers_${new Date().toISOString().split("T")[0]}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(downloadUrl);
      toast.success(`Phone numbers downloaded (${format.toUpperCase()})`);
    } catch (e: any) {
      console.error("Download phones failed:", e);
      toast.error(e.message || "Failed to download phone numbers");
    } finally {
      setIsDownloadingPhones(false);
    }
  };

  const getPackageNumber = (packageSize: string) => {
    // Extract the numeric part from package size (e.g., "2GB" -> "2", "10MB" -> "10")
    const match = packageSize.match(/(\d+)/);
    return match ? match[1] : "1";
  };

  const getNetworkIcon = (network: string) => {
    const iconClass =
      "w-6 h-6 rounded-full flex items-center justify-center text-white text-xs font-bold";
    switch (network) {
      case "mtn":
        return <div className={`${iconClass} bg-yellow-500`}>MTN</div>;
      case "telecel":
        return <div className={`${iconClass} bg-blue-500`}>TC</div>;
      case "at":
        return <div className={`${iconClass} bg-red-500`}>AT</div>;
      default:
        return <Wifi className="w-6 h-6" />;
    }
  };

  const getNetworkColor = (network: string) => {
    switch (network) {
      case "mtn":
        return "bg-yellow-500";
      case "telecel":
        return "bg-blue-500";
      case "at":
        return "bg-red-500";
      default:
        return "bg-gray-500";
    }
  };

  const stats = {
    totalOrders: orders.length,
    failedOrders: orders.filter((o) => o.status === "failed").length,
    actionOrders: orders.filter(needsAction).length,
    completedOrders: orders.filter((o) => o.status === "completed").length,
    rejectedOrders: orders.filter((o) => o.status === "rejected").length,
    needsReviewOrders: orders.filter((o) => o.needsManualReview).length,
    totalRevenue: orders
      .filter((o) => o.status === "completed")
      .reduce((sum, o) => sum + o.amount, 0),
  };

  return (
    <AdminLayout>
      {/* Hero Header */}
      <div className="relative border-b border-neutral-200 bg-white">
        <div className="container mx-auto px-4 sm:px-6 py-6 sm:py-12 relative">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 mb-2">
                <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                <span className="text-xs font-medium">Orders dashboard</span>
              </div>
              <h1 className="text-xl font-bold text-neutral-900">
                Order management
              </h1>
              <p className="text-sm text-neutral-500">
                Monitor and manage all customer orders in one place
              </p>
            </div>
            <div className="grid grid-cols-2 sm:flex gap-2 sm:gap-3">
              <button
                onClick={loadOrders}
                disabled={isLoadingOrders}
                className="px-4 py-2.5 inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60 min-h-[44px]"
              >
                <RefreshCw className={`w-4 h-4 shrink-0 ${isLoadingOrders ? "animate-spin" : ""}`} />
                {isLoadingOrders ? "Loading..." : "Refresh"}
              </button>
              <button
                onClick={handleExportOrders}
                disabled={isExporting || filteredOrders.length === 0}
                className="px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all sm:hover:scale-105 shadow-lg shadow-amber-500/20 disabled:bg-neutral-600/40 disabled:cursor-not-allowed min-h-[44px]"
              >
                <Download className="w-4 h-4 shrink-0" />
                {isExporting ? "Exporting..." : "Export"}
              </button>
              <button
                onClick={() => setShowDayExport(true)}
                title="Download every order for any day or range of days, with the bundle bought and daily totals"
                className="px-4 py-2.5 inline-flex items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white text-amber-700 hover:bg-amber-50 text-xs sm:text-sm font-semibold min-h-[44px]"
              >
                <Download className="w-4 h-4 shrink-0" />
                Orders by day
              </button>
              <button
                onClick={() => handleDownloadPhones("csv")}
                disabled={isDownloadingPhones}
                title="Download all recipient phone numbers (completed orders) as CSV"
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all sm:hover:scale-105 shadow-lg shadow-emerald-600/20 disabled:opacity-60 min-h-[44px]"
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                {isDownloadingPhones ? "Downloading..." : "Phones CSV"}
              </button>
              <button
                onClick={() => handleDownloadPhones("xlsx")}
                disabled={isDownloadingPhones}
                title="Download all recipient phone numbers as Excel"
                className="px-4 py-2.5 bg-white text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60 min-h-[44px]"
              >
                <Download className="w-4 h-4 shrink-0" />
                XLSX
              </button>
              <button
                onClick={handleReconcileCommissions}
                disabled={isReconciling}
                title="Repay commissions that failed to credit (safe to re-run)"
                className="px-4 py-2.5 inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60 min-h-[44px]"
              >
                <BadgeDollarSign className={`w-4 h-4 shrink-0 ${isReconciling ? "animate-spin" : ""}`} />
                {isReconciling ? "Rechecking..." : "Recheck commissions"}
              </button>
              <button
                onClick={openCommissionAudit}
                title="See delivered orders that never earned a commission - read-only, changes nothing"
                className="px-4 py-2.5 inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60 min-h-[44px]"
              >
                <BadgeDollarSign className="w-4 h-4 shrink-0" />
                Audit commissions
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-8">
        {/* Connection Error Banner */}
        {connectionError && (
          <div className="fixed top-20 left-4 right-4 sm:left-auto sm:right-4 z-50 sm:max-w-md animate-in slide-in-from-right mb-4">
            <div className="bg-white border border-red-200 rounded-lg shadow-xl p-4 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-red-900 mb-1">Connection issue</p>
                <p className="text-xs text-red-700">{connectionError}</p>
                <p className="text-xs text-neutral-500 mt-1">Using demo data. Click refresh to retry.</p>
              </div>
              <button
                onClick={() => setConnectionError(null)}
                className="text-red-400 hover:text-red-600 transition-colors"
                aria-label="Dismiss"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4 mb-6">
          <Card className="border-neutral-200">
            
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                  <Smartphone className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold px-2 py-1 rounded-full bg-amber-100 text-amber-700">Total</span>
              </div>
              <div className="mt-4">
                <p className="text-xs text-neutral-500 font-semibold uppercase tracking-wide mb-1">
                  Total orders
                </p>
                {isLoadingOrders ? (
                  <Skeleton className="h-7 w-16 rounded-md" />
                ) : (
                  <p className="text-xl font-bold text-neutral-900">
                    {stats.totalOrders}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-neutral-200">
            
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                  <Clock className="w-5 h-5" />
                </div>
                {pendingNotifications > 0 && (
                  <span className="text-xs font-bold px-2 py-1 rounded-full bg-red-500 text-white">{pendingNotifications}</span>
                )}
              </div>
              <div className="mt-4">
                <p className="text-xs text-neutral-500 font-semibold uppercase tracking-wide mb-1">
                  Failed
                </p>
                {isLoadingOrders ? (
                  <Skeleton className="h-7 w-10 rounded-md" />
                ) : (
                  <p className="text-xl font-bold text-red-700">
                    {stats.failedOrders}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-neutral-200">
            
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                  <CheckCircle className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-4">
                <p className="text-xs text-neutral-500 font-semibold uppercase tracking-wide mb-1">
                  Completed
                </p>
                {isLoadingOrders ? (
                  <Skeleton className="h-7 w-10 rounded-md" />
                ) : (
                  <p className="text-xl font-bold text-neutral-900 text-emerald-700">
                    {stats.completedOrders}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-neutral-200">
            
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                  <XCircle className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-4">
                <p className="text-xs text-neutral-500 font-semibold uppercase tracking-wide mb-1">
                  Rejected
                </p>
                {isLoadingOrders ? (
                  <Skeleton className="h-7 w-10 rounded-md" />
                ) : (
                  <p className="text-xl font-bold text-neutral-900 text-rose-700">
                    {stats.rejectedOrders}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="relative overflow-hidden border-red-300/60">
            
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                  <AlertTriangle className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-4">
                <p className="text-xs text-neutral-500 font-semibold uppercase tracking-wide mb-1">
                  Needs review
                </p>
                {isLoadingOrders ? (
                  <Skeleton className="h-7 w-10 rounded-md" />
                ) : (
                  <p className="text-xl font-bold text-neutral-900 text-red-700">
                    {stats.needsReviewOrders}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="relative overflow-hidden border-purple-200/60 col-span-2 md:col-span-1">
            
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                  <DollarSign className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-4">
                <p className="text-xs text-neutral-500 font-semibold uppercase tracking-wide mb-1">
                  Revenue
                </p>
                {isLoadingOrders ? (
                  <Skeleton className="h-7 w-24 rounded-md" />
                ) : (
                  <p className="text-xl font-bold text-neutral-900">
                    {formatMoney(stats.totalRevenue)}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className="border border-neutral-200/60 mb-4 sm:mb-6">
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-4">
            <div
              className={`w-11 h-11 shrink-0 rounded-xl flex items-center justify-center ${
                mode.auto ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
              }`}
            >
              {mode.auto ? <Zap className="w-5 h-5" /> : <Hand className="w-5 h-5" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-neutral-900">
                Order sending: {mode.loaded ? (mode.auto ? "Automatic" : "Manual") : "…"}
              </p>
              <p className="text-sm text-neutral-500">
                {mode.forcedByServer
                  ? "Locked to manual by the server setting AUTO_SEND_ORDERS=off."
                  : mode.auto
                    ? "Paid orders go straight to the provider. You only handle failures."
                    : "Paid orders wait for you to send them or confirm you sent them by hand."}
              </p>
            </div>
            <label className="flex items-center gap-3 text-sm font-medium text-neutral-700">
              Manual
              <Switch
                checked={mode.auto}
                onCheckedChange={handleToggleMode}
                disabled={!mode.loaded || savingMode || mode.forcedByServer}
                aria-label="Send orders automatically"
                className="data-[state=unchecked]:bg-neutral-300 data-[state=checked]:bg-emerald-600"
              />
              Automatic
            </label>
          </CardContent>
        </Card>

        <Tabs defaultValue={searchParams.get("status") || searchParams.get("network") ? "all" : "pending"} className="space-y-4 sm:space-y-6">
          <TabsList className="w-full grid grid-cols-3 h-auto">
            <TabsTrigger value="pending" className="text-xs sm:text-sm px-2 py-2">
              {mode.auto ? "Failed" : "To send"} ({stats.actionOrders})
            </TabsTrigger>
            <TabsTrigger value="all" className="text-xs sm:text-sm px-2 py-2">All orders</TabsTrigger>
            <TabsTrigger value="copied" className="text-xs sm:text-sm px-2 py-2">Copied</TabsTrigger>
          </TabsList>

          {/* Pending Orders Tab */}
          <TabsContent value="pending" className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {Object.entries(failedOrdersByNetwork).map(
                ([network, data]: [string, any]) => (
                  <Card key={network} className="relative overflow-hidden border border-neutral-200/60 hover:border-amber-300 transition-colors">
                    
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between mb-5">
                        <div className="flex items-center space-x-3">
                          {getNetworkIcon(network)}
                          <div>
                            <h3 className="font-bold text-lg tracking-tight">
                              {network.toUpperCase()}
                            </h3>
                            <p className="text-sm text-neutral-500">
                              {mode.auto
                                ? `${data.count} failed ${data.count === 1 ? "order" : "orders"}`
                                : `${data.count} to send`}
                            </p>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-neutral-900 text-white">
                          {data.count}
                        </span>
                      </div>

                      <button
                        onClick={() => handleCopyNetworkOrders(network)}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-300 hover:border-amber-300 hover:bg-amber-50 text-sm font-semibold flex items-center justify-center gap-2 transition disabled:opacity-60"
                        disabled={data.count === 0}
                      >
                        <Copy className="w-4 h-4" />
                        Copy orders
                      </button>
                    </CardContent>
                  </Card>
                ),
              )}
            </div>

            {/* Detailed pending orders list */}
            <Card className="border border-neutral-200/60">
              <CardHeader>
                <CardTitle className="text-neutral-900">
                  {mode.auto ? "Failed orders" : "Orders to send"}
                </CardTitle>
                <p className="text-sm text-neutral-500">
                  {mode.auto
                    ? "Orders go to the provider automatically. Only the ones that didn't go through, or are stuck with the provider, land here."
                    : "Manual mode: send each order (Complete), or send it by hand and Confirm Fulfilled. Failed orders are listed too."}
                </p>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {orders
                    .filter(needsAction)
                    .map((order) => (
                      <div
                        key={order.id}
                        className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between p-4 border border-neutral-200 rounded-xl hover:shadow-sm hover:-translate-y-0.5 transition-all"
                      >
                        <div className="flex min-w-0 items-start space-x-4">
                          {getNetworkIcon(order.network)}
                          <div className="min-w-0">
                            <p className="font-semibold text-neutral-900 flex items-center gap-2 flex-wrap">
                              {order.packageName}

                            </p>
                            <p className="text-sm text-neutral-600">
                              {order.customerName} • {order.phoneNumber}
                            </p>
                            <p className="text-sm text-neutral-850 font-semibold mt-1">
                              {formatMoney(order.amount)}
                            </p>
                            <OrderMeta order={order} />
                            {order.externalReference && (
                              <p title={order.externalReference} className="text-[11px] font-mono text-blue-700 bg-blue-50/80 px-2 py-0.5 rounded border border-blue-100 mt-1 block max-w-full truncate">
                                Ref: {order.externalReference}
                              </p>
                            )}
                            {order.needsManualReview ? (
                              <p className="text-xs font-semibold text-red-700 mt-1 flex items-start gap-1">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                Needs manual review: {order.reviewReason || "provider outcome unconfirmed"}. Check the provider dashboard before retrying or refunding.
                              </p>
                            ) : (
                              <p className="text-xs text-red-600 mt-1">
                                {order.adminNotes?.split("\n").pop() || "Didn't go through"}. Retry delivery, confirm if you sent it yourself, or reject and refund.
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 md:justify-end">
                          {canSend(order) && (
                              <Button
                                size="sm"
                                onClick={() => handleApproveOrder(order.id)}
                                disabled={approvingOrderId === order.id || order.needsManualReview}
                                title={order.needsManualReview ? (order.reviewReason || "Needs manual verification before retrying") : undefined}
                                className="bg-emerald-600 hover:bg-emerald-700 w-full sm:w-auto justify-center"
                              >
                                <CheckCircle
                                  className={`w-4 h-4 mr-1 ${
                                    approvingOrderId === order.id
                                      ? "animate-spin"
                                      : ""
                                  }`}
                                />
                                {approvingOrderId === order.id
                                  ? order.status === "failed"
                                    ? "Retrying..."
                                    : "Completing..."
                                  : order.status === "failed"
                                    ? "Retry Delivery"
                                    : "Complete Order"}
                              </Button>
                            )}
                          {needsAdmin(order) && (
                              <Button
                                size="sm"
                                onClick={() => handleConfirmManual(order)}
                                disabled={confirmingOrderId === order.id}
                                className="bg-blue-600 hover:bg-blue-700 w-full sm:w-auto justify-center"
                                title="Confirm manual fulfilment. Use it after you copied the details and sent the data yourself (no API call)."
                              >
                                <BadgeCheck
                                  className={`w-4 h-4 mr-1 ${
                                    confirmingOrderId === order.id
                                      ? "animate-spin"
                                      : ""
                                  }`}
                                />
                                {confirmingOrderId === order.id
                                  ? "Confirming..."
                                  : "Confirm Fulfilled"}
                              </Button>
                            )}
                          {(order.status === "pending" ||
                            order.status === "processing" ||
                            order.status === "failed") && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleSyncOrderStatus(order.id)}
                                disabled={syncingOrderId === order.id}
                                className="border-neutral-300 w-full sm:w-auto justify-center"
                              >
                                <RefreshCw
                                  className={`w-4 h-4 mr-1 ${
                                    syncingOrderId === order.id
                                      ? "animate-spin"
                                      : ""
                                  }`}
                                />
                                {syncingOrderId === order.id
                                  ? "Syncing..."
                                  : "Sync Status"}
                              </Button>
                            )}
                          {canCheckOnMtn(order) && (
                            <MtnCheckPanel
                              className="w-full basis-full"
                              orderId={order.id}
                              lastResult={order.mtnCheckResult}
                              lastMessage={order.mtnCheckMessage}
                              onChecked={(status) => {
                                if (status) setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, status } : o)));
                              }}
                            />
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleCopyOrderReport(order)}
                            className="border-neutral-300 w-full sm:w-auto justify-center"
                            title="Copy the missing-order report for this order"
                          >
                            <Copy className="w-4 h-4 mr-1" />
                            Copy report
                          </Button>
                          {needsAdmin(order) && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleCopyOrder(order)}
                              className="border-neutral-300 w-full sm:w-auto justify-center"
                              title="Copy the number and size to send by hand. Locks the order so it isn't sent automatically."
                            >
                              <Copy className="w-4 h-4 mr-1" />
                              Copy details
                            </Button>
                          )}
                          {["failed", "pending"].includes(order.status) && !order.externalProvider && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setNumberFor(order);
                                setNewNumber(order.phoneNumber || "");
                                setNumberError(null);
                              }}
                              className="border-neutral-300 w-full sm:w-auto justify-center"
                            >
                              <Smartphone className="w-4 h-4 mr-1" />
                              Change number
                            </Button>
                          )}
                          {needsAdmin(order) && order.status !== "processing" && !order.mayStillDeliver && (
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => {
                                setSelectedOrder(order);
                                setShowRejectDialog(true);
                              }}
                              className="w-full sm:w-auto justify-center"
                            >
                              <XCircle className="w-4 h-4 mr-1" />
                              Reject & Refund
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  {stats.actionOrders === 0 && (
                    <p className="text-sm text-neutral-500">
                      {mode.auto ? "No failed orders. Everything went through to the provider." : "Nothing to send right now."}
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* All Orders Tab */}
          <TabsContent value="all" className="space-y-6">
            {/* Filters */}
            <Card>
              <CardContent className="p-4 sm:p-6">
                <div className="flex flex-col lg:flex-row gap-3 sm:gap-4">
                  <div className="flex-1">
                    <div className="relative">
                      <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Search name, phone, recipient, reference…"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-10 min-h-[44px] rounded-lg border-neutral-300 focus-visible:ring-amber-500 focus-visible:ring-2"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Select
                      value={filterStatus}
                      onValueChange={setFilterStatus}
                    >
                      <SelectTrigger className="w-full sm:w-40 min-h-[44px] rounded-lg border-neutral-300 focus-visible:ring-amber-500 focus-visible:ring-2">
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All status</SelectItem>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="processing">Processing</SelectItem>
                        <SelectItem value="completed">Completed</SelectItem>
                        <SelectItem value="failed">Failed</SelectItem>
                        <SelectItem value="rejected">Rejected</SelectItem>
                      </SelectContent>
                    </Select>

                    <Select
                      value={filterNetwork}
                      onValueChange={setFilterNetwork}
                    >
                      <SelectTrigger className="w-full sm:w-40 min-h-[44px] rounded-lg border-neutral-300 focus-visible:ring-amber-500 focus-visible:ring-2">
                        <SelectValue placeholder="Network" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All networks</SelectItem>
                        <SelectItem value="mtn">MTN</SelectItem>
                        <SelectItem value="telecel">Telecel</SelectItem>
                        <SelectItem value="at">AT</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Orders Table */}
            <Card>
              <CardContent className="p-0">
                {isLoadingOrders ? (
                  <div className="py-6 px-6 space-y-3">
                    {Array.from({ length: 5 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-4 border-b border-neutral-100 pb-3"
                      >
                        <Skeleton className="h-4 w-40" />
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-4 w-20" />
                      </div>
                    ))}
                  </div>
                ) : filteredOrders.length === 0 ? (
                  <div className="py-16 px-6 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-neutral-100 mx-auto mb-4 flex items-center justify-center">
                      <Search className="w-7 h-7 text-neutral-500" />
                    </div>
                    <h3 className="text-lg font-bold text-neutral-900 mb-1">
                      No orders found
                    </h3>
                    <p className="text-sm text-neutral-600">
                      Try adjusting your search or filters to find what you need.
                    </p>
                  </div>
                ) : (
                  <div className="hidden md:block overflow-x-auto max-h-[70vh] overflow-y-auto">
                    <table className="w-full">
                      <thead className="border-b sticky top-0 bg-white z-10 shadow-sm">
                        <tr className="text-left">
                          <th className="p-3 font-semibold text-neutral-700">
                            Order ID
                          </th>
                          <th className="p-3 font-semibold text-neutral-700">
                            Customer
                          </th>
                          <th className="p-3 font-semibold text-neutral-700">
                            Placed
                          </th>
                          <th className="p-3 font-semibold text-neutral-700">
                            Network
                          </th>
                          <th className="p-3 font-semibold text-neutral-700">
                            Package
                          </th>
                          <th className="p-3 font-semibold text-neutral-700">
                            Amount
                          </th>
                          <th className="p-3 font-semibold text-neutral-700">
                            Status
                          </th>
                          <th className="p-3 font-semibold text-neutral-700">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedOrders.map((order) => (
                          <tr
                            key={order.id}
                            className="border-b hover:bg-neutral-50/60 transition-colors"
                          >
                            <td className="p-3 font-mono text-sm">{order.id}</td>
                            <td className="p-3">
                              <div>
                                <p className="font-medium">{order.customerName}</p>
                                <p className="text-sm text-muted-foreground">
                                  {order.customerPhone}
                                </p>
                              </div>
                            </td>
                            <td className="p-3 text-sm whitespace-nowrap">
                              {formatDateTime(order.createdAt)}
                              {order.completedAt && order.status === "completed" && (
                                <p className="text-xs text-neutral-500">Delivered {formatDateTime(order.completedAt)}</p>
                              )}
                            </td>
                            <td className="p-3">
                              <div className="flex items-center space-x-2">
                                {getNetworkIcon(order.network)}
                                <span className="capitalize">
                                  {order.network}
                                </span>
                              </div>
                            </td>
                            <td className="p-3">
                              <div>
                                <p className="font-medium">{order.packageName}</p>
                                <p className="text-sm text-muted-foreground">
                                  To: {order.phoneNumber}
                                </p>
                                <p className="text-xs text-neutral-500 mt-1">
                                  Provider:{" "}
                                  {order.externalProvider ? (
                                    <span className="font-medium text-neutral-700">{providerName(order.externalProvider)}</span>
                                  ) : (
                                    <span className="italic">{order.status === "completed" ? "sent by hand" : "not sent"}</span>
                                  )}
                                  <NumberCheckNote check={order.mtnNumberCheck} />
                                </p>
                                {order.externalReference && (
                                  <p title={order.externalReference} className="text-xs font-mono text-blue-700 bg-blue-50/80 px-2 py-0.5 rounded border border-blue-100 mt-1 block max-w-[14rem] truncate">
                                    Ref: {order.externalReference}
                                  </p>
                                )}
                              </div>
                            </td>
                            <td className="p-3 font-medium">
                              {formatMoney(order.amount)}
                            </td>
                            <td className="p-3">
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge
                                  variant={
                                    order.status === "completed"
                                      ? "default"
                                      : order.status === "pending"
                                        ? "secondary"
                                        : order.status === "rejected"
                                          ? "destructive"
                                          : "outline"
                                  }
                                >
                                  {isWithProvider(order) ? "Processing" : order.status}
                                </Badge>
                                {order.needsManualReview && (
                                  <Badge
                                    variant="destructive"
                                    className="gap-1"
                                    title={order.reviewReason || "Provider outcome unconfirmed. Verify manually before retrying or refunding"}
                                  >
                                    <AlertTriangle className="w-3 h-3" />
                                    Needs review
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="p-3">
                              <div className="flex gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleCopyOrderReport(order)}
                                  title="Copy the missing-order report for this order"
                                  className="whitespace-nowrap"
                                >
                                  <Copy className="w-4 h-4" />
                                  <span className="ml-1">Copy report</span>
                                </Button>
                                {order.status === "completed" && (
                                  <ReceiptDownloadButton
                                    kind="data"
                                    orderId={order.id}
                                    variant="icon"
                                  />
                                )}
                                {isWithProvider(order) && (
                                  <span
                                    className="self-center text-xs text-neutral-500"
                                    title="Already sent. It is checked with the provider every few minutes. Use the sync button to check now."
                                  >
                                    With {providerName(order.externalProvider)}
                                  </span>
                                )}
                                {canSend(order) && (
                                    <Button
                                      size="sm"
                                      onClick={() => handleApproveOrder(order.id)}
                                      disabled={approvingOrderId === order.id || order.needsManualReview}
                                      className="bg-green-600 hover:bg-green-700"
                                      title={
                                        order.needsManualReview
                                          ? order.reviewReason || "Needs manual verification before retrying"
                                          : order.status === "failed"
                                            ? "Retry delivery"
                                            : "Complete / send to network"
                                      }
                                    >
                                      <CheckCircle
                                        className={`w-4 h-4 ${
                                          approvingOrderId === order.id
                                            ? "animate-spin"
                                            : ""
                                        }`}
                                      />
                                    </Button>
                                  )}
                                {needsAdmin(order) && (
                                    <Button
                                      size="sm"
                                      onClick={() => handleConfirmManual(order)}
                                      disabled={confirmingOrderId === order.id}
                                      className="bg-blue-600 hover:bg-blue-700"
                                      title="Confirm manual fulfilment. Use it after you copied the details and sent the data yourself (no API call)."
                                    >
                                      <BadgeCheck
                                        className={`w-4 h-4 ${
                                          confirmingOrderId === order.id
                                            ? "animate-spin"
                                            : ""
                                        }`}
                                      />
                                    </Button>
                                  )}
                                {(order.status === "pending" ||
                                  order.status === "processing" ||
                                  order.status === "failed") && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleSyncOrderStatus(order.id)}
                                      disabled={syncingOrderId === order.id}
                                      title="Sync status from external provider"
                                    >
                                      <RefreshCw
                                        className={`w-4 h-4 ${
                                          syncingOrderId === order.id
                                            ? "animate-spin"
                                            : ""
                                        }`}
                                      />
                                    </Button>
                                  )}
                                {canCheckOnMtn(order) && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleMtnCheck(order.id)}
                                    disabled={mtnCheckingId === order.id}
                                    title="Ask MTN what it delivered to this number"
                                    className="border-amber-300 text-amber-800 hover:bg-amber-50"
                                  >
                                    {mtnCheckingId === order.id ? "..." : "MTN"}
                                  </Button>
                                )}
                                {needsAdmin(order) &&
                                  !order.mayStillDeliver &&
                                  order.paymentMethod !== "paystack" && (
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      onClick={() => {
                                        setSelectedOrder(order);
                                        setShowRejectDialog(true);
                                      }}
                                      title="Reject & refund"
                                    >
                                      <XCircle className="w-4 h-4" />
                                    </Button>
                                  )}
                                {order.paymentMethod === "paystack" && (
                                  <span
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5"
                                    title="Paid by customer via Paystack (QR purchase). Cannot be rejected or refunded. Approve to deliver the data."
                                  >
                                    <QrCode className="w-3 h-3" />
                                    QR · No refund
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Mobile order cards (table is desktop-only) */}
            {filteredOrders.length > 0 && (
              <div className="md:hidden space-y-3">
                {paginatedOrders.map((order) => (
                  <div key={order.id} className="bg-white border border-neutral-200 rounded-xl p-4">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {getNetworkIcon(order.network)}
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-neutral-900 truncate">{order.packageName}</p>
                          <p className="text-xs text-neutral-500 truncate">{order.customerName} • {order.phoneNumber}</p>
                        </div>
                      </div>
                      <Badge
                        variant={
                          order.status === "completed"
                            ? "default"
                            : order.status === "pending"
                              ? "secondary"
                              : order.status === "rejected"
                                ? "destructive"
                                : "outline"
                        }
                        className="shrink-0"
                      >
                        {order.status}
                      </Badge>
                    </div>
                    {order.needsManualReview && (
                      <Badge
                        variant="destructive"
                        className="gap-1 mb-2"
                        title={order.reviewReason || "Provider outcome unconfirmed"}
                      >
                        <AlertTriangle className="w-3 h-3" />
                        Needs review: {order.reviewReason || "verify with provider before retrying/refunding"}
                      </Badge>
                    )}
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-bold">{formatMoney(order.amount)}</span>
                      <span className="text-[11px] text-neutral-400 font-mono truncate max-w-[45%]">{order.id.slice(0, 8)}…</span>
                    </div>
                    <p className="text-xs text-neutral-500 mb-2">
                      Placed {formatDateTime(order.createdAt)}
                      {order.completedAt && order.status === "completed" && <> · Delivered {formatDateTime(order.completedAt)}</>}
                    </p>
                    {order.externalReference && (
                      <p className="text-[11px] font-mono text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-100 mb-3 truncate">
                        Ref: {order.externalReference}
                      </p>
                    )}
                    {isWithProvider(order) && (
                      <p className="mt-2 text-xs text-neutral-500">With {providerName(order.externalProvider)}</p>
                    )}
                    <div className="grid grid-cols-2 gap-2 mt-2">
                      {canSend(order) && (
                          <>
                            <Button
                              size="sm"
                              onClick={() => handleApproveOrder(order.id)}
                              disabled={approvingOrderId === order.id || order.needsManualReview}
                              className="bg-emerald-600 hover:bg-emerald-700 min-h-[44px] justify-center"
                            >
                              <CheckCircle className={`w-4 h-4 mr-1 shrink-0 ${approvingOrderId === order.id ? "animate-spin" : ""}`} />
                              {approvingOrderId === order.id
                                ? "Working..."
                                : order.status === "failed" ? "Retry" : "Complete"}
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={order.paymentMethod === "paystack"}
                              title={order.paymentMethod === "paystack" ? "Paid by Paystack: can't be refunded here" : undefined}
                              onClick={() => {
                                setSelectedOrder(order);
                                setShowRejectDialog(true);
                              }}
                              className="min-h-[44px] justify-center"
                            >
                              <XCircle className="w-4 h-4 mr-1 shrink-0" />
                              Reject
                            </Button>
                          </>
                        )}
                      {needsAdmin(order) && (
                        <Button
                          size="sm"
                          onClick={() => handleConfirmManual(order)}
                          disabled={confirmingOrderId === order.id}
                          className="bg-blue-600 hover:bg-blue-700 min-h-[44px] justify-center col-span-2"
                        >
                          <BadgeCheck className={`w-4 h-4 mr-1 shrink-0 ${confirmingOrderId === order.id ? "animate-spin" : ""}`} />
                          {confirmingOrderId === order.id ? "Confirming..." : "Confirmed, I sent it"}
                        </Button>
                      )}
                      {(order.status === "pending" ||
                        order.status === "processing" ||
                        order.status === "failed") && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleSyncOrderStatus(order.id)}
                          disabled={syncingOrderId === order.id}
                          className="min-h-[44px] justify-center col-span-2"
                        >
                          <RefreshCw className={`w-4 h-4 mr-1 shrink-0 ${syncingOrderId === order.id ? "animate-spin" : ""}`} />
                          {syncingOrderId === order.id ? "Syncing..." : "Sync status"}
                        </Button>
                      )}
                      {canCheckOnMtn(order) && (
                        <MtnCheckPanel
                          className="col-span-2"
                          orderId={order.id}
                          lastResult={order.mtnCheckResult}
                          lastMessage={order.mtnCheckMessage}
                          onChecked={(status) => {
                            if (status) setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, status } : o)));
                          }}
                        />
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyOrderReport(order)}
                        className="min-h-[44px] justify-center col-span-2"
                      >
                        <Copy className="w-4 h-4 mr-1 shrink-0" />
                        Copy report
                      </Button>
                      {order.status === "completed" && (
                        <ReceiptDownloadButton
                          kind="data"
                          orderId={order.id}
                          label="Download receipt"
                          className="col-span-2 min-h-[44px] justify-center"
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Pagination (was missing — only first 10 were reachable) */}
            {filteredOrders.length > 0 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white border border-neutral-200 rounded-xl px-4 py-3">
                <p className="text-xs sm:text-sm text-neutral-500">
                  Showing {(currentPage - 1) * itemsPerPage + 1}-{Math.min(currentPage * itemsPerPage, filteredOrders.length)} of {filteredOrders.length}
                </p>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                    className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 justify-center"
                  >
                    Previous
                  </Button>
                  <span className="text-xs sm:text-sm font-semibold whitespace-nowrap px-1">
                    {currentPage} / {Math.max(1, totalPages)}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCurrentPage(Math.min(Math.max(1, totalPages), currentPage + 1))}
                    disabled={currentPage >= totalPages || totalPages === 0}
                    className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 justify-center"
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>

          {/* Copied Orders Tab */}
          <TabsContent value="copied" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Copied — waiting for you to send</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {orders
                    .filter((o) => copiedOrders.includes(o.id))
                    .map((order) => (
                      <div
                        key={order.id}
                        className="flex items-center justify-between gap-3 p-4 border rounded-lg bg-blue-50"
                      >
                        <div className="flex items-center space-x-4">
                          {getNetworkIcon(order.network)}
                          <div>
                            <p className="font-medium">{order.packageName}</p>
                            <p className="text-sm text-muted-foreground">
                              {order.customerName} • {order.phoneNumber}
                            </p>
                            <p className="text-sm text-blue-600">
                              Details copied. Mark it fulfilled once you've sent the data.
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleCopyOrderReport(order)}
                            title="Copy the missing-order report for this order"
                            className="border-neutral-300 justify-center"
                          >
                            <Copy className="w-4 h-4 mr-1" />
                            Copy report
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => handleConfirmManual(order)}
                            disabled={confirmingOrderId === order.id}
                            className="bg-green-600 hover:bg-green-700 shrink-0 justify-center"
                          >
                            {confirmingOrderId === order.id ? "Confirming..." : "Confirm Fulfilled"}
                          </Button>
                        </div>
                      </div>
                    ))}

                  {copiedOrders.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground">
                      Nothing copied for sending. Use "Copy details" on an order you are sending by hand.
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* Commission audit (read-only dry run) */}
      <Dialog open={showCommissionAudit} onOpenChange={setShowCommissionAudit}>
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Commission audit</DialogTitle>
            <DialogDescription>
              Delivered orders with no commission. Nothing here changes a balance — this is the dry run.
            </DialogDescription>
          </DialogHeader>

          {isAuditing && !commissionAudit ? (
            <p className="py-8 text-center text-sm text-neutral-500">Checking delivered orders…</p>
          ) : commissionAudit ? (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg border border-neutral-200 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-neutral-500">Owed</p>
                  <p className="mt-1 text-lg font-bold text-emerald-700">{formatMoney(commissionAudit.owed ?? 0)}</p>
                </div>
                <div className="rounded-lg border border-neutral-200 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-neutral-500">Orders</p>
                  <p className="mt-1 text-lg font-bold text-neutral-900">{commissionAudit.owes ?? 0}</p>
                </div>
                <div className="rounded-lg border border-neutral-200 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-neutral-500">No commission due</p>
                  <p className="mt-1 text-lg font-bold text-neutral-900">{commissionAudit.counts?.by_design ?? 0}</p>
                </div>
              </div>

              {(commissionAudit.startingPrices?.ordersMissingSnapshot ?? 0) > 0 && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  {commissionAudit.startingPrices.ordersMissingSnapshot} of these were placed before prices were recorded.
                  They are marked “Needs review” and will not be auto-paid.
                </p>
              )}

              {(commissionAudit.belowBasePrices?.length ?? 0) > 0 && (
                <div>
                  <p className="mb-1 text-sm font-semibold text-neutral-900">Agent prices at or below base</p>
                  <p className="mb-2 text-xs text-neutral-500">
                    Every sale at these prices earns no commission. Raise the agent price, or lower the base price, in Agent pricing.
                  </p>
                  <div className="max-h-40 overflow-auto rounded-lg border border-neutral-200">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-neutral-50 text-neutral-500">
                        <tr>
                          <th className="px-3 py-2 font-medium">Agent</th>
                          <th className="px-3 py-2 font-medium">Bundle</th>
                          <th className="px-3 py-2 text-right font-medium">Base</th>
                          <th className="px-3 py-2 text-right font-medium">Agent</th>
                          <th className="px-3 py-2 text-right font-medium">Gap</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {commissionAudit.belowBasePrices.map((p: any) => (
                          <tr key={`${p.agentId}-${p.packageId}`}>
                            <td className="px-3 py-1.5 text-neutral-800">{p.agentName}</td>
                            <td className="px-3 py-1.5 text-neutral-600">{p.packageName}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(p.basePrice)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(p.agentPrice)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums text-red-700">{formatMoney(p.gap)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div>
                <p className="mb-2 text-sm font-semibold text-neutral-900">Orders with a gap</p>
                <div className="max-h-72 overflow-auto rounded-lg border border-neutral-200">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-neutral-50 text-neutral-500">
                      <tr>
                        <th className="px-3 py-2 font-medium">Order</th>
                        <th className="px-3 py-2 font-medium">Reason</th>
                        <th className="px-3 py-2 text-right font-medium">Paid</th>
                        <th className="px-3 py-2 text-right font-medium">Base</th>
                        <th className="px-3 py-2 text-right font-medium">Owed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {commissionAudit.rows
                        .filter((r: any) => r.reason !== "by_design")
                        .map((r: any) => (
                          <tr key={r.orderId}>
                            <td className="px-3 py-1.5">
                              <p className="font-medium text-neutral-900">{r.packageName || "Bundle"}</p>
                              <p className="text-[11px] text-neutral-500">
                                {r.phone || "—"} · {r.reference || r.orderId.slice(0, 8)}
                                {r.completedAt ? ` · ${formatDateTime(r.completedAt)}` : ""}
                              </p>
                              <p className="mt-0.5 text-[11px] text-neutral-500">{r.note}</p>
                            </td>
                            <td className="px-3 py-1.5">
                              <span
                                className={
                                  r.reason === "owes_commission"
                                    ? "rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800"
                                    : "rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium text-neutral-700"
                                }
                              >
                                {REASON_LABEL[r.reason] || r.reason}
                              </span>
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(r.amount)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {r.basePrice === null ? "—" : formatMoney(r.basePrice)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-emerald-700">
                              {r.owed > 0 ? formatMoney(r.owed) : "—"}
                            </td>
                          </tr>
                        ))}
                      {commissionAudit.rows.filter((r: any) => r.reason !== "by_design").length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-3 py-6 text-center text-neutral-500">
                            No commission gaps in the audited orders.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-neutral-500">No audit loaded.</p>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCommissionAudit(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Change number dialog */}
      <Dialog open={Boolean(numberFor)} onOpenChange={(open) => !open && setNumberFor(null)}>
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change number</DialogTitle>
            <DialogDescription>
              {numberFor?.packageName} for {numberFor?.customerName}. Currently {numberFor?.phoneNumber}.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="tel"
            inputMode="tel"
            autoFocus
            value={newNumber}
            onChange={(e) => {
              setNewNumber(e.target.value);
              setNumberError(null);
            }}
            placeholder="0241234567"
            aria-label="New phone number"
          />
          {numberError && <p className="text-sm text-red-700">{numberError}</p>}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setNumberFor(null)}>Cancel</Button>
            <Button onClick={handleChangeNumber} disabled={savingNumber || !newNumber.trim()}>
              {savingNumber ? "Saving..." : "Save number"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Order Dialog */}
      <Dialog open={showDayExport} onOpenChange={setShowDayExport}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Orders by day</DialogTitle>
            <DialogDescription>
              Every order placed on these days, with the bundle bought. The Excel file also has the totals for each day.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-sm">
                <span className="text-neutral-600">From</span>
                <Input type="date" value={dayExportFrom} max={todayIso} onChange={(e) => setDayExportFrom(e.target.value)} />
              </label>
              <label className="grid gap-1 text-sm">
                <span className="text-neutral-600">To</span>
                <Input type="date" value={dayExportTo} max={todayIso} onChange={(e) => setDayExportTo(e.target.value)} />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => { setDayExportFrom(todayIso); setDayExportTo(todayIso); }}>
                Today
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
                  setDayExportFrom(y);
                  setDayExportTo(y);
                }}
              >
                Yesterday
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setDayExportFrom(new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10));
                  setDayExportTo(todayIso);
                }}
              >
                Last 7 days
              </Button>
            </div>
            <label className="grid gap-1 text-sm">
              <span className="text-neutral-600">Which orders</span>
              <Select value={dayExportStatus} onValueChange={(v) => setDayExportStatus(v as "all" | "completed")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All orders</SelectItem>
                  <SelectItem value="completed">Delivered only</SelectItem>
                </SelectContent>
              </Select>
            </label>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={handleDayCopy} disabled={isDayExporting}>
              <Copy className="w-4 h-4 mr-2" />
              Copy numbers and GB
            </Button>
            <Button type="button" variant="outline" onClick={() => handleDayExport("csv")} disabled={isDayExporting}>
              CSV
            </Button>
            <Button type="button" onClick={() => handleDayExport("xlsx")} disabled={isDayExporting} className="bg-amber-500 hover:bg-amber-600">
              <Download className="w-4 h-4 mr-2" />
              {isDayExporting ? "Preparing..." : "Download Excel"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
        <DialogContent className="max-w-[calc(100vw-2rem)]">
          <DialogHeader>
            <DialogTitle className="flex items-center space-x-2">
              <AlertTriangle className="w-5 h-5 text-red-500" />
              <span>Reject order</span>
            </DialogTitle>
            <DialogDescription>
              Rejecting this order refunds the payer's wallet. Paystack QR
              orders cannot be rejected. The customer paid Paystack directly,
              so the only resolution is approving the order for delivery.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <p>
              Are you sure you want to reject order {selectedOrder?.id}? The
              payer will be refunded{" "}
              {selectedOrder?.paymentMethod === "paystack"
                ? "GHS 0.00 (Paystack QR orders are not refunded. Approve the order instead.)"
                : `${formatMoney(selectedOrder?.amount ?? 0)}`}
              .
            </p>

            <div>
              <label className="text-sm font-medium">Rejection Reason *</label>
              <Textarea
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Please provide a reason for rejecting this order..."
                className="mt-1"
                rows={3}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowRejectDialog(false);
                setSelectedOrder(null);
                setRejectionReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleRejectOrder}
              disabled={!rejectionReason.trim()}
            >
              Reject & Refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
