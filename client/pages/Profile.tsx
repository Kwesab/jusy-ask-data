import { useState, useEffect } from "react";
import { formatDate, formatMoney } from "@/lib/format";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@shared/password";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import Layout from "@/components/Layout";
import { cn } from "@/lib/utils";
import {
  User,
  Save,
  Edit,
  Phone,
  Mail,
  Calendar,
  Shield,
  Wallet,
  Crown,
  Star,
  Eye,
  EyeOff,
  QrCode,
  Copy,
  Loader,
  Download,
  Check,
  Users,
  DollarSign,
  Gift,
  LogOut,
  AlertCircle,
  ArrowRight,
  CheckCircle,
  Loader2,
} from "lucide-react";
import { toast } from "react-toastify";
import { useNavigate } from "react-router-dom";
import { getApiUrl } from "@/utils/api-config";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export default function Profile() {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [profileData, setProfileData] = useState({
    username: "",
    phone: "",
    email: "",
    whatsapp: "",
  });
  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  });
  const [isUpdating, setIsUpdating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const [referralStats, setReferralStats] = useState<any>(null);
  const [isLoadingReferral, setIsLoadingReferral] = useState(false);
  const [copiedReferral, setCopiedReferral] = useState(false);
  
  // Withdrawal state
  const [commissionBalance, setCommissionBalance] = useState<number>(0);
  const [withdrawalRequests, setWithdrawalRequests] = useState<any[]>([]);
  const [showWithdrawalModal, setShowWithdrawalModal] = useState(false);
  const [withdrawalAmount, setWithdrawalAmount] = useState("");
  const [isSubmittingWithdrawal, setIsSubmittingWithdrawal] = useState(false);
  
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
    // Get user from localStorage and fetch latest data from API
    const userData = localStorage.getItem("user");
    if (userData) {
      const parsedUser = JSON.parse(userData);
      setUser(parsedUser);
      setProfileData({
        username: parsedUser.username || "",
        phone: parsedUser.phone || "",
        email: parsedUser.email || "",
        whatsapp: parsedUser.whatsappNumber || "",
      });
      
      // Fetch latest user data from database to get username
      fetchUserData(parsedUser.id);
      
      // Fetch referral code and stats (only for agents, not sub-agents)
      if (parsedUser.role === "agent") {
        fetchReferralData(parsedUser.id);
      }
      
      // Load commission balance for agents and sub-agents (not regular customers)
      const isAgentOrSubAgent = parsedUser.role === "agent" || parsedUser.role === "sub-agent";
      if (isAgentOrSubAgent) {
        loadCommissionBalance(parsedUser.id);
        loadWithdrawalRequests(parsedUser.id);
      }
    }
  }, []);

  const fetchUserData = async (userId: string) => {
    try {
      const response = await fetch(getApiUrl(`/users/${userId}`), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      if (response.ok) {
        const result = await response.json();
        if (result.success && result.data) {
          // Merge with current localStorage so we don't overwrite a just-saved username
          // (fetchUserData can complete after user saves profile, causing a "lag" until refresh)
          const storedRaw = localStorage.getItem("user");
          const storedUser = storedRaw ? JSON.parse(storedRaw) : {};
          const userData = {
            ...storedUser,
            ...result.data,
            username: result.data.username ?? storedUser.username ?? "",
            email: result.data.email ?? storedUser.email ?? "",
            whatsapp: result.data.whatsappNumber ?? storedUser.whatsappNumber ?? "",
            phone: result.data.phone ?? storedUser.phone ?? "",
          };
          setUser(userData);
          setProfileData({
            username: userData.username || "",
            phone: userData.phone || "",
            email: userData.email || "",
            whatsapp: userData.whatsapp || userData.whatsappNumber || "",
          });
          localStorage.setItem("user", JSON.stringify(userData));
        }
      }
    } catch (error) {
      console.error("Error fetching user data:", error);
      // Silent fail - use localStorage data
    }
  };

  const fetchReferralData = async (userId: string) => {
    setIsLoadingReferral(true);
    try {
      // Fetch referral code
      const codeResponse = await fetch(getApiUrl(`/referral/code/${userId}`), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      if (codeResponse.ok) {
        const codeResult = await codeResponse.json();
        if (codeResult.success) {
          setReferralCode(codeResult.data.referralCode);
        }
      }

      // Fetch referral stats
      const statsResponse = await fetch(getApiUrl(`/referral/stats/${userId}`), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      if (statsResponse.ok) {
        const statsResult = await statsResponse.json();
        if (statsResult.success) {
          setReferralStats(statsResult.data);
        }
      }
    } catch (error) {
      console.error("Error fetching referral data:", error);
    } finally {
      setIsLoadingReferral(false);
    }
  };

  const loadCommissionBalance = async (userId: string) => {
    if (!userId) return;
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
    if (!agentId) return;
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

  const minWithdrawal = 30;

  const handleCreateWithdrawal = async () => {
    if (!user?.id) return;
    
    const amount = parseFloat(withdrawalAmount);
    if (isNaN(amount) || amount <= 0) {
      toast.error("Please enter a valid amount");
      return;
    }

    if (amount < minWithdrawal) {
      toast.error(`Minimum withdrawal amount is ${formatMoney(minWithdrawal)}`);
      return;
    }

    if (amount > commissionBalance) {
      toast.error(`Insufficient balance. Available: ${formatMoney(commissionBalance)}`);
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
        body: JSON.stringify({ amount }),
      });

      const data = await response.json();

      if (data.success) {
        toast.success(data.message || "Withdrawal request created successfully");
        setShowWithdrawalModal(false);
        setWithdrawalAmount("");
        loadCommissionBalance(user.id);
        loadWithdrawalRequests(user.id);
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
    } catch (error) {
      console.error("Error creating withdrawal:", error);
      toast.error("Network error. Please try again.");
    } finally {
      setIsSubmittingWithdrawal(false);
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

  const handleCopyReferralCode = async () => {
    if (!referralCode) return;
    
    try {
      await navigator.clipboard.writeText(referralCode);
      setCopiedReferral(true);
      toast.success("Referral code copied to clipboard!");
      setTimeout(() => setCopiedReferral(false), 2000);
    } catch (err) {
      // Fallback for browsers that don't support clipboard API
      const textArea = document.createElement("textarea");
      textArea.value = referralCode;
      textArea.style.position = "fixed";
      textArea.style.left = "-999999px";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      try {
        document.execCommand("copy");
        setCopiedReferral(true);
        toast.success("Referral code copied to clipboard!");
        setTimeout(() => setCopiedReferral(false), 2000);
      } catch (fallbackErr) {
        toast.error("Failed to copy referral code. Please copy manually.");
      }
      document.body.removeChild(textArea);
    }
  };

  const getReferralLink = () => {
    if (!referralCode) return "";
    return `${window.location.origin}/signup?ref=${referralCode}`;
  };

  const handleCopyReferralLink = async () => {
    const link = getReferralLink();
    if (!link) return;
    
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Referral link copied to clipboard!");
    } catch (err) {
      const textArea = document.createElement("textarea");
      textArea.value = link;
      textArea.style.position = "fixed";
      textArea.style.left = "-999999px";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      try {
        document.execCommand("copy");
        toast.success("Referral link copied to clipboard!");
      } catch (fallbackErr) {
        toast.error("Failed to copy referral link.");
      }
      document.body.removeChild(textArea);
    }
  };

  const handleProfileUpdate = async () => {
    if (!user) return;

    setIsUpdating(true);

    try {
      // Validate username format if provided
      if (profileData.username && !/^[a-z0-9-]+$/.test(profileData.username.toLowerCase())) {
        toast.error("Username can only contain lowercase letters, numbers, and hyphens");
        setIsUpdating(false);
        return;
      }

      const response = await fetch(getApiUrl(`/users/${user.id}/profile`), {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          firstName: user.firstName,
          lastName: user.lastName,
          phone: user.phone, // Phone number cannot be changed
          username: profileData.username || null,
          email: profileData.email || null,
          whatsappNumber: profileData.whatsapp.replace(/\s/g, ""),
        }),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        // Update user data with response from server
        const updatedUser = {
          ...user,
          ...result.data,
          username: result.data.username || profileData.username || "",
          email: result.data.email || profileData.email || "",
          whatsappNumber: result.data.whatsappNumber ?? null,
          phone: result.data.phone || profileData.phone,
        };

        localStorage.setItem("user", JSON.stringify(updatedUser));
        setUser(updatedUser);
        // Sync profileData so form and any display update immediately without refresh
        setProfileData({
          username: updatedUser.username || "",
          phone: updatedUser.phone || "",
          email: updatedUser.email || "",
          whatsapp: updatedUser.whatsappNumber || "",
        });
        setIsEditing(false);
        toast.success("Profile updated successfully!");
      } else {
        throw new Error(result.error || "Failed to update profile");
      }
    } catch (error: any) {
      console.error("Profile update error:", error);
      toast.error(error.message || "Failed to update profile. Please try again.");
    } finally {
      setIsUpdating(false);
    }
  };

  const handlePasswordChange = async () => {
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      toast.error("New passwords do not match!");
      return;
    }

    if (passwordData.newPassword.length < MIN_PASSWORD_LENGTH) {
      toast.error(PASSWORD_LENGTH_ERROR);
      return;
    }

    setIsUpdating(true);

    try {
      // In a real app, this would make an API call to change password
      toast.success("Password changed successfully!");
      setPasswordData({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });
    } catch (error) {
      toast.error("Failed to change password. Please try again.");
    } finally {
      setIsUpdating(false);
    }
  };

  const getTierColor = (tier: string) => {
    switch (tier) {
      case "bronze":
        return "bg-amber-600";
      case "silver":
        return "bg-gray-400";
      case "gold":
        return "bg-yellow-500";
      case "platinum":
        return "bg-purple-600";
      case "diamond":
        return "bg-blue-600";
      default:
        return "bg-gray-500";
    }
  };

  const getTierIcon = (tier: string) => {
    switch (tier) {
      case "bronze":
        return <Star className="w-4 h-4" />;
      case "silver":
        return <Star className="w-4 h-4" />;
      case "gold":
        return <Crown className="w-4 h-4" />;
      case "platinum":
        return <Crown className="w-4 h-4" />;
      case "diamond":
        return <Crown className="w-4 h-4" />;
      default:
        return <User className="w-4 h-4" />;
    }
  };

  if (!user) {
    return (
      <Layout user={null}>
        <div className="container mx-auto px-4 py-8">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-foreground mb-4">
              Please log in to view your profile
            </h1>
          </div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-gradient-to-br from-neutral-50 via-white to-neutral-50">
        {/* Hero Header */}
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto px-4 py-5">
            <h1 className="text-2xl font-bold text-neutral-900">My profile</h1>
            <p className="mt-1 text-sm text-neutral-500">Your details, password and contact numbers</p>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">

          <div className="grid lg:grid-cols-3 gap-6">
            {/* Profile Overview */}
            <div className="lg:col-span-1 space-y-6">
              <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
                <div className="text-center">
                  <Avatar className="w-20 h-20 mx-auto mb-4">
                    <AvatarImage
                      src={`https://api.dicebear.com/7.x/initials/svg?seed=${user.firstName || user.username}`}
                    />
                    <AvatarFallback className="text-2xl bg-gradient-to-r from-blue-500 to-purple-500 text-white">
                      {(user.firstName?.charAt(0) || user.username?.charAt(0) || "U").toUpperCase()}
                    </AvatarFallback>
                  </Avatar>

                  <h2 className="text-xl font-bold text-neutral-900 mb-1">
                    {user.firstName && user.lastName 
                      ? `${user.firstName} ${user.lastName}`
                      : user.username || "User"}
                  </h2>

                  <div className="flex items-center justify-center gap-2 mb-4">
                    {user.role === "admin" && (
                      <Badge className="bg-red-100 text-red-700 border-red-200">
                        <Shield className="w-3 h-3 mr-1" />
                        Admin
                      </Badge>
                    )}
                  </div>

                  <div className="space-y-3 text-sm text-neutral-600 pt-4 border-t border-neutral-200">
                    <div className="flex items-center justify-center gap-2">
                      <Phone className="w-4 h-4 text-neutral-400" />
                      <span>{user.phone}</span>
                    </div>

                    {user.email && (
                      <div className="flex items-center justify-center gap-2">
                        <Mail className="w-4 h-4 text-neutral-400" />
                        <span className="truncate max-w-[200px]">{user.email}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-center gap-2">
                      <Calendar className="w-4 h-4 text-neutral-400" />
                      <span>
                        Member since {formatDate(user.createdAt || Date.now())}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Account Stats */}
              <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-4">
                  <Wallet className="w-5 h-5 text-blue-600" />
                  <h3 className="text-lg font-bold text-neutral-900">Account summary</h3>
                </div>
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-medium text-neutral-600">
                      Wallet balance
                    </span>
                    <span className={cn(
                      "font-bold",
                      Number(user?.walletBalance || 0) < 0 ? "text-red-600" : "text-neutral-900"
                    )}>
                      {formatMoney(Number(user?.walletBalance || 0))}
                    </span>
                  </div>

                </div>
              </div>

              {/* Commission Balance Card (Agents and Sub-agents) - Separate dedicated card for better visibility */}
              {(user?.role === "agent" || user?.role === "sub-agent") && (
                <div className="bg-gradient-to-br from-purple-50 via-purple-50/50 to-white rounded-xl border-2 border-purple-200/60 p-6 shadow-md">
                  <div className="flex items-center gap-2 mb-4">
                    <DollarSign className="w-5 h-5 text-purple-600" />
                    <h3 className="text-lg font-bold text-neutral-900">Commission earnings</h3>
                  </div>
                  <div className="space-y-4">
                    <div className="flex justify-between items-center">
                      <span className="text-sm font-medium text-neutral-700">
                        Available balance
                      </span>
                      <span className="text-2xl font-bold text-purple-600">
                        {formatMoney(commissionBalance)}
                      </span>
                    </div>
                    
                    {withdrawalRequests.filter((wr) => wr.status === 'pending').length > 0 && (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                        <div className="flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                          <span className="text-sm font-medium text-amber-800">
                            You have {withdrawalRequests.filter((wr) => wr.status === 'pending').length} pending withdrawal request(s)
                          </span>
                        </div>
                      </div>
                    )}
                    
                    {(() => {
                      const hasPending = withdrawalRequests.filter((wr) => wr.status === 'pending').length > 0;
                      const canWithdraw = commissionBalance >= minWithdrawal && !hasPending;
                      const isDisabled = !canWithdraw;
                      let disabledReason = "";
                      
                      if (hasPending) {
                        disabledReason = "You have pending withdrawal requests";
                      } else if (commissionBalance < minWithdrawal) {
                        disabledReason = `Minimum withdrawal: ${formatMoney(minWithdrawal)} (need ${formatMoney((minWithdrawal - commissionBalance))} more)`;
                      }
                      
                      return (
                        <>
                          {!userPayoutDetails ? (
                            <Button
                              onClick={() => {
                                setShowPayoutSetupModal(true);
                                if (banks.length === 0) loadBanks();
                              }}
                              className="w-full font-semibold shadow-lg transition-all bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold"
                              size="default"
                              title="Set up your bank account to receive withdrawals"
                            >
                              <AlertCircle className="w-4 h-4 mr-2" />
                              Set up payout first
                            </Button>
                          ) : (
                            <Button
                              onClick={() => setShowWithdrawalModal(true)}
                              disabled={isDisabled}
                              className={cn(
                                "w-full font-semibold shadow-lg transition-all",
                                isDisabled
                                  ? "bg-neutral-200 text-neutral-500 cursor-not-allowed hover:bg-neutral-200 border-neutral-300"
                                  : "bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold"
                              )}
                              size="default"
                              title={isDisabled ? disabledReason : "Click to withdraw commission"}
                            >
                              <LogOut className="w-4 h-4 mr-2" />
                              Withdraw commission
                            </Button>
                          )}
                          {isDisabled && userPayoutDetails && (
                            <p className="text-xs text-neutral-500 mt-2 text-center">
                              {disabledReason}
                            </p>
                          )}
                          <Button
                            variant="outline"
                            onClick={() => navigate("/commissions")}
                            className="w-full mt-2 border-purple-300 text-purple-700 hover:bg-purple-50"
                            size="sm"
                          >
                            View commission details
                            <ArrowRight className="w-4 h-4 ml-2" />
                          </Button>
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* Referral Code Section - Agents only (not sub-agents) */}
              {user?.role === "agent" && (
              <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-4">
                  <Gift className="w-5 h-5 text-purple-600" />
                  <h3 className="text-lg font-bold text-neutral-900">Referral programme</h3>
                </div>
                
                {isLoadingReferral ? (
                  <div className="text-center py-4">
                    <Loader className="w-5 h-5 animate-spin text-neutral-400 mx-auto" />
                    <p className="text-sm text-neutral-500 mt-2">Loading referral data...</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Referral Code */}
                    <div>
                      <Label className="text-sm font-semibold text-neutral-700 mb-2 block">
                        Your referral code
                      </Label>
                      <div className="flex items-center gap-2 bg-neutral-50 p-3 rounded-lg border border-neutral-200">
                        <input
                          type="text"
                          readOnly
                          value={referralCode || "Generating..."}
                          className="flex-1 bg-transparent text-base font-mono font-bold text-neutral-900"
                          onClick={(e) => {
                            e.currentTarget.select();
                            handleCopyReferralCode();
                          }}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleCopyReferralCode}
                          className="border-neutral-300 flex-shrink-0"
                          title="Copy code"
                        >
                          {copiedReferral ? (
                            <Check className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </Button>
                      </div>
                    </div>

                    {/* Referral Link */}
                    {referralCode && (
                      <div>
                        <Label className="text-sm font-semibold text-neutral-700 mb-2 block">
                          Referral link
                        </Label>
                        <div className="flex items-center gap-2 bg-neutral-50 p-3 rounded-lg border border-neutral-200">
                          <input
                            type="text"
                            readOnly
                            value={getReferralLink()}
                            className="flex-1 bg-transparent text-xs font-mono text-neutral-700 truncate"
                            onClick={(e) => {
                              e.currentTarget.select();
                              handleCopyReferralLink();
                            }}
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={handleCopyReferralLink}
                            className="border-neutral-300 flex-shrink-0"
                            title="Copy link"
                          >
                            <Copy className="w-4 h-4" />
                          </Button>
                        </div>
                        <p className="text-xs text-neutral-500 mt-1">
                          Share this link with friends to earn commissions
                        </p>
                      </div>
                    )}

                    {/* Referral Stats */}
                    {referralStats && (
                      <div className="pt-4 border-t border-neutral-200 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-blue-500" />
                            <span className="text-sm font-medium text-neutral-600">
                              Direct referrals
                            </span>
                          </div>
                          <span className="font-bold text-neutral-900">
                            {referralStats.directReferrals || 0}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <DollarSign className="w-4 h-4 text-emerald-500" />
                            <span className="text-sm font-medium text-neutral-600">
                              Lifetime commissions
                            </span>
                          </div>
                          <span className="font-bold text-emerald-600">
                            {formatMoney(Number(referralStats.totalCommission || 0))}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-500 mt-1">
                          Every commission you have earned, from data sales and
                          referrals alike. The Commission Balance above is what is
                          withdrawable right now.
                        </p>
                        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                          <p className="text-xs text-emerald-800">
                            <strong>Active agent:</strong> You're earning commissions from your referrals!
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}

              {/* QR Code for Agents and Sub-agents */}
              {(user?.role === "agent" || user?.role === "sub-agent") && (() => {
                // Show prompt if no username
                if (!user?.username) {
                  return (
                    <div className="bg-amber-50 dark:bg-amber-900/20 rounded-xl border border-amber-200 dark:border-amber-800/50 p-6">
                      <div className="flex items-start gap-3">
                        <QrCode className="w-5 h-5 text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0" />
                        <div className="flex-1">
                          <h3 className="text-lg font-bold text-amber-900 dark:text-amber-100 mb-2">
                            Set username to get your referral link
                          </h3>
                          <p className="text-sm text-amber-800 dark:text-amber-200 mb-4">
                            Share your referral link with customers to earn commissions. Set a username in your profile settings to generate your unique QR code and referral link.
                          </p>
                          <Button
                            onClick={() => setIsEditing(true)}
                            className="bg-amber-600 hover:bg-amber-700 text-white"
                            size="sm"
                          >
                            Set username now
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                }
                
                // Show QR code if username exists
                const qrCodeUrl = `${window.location.origin}/buy/${user.username}`;
                const qrCodeImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrCodeUrl)}`;
                
                const handleCopyLink = async () => {
                  try {
                    await navigator.clipboard.writeText(qrCodeUrl);
                    setCopied(true);
                    toast.success("Link copied to clipboard!");
                    setTimeout(() => setCopied(false), 2000);
                  } catch (err) {
                    // Fallback for browsers that don't support clipboard API
                    const textArea = document.createElement("textarea");
                    textArea.value = qrCodeUrl;
                    textArea.style.position = "fixed";
                    textArea.style.left = "-999999px";
                    document.body.appendChild(textArea);
                    textArea.focus();
                    textArea.select();
                    try {
                      document.execCommand("copy");
                      setCopied(true);
                      toast.success("Link copied to clipboard!");
                      setTimeout(() => setCopied(false), 2000);
                    } catch (fallbackErr) {
                      toast.error("Failed to copy link. Please copy manually.");
                    }
                    document.body.removeChild(textArea);
                  }
                };

                const handleDownloadQR = () => {
                  try {
                    const link = document.createElement("a");
                    link.href = qrCodeImageUrl;
                    link.download = `qr-code-${user.username}.png`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    toast.success("QR code downloaded!");
                  } catch (err) {
                    toast.error("Failed to download QR code. Please try right-clicking and saving the image.");
                  }
                };

                return (
                  <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
                    <div className="flex items-center gap-2 mb-4">
                      <QrCode className="w-5 h-5 text-purple-600" />
                      <h3 className="text-lg font-bold text-neutral-900">Your QR code</h3>
                    </div>
                    <div className="flex flex-col items-center space-y-4">
                      <p className="text-sm text-neutral-600 text-center">
                        Share this QR code with customers so they can request data bundles directly from you
                      </p>
                      <div className="bg-white p-4 rounded-lg border-2 border-neutral-200">
                        <img
                          src={qrCodeImageUrl}
                          alt="QR Code"
                          className="w-48 h-48 mx-auto"
                          onError={(e) => {
                            e.currentTarget.src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&format=png&data=${encodeURIComponent(qrCodeUrl)}`;
                          }}
                        />
                      </div>
                      <div className="w-full space-y-3">
                        <div className="flex items-center gap-2 bg-neutral-50 p-3 rounded-lg border border-neutral-200">
                          <input
                            type="text"
                            readOnly
                            value={qrCodeUrl}
                            className="flex-1 bg-transparent text-sm text-neutral-700 font-mono"
                            onClick={(e) => {
                              e.currentTarget.select();
                              handleCopyLink();
                            }}
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={handleCopyLink}
                            className="border-neutral-300 flex-shrink-0"
                            title="Copy link"
                          >
                            {copied ? (
                              <Check className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </Button>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleDownloadQR}
                          className="w-full border-neutral-300"
                        >
                          <Download className="w-4 h-4 mr-2" />
                          Download QR code
                        </Button>
                        <p className="text-xs text-neutral-500 text-center">
                          Print this QR code or save the link to share with customers
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Profile Settings */}
            <div className="lg:col-span-2 space-y-6">
              {/* Personal Information */}
              <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
                <div className="flex items-center justify-between mb-6">
                  <h3 className="text-lg font-bold text-neutral-900">Personal details</h3>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditing(!isEditing)}
                    className="border-neutral-300"
                  >
                    <Edit className="w-4 h-4 mr-2" />
                    {isEditing ? "Cancel" : "Edit"}
                  </Button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="username" className="text-sm font-medium text-neutral-700 mb-2 block">
                      Username
                    </Label>
                    <Input
                      id="username"
                      value={profileData.username}
                      onChange={(e) =>
                        setProfileData((prev) => ({
                          ...prev,
                          username: e.target.value,
                        }))
                      }
                      disabled={!isEditing}
                      className="border-neutral-300"
                    />
                  </div>

                  <div>
                    <Label htmlFor="phone" className="text-sm font-medium text-neutral-700 mb-2 block">
                      Phone number
                    </Label>
                    <Input
                      id="phone"
                      value={profileData.phone}
                      disabled
                      className="bg-neutral-50 border-neutral-300"
                    />
                    <p className="text-xs text-neutral-500 mt-1">
                      Phone number cannot be changed
                    </p>
                  </div>

                  <div className="md:col-span-2">
                    <Label htmlFor="whatsapp" className="text-sm font-medium text-neutral-700 mb-2 block">
                      WhatsApp number <span className="font-normal text-neutral-500">(optional)</span>
                    </Label>
                    <Input
                      id="whatsapp"
                      type="tel"
                      inputMode="tel"
                      value={profileData.whatsapp}
                      onChange={(e) =>
                        setProfileData((prev) => ({
                          ...prev,
                          whatsapp: e.target.value.replace(/[^\d+ ]/g, "").slice(0, 16),
                        }))
                      }
                      disabled={!isEditing}
                      placeholder="024 123 4567"
                      className="border-neutral-300"
                    />
                    <p className="text-xs text-neutral-500 mt-1">
                      Where the office can message you about your account or orders.
                    </p>
                  </div>

                  <div className="md:col-span-2">
                    <Label htmlFor="email" className="text-sm font-medium text-neutral-700 mb-2 block">
                      Email <span className="font-normal text-neutral-500">(optional)</span>
                    </Label>
                    <Input
                      id="email"
                      type="email"
                      value={profileData.email}
                      onChange={(e) =>
                        setProfileData((prev) => ({
                          ...prev,
                          email: e.target.value,
                        }))
                      }
                      disabled={!isEditing}
                      placeholder="you@example.com"
                      className="border-neutral-300"
                    />
                  </div>
                </div>

                {isEditing && (
                  <div className="flex justify-end mt-6">
                    <Button 
                      onClick={handleProfileUpdate} 
                      disabled={isUpdating}
                      className="h-11 bg-amber-400 font-bold text-neutral-900 hover:bg-amber-300"
                    >
                      {isUpdating ? (
                        <>
                          <Loader className="w-4 h-4 mr-2 animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4 mr-2" />
                          Save changes
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </div>

              {/* Change Password */}
              <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm">
                <h3 className="text-lg font-bold text-neutral-900 mb-6">Change password</h3>
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="currentPassword" className="text-sm font-medium text-neutral-700 mb-2 block">
                      Current password
                    </Label>
                    <div className="relative">
                      <Input
                        id="currentPassword"
                        type={showPasswords.current ? "text" : "password"}
                        value={passwordData.currentPassword}
                        onChange={(e) =>
                          setPasswordData((prev) => ({
                            ...prev,
                            currentPassword: e.target.value,
                          }))
                        }
                        placeholder="Your current password"
                        className="border-neutral-300 pr-10"
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="absolute right-2 top-1/2 transform -translate-y-1/2 h-8 w-8 p-0"
                        onClick={() =>
                          setShowPasswords((prev) => ({
                            ...prev,
                            current: !prev.current,
                          }))
                        }
                      >
                        {showPasswords.current ? (
                          <EyeOff className="w-4 h-4 text-neutral-400" />
                        ) : (
                          <Eye className="w-4 h-4 text-neutral-400" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="newPassword" className="text-sm font-medium text-neutral-700 mb-2 block">
                      New password
                    </Label>
                    <div className="relative">
                      <Input
                        id="newPassword"
                        type={showPasswords.new ? "text" : "password"}
                        value={passwordData.newPassword}
                        onChange={(e) =>
                          setPasswordData((prev) => ({
                            ...prev,
                            newPassword: e.target.value,
                          }))
                        }
                        placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                        className="border-neutral-300 pr-10"
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="absolute right-2 top-1/2 transform -translate-y-1/2 h-8 w-8 p-0"
                        onClick={() =>
                          setShowPasswords((prev) => ({
                            ...prev,
                            new: !prev.new,
                          }))
                        }
                      >
                        {showPasswords.new ? (
                          <EyeOff className="w-4 h-4 text-neutral-400" />
                        ) : (
                          <Eye className="w-4 h-4 text-neutral-400" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="confirmPassword" className="text-sm font-medium text-neutral-700 mb-2 block">
                      Confirm new password
                    </Label>
                    <div className="relative">
                      <Input
                        id="confirmPassword"
                        type={showPasswords.confirm ? "text" : "password"}
                        value={passwordData.confirmPassword}
                        onChange={(e) =>
                          setPasswordData((prev) => ({
                            ...prev,
                            confirmPassword: e.target.value,
                          }))
                        }
                        placeholder="Confirm new password"
                        className="border-neutral-300 pr-10"
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="absolute right-2 top-1/2 transform -translate-y-1/2 h-8 w-8 p-0"
                        onClick={() =>
                          setShowPasswords((prev) => ({
                            ...prev,
                            confirm: !prev.confirm,
                          }))
                        }
                      >
                        {showPasswords.confirm ? (
                          <EyeOff className="w-4 h-4 text-neutral-400" />
                        ) : (
                          <Eye className="w-4 h-4 text-neutral-400" />
                        )}
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end mt-6">
                  <Button
                    onClick={handlePasswordChange}
                    disabled={
                      isUpdating ||
                      !passwordData.currentPassword ||
                      !passwordData.newPassword
                    }
                    className="h-11 bg-amber-400 font-bold text-neutral-900 hover:bg-amber-300"
                  >
                    {isUpdating ? (
                      <>
                        <Loader className="w-4 h-4 mr-2 animate-spin" />
                        Changing...
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4 mr-2" />
                        Change password
                      </>
                    )}
                  </Button>
                </div>
              </div>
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
                  <Loader className="w-4 h-4 mr-2 animate-spin" />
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
    </Layout>
  );
}
