import { useState, useEffect, useRef } from "react";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import Layout from "@/components/Layout";
import {
  DollarSign,
  TrendingUp,
  Clock,
  CheckCircle,
  XCircle,
  RefreshCw,
  ArrowLeft,
  Loader2,
  Calendar,
  FileText,
} from "lucide-react";
import { toast } from "react-toastify";
import { useNavigate } from "react-router-dom";
import { getApiUrl } from "@/utils/api-config";
import { cn } from "@/lib/utils";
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
import { LogOut, AlertCircle } from "lucide-react";

export default function Commissions() {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [commissionBalance, setCommissionBalance] = useState<number>(0);
  const [withdrawalRequests, setWithdrawalRequests] = useState<any[]>([]);
  const [commissionHistory, setCommissionHistory] = useState<any[]>([]);
  // Lifetime earnings from the server summary (null until loaded — the local
  // reduce below is only a fallback for older backends).
  const [totalEarnedFromServer, setTotalEarnedFromServer] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showWithdrawalModal, setShowWithdrawalModal] = useState(false);
  const [withdrawalAmount, setWithdrawalAmount] = useState("");
  const [isSubmittingWithdrawal, setIsSubmittingWithdrawal] = useState(false);
  // Immediate lock to prevent double-click race causing duplicate submit/error toast
  const isSubmittingWithdrawalRef = useRef(false);
  
  // Payout setup state
  const [showPayoutSetupModal, setShowPayoutSetupModal] = useState(false);
  const [banks, setBanks] = useState<any[]>([]);
  const [selectedBankCode, setSelectedBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [resolvedAccountName, setResolvedAccountName] = useState("");
  const [isResolvingAccount, setIsResolvingAccount] = useState(false);
  const [isSavingPayout, setIsSavingPayout] = useState(false);
  const [userPayoutDetails, setUserPayoutDetails] = useState<any>(null);

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      const parsedUser = JSON.parse(userData);
      setUser(parsedUser);
      if (parsedUser.role === "agent" || parsedUser.role === "sub-agent") {
        loadCommissionData(parsedUser.id);
      } else {
        // Redirect non-agents/sub-agents
        navigate("/profile");
      }
    } else {
      navigate("/login");
    }
  }, []);

  const loadCommissionData = async (userId: string) => {
    setIsLoading(true);
    try {
      await Promise.all([
        loadCommissionBalance(userId),
        loadWithdrawalRequests(userId),
        loadCommissionHistory(userId),
      ]);
    } catch (error) {
      console.error("Error loading commission data:", error);
      toast.error("Failed to load commission data");
    } finally {
      setIsLoading(false);
    }
  };

  const loadCommissionBalance = async (userId: string) => {
    try {
      const response = await fetch(getApiUrl(`/users/${userId}`), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.data) {
          const balance = parseFloat(data.data.commission_balance || 0);
          setCommissionBalance(balance);
          // Store payout details
          if (data.data.paystack_recipient_code) {
            const payoutDetails = {
              recipient_code: data.data.paystack_recipient_code,
              bank_code: data.data.payout_bank_code || null,
              account_number: data.data.payout_account_number || null,
              account_name: data.data.payout_account_name || null,
            };
            setUserPayoutDetails(payoutDetails);
            console.log("Payout details loaded:", payoutDetails);
          } else {
            // Clear payout details if not set
            setUserPayoutDetails(null);
            console.log("No payout details found in user data");
          }
        }
      }
    } catch (error) {
      console.error("Error loading commission balance:", error);
    }
  };

  const loadWithdrawalRequests = async (agentId: string) => {
    try {
      const response = await fetch(getApiUrl(`/withdrawals/agent/${agentId}`), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setWithdrawalRequests(data.data || []);
        }
      }
    } catch (error) {
      console.error("Error loading withdrawal requests:", error);
    }
  };

  const loadCommissionHistory = async (userId: string) => {
    try {
      // Lifetime earnings + full ledger from the server (SQL SUM over the
      // whole table). The wallet feed is funding-only and capped, so it can
      // neither total nor list commissions.
      const response = await fetch(getApiUrl("/commissions/history?limit=200"), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.data) {
          setTotalEarnedFromServer(Number(data.data.totalEarned) || 0);
          setCommissionHistory(
            (data.data.transactions || []).map((tx: any) => ({
              ...tx,
              created_at: tx.createdAt ?? tx.created_at,
            })),
          );
          return;
        }
      }
      // Fallback: legacy wallet feed (funding-only, capped — usually empty).
      const fallback = await fetch(getApiUrl(`/wallet/${userId}`), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (fallback.ok) {
        const data = await fallback.json();
        if (data.success && Array.isArray(data.data.transactions)) {
          // Filter for commission-related transactions
          const commissions = data.data.transactions.filter((tx: any) =>
            tx.description?.toLowerCase().includes("commission") ||
            tx.description?.toLowerCase().includes("profit") ||
            tx.type === "credit" && (
              tx.description?.toLowerCase().includes("referral") ||
              tx.description?.toLowerCase().includes("from completed order")
            )
          );
          setCommissionHistory(commissions);
        }
      }
    } catch (error) {
      console.error("Error loading commission history:", error);
    }
  };

  const minWithdrawal = 30;

  const handleCreateWithdrawal = async () => {
    if (isSubmittingWithdrawalRef.current) return;
    isSubmittingWithdrawalRef.current = true;

    if (!withdrawalAmount) {
      toast.error("Please enter an amount");
      isSubmittingWithdrawalRef.current = false;
      return;
    }

    const amount = parseFloat(withdrawalAmount);
    if (isNaN(amount) || amount < minWithdrawal) {
      toast.error(`Minimum withdrawal amount is ${formatMoney(minWithdrawal)}`);
      isSubmittingWithdrawalRef.current = false;
      return;
    }

    if (amount > commissionBalance) {
      toast.error(`Insufficient balance. Available: ${formatMoney(commissionBalance)}`);
      isSubmittingWithdrawalRef.current = false;
      return;
    }

    setIsSubmittingWithdrawal(true);
    try {
      const response = await fetch(getApiUrl("/withdrawals"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          amount,
          agentId: user?.id,
        }),
      });

      const data = await response.json();
      if (data.success) {
        toast.success(data.message || "Withdrawal request created successfully");
        setShowWithdrawalModal(false);
        setWithdrawalAmount("");
        await loadCommissionData(user?.id);
      } else {
        // Check if error is about payout setup
        if (data.error && (data.error.includes("payout") || data.error.includes("bank account"))) {
          toast.error(data.error);
          setShowWithdrawalModal(false);
          setShowPayoutSetupModal(true);
          // Load banks if not already loaded
          if (banks.length === 0) {
            loadBanks();
          }
        } else {
          toast.error(data.error || "Failed to create withdrawal request");
        }
      }
    } catch (error: any) {
      console.error("Error creating withdrawal:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsSubmittingWithdrawal(false);
      isSubmittingWithdrawalRef.current = false;
    }
  };

  const loadBanks = async () => {
    try {
      const response = await fetch(getApiUrl("/paystack/banks?currency=GHS"), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.data) {
          const rawBanks = data.data;
          const allowedKeywords = [
            "mtn",
            "telecel",
            "telecl",
            "vodafone",
            "airteltigo",
            "airtel tigo",
          ];
          const filtered = rawBanks.filter((bank: any) => {
            const name = String(bank.name || "").toLowerCase();
            return allowedKeywords.some((k) => name.includes(k));
          });
          setBanks(filtered.length > 0 ? filtered : rawBanks);
        }
      }
    } catch (error) {
      console.error("Error loading banks:", error);
      toast.error("Failed to load banks");
    }
  };

  const handleResolveAccount = async () => {
    if (!accountNumber || !selectedBankCode) {
      toast.error("Please select a bank and enter account number");
      return;
    }

    setIsResolvingAccount(true);
    try {
      const response = await fetch(getApiUrl("/paystack/resolve-account"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          account_number: accountNumber,
          bank_code: selectedBankCode,
        }),
      });

      const data = await response.json();
      if (data.success && data.data) {
        setResolvedAccountName(data.data.account_name);
        toast.success(`Account resolved: ${data.data.account_name}`);
      } else {
        toast.error(data.error || "Failed to resolve account");
      }
    } catch (error) {
      console.error("Error resolving account:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsResolvingAccount(false);
    }
  };

  const handleSavePayout = async () => {
    if (!accountNumber || !selectedBankCode || !resolvedAccountName) {
      toast.error("Please resolve your account first");
      return;
    }

    setIsSavingPayout(true);
    try {
      const response = await fetch(getApiUrl("/paystack/setup-payout"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          account_number: accountNumber,
          bank_code: selectedBankCode,
          account_name: resolvedAccountName,
        }),
      });

      const data = await response.json();
      if (data.success) {
        toast.success("Payout details saved successfully!");
        setShowPayoutSetupModal(false);
        setAccountNumber("");
        setSelectedBankCode("");
        setResolvedAccountName("");
        // Reload user data to get updated payout details
        await loadCommissionBalance(user?.id);
      } else {
        toast.error(data.error || "Failed to save payout details");
      }
    } catch (error) {
      console.error("Error saving payout:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsSavingPayout(false);
    }
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return "N/A";
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return "Invalid Date";
    return date.toLocaleDateString("en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Every withdrawal state gets a pill in the agent's words (Paystack payouts
  // end in completed/failed, not approved/rejected).
  const WITHDRAWAL_STATUS: Record<string, { label: string; className: string; icon: typeof Clock }> = {
    pending: { label: "Pending", className: "bg-amber-100 text-amber-800", icon: Clock },
    processing: { label: "Being paid", className: "bg-blue-100 text-blue-800", icon: Clock },
    approved: { label: "Paid", className: "bg-emerald-100 text-emerald-800", icon: CheckCircle },
    completed: { label: "Paid", className: "bg-emerald-100 text-emerald-800", icon: CheckCircle },
    rejected: { label: "Declined, refunded", className: "bg-red-100 text-red-800", icon: XCircle },
    failed: { label: "Failed, refunded", className: "bg-red-100 text-red-800", icon: XCircle },
  };
  const getStatusBadge = (status: string) => {
    const meta = WITHDRAWAL_STATUS[String(status || "").toLowerCase()];
    if (!meta) return null;
    const Icon = meta.icon;
    return (
      <Badge className={`${meta.className} border-0`}>
        <Icon className="w-3 h-3 mr-1" />
        {meta.label}
      </Badge>
    );
  };

  const stats = {
    totalEarned: totalEarnedFromServer ?? commissionHistory.reduce((sum, tx) => sum + Number(tx.amount || 0), 0),
    totalWithdrawn: withdrawalRequests
      .filter((wr) => wr.status === "approved" || wr.status === "completed")
      .reduce((sum, wr) => sum + Number(wr.amount || 0), 0),
    pendingWithdrawals: withdrawalRequests.filter((wr) => wr.status === "pending").length,
    totalTransactions: commissionHistory.length,
  };

  if (isLoading) {
    return (
      <Layout user={user}>
        <div className="min-h-screen bg-gradient-to-br from-neutral-50 via-white to-neutral-50 flex items-center justify-center">
          <div className="text-center">
            <Loader2 className="w-12 h-12 animate-spin text-purple-600 mx-auto mb-4" />
            <p className="text-neutral-600">Loading commission data...</p>
          </div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-gradient-to-br from-neutral-50 via-white to-neutral-50">
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto flex flex-wrap items-start justify-between gap-3 px-4 py-5">
            <div className="min-w-0">
              <button
                onClick={() => navigate("/profile")}
                className="mb-2 inline-flex items-center gap-1.5 text-sm font-medium text-neutral-500 hover:text-neutral-900"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to profile
              </button>
              <h1 className="text-2xl font-bold text-neutral-900">Commission earnings</h1>
              <p className="mt-1 text-sm text-neutral-500">Your commissions, withdrawals and earnings history</p>
            </div>
            <Button variant="outline" onClick={() => loadCommissionData(user?.id)} className="h-11 border-neutral-300">
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh
            </Button>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">
          {/* Stats Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-neutral-600">Available balance</span>
                <DollarSign className="w-5 h-5 text-purple-600" />
              </div>
              <p className="text-2xl font-bold text-purple-600">
                {formatMoney(commissionBalance)}
              </p>
              {commissionBalance >= minWithdrawal && withdrawalRequests.filter((wr) => wr.status === 'pending' || wr.status === 'processing').length === 0 && (
                !userPayoutDetails ? (
                  <Button
                    onClick={() => {
                      setShowPayoutSetupModal(true);
                      if (banks.length === 0) loadBanks();
                    }}
                    className="w-full mt-3 bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold"
                    size="sm"
                  >
                    <AlertCircle className="w-4 h-4 mr-2" />
                    Set up payout first
                  </Button>
                ) : (
                  <Button
                    onClick={() => setShowWithdrawalModal(true)}
                    className="w-full mt-3 bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold"
                    size="sm"
                  >
                    <LogOut className="w-4 h-4 mr-2" />
                    Withdraw
                  </Button>
                )
              )}
            </div>

            <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-neutral-600">Total earned</span>
                <TrendingUp className="w-5 h-5 text-emerald-600" />
              </div>
              <p className="text-2xl font-bold text-emerald-600">
                {formatMoney(stats.totalEarned)}
              </p>
              <p className="text-xs text-neutral-500 mt-1">
                Lifetime commissions
              </p>
            </div>

            <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-neutral-600">Total withdrawn</span>
                <CheckCircle className="w-5 h-5 text-blue-600" />
              </div>
              <p className="text-2xl font-bold text-blue-600">
                {formatMoney(stats.totalWithdrawn)}
              </p>
              <p className="text-xs text-neutral-500 mt-1">
                Approved withdrawals
              </p>
            </div>

            <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-neutral-600">Pending requests</span>
                <Clock className="w-5 h-5 text-amber-600" />
              </div>
              <p className="text-2xl font-bold text-amber-600">
                {stats.pendingWithdrawals}
              </p>
              <p className="text-xs text-neutral-500 mt-1">
                Awaiting approval
              </p>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Commission History */}
            <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm">
              <div className="p-6 border-b border-neutral-200">
                <h2 className="text-xl font-bold text-neutral-900">Commission history</h2>
                <p className="text-sm text-neutral-500 mt-1">
                  All commission credits from referrals and orders
                </p>
              </div>
              <div className="p-6">
                {commissionHistory.length === 0 ? (
                  <div className="text-center py-12">
                    <DollarSign className="w-12 h-12 text-neutral-400 mx-auto mb-4" />
                    <p className="text-neutral-600">No commission history yet</p>
                    <p className="text-sm text-neutral-500 mt-1">
                      Commissions will appear here when you earn from referrals
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {commissionHistory.map((tx: any) => (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between p-4 border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-colors"
                      >
                        <div className="flex-1">
                          <p className="font-medium text-neutral-900 text-sm">
                            {tx.description || "Commission"}
                          </p>
                          <p className="text-xs text-neutral-500 mt-1">
                            {formatDate(tx.created_at)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-bold text-emerald-600">
                            +{formatMoney(Number(tx.amount || 0))}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Withdrawal History */}
            <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm">
              <div className="p-6 border-b border-neutral-200">
                <h2 className="text-xl font-bold text-neutral-900">Withdrawal history</h2>
                <p className="text-sm text-neutral-500 mt-1">
                  Track your withdrawal requests and status
                </p>
              </div>
              <div className="p-6">
                {withdrawalRequests.length === 0 ? (
                  <div className="text-center py-12">
                    <FileText className="w-12 h-12 text-neutral-400 mx-auto mb-4" />
                    <p className="text-neutral-600">No withdrawal requests yet</p>
                    <p className="text-sm text-neutral-500 mt-1">
                      Withdrawal requests will appear here
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {withdrawalRequests.map((wr: any) => (
                      <div
                        key={wr.id}
                        className="p-4 border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-colors"
                      >
                        <div className="flex items-start justify-between mb-2">
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <p className="font-semibold text-neutral-900">
                                {formatMoney(Number(wr.amount || 0))}
                              </p>
                              {getStatusBadge(wr.status)}
                            </div>
                            <p className="text-xs text-neutral-500">
                              {formatDate(wr.created_at)}
                            </p>
                            {wr.admin_note && (
                              <p className="text-xs text-neutral-600 mt-1 italic">
                                Note: {wr.admin_note}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Withdrawal Request Modal */}
        <Dialog open={showWithdrawalModal} onOpenChange={setShowWithdrawalModal}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-xl font-bold">Withdraw commission</DialogTitle>
              <DialogDescription className="text-sm text-neutral-600">
                Request a withdrawal from your commission balance. Your request will be reviewed by an admin.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="p-4 bg-gradient-to-br from-purple-50 to-purple-100 rounded-lg border-2 border-purple-200">
                <div className="text-sm font-medium text-purple-700 mb-1">Available commission balance</div>
                <div className="text-3xl font-bold text-purple-900">
                  {formatMoney(commissionBalance)}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="withdrawal-amount" className="text-sm font-semibold text-neutral-700">
                  Withdrawal Amount (GHS)
                </Label>
                <Input
                  id="withdrawal-amount"
                  type="number"
                  min={minWithdrawal}
                  max={commissionBalance}
                  step="0.01"
                  value={withdrawalAmount}
                  onChange={(e) => setWithdrawalAmount(e.target.value)}
                  placeholder={`Enter amount (min: ${formatMoney(minWithdrawal)})`}
                  className="text-base"
                />
                <div className="flex items-start gap-2 p-2 bg-blue-50 border border-blue-200 rounded text-xs text-blue-800">
                  <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="font-medium mb-1">Important:</p>
                    <ul className="list-disc list-inside space-y-0.5">
                      <li>Minimum withdrawal amount is <strong>{formatMoney(minWithdrawal)}</strong></li>
                      <li>Withdrawal requests are reviewed by admin</li>
                      <li>You'll be notified once your request is processed</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setShowWithdrawalModal(false);
                  setWithdrawalAmount("");
                }}
                disabled={isSubmittingWithdrawal}
                className="border-neutral-300"
              >
                Cancel
              </Button>
              <Button
                onClick={handleCreateWithdrawal}
                disabled={isSubmittingWithdrawal || !withdrawalAmount || parseFloat(withdrawalAmount) < minWithdrawal}
                className="bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold shadow-md"
              >
                {isSubmittingWithdrawal ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  <>
                    <LogOut className="w-4 h-4 mr-2" />
                    Submit withdrawal request
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Payout Setup Modal */}
        <Dialog open={showPayoutSetupModal} onOpenChange={setShowPayoutSetupModal}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-xl font-bold">Payout details</DialogTitle>
              <DialogDescription className="text-sm text-neutral-600">
                Add your bank account details to receive withdrawals. Your account name must match your registered name.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              {userPayoutDetails ? (
                <div className="p-4 bg-green-50 border border-green-200 rounded-lg">
                  <div className="flex items-center gap-2 mb-2">
                    <CheckCircle className="w-5 h-5 text-green-600" />
                    <p className="font-semibold text-green-800">Payout already set up</p>
                  </div>
                  <div className="text-sm text-green-700 space-y-1">
                    <p><strong>Account name:</strong> {userPayoutDetails.account_name}</p>
                    <p><strong>Account number:</strong> {userPayoutDetails.account_number?.replace(/\d(?=\d{4})/g, "*")}</p>
                    <p><strong>Bank:</strong> {banks.find(b => b.code === userPayoutDetails.bank_code)?.name || userPayoutDetails.bank_code}</p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="bank-select" className="text-sm font-semibold text-neutral-700">
                      Select bank
                    </Label>
                    <select
                      id="bank-select"
                      value={selectedBankCode}
                      onChange={(e) => {
                        setSelectedBankCode(e.target.value);
                        setResolvedAccountName("");
                      }}
                      className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-purple-500"
                      disabled={banks.length === 0}
                    >
                      <option value="">Select a bank...</option>
                      {banks.map((bank) => (
                        <option key={bank.code} value={bank.code}>
                          {bank.name}
                        </option>
                      ))}
                    </select>
                    {banks.length === 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={loadBanks}
                        className="mt-2"
                      >
                        Load banks
                      </Button>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="account-number" className="text-sm font-semibold text-neutral-700">
                      Account number
                    </Label>
                    <Input
                      id="account-number"
                      type="text"
                      value={accountNumber}
                      onChange={(e) => {
                        setAccountNumber(e.target.value);
                        setResolvedAccountName("");
                      }}
                      placeholder="Enter your account number"
                      disabled={!selectedBankCode}
                    />
                  </div>

                  {resolvedAccountName && (
                    <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg">
                      <p className="text-sm font-medium text-blue-800 mb-1">Account name:</p>
                      <p className="text-base font-semibold text-blue-900">{resolvedAccountName}</p>
                    </div>
                  )}

                  <div className="flex items-start gap-2 p-2 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">
                    <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="font-medium mb-1">Important:</p>
                      <ul className="list-disc list-inside space-y-0.5">
                        <li>The account name must match your registered name ({user?.first_name} {user?.last_name})</li>
                        <li>Click "Resolve Account" to verify the account details</li>
                        <li>Once verified, click "Save Payout Details" to complete setup</li>
                      </ul>
                    </div>
                  </div>
                </>
              )}
            </div>
            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setShowPayoutSetupModal(false);
                  setAccountNumber("");
                  setSelectedBankCode("");
                  setResolvedAccountName("");
                }}
                disabled={isSavingPayout || isResolvingAccount}
                className="border-neutral-300"
              >
                {userPayoutDetails ? "Close" : "Cancel"}
              </Button>
              {!userPayoutDetails && (
                <>
                  <Button
                    variant="outline"
                    onClick={handleResolveAccount}
                    disabled={!accountNumber || !selectedBankCode || isResolvingAccount || isSavingPayout}
                    className="border-blue-300 text-blue-700 hover:bg-blue-50"
                  >
                    {isResolvingAccount ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Resolving...
                      </>
                    ) : (
                      "Resolve Account"
                    )}
                  </Button>
                  <Button
                    onClick={handleSavePayout}
                    disabled={!resolvedAccountName || isSavingPayout || isResolvingAccount}
                    className="bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold shadow-md"
                  >
                    {isSavingPayout ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      "Save Payout Details"
                    )}
                  </Button>
                </>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </Layout>
  );
}
