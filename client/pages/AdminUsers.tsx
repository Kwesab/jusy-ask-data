import { useState, useEffect, useRef } from "react";
import { formatMoney, formatDate } from "@/lib/format";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@shared/password";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { PasswordConfirmDialog } from "@/components/PasswordConfirmDialog";
import { useConfirm } from "@/components/app/ConfirmDialog";
import { notify } from "@/components/app/notify";
import AdminLayout from "@/components/AdminLayout";
import WhatsAppIcon from "@/components/WhatsAppIcon";
import { SUPPORT_WHATSAPP } from "@/components/StorefrontLayout";
import { getApiUrl } from "@/utils/api-config";
import {
  Users,
  Search,
  Plus,
  Edit,
  Trash2,
  Eye,
  EyeOff,
  DollarSign,
  Shield,
  User,
  Key,
  UserX,
  RefreshCw,
  CheckCircle,
  XCircle,
  Crown,
  Star,
  Gem,
  ArrowUpCircle,
  Loader,
  Phone,
} from "lucide-react";

export default function AdminUsers() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [user, setUser] = useState<any>(null);
  const prefetchCache = useRef<Set<string>>(new Set());
  const prefetchUser = (u: any) => {
    if (prefetchCache.current.has(u.id)) return;
    prefetchCache.current.add(u.id);
    // Warm the detail endpoint so tap feels instant — fire-and-forget, no state
    fetch(getApiUrl(`/admin/support-view?query=${encodeURIComponent(u.phone)}`), {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    }).catch(() => {});
  };
  const [searchQuery, setSearchQuery] = useState("");
  const [filterRole, setFilterRole] = useState("all");
  const [filterTier, setFilterTier] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [showResetPasswordModal, setShowResetPasswordModal] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [adminPasswordForReset, setAdminPasswordForReset] = useState("");
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState("");
  const [topUpNote, setTopUpNote] = useState("");
  const [adminPasswordForTopUp, setAdminPasswordForTopUp] = useState("");
  // One idempotency key per top-up intent: retries of the same dialog reuse
  // it, so a slow response + "try again" can never credit twice.
  const [topUpRequestId, setTopUpRequestId] = useState("");
  const newTopUpRequestId = () => {
    try {
      return crypto.randomUUID();
    } catch {
      return `web-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
    }
  };
  const [isToppingUp, setIsToppingUp] = useState(false);
  const [promotingUserId, setPromotingUserId] = useState<string | null>(null);
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);
  const [userToDelete, setUserToDelete] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    username: "",
    phone: "",
    password: "",
    tier: "regular",
    isActive: true,
  });

  // Customer tier configuration
  // Note: Database only supports 'regular', 'vip', 'premium'
  const customerTiers = [
    {
      value: "regular",
      label: "Regular",
      icon: User,
      color: "text-gray-600",
      bgColor: "bg-gray-100",
    },
    {
      value: "vip",
      label: "VIP",
      icon: Star,
      color: "text-blue-600",
      bgColor: "bg-blue-100",
    },
    {
      value: "premium",
      label: "Premium",
      icon: Crown,
      color: "text-purple-600",
      bgColor: "bg-purple-100",
    },
  ];

  const getTierInfo = (tierValue: string) => {
    return customerTiers.find((t) => t.value === tierValue) || customerTiers[0];
  };

  const getTierIcon = (tierValue: string) => {
    const tierInfo = getTierInfo(tierValue);
    const IconComponent = tierInfo.icon;
    return <IconComponent className={`w-4 h-4 ${tierInfo.color}`} />;
  };

  useEffect(() => {
    // Get admin user from localStorage
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
  }, []);

  const [users, setUsers] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    loadUsers();
  }, []);

  const loadUsers = async () => {
    try {
      // Client-side search/filter needs the full real-user set; placeholders
      // are already excluded server-side. 500 cap covers growth headroom.
      const response = await fetch(getApiUrl("/users?limit=500"), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success && Array.isArray(data.data)) {
          // Transform API data to match frontend expectations
          const transformedUsers = data.data
            .map((user: any) => ({
              id: user.id,
              username: user.username || `${user.first_name} ${user.last_name}`.trim(),
              firstName: user.first_name,
              lastName: user.last_name,
              phone: user.phone,
              whatsappNumber: user.whatsapp_number || null,
              role: user.role,
              tier: user.tier,
              walletBalance: Number(user.wallet_balance) || 0,
              commissionBalance: Number(user.commission_balance) || 0,
              isActive: user.is_active,
              createdAt: user.created_at,
              totalOrders: Number(user.total_orders) || 0,
              totalSpent: Number(user.total_spent) || 0,
            }))
            // Hide system placeholder accounts (created during the database
            // move to preserve orders of long-deleted users). Their history
            // stays intact and searchable — they just aren't real people.
            .filter((user: any) => !isPlaceholderUser(user));

          setUsers(transformedUsers);
          console.log(`✅ Loaded ${transformedUsers.length} users from API`);
          return true;
        }
      }

      notify.error("Couldn't load users. Refresh to try again.");
    } catch {
      notify.network();
    }
    // Never show stand-in users — an empty list plus the message above is honest.
    setUsers([]);
    return false;
  };

  // The Refresh button: spin while loading, then say it worked.
  const refreshUsers = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (await loadUsers()) notify.success("Users updated");
    } finally {
      setRefreshing(false);
    }
  };


  // System placeholder accounts from the database move — history keepers,
  // not real people. Never listed, never counted.
  const isPlaceholderUser = (u: any) =>
    String(u?.phone || "").startsWith("del-") &&
    String(u?.firstName || u?.first_name || "").toLowerCase() === "deleted";

  const userMatchesSearch = (u: any, query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;

    const searchable = [
      u.username,
      u.firstName,
      u.lastName,
      `${u.firstName || ""} ${u.lastName || ""}`.trim(),
      u.phone,
      u.role,
      u.tier,
      u.id,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const terms = q.split(/\s+/).filter(Boolean);
    return terms.every((term) => searchable.includes(term));
  };

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    filterRole !== "all" ||
    filterTier !== "all" ||
    filterStatus !== "all";

  const clearFilters = () => {
    setSearchQuery("");
    setFilterRole("all");
    setFilterTier("all");
    setFilterStatus("all");
  };

  const filteredUsers = users.filter((u) => {
    if (!userMatchesSearch(u, searchQuery)) return false;
    if (filterRole !== "all" && u.role !== filterRole) return false;
    if (filterTier !== "all" && u.tier !== filterTier) return false;
    if (filterStatus === "active" && !u.isActive) return false;
    if (filterStatus === "inactive" && u.isActive) return false;
    return true;
  });

    const handleCreateUser = async () => {
    if (
      !formData.firstName ||
      !formData.lastName ||
      !formData.username ||
      !formData.phone ||
      !formData.password
    ) {
      notify.error("Please fill in all required fields");
      return;
    }

    try {
      const response = await fetch(getApiUrl("/users"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          firstName: formData.firstName,
          lastName: formData.lastName,
          username: formData.username,
          phone: formData.phone,
          password: formData.password,
          tier: formData.tier,
          isActive: formData.isActive,
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        // Reload users from API to get updated list
        loadUsers();

        setShowCreateModal(false);
        setFormData({
          firstName: "",
          lastName: "",
          username: "",
          phone: "",
          password: "",
          tier: "regular",
          isActive: true,
        });
        notify.success("User created successfully and saved to database!");
      } else {
        notify.error(`Failed to create user: ${data.error || "Unknown error"}`);
      }
    } catch (error) {
      console.error("Error creating user:", error);
      notify.error("Failed to create user. Please check your connection and try again.");
    }
  };

  const handleEditUser = (user: any) => {
    setSelectedUser(user);
    setFormData({
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      username: user.username || "",
      phone: user.phone || "",
      password: "",
      tier: user.tier || "regular",
      isActive: typeof user.isActive === "boolean" ? user.isActive : true,
    });
    setShowEditModal(true);
  };

  const handleUpdateUser = async () => {
    if (!formData.firstName || !formData.lastName || !formData.phone) {
      notify.error("Please fill in all required fields");
      return;
    }

    try {
      const response = await fetch(getApiUrl(`/users/${selectedUser.id}`), {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          firstName: formData.firstName,
          lastName: formData.lastName,
          tier: formData.tier,
          isActive: formData.isActive,
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        const updated = {
          ...selectedUser,
          firstName: formData.firstName,
          lastName: formData.lastName,
          username: `${formData.firstName} ${formData.lastName}`.trim(),
          phone: formData.phone,
          tier: formData.tier,
          isActive: formData.isActive,
        };

        setUsers((prev) =>
          prev.map((u) => (u.id === selectedUser.id ? updated : u)),
        );

        setShowEditModal(false);
        notify.success("User updated successfully!");
      } else {
        notify.error(`Failed to update user: ${data.error || "Unknown error"}`);
      }
    } catch (error) {
      console.error("Error updating user:", error);
      notify.error("Failed to update user. Please check your connection and try again.");
    }
  };

  const handlePromoteToAgent = async (userId: string) => {
    const userToPromote = users.find((u) => u.id === userId);
    const confirmed = await confirm({
      title: "Make this person an agent?",
      description: `${userToPromote?.firstName || ""} ${userToPromote?.lastName || ""} (${userToPromote?.phone || ""}) will be able to sell data and earn money from referrals.`,
      confirmLabel: "Make agent",
    });
    if (!confirmed) {
      return;
    }

    setPromotingUserId(userId);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(getApiUrl(`/referral/promote/${userId}`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (response.ok && data.success) {
        // Update user in local state
        setUsers((prev) =>
          prev.map((u) =>
            u.id === userId
              ? { ...u, role: "agent", pricingTier: "Tier 1" }
              : u
          )
        );
        notify.success(`${userToPromote?.firstName || "User"} is now an agent.`);
        loadUsers(); // Reload to get fresh data
      } else {
        notify.error(data.error || "We could not make that person an agent. Please try again.");
      }
    } catch (error: any) {
      console.error("Error promoting user:", error);
      notify.error("Network problem. Check your connection and try again.");
    } finally {
      setPromotingUserId(null);
    }
  };

  const handleDeleteUserClick = (userId: string) => {
    // Don't allow deleting admin user
    const userToDeleteObj = users.find((u) => u.id === userId);
    if (userToDeleteObj?.role === "admin") {
      notify.error("Cannot delete admin user");
      return;
    }
    setUserToDelete(userId);
    setShowPasswordDialog(true);
  };

  const handleDeleteUser = async (password?: string) => {
    if (!userToDelete) return;

    try {
      const response = await fetch(getApiUrl(`/users/${userToDelete}`), {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          password: password || "", // Send password to backend for verification
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.success) {
        setUsers((prev) => prev.filter((u) => u.id !== userToDelete));
        notify.success("User deleted successfully!");
        setUserToDelete(null);
      } else {
        notify.error(`Failed to delete user: ${data.error || "Unknown error"}`);
      }
    } catch (error) {
      console.error("Error deleting user:", error);
      notify.error("Failed to delete user. Please check your connection and try again.");
    }
  };

  const handleResetPassword = async () => {
    if (!selectedUser?.id) {
      notify.error("No user selected");
      return;
    }
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      notify.error(PASSWORD_LENGTH_ERROR);
      return;
    }
    const adminPwd = adminPasswordForReset.trim();
    if (!adminPwd) {
      notify.error("Enter your admin account password to confirm this change");
      return;
    }

    setIsResettingPassword(true);
    try {
      const response = await fetch(
        getApiUrl(`/users/${selectedUser.id}/password/admin-reset`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({
            newPassword,
            adminPassword: adminPwd,
          }),
        },
      );

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.success) {
        notify.success(`Password reset successfully for ${selectedUser.username || selectedUser.phone}`);
        setShowResetPasswordModal(false);
        setNewPassword("");
        setAdminPasswordForReset("");
      } else {
        notify.error(`Failed to reset password: ${data.error || "Unknown error"}`);
      }
    } catch (error) {
      console.error("Error resetting password:", error);
      notify.error("Failed to reset password. Please check your connection and try again.");
    } finally {
      setIsResettingPassword(false);
    }
  };

  const handleAdminTopUp = async () => {
    if (!selectedUser?.id) {
      notify.error("No user selected");
      return;
    }

    const amount = parseFloat(topUpAmount);
    if (!amount || amount <= 0) {
      notify.error("Enter a valid amount greater than 0");
      return;
    }

    const adminPwd = adminPasswordForTopUp.trim();
    if (!adminPwd) {
      notify.error("Enter your admin password to confirm this top-up");
      return;
    }

    setIsToppingUp(true);
    try {
      const response = await fetch(
        getApiUrl(`/wallet/admin/topup/${selectedUser.id}`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({
            amount,
            adminPassword: adminPwd,
            note: topUpNote.trim() || undefined,
            clientRequestId: topUpRequestId || undefined,
          }),
        },
      );

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.success) {
        const newBalance = Number(data.data?.newBalance ?? 0);
        notify.success(`Topped up ${formatMoney(amount)} for ${selectedUser.username || selectedUser.phone}. New balance: ${formatMoney(newBalance)}`);
        setShowTopUpModal(false);
        setTopUpAmount("");
        setTopUpNote("");
        setAdminPasswordForTopUp("");
        await loadUsers();
      } else {
        notify.error(`Top-up failed: ${data.error || "Unknown error"}`);
      }
    } catch (error) {
      console.error("Error topping up wallet:", error);
      notify.error("Failed to top up wallet. Please check your connection and try again.");
    } finally {
      setIsToppingUp(false);
    }
  };

  const handleToggleUserStatus = async (userId: string) => {
    const userToToggle = users.find((u) => u.id === userId);
    if (!userToToggle) return;

    const nextIsActive = !userToToggle.isActive;
    const confirmed = await confirm({
      title: nextIsActive ? "Activate this account?" : "Deactivate this account?",
      description: nextIsActive
        ? `${userToToggle.firstName} ${userToToggle.lastName} (${userToToggle.phone}) will be able to log in and buy again.`
        : `${userToToggle.firstName} ${userToToggle.lastName} (${userToToggle.phone}) will be locked out immediately. Their money stays safe.`,
      confirmLabel: nextIsActive ? "Activate" : "Deactivate",
      tone: nextIsActive ? "default" : "danger",
    });
    if (!confirmed) return;

    try {
      const response = await fetch(getApiUrl(`/users/${userId}`), {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          firstName: userToToggle.firstName,
          lastName: userToToggle.lastName,
          tier: userToToggle.tier,
          isActive: nextIsActive,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.success) {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === userId ? { ...u, isActive: nextIsActive } : u,
          ),
        );
        notify.success(
          nextIsActive
            ? `${userToToggle.firstName} ${userToToggle.lastName} is active again.`
            : `${userToToggle.firstName} ${userToToggle.lastName} is deactivated.`,
        );
      } else {
        notify.error(data.error || "We could not change that account. Please try again.");
      }
    } catch (error) {
      console.error("Error toggling user status:", error);
      notify.error("Network problem. Check your connection and try again.");
    }
  };

  const getTierColor = (tier: string) => {
    switch (tier) {
      case "premium":
        return "bg-purple-100 text-purple-800";
      case "vip":
        return "bg-yellow-100 text-yellow-800";
      case "regular":
        return "bg-blue-100 text-blue-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const stats = {
    total: users.length,
    active: users.filter((u) => u.isActive).length,
    customers: users.filter((u) => u.role === "customer").length,
    totalBalance: users.reduce((sum, u) => sum + u.walletBalance, 0),
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Hero Header */}
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="inline-block rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-600 mb-2">
                  User management
                </div>
                <h1 className="text-xl font-bold text-neutral-900">
                  Users & Accounts
                </h1>
                <p className="text-sm text-neutral-500 leading-relaxed">
                  <span className="sm:hidden">Search and manage all accounts.</span>
                  <span className="hidden sm:inline">
                    Search and manage all accounts: customers, agents, sub-agents and admins
                  </span>
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 w-full sm:w-auto shrink-0">
                <Button
                  variant="outline"
                  onClick={refreshUsers}
                  disabled={refreshing}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 active:bg-neutral-100 w-full sm:w-auto min-h-[44px] touch-manipulation disabled:opacity-70"
                >
                  <RefreshCw className={`w-4 h-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />
                  {refreshing ? "Refreshing…" : "Refresh"}
                </Button>
                <Button
                  onClick={() => setShowCreateModal(true)}
                  className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white w-full sm:w-auto min-h-[44px] touch-manipulation"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  <span className="sm:hidden">New user</span>
                  <span className="hidden sm:inline">Create new user</span>
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-4 sm:py-8 pb-8">

          {/* Stats Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3 md:gap-4 mb-4 sm:mb-6">
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <Users className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total users
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.total}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <CheckCircle className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Active users
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-emerald-600">
                    {stats.active}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                    <User className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Customers
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.customers}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                    <DollarSign className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                     DATA-TOTAL SYSTEM WALLETS BALANCES
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-amber-600">
                    {formatMoney(stats.totalBalance)}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="bg-white rounded-xl border border-neutral-200/60 p-3 sm:p-6 shadow-sm mb-4 sm:mb-8">
            <div className="flex flex-col gap-3 sm:gap-4">
              <div className="flex-1">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-neutral-400" />
                  <Input
                    placeholder="Search name, phone, username, role..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10 border-neutral-300 h-11 text-base sm:text-sm touch-manipulation"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:flex sm:flex-row gap-2 sm:gap-3">
                <Select value={filterRole} onValueChange={setFilterRole}>
                  <SelectTrigger className="w-full sm:flex-1 border-neutral-300 min-h-[44px] h-11 sm:h-10">
                    <SelectValue placeholder="All roles" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All roles</SelectItem>
                    <SelectItem value="customer">Customers</SelectItem>
                    <SelectItem value="agent">Agents</SelectItem>
                    <SelectItem value="sub-agent">Sub-agents</SelectItem>
                    <SelectItem value="admin">Admins</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={filterTier} onValueChange={setFilterTier}>
                  <SelectTrigger className="w-full sm:flex-1 border-neutral-300 min-h-[44px] h-11 sm:h-10">
                    <SelectValue placeholder="All tiers" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All tiers</SelectItem>
                    <SelectItem value="regular">Regular</SelectItem>
                    <SelectItem value="vip">VIP</SelectItem>
                    <SelectItem value="premium">Premium</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger className="w-full sm:flex-1 border-neutral-300 min-h-[44px] h-11 sm:h-10">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="active">Active only</SelectItem>
                    <SelectItem value="inactive">Inactive only</SelectItem>
                  </SelectContent>
                </Select>
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={clearFilters}
                    className="w-full sm:w-auto border-neutral-300 shrink-0 min-h-[44px] h-11 sm:h-10 touch-manipulation"
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Users List */}
          <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm">
            <div className="px-4 py-3 sm:p-6 border-b border-neutral-200">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-neutral-900">
                  Users ({filteredUsers.length})
                </h2>
                <p className="text-xs sm:text-sm text-neutral-500">
                  Showing{" "}
                  <span className="font-semibold text-neutral-800">
                    {filteredUsers.length}
                  </span>{" "}
                  of{" "}
                  <span className="font-semibold text-neutral-800">
                    {users.length}
                  </span>{" "}
                  total users
                </p>
              </div>
            </div>
            
            <div className="p-3 sm:p-4 md:p-6">
              {filteredUsers.length === 0 ? (
                <div className="text-center py-12">
                  <Users className="w-12 h-12 text-neutral-400 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold text-neutral-900 mb-2">
                    No users found
                  </h3>
                  <p className="text-sm text-neutral-500 mb-4">
                    {hasActiveFilters
                      ? "No users match your search or filters. Try clearing filters or a different query."
                      : "Create your first user to get started"}
                  </p>
                  {!hasActiveFilters && (
                    <Button 
                      onClick={() => setShowCreateModal(true)}
                      className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                    >
                      <Plus className="w-4 h-4 mr-2" />
                      Create user
                    </Button>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5 sm:space-y-3">
                  {filteredUsers.map((user) => (
                    <div
                      key={user.id}
                      onClick={() => navigate(`/admin/user-lookup?phone=${encodeURIComponent(user.phone)}`)}
                      onMouseEnter={() => prefetchUser(user)}
                      onFocus={() => prefetchUser(user)}
                      className="bg-white rounded-xl border border-neutral-200 px-3 py-3 sm:px-4 sm:py-4 md:p-5 hover:border-amber-300 active:bg-neutral-50/80 transition-colors touch-manipulation cursor-pointer"
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === "Enter") navigate(`/admin/user-lookup?phone=${encodeURIComponent(user.phone)}`); }}
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3 sm:gap-4 lg:gap-6">
                        <div className="flex items-start gap-2.5 sm:gap-4 flex-1 min-w-0">
                          <div className={`p-2 sm:p-3 rounded-xl flex-shrink-0 ${
                            user.role === "admin" 
                              ? "bg-gradient-to-br from-purple-500 to-purple-600" 
                              : "bg-gradient-to-br from-blue-500 to-blue-600"
                          }`}>
                            <User className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 mb-1 sm:mb-2">
                              <div className="min-w-0">
                                <h3 className="text-base sm:text-lg font-bold text-neutral-900 truncate">
                                  {user.username}
                                </h3>
                                <div className="flex flex-wrap items-center gap-1 text-[11px] sm:text-xs text-neutral-500">
                                  <span className="inline-flex items-center gap-1">
                                    <Phone className="w-3 h-3" />
                                    <span className="truncate max-w-[120px] sm:max-w-[180px]">
                                      {user.phone}
                                    </span>
                                  </span>
                                  <span className="hidden xs:inline">•</span>
                                  <span className="capitalize">
                                    {user.role === "customer"
                                      ? "Customer"
                                      : user.role === "agent"
                                      ? "Agent"
                                      : user.role === "sub-agent"
                                      ? "Sub-agent"
                                      : user.role}
                                  </span>
                                </div>
                              </div>
                              {user.role === "admin" && (
                                <Badge className="bg-purple-100 text-purple-700 text-xs border-0 font-semibold">
                                  <Shield className="w-3 h-3 mr-1" />
                                  Admin
                                </Badge>
                              )}
                              {user.role === "agent" && (
                                <Badge className="bg-emerald-100 text-emerald-700 text-xs border-0 font-semibold">
                                  <Crown className="w-3 h-3 mr-1" />
                                  Agent
                                </Badge>
                              )}
                              {user.role === "sub-agent" && (
                                <Badge className="bg-amber-100 text-amber-700 text-xs border-0 font-semibold">
                                  <Star className="w-3 h-3 mr-1" />
                                  Sub-Agent
                                </Badge>
                              )}
                              <Badge className={getTierColor(user.tier) + " text-xs border-0 font-semibold"}>
                                {user.tier}
                              </Badge>
                              <Badge 
                                className={
                                  user.isActive 
                                    ? "bg-emerald-100 text-emerald-700 text-xs border-0 font-semibold" 
                                    : "bg-red-100 text-red-700 text-xs border-0 font-semibold"
                                }
                              >
                                {user.isActive ? (
                                  <>
                                    <CheckCircle className="w-3 h-3 mr-1" />
                                    Active
                                  </>
                                ) : (
                                  <>
                                    <XCircle className="w-3 h-3 mr-1" />
                                    Inactive
                                  </>
                                )}
                              </Badge>
                            </div>
                            {/* Per-user stats grid */}
                            <div className="mt-2 sm:mt-3">
                              <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4 lg:gap-4">
                                <div className="bg-neutral-50 rounded-lg p-2.5 sm:p-3 border border-neutral-200 min-w-0">
                                <p className="text-[10px] uppercase tracking-wide text-neutral-500 font-semibold mb-0.5 sm:mb-1">Phone</p>
                                <p className="text-xs sm:text-sm font-bold text-neutral-900 mb-0.5 truncate">{user.phone}</p>
                                {user.whatsappNumber && (
                                  <p className="flex items-center gap-1 text-[11px] font-semibold text-[#128C7E] truncate">
                                    <WhatsAppIcon className="h-3 w-3 shrink-0" />
                                    {user.whatsappNumber}
                                  </p>
                                )}
                                <p className="text-[10px] text-neutral-500 truncate">
                                  Joined {formatDate(user.createdAt)}
                                </p>
                                </div>
                                <div className="bg-neutral-50 rounded-lg p-2.5 sm:p-3 border border-neutral-200 min-w-0">
                                  <p className="text-[10px] uppercase tracking-wide text-neutral-500 font-semibold mb-0.5 sm:mb-1">Wallet</p>
                                  <p className={`text-sm sm:text-base font-extrabold truncate ${(user.walletBalance || 0) < 0 ? "text-red-600" : "text-neutral-900"}`}>
                                    {formatMoney(user.walletBalance)}
                                  </p>
                                </div>
                                <div className="bg-purple-50 rounded-lg p-2.5 sm:p-3 border border-purple-200 min-w-0">
                                  <p className="text-[10px] uppercase tracking-wide text-purple-600 font-semibold mb-0.5 sm:mb-1">Commission</p>
                                  <p className="text-sm sm:text-base font-extrabold text-purple-700 truncate">
                                    {formatMoney((user.commissionBalance || 0))}
                                  </p>
                                  <p className="text-[10px] text-purple-600/80 truncate hidden sm:block">
                                    {(user.role === "agent" || user.role === "sub-agent")
                                      ? "Earned commissions"
                                      : "Commission balance"}
                                  </p>
                                </div>
                                <div className="bg-neutral-50 rounded-lg p-2.5 sm:p-3 border border-neutral-200 min-w-0 col-span-2 lg:col-span-1">
                                  <p className="text-[10px] uppercase tracking-wide text-neutral-500 font-semibold mb-0.5 sm:mb-1">Orders</p>
                                  <p className="text-sm sm:text-base font-extrabold text-neutral-900">{user.totalOrders || 0}</p>
                                  <p className="text-[10px] text-neutral-500 truncate">
                                    {user.totalSpent ? `${formatMoney(user.totalSpent)} spent` : "No spending"}
                                  </p>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="mt-1 pt-3 border-t border-neutral-200 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap lg:border-t-0 lg:pt-0 lg:mt-0 lg:flex-col lg:flex-shrink-0 lg:items-stretch lg:w-48">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => { e.stopPropagation(); handleEditUser(user); }}
                            className="border-neutral-300 hover:bg-neutral-100 text-xs justify-center min-h-[44px] h-11 sm:h-9 w-full touch-manipulation"
                          >
                            <Edit className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                            Edit
                          </Button>
                          {(user.role === "sub-agent" || user.role === "customer") && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => { e.stopPropagation(); handlePromoteToAgent(user.id); }}
                              disabled={promotingUserId === user.id}
                              className="border-emerald-300 hover:bg-emerald-50 text-emerald-600 text-xs disabled:opacity-50 justify-center min-h-[44px] h-11 sm:h-9 w-full touch-manipulation"
                            >
                              {promotingUserId === user.id ? (
                                <>
                                  <Loader className="w-3.5 h-3.5 mr-1.5 animate-spin shrink-0" />
                                  <span className="truncate">Promoting...</span>
                                </>
                              ) : (
                                <>
                                  <ArrowUpCircle className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                                  <span className="truncate">
                                    <span className="sm:hidden">Promote</span>
                                    <span className="hidden sm:inline">Promote to agent</span>
                                  </span>
                                </>
                              )}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedUser(user);
                              setShowResetPasswordModal(true);
                            }}
                            className="border-neutral-300 hover:bg-neutral-100 text-xs justify-center min-h-[44px] h-11 sm:h-9 w-full touch-manipulation"
                          >
                            <Key className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                            Password
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedUser(user);
                              setTopUpRequestId(newTopUpRequestId());
                              setShowTopUpModal(true);
                            }}
                            className="border-emerald-300 hover:bg-emerald-50 text-emerald-700 text-xs justify-center min-h-[44px] h-11 sm:h-9 w-full touch-manipulation"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                            Top up
                          </Button>
                          {user.whatsappNumber && (
                            <a
                              href={`https://wa.me/${(user.whatsappNumber || "").replace(/^0/, "233").replace(/[^\d]/g, "")}?text=${encodeURIComponent(`Hello${user.firstName ? ` ${user.firstName}` : ""}, this is Just Ask Data. Thanks for creating an account. We'd like to confirm a few details before we switch it on.`)}`}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className={
                                (user.isActive
                                  ? "border border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50"
                                  : "bg-[#25D366] text-white hover:bg-[#1ebe5b]") +
                                " inline-flex min-h-[44px] h-11 sm:h-9 w-full items-center justify-center rounded-md px-3 text-xs font-semibold touch-manipulation"
                              }
                            >
                              <WhatsAppIcon className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                              <span className="truncate">WhatsApp</span>
                            </a>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => { e.stopPropagation(); handleToggleUserStatus(user.id); }}
                            className={
                              user.isActive
                                ? "border-red-300 hover:bg-red-50 text-red-600 text-xs min-h-[44px] h-11 sm:h-9 w-full touch-manipulation"
                                : "border-emerald-300 hover:bg-emerald-50 text-emerald-600 text-xs min-h-[44px] h-11 sm:h-9 w-full touch-manipulation"
                            }
                          >
                            {user.isActive ? (
                              <>
                                <UserX className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                                <span className="truncate">Deactivate</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                                <span className="truncate">Activate</span>
                              </>
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={user.role === "admin"}
                            onClick={(e) => { e.stopPropagation(); handleDeleteUserClick(user.id); }}
                            className="bg-red-600 hover:bg-red-700 text-xs disabled:opacity-50 justify-center min-h-[44px] h-11 sm:h-9 w-full col-span-2 sm:col-span-1 touch-manipulation"
                          >
                            <Trash2 className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                            Delete
                          </Button>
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

      {/* Create User Modal */}
      <Dialog open={showCreateModal} onOpenChange={setShowCreateModal}>
        <DialogContent className="w-[calc(100%-1rem)] max-w-2xl max-h-[92dvh] overflow-y-auto p-4 sm:p-6 gap-4 top-[3%] sm:top-[50%] translate-y-0 sm:translate-y-[-50%] rounded-xl sm:rounded-lg border border-neutral-200">
          <DialogHeader>
            <DialogTitle className="text-lg sm:text-xl font-bold">Create new user</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="firstName" className="text-sm font-semibold">First Name *</Label>
                <Input
                  id="firstName"
                  placeholder="Enter first name"
                  value={formData.firstName}
                  onChange={(e) =>
                    setFormData({ ...formData, firstName: e.target.value })
                  }
                  className="border-neutral-300"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lastName" className="text-sm font-semibold">Last Name *</Label>
                <Input
                  id="lastName"
                  placeholder="Enter last name"
                  value={formData.lastName}
                  onChange={(e) =>
                    setFormData({ ...formData, lastName: e.target.value })
                  }
                  className="border-neutral-300"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="username" className="text-sm font-semibold">Username * (for QR link)</Label>
              <Input
                id="username"
                placeholder="Enter unique username (e.g. john-shop)"
                value={formData.username}
                onChange={(e) =>
                  setFormData({ ...formData, username: e.target.value.toLowerCase() })
                }
                className="border-neutral-300"
              />
              <p className="text-xs text-neutral-500 mt-1">
                Used in QR code URL: yoursite.com/buy/{formData.username || 'username'}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="phone" className="text-sm font-semibold">Phone Number *</Label>
                <Input
                  id="phone"
                  placeholder="Enter phone number"
                  value={formData.phone}
                  onChange={(e) =>
                    setFormData({ ...formData, phone: e.target.value })
                  }
                  className="border-neutral-300"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password" className="text-sm font-semibold">Password *</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="Enter password"
                  value={formData.password}
                  onChange={(e) =>
                    setFormData({ ...formData, password: e.target.value })
                  }
                  className="border-neutral-300"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="tier" className="text-sm font-semibold">Customer tier</Label>
              <Select
                value={formData.tier}
                onValueChange={(value) =>
                  setFormData({ ...formData, tier: value })
                }
              >
                <SelectTrigger className="border-neutral-300">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {customerTiers.map((tier) => {
                    const IconComponent = tier.icon;
                    return (
                      <SelectItem key={tier.value} value={tier.value}>
                        <div className="flex items-center space-x-2">
                          <IconComponent className={`w-4 h-4 ${tier.color}`} />
                          <span>{tier.label}</span>
                        </div>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between py-4 border-t border-neutral-200">
              <div className="flex-1">
                <Label htmlFor="active" className="text-base font-semibold text-neutral-900">
                  Active user
                </Label>
                <p className="text-sm text-neutral-500 mt-1">
                  Make this user account active immediately
                </p>
              </div>
              <Switch
                id="active"
                checked={formData.isActive}
                onCheckedChange={(checked) =>
                  setFormData({ ...formData, isActive: checked })
                }
              />
            </div>
          </div>
          <DialogFooter className="border-t border-neutral-200 pt-4 flex-col gap-2 sm:flex-row">
            <Button 
              variant="outline" 
              onClick={() => setShowCreateModal(false)}
              className="border-neutral-300 w-full sm:w-auto min-h-[44px] touch-manipulation"
            >
              Cancel
            </Button>
            <Button 
              onClick={handleCreateUser}
              className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white w-full sm:w-auto min-h-[44px] touch-manipulation"
            >
              Create user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit User Modal */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <DialogContent className="w-[calc(100%-1rem)] max-w-2xl max-h-[92dvh] overflow-y-auto p-4 sm:p-6 gap-4 top-[3%] sm:top-[50%] translate-y-0 sm:translate-y-[-50%] rounded-xl sm:rounded-lg border border-neutral-200">
          <DialogHeader>
            <DialogTitle className="text-lg sm:text-xl font-bold truncate pr-6">
              Edit User: {selectedUser?.username}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-firstName" className="text-sm font-semibold">First Name *</Label>
                <Input
                  id="edit-firstName"
                  placeholder="Enter first name"
                  value={formData.firstName}
                  onChange={(e) =>
                    setFormData({ ...formData, firstName: e.target.value })
                  }
                  className="border-neutral-300"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-lastName" className="text-sm font-semibold">Last Name *</Label>
                <Input
                  id="edit-lastName"
                  placeholder="Enter last name"
                  value={formData.lastName}
                  onChange={(e) =>
                    setFormData({ ...formData, lastName: e.target.value })
                  }
                  className="border-neutral-300"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-phone" className="text-sm font-semibold">Phone Number *</Label>
              <Input
                id="edit-phone"
                placeholder="Enter phone number"
                value={formData.phone}
                onChange={(e) =>
                  setFormData({ ...formData, phone: e.target.value })
                }
                className="border-neutral-300"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-tier" className="text-sm font-semibold">Customer tier</Label>
              <Select
                value={formData.tier}
                onValueChange={(value) =>
                  setFormData({ ...formData, tier: value })
                }
              >
                <SelectTrigger className="border-neutral-300">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="regular">Regular</SelectItem>
                  <SelectItem value="vip">VIP</SelectItem>
                  <SelectItem value="premium">Premium</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between py-4 border-t border-neutral-200">
              <div className="flex-1">
                <Label htmlFor="edit-active" className="text-base font-semibold text-neutral-900">
                  Active user
                </Label>
                <p className="text-sm text-neutral-500 mt-1">
                  Make this user account active
                </p>
              </div>
              <Switch
                id="edit-active"
                checked={formData.isActive}
                onCheckedChange={(checked) =>
                  setFormData({ ...formData, isActive: checked })
                }
              />
            </div>
          </div>
          <DialogFooter className="border-t border-neutral-200 pt-4 flex-col gap-2 sm:flex-row">
            <Button 
              variant="outline" 
              onClick={() => setShowEditModal(false)}
              className="border-neutral-300 w-full sm:w-auto min-h-[44px] touch-manipulation"
            >
              Cancel
            </Button>
            <Button 
              onClick={handleUpdateUser}
              className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white w-full sm:w-auto min-h-[44px] touch-manipulation"
            >
              Update user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Admin Top Up Modal */}
      <Dialog
        open={showTopUpModal}
        onOpenChange={(open) => {
          setShowTopUpModal(open);
          if (!open) {
            setTopUpAmount("");
            setTopUpNote("");
            setAdminPasswordForTopUp("");
          }
        }}
      >
        <DialogContent className="w-[calc(100%-1rem)] max-w-md max-h-[92dvh] overflow-y-auto p-4 sm:p-6 gap-4 top-[3%] sm:top-[50%] translate-y-0 sm:translate-y-[-50%] rounded-xl sm:rounded-lg border border-neutral-200">
          <DialogHeader>
            <DialogTitle className="text-lg sm:text-xl font-bold break-words pr-6">
              Top Up Wallet:{" "}
              {selectedUser?.username || selectedUser?.phone || "User"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-neutral-600">
              Current balance:{" "}
              <span className="font-semibold text-neutral-900">
                {formatMoney(Number(selectedUser?.walletBalance || 0))}
              </span>
            </p>
            <div className="space-y-2">
              <Label htmlFor="topup-amount" className="text-sm font-semibold">
                Amount (GHS)
              </Label>
              <Input
                id="topup-amount"
                type="number"
                min="0.01"
                step="0.01"
                placeholder="e.g. 50.00"
                value={topUpAmount}
                onChange={(e) => setTopUpAmount(e.target.value)}
                className="border-neutral-300"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="topup-note" className="text-sm font-semibold">
                Note (optional)
              </Label>
              <Input
                id="topup-note"
                placeholder="e.g. Manual correction, promo credit"
                value={topUpNote}
                onChange={(e) => setTopUpNote(e.target.value)}
                className="border-neutral-300"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="admin-topup-password" className="text-sm font-semibold">
                Your admin password
              </Label>
              <Input
                id="admin-topup-password"
                type="password"
                placeholder="Confirm with your login password"
                value={adminPasswordForTopUp}
                onChange={(e) => setAdminPasswordForTopUp(e.target.value)}
                className="border-neutral-300"
                autoComplete="current-password"
              />
            </div>
          </div>
          <DialogFooter className="border-t border-neutral-200 pt-4 flex-col gap-2 sm:flex-row">
            <Button
              variant="outline"
              onClick={() => setShowTopUpModal(false)}
              className="border-neutral-300 w-full sm:w-auto min-h-[44px] touch-manipulation"
              disabled={isToppingUp}
            >
              Cancel
            </Button>
            <Button
              onClick={handleAdminTopUp}
              disabled={isToppingUp}
              className="bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-600 hover:to-green-700 text-white w-full sm:w-auto min-h-[44px] touch-manipulation"
            >
              {isToppingUp ? (
                <>
                  <Loader className="w-4 h-4 mr-2 animate-spin" />
                  Crediting…
                </>
              ) : (
                "Credit Wallet"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset Password Modal */}
      <Dialog
        open={showResetPasswordModal}
        onOpenChange={(open) => {
          setShowResetPasswordModal(open);
          if (!open) {
            setNewPassword("");
            setAdminPasswordForReset("");
          }
        }}
      >
        <DialogContent className="w-[calc(100%-1rem)] max-w-md max-h-[92dvh] overflow-y-auto p-4 sm:p-6 gap-4 top-[3%] sm:top-[50%] translate-y-0 sm:translate-y-[-50%] rounded-xl sm:rounded-lg border border-neutral-200">
          <DialogHeader>
            <DialogTitle className="text-lg sm:text-xl font-bold break-words pr-6">
              Reset Password:{" "}
              {selectedUser?.username || selectedUser?.phone || "User"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="admin-confirm-password" className="text-sm font-semibold">
                Your admin password
              </Label>
              <Input
                id="admin-confirm-password"
                type="password"
                placeholder="The password you use to log in as admin"
                value={adminPasswordForReset}
                onChange={(e) => setAdminPasswordForReset(e.target.value)}
                className="border-neutral-300"
                autoComplete="current-password"
              />
              <p className="text-xs text-neutral-500">
                Required to confirm you are allowed to change this user&apos;s password.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password" className="text-sm font-semibold">New password</Label>
              <Input
                id="new-password"
                type="password"
                placeholder="Enter new password (min 6 characters)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="border-neutral-300"
                autoComplete="new-password"
              />
              <p className="text-xs text-neutral-500">
                {PASSWORD_LENGTH_ERROR}
              </p>
            </div>
          </div>
          <DialogFooter className="border-t border-neutral-200 pt-4 flex-col gap-2 sm:flex-row">
            <Button
              variant="outline"
              onClick={() => setShowResetPasswordModal(false)}
              className="border-neutral-300 w-full sm:w-auto min-h-[44px] touch-manipulation"
              disabled={isResettingPassword}
            >
              Cancel
            </Button>
            <Button 
              onClick={handleResetPassword}
              disabled={isResettingPassword}
              className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white w-full sm:w-auto min-h-[44px] touch-manipulation"
            >
              {isResettingPassword ? (
                <>
                  <Loader className="w-4 h-4 mr-2 animate-spin" />
                  Resetting…
                </>
              ) : (
                "Reset Password"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Password Confirmation Dialog for Delete */}
      <PasswordConfirmDialog
        open={showPasswordDialog}
        onOpenChange={setShowPasswordDialog}
        onConfirm={handleDeleteUser}
        title="Delete User"
        description="This action cannot be undone. Enter your admin account password (the one you use to log in) to confirm."
        actionName="Delete User"
        itemName={userToDelete ? users.find((u) => u.id === userToDelete)?.username || users.find((u) => u.id === userToDelete)?.phone : undefined}
        destructive={true}
      />
    </AdminLayout>
  );
}
