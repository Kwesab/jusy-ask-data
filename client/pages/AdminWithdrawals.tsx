import { useState, useEffect, useRef } from "react";
import { formatMoney } from "@/lib/format";
import AdminLayout from "@/components/AdminLayout";
import { getApiUrl } from "@/utils/api-config";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CheckCircle,
  XCircle,
  Clock,
  RefreshCw,
  AlertCircle,
  User,
  DollarSign,
} from "lucide-react";
import { toast } from "react-toastify";
import { Badge } from "@/components/ui/badge";

export default function AdminWithdrawals() {
  const [user, setUser] = useState<any>(null);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<any[]>([]);
  const [paystackBalance, setPaystackBalance] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<any>(null);
  const [showApproveDialog, setShowApproveDialog] = useState(false);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [rejectionNote, setRejectionNote] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const authToastShown = useRef(false);

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
    loadPendingWithdrawals();
    
    // Auto-refresh every 10 seconds
    const interval = setInterval(() => {
      loadPendingWithdrawals();
    }, 10000);
    
    return () => clearInterval(interval);
  }, []);

  const loadPendingWithdrawals = async () => {
    setIsLoading(true);
    try {
      const [withdrawalsRes, balanceRes] = await Promise.all([
        fetch(getApiUrl("/withdrawals/pending"), {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        }),
        fetch(getApiUrl("/paystack/balance"), {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        }),
      ]);

      if (withdrawalsRes.ok) {
        const data = await withdrawalsRes.json();
        if (data.success) {
          setPendingWithdrawals(data.data || []);
          setAuthError(null);
          authToastShown.current = false;
        }
      } else {
        const errData = await withdrawalsRes.json().catch(() => ({}));
        const reason: string = errData.error || `HTTP ${withdrawalsRes.status}`;
        setAuthError(reason);
        // Toast once (poller runs every 10s) so the real reason is visible
        if (!authToastShown.current) {
          authToastShown.current = true;
          toast.error(
            withdrawalsRes.status === 401
              ? `Access denied: ${reason}. Log out and log back in as admin.`
              : `Failed to load withdrawals: ${reason}`,
            { autoClose: 6000 }
          );
        }
      }

      if (balanceRes.ok) {
        const balanceData = await balanceRes.json();
        if (balanceData.success && Array.isArray(balanceData.data)) {
          const ghs = balanceData.data.find((b: any) => b.currency === "GHS");
          setPaystackBalance(ghs ? Number(ghs.balance) : null);
        }
      } else {
        setPaystackBalance(null);
      }
    } catch (error) {
      console.error("Error loading pending withdrawals:", error);
      toast.error("Failed to load withdrawal requests");
    } finally {
      setIsLoading(false);
    }
  };

  const handleApprove = async () => {
    if (!selectedWithdrawal) return;

    setIsProcessing(true);
    try {
      const response = await fetch(getApiUrl(`/withdrawals/${selectedWithdrawal.id}/approve`), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      let data: any = null;
      try {
        data = await response.json();
      } catch {
        // no body or invalid JSON – keep data as null
      }

      if (response.ok && data?.success) {
        if (data.data?.status === "processing") {
          toast.success(`Withdrawal approved! Paystack transfer initiated. Status will update automatically.`);
        } else {
          toast.success(`Withdrawal of GHS ${selectedWithdrawal.amount} approved successfully`);
        }
        setShowApproveDialog(false);
        setSelectedWithdrawal(null);
        loadPendingWithdrawals();
      } else {
        const status = response.status;
        const errorMessage: string =
          data?.error ||
          (status === 404
            ? "Withdrawal request not found or may have been processed already."
            : status === 400
            ? "Unable to approve this withdrawal. Please review the reason and try again."
            : "Server error while approving withdrawal. Please try again.");

        // More specific handling based on backend error codes
        const code = data?.code;
        if (code === "PAYSTACK_COMPLIANCE_REVIEW") {
          toast.error(
            data.error ||
              "Paystack Transfers are not enabled on your account yet. Please contact Paystack support or pay this withdrawal manually.",
            { autoClose: 12000 }
          );
        } else if (code === "PAYSTACK_INSUFFICIENT_BALANCE") {
          toast.error(
            data.error ||
              "Your Paystack balance is too low to complete this withdrawal. Top up your Paystack balance or pay manually.",
            { autoClose: 12000 }
          );
        } else if (code === "PAYSTACK_TRANSFER_ERROR") {
          toast.error(
            data.error ||
              "Unexpected error from Paystack while initiating this withdrawal. You can try again, or pay manually.",
            { autoClose: 12000 }
          );
        } else if (status === 400 && typeof data?.error === "string" && data.error.includes("already been")) {
          toast.error(data.error);
        } else {
          toast.error(errorMessage);
        }
      }
    } catch (error) {
      console.error("Error approving withdrawal:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!selectedWithdrawal) return;

    setIsProcessing(true);
    try {
      const response = await fetch(
        getApiUrl(`/withdrawals/${selectedWithdrawal.id}/reject`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({
            admin_note: rejectionNote || "Withdrawal rejected by admin",
          }),
        }
      );

      const data = await response.json();

      if (data.success) {
        toast.success(`Withdrawal rejected. Amount refunded to agent.`);
        setShowRejectDialog(false);
        setSelectedWithdrawal(null);
        setRejectionNote("");
        loadPendingWithdrawals();
      } else {
        toast.error(data.error || "Failed to reject withdrawal");
      }
    } catch (error) {
      console.error("Error rejecting withdrawal:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const openApproveDialog = (withdrawal: any) => {
    setSelectedWithdrawal(withdrawal);
    setShowApproveDialog(true);
  };

  const openRejectDialog = (withdrawal: any) => {
    setSelectedWithdrawal(withdrawal);
    setShowRejectDialog(true);
  };

  /**
   * Withdrawals stay "processing" until Paystack's webhook confirms the transfer.
   * When that webhook is missed the request sits there forever (and the agent
   * cannot request again), so this asks Paystack directly and settles it.
   */
  const handleCheckPaystack = async (withdrawal: any) => {
    setIsProcessing(true);
    try {
      const response = await fetch(getApiUrl(`/withdrawals/${withdrawal.id}/sync`), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });
      const data = await response.json().catch(() => ({}));

      if (response.ok && data?.success) {
        toast.success(data.message || "Checked with Paystack", { autoClose: 8000 });
        loadPendingWithdrawals();
      } else {
        toast.error(
          data?.error || "Could not check this withdrawal with Paystack. Please try again.",
          { autoClose: 10000 },
        );
      }
    } catch (error) {
      console.error("Error checking withdrawal with Paystack:", error);
      toast.error("Network error while checking Paystack. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Header Section */}
        <div className="relative border-b border-neutral-200 bg-white">
          <div className="container mx-auto px-4 sm:px-6 py-8 sm:py-12 relative">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <h1 className="text-xl font-bold text-neutral-900">
                  Commission withdrawals
                </h1>
                <p className="text-sm text-neutral-500 mt-1 max-w-2xl">
                  Review and process agent withdrawal requests
                </p>
              </div>
              <Button
                onClick={loadPendingWithdrawals}
                disabled={isLoading}
                className="px-5 py-2.5 inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <RefreshCw
                  className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`}
                />
                {isLoading ? "Loading..." : "Refresh"}
              </Button>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 sm:px-6 py-8 sm:py-10">
          {/* Auth error banner — shows the exact backend reason for 401s */}
          {authError && (
            <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-xl flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold text-red-900">Access denied ({authError})</p>
                <p className="text-red-700 mt-1">
                  Log out and log back in as an admin account. If it persists, check that
                  JWT_SECRET is set on the backend service.
                </p>
              </div>
            </div>
          )}
          {/* Stats Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <Card className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-neutral-600 mb-2">
                      Pending requests
                    </p>
                    <p className="text-3xl font-extrabold text-neutral-900">
                      {pendingWithdrawals.length}
                    </p>
                  </div>
                  <div className="p-3 bg-amber-100 rounded-xl">
                    <Clock className="w-6 h-6 text-amber-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-neutral-600 mb-2">
                      Total pending amount
                    </p>
                    <p className="text-3xl font-extrabold text-purple-600">
                      GHS{" "}
                      {pendingWithdrawals
                        .reduce(
                          (sum, w) => sum + parseFloat(w.amount || 0),
                          0
                        )
                        .toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3 bg-purple-100 rounded-xl">
                    <DollarSign className="w-6 h-6 text-purple-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-neutral-600 mb-2">
                      Average amount
                    </p>
                    <p className="text-3xl font-extrabold text-neutral-900">
                      GHS{" "}
                      {pendingWithdrawals.length > 0
                        ? (
                            pendingWithdrawals.reduce(
                              (sum, w) => sum + parseFloat(w.amount || 0),
                              0
                            ) / pendingWithdrawals.length
                          ).toFixed(2)
                        : "0.00"}
                    </p>
                  </div>
                  <div className="p-3 bg-blue-100 rounded-xl">
                    <User className="w-6 h-6 text-blue-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow border-emerald-200 bg-emerald-50/50">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-emerald-700 mb-2">
                      Paystack balance
                    </p>
                    <p className="text-3xl font-extrabold text-emerald-900">
                      {paystackBalance != null ? (
                        <>{formatMoney(paystackBalance)}</>
                      ) : (
                        <span className="text-neutral-400 text-lg">-</span>
                      )}
                    </p>
                    <p className="text-xs text-emerald-600 mt-1">
                      Main balance for transfers
                    </p>
                  </div>
                  <div className="p-3 bg-emerald-100 rounded-xl">
                    <DollarSign className="w-6 h-6 text-emerald-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Section Header */}
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-xl font-bold text-neutral-900">
                Pending withdrawal requests
              </h2>
              <p className="text-sm text-neutral-600 mt-1">
                {pendingWithdrawals.length} {pendingWithdrawals.length === 1 ? 'request' : 'requests'} awaiting review
              </p>
            </div>
          </div>

          {/* Pending Withdrawals List */}
          {isLoading && pendingWithdrawals.length === 0 ? (
            <Card className="border-neutral-200 shadow-sm">
              <CardContent className="p-12 text-center">
                <RefreshCw className="w-10 h-10 animate-spin text-neutral-400 mx-auto mb-4" />
                <p className="text-neutral-600 font-medium">Loading withdrawal requests...</p>
              </CardContent>
            </Card>
          ) : pendingWithdrawals.length === 0 ? (
            <Card className="border-neutral-200 shadow-sm">
              <CardContent className="p-12 text-center">
                <div className="inline-flex items-center justify-center w-16 h-16 bg-green-100 rounded-full mb-4">
                  <CheckCircle className="w-8 h-8 text-green-600" />
                </div>
                <h3 className="text-xl font-bold text-neutral-900 mb-2">
                  All caught up!
                </h3>
                <p className="text-neutral-600 max-w-md mx-auto">
                  There are no withdrawal requests waiting for approval, and nothing is stuck waiting
                  on Paystack.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {pendingWithdrawals.map((withdrawal) => (
                <Card key={withdrawal.id} className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow">
                  <CardContent className="p-6">
                    <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
                      <div className="flex-1 space-y-4">
                        {/* Agent Info */}
                        <div className="flex items-center gap-4">
                          <div className="p-3 bg-gradient-to-br from-purple-100 to-purple-50 rounded-xl border border-purple-200">
                            <User className="w-6 h-6 text-purple-600" />
                          </div>
                          <div>
                            <h3 className="text-lg font-bold text-neutral-900">
                              {withdrawal.first_name} {withdrawal.last_name}
                            </h3>
                            <p className="text-sm text-neutral-600 flex items-center gap-2 mt-1">
                              <span>{withdrawal.phone}</span>
                            </p>
                          </div>
                        </div>

                        {/* Details Grid */}
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-neutral-200">
                          <div>
                            <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                              Requested amount
                            </p>
                            <p className="text-2xl font-extrabold text-purple-600">
                              {formatMoney(parseFloat(withdrawal.amount))}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                              Current balance
                            </p>
                            <p className="text-lg font-bold text-neutral-900">
                              GHS{" "}
                              {parseFloat(
                                withdrawal.commission_balance || 0
                              ).toFixed(2)}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                              Requested on
                            </p>
                            <p className="text-sm font-semibold text-neutral-900">
                              {new Date(
                                withdrawal.created_at
                              ).toLocaleDateString("en-GB", { 
                                month: 'short', 
                                day: 'numeric', 
                                year: 'numeric' 
                              })}
                            </p>
                            <p className="text-xs text-neutral-500 mt-1">
                              {new Date(withdrawal.created_at).toLocaleTimeString("en-GB", {
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                              Time since
                            </p>
                            <p className="text-sm font-semibold text-neutral-900">
                              {(() => {
                                const hours = Math.floor(
                                  (Date.now() -
                                    new Date(withdrawal.created_at).getTime()) /
                                    (1000 * 60 * 60)
                                );
                                if (hours < 1) return "Just now";
                                if (hours < 24) return `${hours}h ago`;
                                const days = Math.floor(hours / 24);
                                return `${days}d ${hours % 24}h ago`;
                              })()}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex flex-col gap-3 lg:min-w-[210px]">
                        {withdrawal.status === "processing" ? (
                          <>
                            <Badge
                              variant="outline"
                              className="bg-blue-50 text-blue-700 border-blue-300 px-3 py-1.5 w-fit"
                            >
                              <RefreshCw className="w-3 h-3 mr-1.5" />
                              Waiting for Paystack
                            </Badge>
                            <p className="text-xs text-neutral-500">
                              The transfer was sent. Paystack has not confirmed it yet. Check
                              now, or it will update by itself soon.
                            </p>
                            <Button
                              onClick={() => handleCheckPaystack(withdrawal)}
                              variant="outline"
                              className="border-blue-300 text-blue-700 hover:bg-blue-50"
                              size="sm"
                              disabled={isProcessing}
                            >
                              <RefreshCw className="w-4 h-4 mr-2" />
                              Check with Paystack
                            </Button>
                          </>
                        ) : (
                          <>
                            <Badge
                              variant="outline"
                              className="bg-amber-50 text-amber-700 border-amber-300 px-3 py-1.5 w-fit"
                            >
                              <Clock className="w-3 h-3 mr-1.5" />
                              Pending review
                            </Badge>
                            <div className="flex flex-col sm:flex-row lg:flex-col gap-2">
                              <Button
                                onClick={() => openApproveDialog(withdrawal)}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white min-h-[40px] sm:flex-1"
                                size="sm"
                              >
                                <CheckCircle className="w-4 h-4 mr-2" />
                                Approve
                              </Button>
                              <Button
                                onClick={() => openRejectDialog(withdrawal)}
                                variant="outline"
                                className="border-red-300 text-red-600 hover:bg-red-50 hover:border-red-400 min-h-[40px] sm:flex-1"
                                size="sm"
                                disabled={String(withdrawal.admin_note || "").startsWith("Paystack error:")}
                                title={String(withdrawal.admin_note || "").startsWith("Paystack error:") ? "Check with Paystack first" : undefined}
                              >
                                <XCircle className="w-4 h-4 mr-2" />
                                Reject
                              </Button>
                            </div>
                            {withdrawal.transfer_reference &&
                              String(withdrawal.admin_note || "").startsWith("Paystack error:") && (
                                <>
                                  <p className="text-xs text-neutral-500">
                                    A transfer attempt errored and may still have gone
                                    through. Check before paying manually.
                                  </p>
                                  <Button
                                    onClick={() => handleCheckPaystack(withdrawal)}
                                    variant="outline"
                                    className="border-blue-300 text-blue-700 hover:bg-blue-50"
                                    size="sm"
                                    disabled={isProcessing}
                                  >
                                    <RefreshCw className="w-4 h-4 mr-2" />
                                    Check with Paystack
                                  </Button>
                                </>
                              )}
                          </>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Approve Dialog */}
      <Dialog open={showApproveDialog} onOpenChange={setShowApproveDialog}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold">Approve withdrawal request</DialogTitle>
            <DialogDescription className="text-base mt-2">
              {selectedWithdrawal?.transfer_reference 
                ? "This will automatically initiate a Paystack transfer to the agent's bank account. The transfer will be processed asynchronously."
                : "This will mark the withdrawal as approved. For legacy requests without Paystack setup, ensure payment has been sent manually."}
            </DialogDescription>
          </DialogHeader>
          {selectedWithdrawal && (
            <div className="space-y-4 py-4">
              <div className="p-5 bg-gradient-to-br from-emerald-50 to-emerald-100 border-2 border-emerald-200 rounded-xl">
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wide mb-1">
                      Agent name
                    </p>
                    <p className="text-base font-bold text-emerald-900">
                      {selectedWithdrawal.first_name} {selectedWithdrawal.last_name}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wide mb-1">
                      Phone number
                    </p>
                    <p className="text-base font-semibold text-emerald-900">
                      {selectedWithdrawal.phone}
                    </p>
                  </div>
                  {selectedWithdrawal.transfer_reference && (
                    <div>
                      <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wide mb-1">
                        Transfer reference
                      </p>
                      <p className="text-sm font-mono text-emerald-900 bg-emerald-200/50 px-2 py-1 rounded">
                        {selectedWithdrawal.transfer_reference}
                      </p>
                    </div>
                  )}
                  <div className="pt-3 border-t border-emerald-300">
                    <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wide mb-2">
                      Amount to approve
                    </p>
                    <p className="text-3xl font-extrabold text-emerald-900">
                      {formatMoney(parseFloat(selectedWithdrawal.amount))}
                    </p>
                  </div>
                </div>
              </div>
              {selectedWithdrawal.transfer_reference ? (
                <div className="p-4 bg-blue-50 border-l-4 border-blue-400 rounded-lg">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-blue-600 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-blue-900 mb-1">
                        Automated Paystack transfer
                      </p>
                      <p className="text-sm text-blue-800">
                        Approving this request will automatically initiate a Paystack transfer from your main balance to the agent's bank account. The transfer status will update automatically via webhook (usually within 30 seconds to 5 minutes).
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-amber-50 border-l-4 border-amber-400 rounded-lg">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-amber-600 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-amber-900 mb-1">
                        Legacy manual payment
                      </p>
                      <p className="text-sm text-amber-800">
                        This agent has not set up Paystack payout details. Please ensure you have manually sent the payment (e.g., via MoMo) to the agent before approving this request.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => {
                setShowApproveDialog(false);
                setSelectedWithdrawal(null);
              }}
              disabled={isProcessing}
              className="border-neutral-300"
            >
              Cancel
            </Button>
            <Button
              onClick={handleApprove}
              disabled={isProcessing}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {isProcessing ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <CheckCircle className="w-4 h-4 mr-2" />
                  {selectedWithdrawal?.transfer_reference 
                    ? "Approve & Initiate Transfer"
                    : "Approve & Mark as Sent"}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Dialog */}
      <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold">Reject withdrawal request</DialogTitle>
            <DialogDescription className="text-base mt-2">
              The requested amount will be automatically refunded back to the agent's commission balance.
            </DialogDescription>
          </DialogHeader>
          {selectedWithdrawal && (
            <div className="space-y-4 py-4">
              <div className="p-5 bg-gradient-to-br from-red-50 to-red-100 border-2 border-red-200 rounded-xl">
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-red-700 uppercase tracking-wide mb-1">
                      Agent name
                    </p>
                    <p className="text-base font-bold text-red-900">
                      {selectedWithdrawal.first_name} {selectedWithdrawal.last_name}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-red-300">
                    <p className="text-xs font-semibold text-red-700 uppercase tracking-wide mb-2">
                      Amount to refund
                    </p>
                    <p className="text-3xl font-extrabold text-red-900">
                      {formatMoney(parseFloat(selectedWithdrawal.amount))}
                    </p>
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="rejection-note" className="text-sm font-semibold">
                  Reason for rejection <span className="text-neutral-500 font-normal">(Optional)</span>
                </Label>
                <Input
                  id="rejection-note"
                  value={rejectionNote}
                  onChange={(e) => setRejectionNote(e.target.value)}
                  placeholder="e.g., Invalid MoMo number, suspected fraud, incorrect details..."
                  className="border-neutral-300 focus:border-red-400 focus:ring-red-400"
                />
                <p className="text-xs text-neutral-500">
                  This note will be visible to the agent and helps explain the rejection.
                </p>
              </div>
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => {
                setShowRejectDialog(false);
                setSelectedWithdrawal(null);
                setRejectionNote("");
              }}
              disabled={isProcessing}
              className="border-neutral-300"
            >
              Cancel
            </Button>
            <Button
              onClick={handleReject}
              disabled={isProcessing}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {isProcessing ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <XCircle className="w-4 h-4 mr-2" />
                  Reject & Refund
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

