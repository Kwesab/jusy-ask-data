import { useState, useEffect } from "react";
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
  CreditCard,
  User,
  DollarSign,
  Copy,
} from "lucide-react";
import { toast } from "react-toastify";
import { Badge } from "@/components/ui/badge";

// Manual top-ups: no fee - user pays exactly the credit amount
function getExpectedPayment(creditAmount: number): number {
  return Math.round(creditAmount * 100) / 100;
}

export default function AdminManualPayments() {
  const [user, setUser] = useState<any>(null);
  const [pendingTopUps, setPendingTopUps] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedTopUp, setSelectedTopUp] = useState<any>(null);
  const [showApproveDialog, setShowApproveDialog] = useState(false);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [verificationAmount, setVerificationAmount] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
    loadPendingTopUps();

    const interval = setInterval(() => {
      loadPendingTopUps();
    }, 10000);

    return () => clearInterval(interval);
  }, []);

  const loadPendingTopUps = async () => {
    setIsLoading(true);
    try {
      const response = await fetch(getApiUrl("/wallet/admin/pending"), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setPendingTopUps(data.data || []);
        }
      }
    } catch (error) {
      console.error("Error loading pending manual payments:", error);
      toast.error("Failed to load pending payments");
    } finally {
      setIsLoading(false);
    }
  };

  const handleApprove = async () => {
    if (!selectedTopUp) return;

    setIsProcessing(true);
    try {
      const body: Record<string, string | number> = {};
      if (verificationAmount) {
        body.verificationAmount = parseFloat(verificationAmount);
      }

      const response = await fetch(
        getApiUrl(`/wallet/admin/approve/${selectedTopUp.id}`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify(body),
        }
      );

      const data = await response.json();

      if (data.success) {
        const creditAmount = parseFloat(selectedTopUp.amount);
        toast.success(
          `Manual payment approved. ${formatMoney(creditAmount)} credited to user's wallet.`
        );
        setShowApproveDialog(false);
        setSelectedTopUp(null);
        setVerificationAmount("");
        loadPendingTopUps();
      } else {
        toast.error(data.error || "Failed to approve payment");
      }
    } catch (error) {
      console.error("Error approving payment:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!selectedTopUp) return;

    setIsProcessing(true);
    try {
      const response = await fetch(
        getApiUrl(`/wallet/admin/reject/${selectedTopUp.id}`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({
            reason: rejectionReason || "Transaction verification failed",
          }),
        }
      );

      const data = await response.json();

      if (data.success) {
        toast.success("Payment request rejected.");
        setShowRejectDialog(false);
        setSelectedTopUp(null);
        setRejectionReason("");
        loadPendingTopUps();
      } else {
        toast.error(data.error || "Failed to reject payment");
      }
    } catch (error) {
      console.error("Error rejecting payment:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const openApproveDialog = (topUp: any) => {
    setSelectedTopUp(topUp);
    setVerificationAmount(parseFloat(topUp.amount || 0).toString());
    setShowApproveDialog(true);
  };

  const openRejectDialog = (topUp: any) => {
    setSelectedTopUp(topUp);
    setRejectionReason("");
    setShowRejectDialog(true);
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        <div className="relative border-b border-neutral-200 bg-white">
          <div className="container mx-auto px-4 sm:px-6 py-8 sm:py-12 relative">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <h1 className="text-xl font-bold text-neutral-900">
                  Manual payments
                </h1>
                <p className="text-sm text-neutral-500 mt-1 max-w-2xl">
                  Review and approve manual wallet top-up requests. Credit the
                  user&apos;s wallet after verifying the payment.
                </p>
              </div>
              <Button
                onClick={loadPendingTopUps}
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
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
            <Card className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-neutral-600 mb-2">
                      Pending requests
                    </p>
                    <p className="text-3xl font-extrabold text-neutral-900">
                      {pendingTopUps.length}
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
                      Total pending credit
                    </p>
                    <p className="text-3xl font-extrabold text-emerald-600">
                      GHS{" "}
                      {pendingTopUps
                        .reduce(
                          (sum, t) => sum + parseFloat(t.amount || 0),
                          0
                        )
                        .toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3 bg-emerald-100 rounded-xl">
                    <DollarSign className="w-6 h-6 text-emerald-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-neutral-600 mb-2">
                      Expected payments
                    </p>
                    <p className="text-3xl font-extrabold text-neutral-900">
                      GHS{" "}
                      {pendingTopUps
                        .reduce(
                          (sum, t) =>
                            sum + getExpectedPayment(parseFloat(t.amount || 0)),
                          0
                        )
                        .toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3 bg-blue-100 rounded-xl">
                    <CreditCard className="w-6 h-6 text-blue-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-xl font-bold text-neutral-900">
                Top-up requests
              </h2>
              <p className="text-sm text-neutral-600 mt-1">
                {pendingTopUps.length}{" "}
                {pendingTopUps.length === 1 ? "request" : "requests"} awaiting
                approval
              </p>
            </div>
          </div>

          {isLoading && pendingTopUps.length === 0 ? (
            <Card className="border-neutral-200 shadow-sm">
              <CardContent className="p-12 text-center">
                <RefreshCw className="w-10 h-10 animate-spin text-neutral-400 mx-auto mb-4" />
                <p className="text-neutral-600 font-medium">
                  Loading pending payments...
                </p>
              </CardContent>
            </Card>
          ) : pendingTopUps.length === 0 ? (
            <Card className="border-neutral-200 shadow-sm">
              <CardContent className="p-12 text-center">
                <div className="inline-flex items-center justify-center w-16 h-16 bg-green-100 rounded-full mb-4">
                  <CheckCircle className="w-8 h-8 text-green-600" />
                </div>
                <h3 className="text-xl font-bold text-neutral-900 mb-2">
                  All caught up!
                </h3>
                <p className="text-neutral-600 max-w-md mx-auto">
                  There are no pending manual payment requests. Users make manual
                  payments from the Wallet page and they will appear here for
                  approval.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {pendingTopUps.map((topUp) => {
                const credit = parseFloat(topUp.amount || 0);
                const expected = getExpectedPayment(credit);
                return (
                  <Card
                    key={topUp.id}
                    className="border-neutral-200 shadow-sm hover:shadow-md transition-shadow"
                  >
                    <CardContent className="p-6">
                      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
                        <div className="flex-1 space-y-4">
                          <div className="flex items-center gap-4">
                            <div className="p-3 bg-gradient-to-br from-emerald-100 to-emerald-50 rounded-xl border border-emerald-200">
                              <User className="w-6 h-6 text-emerald-600" />
                            </div>
                            <div>
                              <h3 className="text-lg font-bold text-neutral-900">
                                {topUp.first_name} {topUp.last_name}
                              </h3>
                              <p className="text-sm text-neutral-600 flex items-center gap-2 mt-1">
                                {topUp.phone}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-neutral-200">
                            <div>
                              <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                                Credit amount
                              </p>
                              <p className="text-2xl font-extrabold text-emerald-600">
                                {formatMoney(credit)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                                Expected Payment (no fee)
                              </p>
                              <p className="text-lg font-bold text-neutral-900">
                                {formatMoney(expected)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                                MoMo / Transaction ID
                              </p>
                              <p className="text-sm font-mono font-semibold text-neutral-900 break-all select-all">
                                {topUp.transaction_id}
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(String(topUp.transaction_id || "")).then(
                                    () => toast.success("Transaction ID copied. Paste it in your MoMo app to verify."),
                                    () => toast.info(String(topUp.transaction_id || "")),
                                  );
                                }}
                                className="mt-1.5 inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                              >
                                <Copy className="h-3.5 w-3.5" />
                                Copy ID
                              </button>
                            </div>
                            <div>
                              <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-2">
                                Requested on
                              </p>
                              <p className="text-sm font-semibold text-neutral-900">
                                {new Date(
                                  topUp.created_at
                                ).toLocaleDateString("en-GB", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                })}
                              </p>
                              <p className="text-xs text-neutral-500 mt-1">
                                {new Date(
                                  topUp.created_at
                                ).toLocaleTimeString("en-GB", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col gap-3 lg:min-w-[200px]">
                          <Badge
                            variant="outline"
                            className="bg-amber-50 text-amber-700 border-amber-300 px-3 py-1.5 w-fit"
                          >
                            <Clock className="w-3 h-3 mr-1.5" />
                            Pending approval
                          </Badge>
                          <div className="flex flex-col sm:flex-row lg:flex-col gap-2">
                            <Button
                              onClick={() => openApproveDialog(topUp)}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white flex-1"
                              size="sm"
                            >
                              <CheckCircle className="w-4 h-4 mr-2" />
                              Approve & Credit
                            </Button>
                            <Button
                              onClick={() => openRejectDialog(topUp)}
                              variant="outline"
                              className="border-red-300 text-red-700 hover:bg-red-50 flex-1"
                              size="sm"
                            >
                              <XCircle className="w-4 h-4 mr-2" />
                              Reject
                            </Button>
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Approve Dialog */}
      <Dialog open={showApproveDialog} onOpenChange={setShowApproveDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve manual payment</DialogTitle>
            <DialogDescription>
              Verify that you have received the payment (MoMo, bank transfer,
              etc.) before approving. The user&apos;s wallet will be credited
              with the amount shown.
              {selectedTopUp && (
                <span className="block mt-2 font-medium text-neutral-900">
                  Credit: {formatMoney(parseFloat(selectedTopUp.amount))} to{" "}
                  {selectedTopUp.first_name} {selectedTopUp.last_name}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="verificationAmount">
                Amount received (optional)
              </Label>
              <Input
                id="verificationAmount"
                type="number"
                step="0.01"
                placeholder="e.g. 103.00"
                value={verificationAmount}
                onChange={(e) => setVerificationAmount(e.target.value)}
              />
              <p className="text-xs text-neutral-500">
                If provided, must match the credit amount. Leave blank to approve without verification.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowApproveDialog(false)}
              disabled={isProcessing}
            >
              Cancel
            </Button>
            <Button
              onClick={handleApprove}
              disabled={isProcessing}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              {isProcessing ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Approving...
                </>
              ) : (
                <>
                  <CheckCircle className="w-4 h-4 mr-2" />
                  Approve & Credit Wallet
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Dialog */}
      <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject manual payment</DialogTitle>
            <DialogDescription>
              The user will see this rejection. Provide a reason (e.g.
              &quot;Transaction ID not found&quot;, &quot;Amount mismatch&quot;).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="rejectionReason">Rejection reason</Label>
              <Input
                id="rejectionReason"
                placeholder="e.g. Transaction verification failed"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowRejectDialog(false)}
              disabled={isProcessing}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleReject}
              disabled={isProcessing}
            >
              {isProcessing ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Rejecting...
                </>
              ) : (
                <>
                  <XCircle className="w-4 h-4 mr-2" />
                  Reject
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
