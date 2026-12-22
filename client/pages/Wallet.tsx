import { useState, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import Layout from "@/components/Layout";
import WhatsAppIcon from "@/components/WhatsAppIcon";
import {
  Wallet,
  Plus,
  Eye,
  EyeOff,
  Copy,
  CreditCard,
  RefreshCw,
  Loader2,
  Mail,
  FileText,
  CheckCircle,
  Clock,
  Smartphone,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { notify } from "@/components/app/notify";
import { cn } from "@/lib/utils";
import type { PaystackInitializeResponse } from "@shared/api";
import { getApiUrl } from "@/utils/api-config";
import { formatDateTime, formatMoney } from "@/lib/format";
import { useWalletBalance } from "@/contexts/WalletBalanceContext";

/** Server wordings that mean "the money is already in the wallet". */
function isAlreadyProcessedMessage(message: unknown): boolean {
  return /alread.*(process|credit)|duplicate/i.test(String(message || ""));
}

/** Shared amount picker used by both top-up dialogs (each dialog owns the rest). */
function TopUpAmountField({
  value,
  onChange,
  accent,
  feeBox,
}: {
  value: string;
  onChange: (v: string) => void;
  accent: "emerald" | "blue";
  feeBox?: ReactNode;
}) {
  const ring = accent === "emerald"
    ? "focus:border-emerald-500 focus:ring-emerald-500/20"
    : "focus:border-blue-500 focus:ring-blue-500/20";
  const quickActive = accent === "emerald"
    ? "border-emerald-600 bg-emerald-50 text-emerald-700"
    : "border-blue-600 bg-blue-50 text-blue-700";
  return (
    <div className="space-y-2">
      <Label htmlFor="topUpAmount" className="text-sm font-semibold text-neutral-700">
        Amount (GHS)
      </Label>
      <div className="relative">
        <div className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500 font-semibold pointer-events-none z-10">
          GHS
        </div>
        <Input
          id="topUpAmount"
          type="number"
          step="0.01"
          min="10"
          max="10000"
          placeholder="10.00"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`text-base py-3 pl-12 pr-4 border-neutral-300 bg-white hover:border-neutral-400 ${ring} focus:ring-2 transition-all shadow-sm`}
          required
        />
      </div>
      <p className="text-xs text-neutral-500">
        Minimum: GHS 10.00 • Maximum: GHS 10,000.00
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
        {[10, 20, 50, 100, 200].map((quick) => (
          <button
            key={quick}
            type="button"
            onClick={() => onChange(String(quick))}
            className={
              value === String(quick)
                ? `h-10 rounded-full border px-4 text-sm font-bold ${quickActive}`
                : "h-10 rounded-full border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
            }
          >
            {quick}
          </button>
        ))}
      </div>
      {feeBox}
    </div>
  );
}

export default function WalletPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [user, setUser] = useState<any>(null);
  const [balanceVisible, setBalanceVisible] = useState(true);
  const [showPaystackModal, setShowPaystackModal] = useState(false);
  const [showManualModal, setShowManualModal] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [transactionId, setTransactionId] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [isLoadingTransactions, setIsLoadingTransactions] = useState(false);
  const [verifyingReference, setVerifyingReference] = useState<string | null>(null);
  const [pendingReference, setPendingReference] = useState<string | null>(null);
  // Guards the Paystack callback: the effect below can re-run (StrictMode,
  // search-param churn) — each reference verifies exactly once per mount.
  const callbackVerifiedRef = useRef<string | null>(null);
  const [adminMoMoNumber, setAdminMoMoNumber] = useState("");
  const [selectedNetwork, setSelectedNetwork] = useState<"mtn"|"telecel"|"at">("mtn");
  const [paystackFeeRate, setPaystackFeeRate] = useState(0.02);
  const [adminMoMoName, setAdminMoMoName] = useState("");
  // Per-network receiving numbers loaded from Super Admin settings
  const [networkNumbers, setNetworkNumbers] = useState<Record<string, { number: string; name: string }>>({
    mtn:     { number: "", name: "" },
    telecel: { number: "", name: "" },
    at:      { number: "", name: "" },
  });
  const [lifetimeDeposits, setLifetimeDeposits] = useState<number>(0);

  // Lifetime "money added" from the server summary (full table, not the
  // capped 20-row list below).
  const fetchLifetimeDeposits = async () => {
    try {
      const response = await fetch(getApiUrl("/dashboard/summary"), {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.data) {
          setLifetimeDeposits(Number(data.data.totalDeposited) || 0);
        }
      }
    } catch {
      /* balance card below still works — this is display-only */
    }
  };

  // Shared balance (single source of truth) — this page's refresh button,
  // top-up verifications, and big number all run through it.
  const { balance: liveBalance, isLoading: balanceLoading, refresh: refreshBalance } = useWalletBalance();
  const shownBalance = liveBalance ?? Number(user?.walletBalance || 0);
  const balanceUnknown = liveBalance === null && balanceLoading;

  // Fetch wallet balance from backend (via the shared provider)
  const fetchWalletBalance = async () => {
    if (!user?.id) return;
    setIsRefreshing(true);
    try {
      const fresh = await refreshBalance();
      if (fresh !== null) {
        notify.success("Wallet balance refreshed!");
      } else {
        notify.error("Failed to refresh wallet balance.");
      }
    } catch (error) {
      notify.error("Error refreshing wallet balance.");
    } finally {
      setIsRefreshing(false);
    }
  };
  // Fetch transactions
  const fetchTransactions = async () => {
    if (!user?.id) return;
    setIsLoadingTransactions(true);
    try {
      const response = await fetch(getApiUrl(`/wallet/${user.id}`), {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.data.transactions) {
          setTransactions(data.data.transactions);
        }
      }
    } catch (error) {
      notify.error(error, "We could not load your transactions. Please try again.");
    } finally {
      setIsLoadingTransactions(false);
    }
  };

  const verifyPayment = async (reference: string) => {
    try {
      const response = await fetch(getApiUrl("/paystack/verify"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ reference }),
      });

      const data = await response.json();

      if (data.success) {
        notify.success("Payment verified! Your wallet has been credited.");
        // Refresh the shared balance (updates this page, the snapshot, and
        // every other reader) instead of hand-editing the user object.
        await refreshBalance().catch(() => null);
        fetchTransactions();
      } else if (isAlreadyProcessedMessage(data.error)) {
        // The webhook usually credits first while the user is still on
        // Paystack — "already processed" means the money IS in the wallet.
        notify.success("Payment confirmed. Your wallet was already credited.");
        await refreshBalance().catch(() => null);
        fetchTransactions();
      } else {
        notify.error(data.error || "Payment verification failed");
      }
    } catch (error: any) {
      console.error("Error verifying payment:", error);
      notify.error("Failed to verify payment. Please contact support.");
    }
  };

  /** Manual "Check status" for pending Paystack top-ups (handles ghost transactions). */
  const checkTopUpStatus = async (reference: string) => {
    if (!reference || verifyingReference) return;
    setVerifyingReference(reference);
    try {
      const response = await fetch(getApiUrl(`/paystack/verify-topup/${encodeURIComponent(reference)}`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });
      const data = await response.json();

      if (data.success) {
        notify.success(data.message || "Payment verified! Your wallet has been credited.");
        await refreshBalance().catch(() => null);
        fetchTransactions();
      } else if (isAlreadyProcessedMessage(data.error)) {
        notify.success("Payment confirmed. Your wallet was already credited.");
        await refreshBalance().catch(() => null);
        fetchTransactions();
      } else {
        notify.error(data.error || "Verification failed");
      }
    } catch (error: any) {
      console.error("Check status error:", error);
      notify.error("Failed to check status. Please try again.");
    } finally {
      setVerifyingReference(null);
    }
  };

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      const parsedUser = JSON.parse(userData);
      setUser({
        ...parsedUser,
        walletBalance: parsedUser.walletBalance || 0,
      });
      // Set email from user data or use phone as fallback
      setUserEmail(parsedUser.email || `${parsedUser.phone}@example.com`);
    }

    // Load admin settings for manual topup — use new per-network endpoint
    const loadAdminSettings = async () => {
      try {
        const response = await fetch(getApiUrl("/public/payment-numbers"));
        if (response.ok) {
          const data = await response.json();
          if (data.success && data.data) {
            const s = data.data;
            // Per-network numbers
            setNetworkNumbers({
              mtn:     { number: s.mtnMomoNumber     || s.generalMomoNumber || "", name: s.mtnMomoName     || s.generalMomoName || "" },
              telecel: { number: s.telecelMomoNumber  || s.generalMomoNumber || "", name: s.telecelMomoName  || s.generalMomoName || "" },
              at:      { number: s.atMomoNumber       || s.generalMomoNumber || "", name: s.atMomoName       || s.generalMomoName || "" },
            });
            // General fallback
            setAdminMoMoNumber(s.generalMomoNumber || s.mtnMomoNumber || "");
            setAdminMoMoName(s.generalMomoName || s.siteName || "Just Ask Data");
            return;
          }
        }
        // Fallback: old endpoint
        const r2 = await fetch(getApiUrl("/public/payment-settings"));
        if (r2.ok) {
          const d2 = await r2.json();
          if (d2.success && d2.data) {
            const s2 = d2.data;
            setAdminMoMoNumber(s2.adminMoMoNumber || "");
            setAdminMoMoName(s2.adminMoMoName || s2.companyName || "");
            const serverFee = Number(s2.platformFeePercentage);
            if (Number.isFinite(serverFee) && serverFee >= 0 && serverFee <= 0.1) setPaystackFeeRate(serverFee);
          }
        }
      } catch {
        // silent — placeholders already set
      }

      // Fallback to localStorage
      const platformSettings = localStorage.getItem("platformSettings");
      const systemConfig = localStorage.getItem("systemConfig");
      const ps = platformSettings ? JSON.parse(platformSettings) : {};
      const sc = systemConfig ? JSON.parse(systemConfig) : {};
      const settings = { ...sc, ...ps }; // platformSettings overrides
      setAdminMoMoNumber(settings.adminMoMoNumber || settings.adminPhone || "0200000000");
      const name = settings.adminMoMoName || settings.companyName || settings.siteName;
      setAdminMoMoName(name || "");
    };
    loadAdminSettings();

    // Check for payment success callback
    const paymentStatus = searchParams.get("payment");
    const referenceFromUrl = searchParams.get("reference");
    
    // Get reference from URL or localStorage
    const reference = referenceFromUrl || localStorage.getItem("pendingPaystackReference");
    
    if (paymentStatus === "success" && reference) {
      // Verify the transaction (exactly once per reference)
      if (callbackVerifiedRef.current !== reference) {
        callbackVerifiedRef.current = reference;
        verifyPayment(reference);
      }
      // Clean up URL and localStorage
      setSearchParams({});
      localStorage.removeItem("pendingPaystackReference");
    } else if (paymentStatus === "success" && !reference) {
      // If we have success but no reference, check for pending reference
      const pendingRef = localStorage.getItem("pendingPaystackReference");
      if (pendingRef && callbackVerifiedRef.current !== pendingRef) {
        callbackVerifiedRef.current = pendingRef;
        verifyPayment(pendingRef);
        localStorage.removeItem("pendingPaystackReference");
      }
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (user?.id) {
      fetchTransactions();
      void fetchLifetimeDeposits();
    }
  }, [user?.id]);

  const calculateFee = (amount: number, isPaystack: boolean): { fee: number; creditAmount: number; paymentAmount: number } => {
    const creditAmount = amount;
    // Paystack: server-configured rate. Manual: no fee - user pays exactly the credit amount
    const fee = isPaystack ? amount * paystackFeeRate : 0;
    const paymentAmount = amount + fee;
    return {
      fee: Math.round(fee * 100) / 100,
      creditAmount: Math.round(creditAmount * 100) / 100,
      paymentAmount: Math.round(paymentAmount * 100) / 100,
    };
  };
  const feePercentLabel = `${Math.round(paystackFeeRate * 1000) / 10}%`;

  const handlePaystackTopUp = async () => {
    if (!topUpAmount || !userEmail) {
      notify.error("Please fill in all fields");
      return;
    }

    if (!user?.id) {
      notify.error("User not authenticated. Please login again.");
      return;
    }

    // amount is the desired credit amount
    const creditAmount = parseFloat(topUpAmount);
    if (isNaN(creditAmount) || creditAmount < 10 || creditAmount > 10000) {
      notify.error("Credit amount must be between GHS 10 and GHS 10,000");
      return;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(userEmail)) {
      notify.error("Please enter a valid email address");
      return;
    }

    setIsSubmitting(true);
    try {
      const callbackUrl = `${window.location.origin}/wallet?payment=success`;
      const response = await fetch(getApiUrl(`/paystack/initialize/${user.id}`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          amount: creditAmount, // Send credit amount (payment amount will be calculated server-side)
          email: userEmail,
          callbackUrl,
        }),
      });

      const data = await response.json();

      if (data.success) {
        const paymentData: PaystackInitializeResponse = data.data;
        setPendingReference(paymentData.reference);
        
        // Store reference in localStorage for verification after redirect
        localStorage.setItem("pendingPaystackReference", paymentData.reference);
        
        // Redirect to Paystack checkout
        window.location.href = paymentData.authorizationUrl;
      } else {
        throw new Error(data.error || "Failed to initialize payment");
      }
    } catch (error: any) {
      console.error("Paystack initialization failed:", error);
      const errorMessage = error.message || "Unknown error";
      
      if (errorMessage.includes("secret key") || errorMessage.includes("not configured")) {
        notify.error(
          "Paystack payment is not configured. Please contact support."
        );
      } else {
        notify.error(`Failed to initialize payment: ${errorMessage}. Please try again.`);
      }
      setIsSubmitting(false);
    }
  };

  const handleManualTopUp = async () => {
    if (!topUpAmount || !transactionId) {
      notify.error("Please fill in all fields");
      return;
    }

    if (!user?.id) {
      notify.error("User not authenticated. Please login again.");
      return;
    }

    const amount = parseFloat(topUpAmount);
    if (isNaN(amount) || amount < 10 || amount > 10000) {
      notify.error("Amount must be between GHS 10 and GHS 10,000");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(getApiUrl(`/wallet/momo-request`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          amount,
          network: selectedNetwork || "mtn",
          transactionId,
        }),
      });

      const data = await response.json();

      if (data.success) {
        notify.success("Top-up request submitted successfully! Pending admin approval.");
        setShowManualModal(false);
        setTopUpAmount("");
        setTransactionId("");
        setTimeout(() => {
          fetchWalletBalance();
          fetchTransactions();
        }, 2000);
      } else {
        throw new Error(data.error || "Failed to submit top-up request");
      }
    } catch (error: any) {
      console.error("Manual top-up failed:", error);
      notify.error(`Failed to submit top-up request: ${error.message}. Please try again.`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    notify.success("Copied to clipboard!");
  };

  // Cut-off: automated verification only for transactions after Feb 20, 2026
  const CHECK_STATUS_CUTOFF = new Date("2026-02-20T23:59:59Z");
  const isTransactionBeforeCutoff = (createdAt: string | undefined) => {
    if (!createdAt) return true;
    return new Date(createdAt) < CHECK_STATUS_CUTOFF;
  };
  const getSupportWhatsAppUrl = (reference: string) => {
    const phone = (adminMoMoNumber || "0550356817").replace(/^0/, "233");
    const text = encodeURIComponent(
      `Hi, I need help with my pending Paystack top-up. Transaction reference: ${reference}`
    );
    return `https://wa.me/${phone}?text=${text}`;
  };

  // Shared formatter: "30 Sep 2026, 14:05" (docs/DESIGN_STANDARD.md §4).
  const formatDate = (dateString: string) => formatDateTime(dateString);

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">
        {/* Page header — quiet row: title + one action */}
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto flex items-center justify-between gap-3 px-4 py-4">
            <h1 className="text-xl font-bold text-neutral-900">Wallet</h1>
            <button
              onClick={fetchWalletBalance}
              disabled={isRefreshing || !user?.id}
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />
              {isRefreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">
          {/* Stats Grid — quiet rows: the numbers matter, not the chrome */}
          <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-3">
            {/* Wallet Balance */}
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="flex items-start justify-between">
                <p className="text-xs font-medium text-neutral-500">Wallet balance</p>
                <button
                  onClick={() => setBalanceVisible(!balanceVisible)}
                  aria-label={balanceVisible ? "Hide balance" : "Show balance"}
                  className="text-neutral-400 hover:text-neutral-600"
                >
                  {balanceVisible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                </button>
              </div>
              <p className="mt-2 text-xl font-bold text-neutral-900">
                {balanceVisible ? (balanceUnknown ? "…" : formatMoney(shownBalance)) : "•••••"}
              </p>
            </div>

            {/* Money added — lifetime total from the server */}
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <p className="text-xs font-medium text-neutral-500">Money added</p>
              <p className="mt-2 text-xl font-bold text-neutral-900">{formatMoney(lifetimeDeposits)}</p>
              <p className="mt-0.5 text-xs text-neutral-400">All time</p>
            </div>

            {/* Total Transactions */}
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <p className="text-xs font-medium text-neutral-500">Transactions</p>
              <p className="mt-2 text-xl font-bold text-neutral-900">{transactions.length}</p>
              <p className="mt-0.5 text-xs text-neutral-400">Total</p>
            </div>
          </div>

          {/* Quick Actions — two separate doors, two separate flows */}
          <div className="mb-8 bg-white rounded-xl border border-neutral-200 shadow-sm p-4 sm:p-6">
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                onClick={() => {
                  setTopUpAmount("");
                  setShowPaystackModal(true);
                }}
                className="flex-1 inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg transition-all hover:shadow-lg active:scale-[0.98] text-sm"
              >
                <CreditCard className="w-4 h-4" />
                Top up with Paystack
              </button>
              <button
                onClick={() => {
                  setTopUpAmount("");
                  setTransactionId("");
                  setShowManualModal(true);
                }}
                className="flex-1 inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] bg-white hover:bg-neutral-50 text-neutral-800 font-semibold rounded-lg border border-neutral-300 transition-all active:scale-[0.98] text-sm"
              >
                <Smartphone className="w-4 h-4" />
                Manual wallet top-up
              </button>
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              Paystack credits instantly. Manual transfers are confirmed within 24 hours.
            </p>
          </div>

          {/* Transaction history - same card style */}
          <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="flex items-center gap-2 px-4 sm:px-6 py-4 border-b border-neutral-100">
              <FileText className="w-5 h-5 text-neutral-600 flex-shrink-0" />
              <h2 className="text-base sm:text-lg font-bold text-neutral-900">Transaction history</h2>
            </div>

            <div className="overflow-x-auto">
              {isLoadingTransactions ? (
                <div className="px-4 sm:px-6 py-4 space-y-3" aria-label="Loading transactions">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="flex items-center justify-between gap-3">
                      <div className="flex-1">
                        <Skeleton className="h-4 w-48 mb-1.5" />
                        <Skeleton className="h-3 w-24" />
                      </div>
                      <Skeleton className="h-5 w-16" />
                      <Skeleton className="h-6 w-20 rounded-full" />
                    </div>
                  ))}
                </div>
              ) : transactions.length === 0 ? (
                <div className="text-center py-12">
                  <Wallet className="w-12 h-12 text-neutral-400 mx-auto mb-3" />
                  <p className="text-sm font-medium text-neutral-700 mb-1">No transactions yet</p>
                  <p className="text-xs text-neutral-500">Add money to your wallet to see history here</p>
                </div>
              ) : (
                <>
                  {/* Desktop: table layout */}
                  <table className="hidden sm:table w-full">
                    <thead>
                      <tr className="bg-neutral-50/80 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                        <th className="text-left px-4 md:px-6 py-3">Date & description</th>
                        <th className="text-left px-4 py-3 w-24">Amount</th>
                        <th className="text-left px-4 py-3 w-28">Status</th>
                        <th className="text-right px-4 md:px-6 py-3 w-36">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {transactions.map((transaction) => {
                        const description = String(transaction.description || "");
                        const normalizedDescription = description.trim().toLowerCase();
                        const isCredit = transaction.type === "credit";
                        const isPending =
                          isCredit &&
                          transaction.transaction_id &&
                          normalizedDescription.includes("pending");
                        const isFailedPaystackTopup =
                          isCredit &&
                          normalizedDescription.startsWith("paystack top-up failed");
                        const isVerifying = verifyingReference === transaction.transaction_id;
                        const isBeforeCutoff =
                          isPending && isTransactionBeforeCutoff(transaction.created_at);
                        return (
                          <tr
                            key={transaction.id}
                            className="border-t border-neutral-100 hover:bg-neutral-50/50 transition-colors"
                          >
                            <td className="px-4 md:px-6 py-3 md:py-4">
                              <span className="text-xs text-neutral-500 block">{formatDate(transaction.created_at)}</span>
                              <span className="text-sm font-medium text-neutral-900 truncate block max-w-[220px] md:max-w-[320px]">
                                {transaction.description}
                              </span>
                            </td>
                            <td className="px-4 py-3 md:py-4">
                              <span
                                className={cn(
                                  "text-sm font-semibold",
                                  isCredit && !isFailedPaystackTopup
                                    ? "text-emerald-600"
                                    : "text-red-600",
                                )}
                              >
                                {isCredit ? "+" : "-"}
                                {formatMoney(transaction.amount)}
                              </span>
                            </td>
                            <td className="px-4 py-3 md:py-4">
                              {isPending ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700">
                                  <Clock className="w-3 h-3" />
                                  Pending
                                </span>
                              ) : isFailedPaystackTopup ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-red-100 text-red-700">
                                  <Clock className="w-3 h-3" />
                                  Failed
                                </span>
                              ) : isCredit ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700">
                                  <CheckCircle className="w-3 h-3" />
                                  Success
                                </span>
                              ) : (
                                <span className="text-neutral-400 text-sm">-</span>
                              )}
                            </td>
                            <td className="px-4 md:px-6 py-3 md:py-4 text-right">
                              {isPending ? (
                                isBeforeCutoff ? (
                                  <TooltipProvider delayDuration={200}>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <a
                                          href={getSupportWhatsAppUrl(transaction.transaction_id)}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1.5 bg-neutral-600 hover:bg-neutral-700 text-white rounded-lg px-3 py-1.5 text-xs font-medium h-8"
                                        >
                                          <WhatsAppIcon className="w-3 h-3 shrink-0" />
                                          Contact support
                                        </a>
                                      </TooltipTrigger>
                                      <TooltipContent side="left" className="max-w-[240px] text-center">
                                        Automated verification is only available for orders after Feb 20, 2026. For older orders, please contact support.
                                      </TooltipContent>
                                    </Tooltip>
                                  </TooltipProvider>
                                ) : (
                                  <Button
                                    size="sm"
                                    className="bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-3 py-1.5 text-xs font-medium h-8"
                                    disabled={!!verifyingReference}
                                    onClick={() => checkTopUpStatus(transaction.transaction_id)}
                                  >
                                    {isVerifying ? (
                                      <><Loader2 className="w-3 h-3 mr-1.5 animate-spin shrink-0" /> Checking...</>
                                    ) : (
                                      <><RefreshCw className="w-3 h-3 mr-1.5 shrink-0" /> Check status</>
                                    )}
                                  </Button>
                                )
                              ) : (
                                <span className="text-neutral-400 text-sm">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {/* Mobile: card layout - stacked rows */}
                  <div className="sm:hidden divide-y divide-neutral-100">
                    {transactions.map((transaction) => {
                      const description = String(transaction.description || "");
                      const normalizedDescription = description.trim().toLowerCase();
                      const isCredit = transaction.type === "credit";
                      const isPending =
                        isCredit &&
                        transaction.transaction_id &&
                        normalizedDescription.includes("pending");
                      const isFailedPaystackTopup =
                        isCredit &&
                        normalizedDescription.startsWith("paystack top-up failed");
                      const isVerifying = verifyingReference === transaction.transaction_id;
                      const isBeforeCutoff =
                        isPending && isTransactionBeforeCutoff(transaction.created_at);
                      return (
                        <div
                          key={transaction.id}
                          className="p-4 hover:bg-neutral-50/50 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-3 mb-2">
                            <p className="text-sm font-medium text-neutral-900 truncate flex-1 min-w-0">
                              {transaction.description}
                            </p>
                            <span
                              className={cn(
                                "text-sm font-semibold shrink-0",
                                isCredit && !isFailedPaystackTopup
                                  ? "text-emerald-600"
                                  : "text-red-600",
                              )}
                            >
                              {isCredit ? "+" : "-"}
                              {formatMoney(transaction.amount)}
                            </span>
                          </div>
                          <p className="text-xs text-neutral-500 mb-3">{formatDate(transaction.created_at)}</p>
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              {isPending ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700">
                                  <Clock className="w-3 h-3" />
                                  Pending
                                </span>
                              ) : isFailedPaystackTopup ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-red-100 text-red-700">
                                  <Clock className="w-3 h-3" />
                                  Failed
                                </span>
                              ) : isCredit ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700">
                                  <CheckCircle className="w-3 h-3" />
                                  Success
                                </span>
                              ) : (
                                <span className="text-neutral-400 text-xs">-</span>
                              )}
                            </div>
                            {isPending ? (
                              isBeforeCutoff ? (
                                <TooltipProvider delayDuration={200}>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <a
                                        href={getSupportWhatsAppUrl(transaction.transaction_id)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 flex-1 max-w-[140px] justify-center bg-neutral-600 hover:bg-neutral-700 text-white rounded-lg px-3 py-1.5 text-xs font-medium h-8"
                                      >
                                        <WhatsAppIcon className="w-3 h-3 shrink-0" />
                                        Contact support
                                      </a>
                                    </TooltipTrigger>
                                    <TooltipContent side="top" className="max-w-[240px] text-center">
                                      Automated verification is only available for orders after Feb 20, 2026. For older orders, please contact support.
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              ) : (
                                <Button
                                  size="sm"
                                  className="flex-1 max-w-[140px] bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-3 py-1.5 text-xs font-medium h-8"
                                  disabled={!!verifyingReference}
                                  onClick={() => checkTopUpStatus(transaction.transaction_id)}
                                >
                                  {isVerifying ? (
                                    <><Loader2 className="w-3 h-3 mr-1.5 animate-spin shrink-0" /> Checking...</>
                                  ) : (
                                    <><RefreshCw className="w-3 h-3 mr-1.5 shrink-0" /> Check status</>
                                  )}
                                </Button>
                              )
                            ) : (
                              <span className="text-neutral-400 text-sm">-</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Paystack top-up — Paystack only, end to end */}
      <Dialog open={showPaystackModal} onOpenChange={(open) => {
        setShowPaystackModal(open);
        if (!open) {
          setTopUpAmount("");
          setUserEmail(user?.email || `${user?.phone}@example.com`);
        }
      }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto p-0 gap-0">
          <div className="sticky top-0 bg-white border-b border-neutral-200 px-4 sm:px-6 py-4 z-10">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg font-bold">
                <CreditCard className="w-5 h-5 text-emerald-600" />
                Top up with Paystack
              </DialogTitle>
              <DialogDescription className="text-sm text-neutral-600">
                Card, MoMo, or bank transfer. Your wallet is credited the moment payment succeeds.
              </DialogDescription>
            </DialogHeader>
          </div>

          <div className="px-4 sm:px-6 py-4 space-y-4">
            <TopUpAmountField
              value={topUpAmount}
              onChange={setTopUpAmount}
              accent="emerald"
              feeBox={
                topUpAmount && !isNaN(parseFloat(topUpAmount)) ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-sm text-neutral-700">You&apos;ll pay:</span>
                      <span className="text-lg font-bold text-emerald-600">
                        {formatMoney(calculateFee(parseFloat(topUpAmount), true).paymentAmount)}
                      </span>
                    </div>
                    <div className="text-xs text-neutral-600">
                      Includes {feePercentLabel} processing fee ({formatMoney(calculateFee(parseFloat(topUpAmount), true).fee)})
                    </div>
                  </div>
                ) : undefined
              }
            />
            <div className="space-y-2">
              <Label htmlFor="userEmail" className="text-sm font-semibold text-neutral-700">
                Email address
              </Label>
              <div className="relative">
                <div className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none z-10">
                  <Mail className="w-5 h-5" />
                </div>
                <Input
                  id="userEmail"
                  type="email"
                  placeholder="your.email@example.com"
                  value={userEmail}
                  onChange={(e) => setUserEmail(e.target.value)}
                  className="text-base py-3 pl-10 pr-4 border-neutral-300 bg-white hover:border-neutral-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 transition-all shadow-sm"
                  required
                />
              </div>
              <p className="text-xs text-neutral-500">
                We’ll send your receipt here
              </p>
            </div>
          </div>

          <div className="sticky bottom-0 bg-white border-t border-neutral-200 px-4 sm:px-6 py-4 space-y-2">
            <button
              onClick={handlePaystackTopUp}
              disabled={isSubmitting || !topUpAmount || !userEmail}
              className="w-full py-3 text-white rounded-lg text-sm font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-sm hover:shadow-lg bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Opening Paystack...</span>
                </>
              ) : (
                <>
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {topUpAmount && !isNaN(parseFloat(topUpAmount))
                      ? `Pay ${formatMoney(calculateFee(parseFloat(topUpAmount), true).paymentAmount)} with Paystack`
                      : "Pay with Paystack"}
                  </span>
                </>
              )}
            </button>
            <button
              onClick={() => {
                setShowPaystackModal(false);
                setTopUpAmount("");
              }}
              className="w-full py-3 border border-neutral-300 bg-white hover:bg-neutral-50 rounded-lg text-base font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={isSubmitting}
            >
              Cancel
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Manual top-up — MoMo transfer only, end to end */}
      <Dialog open={showManualModal} onOpenChange={(open) => {
        setShowManualModal(open);
        if (!open) {
          setTopUpAmount("");
          setTransactionId("");
        }
      }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto p-0 gap-0">
          <div className="sticky top-0 bg-white border-b border-neutral-200 px-4 sm:px-6 py-4 z-10">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg font-bold">
                <Smartphone className="w-5 h-5 text-blue-600" />
                Manual wallet top-up
              </DialogTitle>
              <DialogDescription className="text-sm text-neutral-600">
                Transfer to our number below, then submit the transaction ID. No fees, confirmed within 24 hours.
              </DialogDescription>
            </DialogHeader>
          </div>

          <div className="px-4 sm:px-6 py-4 space-y-4">
            <TopUpAmountField
              value={topUpAmount}
              onChange={setTopUpAmount}
              accent="blue"
            />
            {/* Network selector */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-neutral-700">MoMo network</label>
              <div className="grid grid-cols-3 gap-2">
                {([["mtn","MTN MoMo"],["telecel","Telecel Cash"],["at","AT Money"]] as const).map(([net, label]) => (
                  <button key={net} type="button"
                    onClick={() => setSelectedNetwork(net)}
                    className={`rounded-lg border-2 py-2 text-xs font-bold transition-all ${selectedNetwork === net ? "border-amber-400 bg-amber-50 text-amber-700" : "border-neutral-200 text-neutral-600 hover:border-amber-200"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-2">
              <p className="text-sm font-semibold text-blue-900">Pay to:</p>
              {/* Show network-specific number */}
              {(() => {
                const net = networkNumbers[selectedNetwork];
                const displayNumber = net?.number || adminMoMoNumber || "";
                const displayName   = net?.name   || adminMoMoName   || "";
                return (
                  <>
                    {displayName && (
                      <p className="text-sm text-blue-800 font-medium">Recipient name: <strong>{displayName}</strong></p>
                    )}
                    {displayNumber ? (
                      <div className="flex items-center gap-2 bg-white rounded px-3 py-2.5">
                        <span className="font-mono font-bold text-base flex-1">{displayNumber}</span>
                        <button onClick={() => copyToClipboard(displayNumber)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded">
                          <Copy className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="rounded bg-yellow-50 border border-yellow-200 px-3 py-2 text-xs text-yellow-800">
                        ⚠️ Payment number not configured yet. Contact the admin.
                      </div>
                    )}
                  </>
                );
              })()}
              {topUpAmount && !isNaN(parseFloat(topUpAmount)) && (
                <div>
                  <p className="font-mono font-bold text-base text-blue-900">
                    {formatMoney(calculateFee(parseFloat(topUpAmount), false).paymentAmount)}
                  </p>
                  <p className="text-xs text-blue-700 mt-1">No extra fee. Send exactly this amount</p>
                </div>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="transactionId" className="text-sm font-semibold text-neutral-700">
                Transaction ID
              </Label>
              <div className="relative">
                <div className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none z-10">
                  <FileText className="w-5 h-5" />
                </div>
                <Input
                  id="transactionId"
                  placeholder="e.g. MoMo transaction ID from your SMS"
                  value={transactionId}
                  onChange={(e) => setTransactionId(e.target.value)}
                  className="text-base py-3 pl-10 pr-4 border-neutral-300 bg-white hover:border-neutral-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all shadow-sm"
                  required
                />
              </div>
              <p className="text-xs text-neutral-500">
                We’ll approve and credit your wallet within 24 hours
              </p>
            </div>
          </div>

          <div className="sticky bottom-0 bg-white border-t border-neutral-200 px-4 sm:px-6 py-4 space-y-2">
            <button
              onClick={handleManualTopUp}
              disabled={isSubmitting || !topUpAmount || !transactionId}
              className="w-full py-3 text-white rounded-lg text-sm font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-sm hover:shadow-lg bg-blue-600 hover:bg-blue-700 active:bg-blue-800"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Submitting...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>
                    {topUpAmount && !isNaN(parseFloat(topUpAmount))
                      ? `Submit ${formatMoney(calculateFee(parseFloat(topUpAmount), false).paymentAmount)} for approval`
                      : "Submit for approval"}
                  </span>
                </>
              )}
            </button>
            <button
              onClick={() => {
                setShowManualModal(false);
                setTopUpAmount("");
                setTransactionId("");
              }}
              className="w-full py-3 border border-neutral-300 bg-white hover:bg-neutral-50 rounded-lg text-base font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={isSubmitting}
            >
              Cancel
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
