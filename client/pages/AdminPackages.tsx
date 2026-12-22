import { useMemo, useState, useEffect } from "react";
import { formatMoney } from "@/lib/format";
import { useConfirm } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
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
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import AdminLayout from "@/components/AdminLayout";
import { PasswordConfirmDialog } from "@/components/PasswordConfirmDialog";
import NetworkLogo from "@/components/NetworkLogo";
import {
  Package,
  Search,
  Plus,
  Edit,
  Trash2,
  Eye,
  EyeOff,
  Smartphone,
  DollarSign,
  Save,
  RefreshCw,
} from "lucide-react";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";

interface PackageData {
  id: string;
  name: string;
  size: string;
  network: string;
  basePrice: number;
  guestPrice: number;
  sundayPrices?: {
    regular: number;
    vip: number;
    premium: number;
    diamond: number;
  };
  promotionPrice?: number;
  expiryDays: number;
  isPromotion: boolean;
  promotionEndDate?: string;
  isActive: boolean;
  totalOrders: number;
  revenue: number;
  createdAt: string;
}

export default function AdminPackages() {
  const confirm = useConfirm();
  const [user, setUser] = useState<any>(null);
  const [packages, setPackages] = useState<PackageData[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingPackage, setEditingPackage] = useState<PackageData | null>(
    null,
  );
  const [globalPromotionsEnabled, setGlobalPromotionsEnabled] = useState(false);
  const [databaseCount, setDatabaseCount] = useState<number>(0);
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);
  const [packageToDelete, setPackageToDelete] = useState<PackageData | null>(null);
  const [togglingPackageId, setTogglingPackageId] = useState<string | null>(null);

  // Form state for create/edit
  const [formData, setFormData] = useState({
    name: "",
    size: "",
    network: "",
    atSubtype: "",
    basePrice: "",
    guestPrice: "",
    sundayPrice: "",
    promotionPrice: "",
    isPromotion: false,
    promotionEndDate: "",
    isActive: true,
  });

  useEffect(() => {
    // Get admin user from localStorage
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }

    // Clear all package caches for production-ready state
    localStorage.removeItem("adminPackages");
    localStorage.removeItem("demoPackages");
    localStorage.removeItem("packageCache");

    // Load packages from API
    loadPackages();
  }, []);

  const loadPackages = async () => {
    setIsLoading(true);
    try {
      console.log("🔄 Loading packages from database...");
      console.log("🔑 Auth token exists:", !!localStorage.getItem("token"));

      // First check database count
      try {
        const countResponse = await fetch(getApiUrl("/packages/count"));
        if (countResponse.ok) {
          const countData = await countResponse.json();
          const dbCount = Number(countData.count) || 0;
          setDatabaseCount(dbCount);
          console.log(`🔍 DATABASE COUNT: ${dbCount} packages in database`);
        }
      } catch (error) {
        console.warn("Could not get database count:", error);
      }

      // Add timeout to prevent hanging requests
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      console.log("📡 Making API call to /api/packages/admin");
      const response = await fetch(getApiUrl("/packages/admin"), {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      console.log("📋 Load packages API response status:", response.status);

      if (response.ok) {
        const result = await response.json();
        console.log("📦 Raw API response:", result);
        if (result.success && Array.isArray(result.data)) {
          console.log(
            `📊 Found ${result.data.length} packages in API response`,
          );
          // Transform API data to match frontend format
          const transformedPackages: PackageData[] = result.data.map(
            (pkg: any) => ({
              id: pkg.id,
              name: pkg.name || "Unknown Package",
              size: pkg.size || "1GB",
              network: pkg.network || "mtn",
              basePrice: Number(pkg.base_price) || 0,
              guestPrice: pkg.guest_price ? Number(pkg.guest_price) : Number(pkg.base_price) * 1.15,
              sundayPrice: pkg.sunday_price
                ? Number(pkg.sunday_price)
                : undefined,
              promotionPrice: pkg.promotion_price
                ? Number(pkg.promotion_price)
                : undefined,
              isPromotion: pkg.is_promotion || false,
              promotionEndDate: pkg.promotion_end_date || "",
              isActive: pkg.is_active !== undefined ? pkg.is_active : true,
              totalOrders: Number(pkg.total_orders) || 0,
              revenue: Number(pkg.revenue) || 0,
              createdAt: pkg.created_at || new Date().toISOString(),
            }),
          );

          // Remove duplicates based on ID (in case database has duplicates)
          const uniquePackages = transformedPackages.filter(
            (pkg, index, self) =>
              index === self.findIndex((p) => p.id === pkg.id),
          );

          setPackages(uniquePackages);
          console.log(
            `🔍 ADMIN DEBUG: Raw API returned ${result.data.length} packages`,
          );
          console.log(
            `📦 ADMIN DEBUG: After deduplication: ${uniquePackages.length} packages`,
          );
          console.log(
            `📦 ADMIN DEBUG: Database count: ${databaseCount}, Display count: ${uniquePackages.length}`,
          );
          console.log(
            "🔍 ADMIN DEBUG: Package networks:",
            result.data.map((p) => p.network),
          );
        } else {
          console.warn("Invalid API response format");
          setPackages([]);
        }
      } else {
        console.warn("Failed to load packages from API:", response.status);
        setPackages([]);
      }
    } catch (error: any) {
      // Handle different types of errors gracefully
      if (error instanceof TypeError && error.message === "Failed to fetch") {
        console.warn("Packages API unavailable - using empty state");
      } else if (error.name === "AbortError") {
        console.warn("Packages request timeout - using empty state");
      } else {
        console.warn("Error loading packages:", error.message);
      }

      // Always set empty array on error to prevent crashes
      setPackages([]);
    } finally {
      setIsLoading(false);
    }
  };

  const resetForm = () => {
    setFormData({
      name: "",
      size: "",
      network: "",
      atSubtype: "",
      basePrice: "",
      guestPrice: "",
      sundayPrice: "",
      promotionPrice: "",
      isPromotion: false,
      promotionEndDate: "",
      isActive: true,
    });
  };

  const toggleAllPromotions = async () => {
    const newState = !globalPromotionsEnabled;
    setGlobalPromotionsEnabled(newState);

    try {
      // Update all packages to enable/disable promotions
      const updatedPackages = packages.map((pkg) => ({
        ...pkg,
        isPromotion: newState,
      }));

      setPackages(updatedPackages);

      // Here you would typically make API calls to update each package
      // For now, just show a toast message
      toast.success(
        `All promotions ${newState ? "enabled" : "disabled"} successfully!`,
      );
    } catch (error) {
      console.error("Error toggling all promotions:", error);
      toast.error("Failed to toggle all promotions. Please try again.");
    }
  };

  const handleCreatePackage = async () => {
    try {
      setIsLoading(true);

      // Validate form
      if (
        !formData.name ||
        !formData.size ||
        !formData.network ||
        !formData.basePrice
      ) {
        toast.error("Please fill in all required fields");
        return;
      }

      if (formData.network === "at" && !formData.atSubtype) {
        toast.error("Please select AT subtype (Ishare or BigTime)");
        return;
      }

      if (
        formData.isPromotion &&
        (!formData.promotionPrice || !formData.promotionEndDate)
      ) {
        toast.error(
          "Please fill in promotion price and end date when promotion is enabled",
        );
        return;
      }

      const finalNetwork =
        formData.network === "at"
          ? `at-${formData.atSubtype}`
          : formData.network;

      const guestPrice = formData.guestPrice 
        ? parseFloat(formData.guestPrice) 
        : parseFloat(formData.basePrice) * 1.15; // Default to 15% markup

      const newPackage: PackageData = {
        id: `${finalNetwork}-${formData.size.toLowerCase()}-${Date.now()}`,
        name: formData.name,
        size: formData.size,
        network: finalNetwork,
        basePrice: parseFloat(formData.basePrice),
        guestPrice: guestPrice,
        sundayPrices: formData.sundayPrice
          ? {
              regular: parseFloat(formData.sundayPrice),
              vip: parseFloat(formData.sundayPrice) * 0.95,
              premium: parseFloat(formData.sundayPrice) * 0.9,
              diamond: parseFloat(formData.sundayPrice) * 0.85,
            }
          : undefined,
        promotionPrice: formData.isPromotion
          ? parseFloat(formData.promotionPrice)
          : undefined,
        isPromotion: formData.isPromotion,
        promotionEndDate: formData.isPromotion ? formData.promotionEndDate : "",
        isActive: formData.isActive,
        expiryDays: 30,
        totalOrders: 0,
        revenue: 0,
        createdAt: new Date().toISOString(),
      };

      // Try to save to API first
      try {
        console.log("📦 Creating package:", {
          name: newPackage.name,
          size: newPackage.size,
          network: newPackage.network,
          basePrice: newPackage.basePrice,
          isActive: newPackage.isActive,
        });

        const response = await fetch(getApiUrl("/packages"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({
            name: newPackage.name,
            size: newPackage.size,
            network: newPackage.network,
            basePrice: newPackage.basePrice,
            guestPrice: newPackage.guestPrice,
            sundayPrices: newPackage.sundayPrices,
            promotionPrice: newPackage.promotionPrice,
            isPromotion: newPackage.isPromotion,
            promotionEndDate: newPackage.promotionEndDate,
            isActive: newPackage.isActive,
          }),
        });

        console.log("📡 Create package API response status:", response.status);

        if (response.ok) {
          const result = await response.json();
          console.log("✅ Package saved to database successfully:", result);

          setShowCreateModal(false);
          resetForm();

          // Force refresh with a small delay to ensure database consistency
          console.log("🔄 Force refreshing package list...");
          setTimeout(async () => {
            await loadPackages();
            console.log("📦 Package list refreshed after creation");
          }, 500);

          toast.success(
            "Package created successfully and synced with database!",
          );
        } else {
          const errorText = await response.text();
          console.error("❌ Package creation failed:", {
            status: response.status,
            body: errorText,
          });
          toast.error(
            `Failed to create package: ${response.status} - ${errorText}`,
          );
        }
      } catch (error) {
        console.warn("API unavailable:", error);
        toast.error("Failed to create package. Please try again.");
      }
    } catch (error) {
      console.error("Error creating package:", error);
      toast.error("Error creating package. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteAllPackages = async () => {
    const confirmed = await confirm({
      title: "Delete every data package?",
      description:
        "All packages are permanently removed from the store and the database. Customers can't buy data until you add them again. This can't be undone.",
      tone: "danger",
      confirmLabel: "Delete all packages",
    });
    if (!confirmed) return;

    try {
      setIsLoading(true);
      console.log("🗑️ Deleting all packages from database...");

      // Use a simple fetch without reading the body to avoid conflicts
      const response = await fetch(getApiUrl("/packages/clear-all"), {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      console.log(
        "📡 Delete all packages API response status:",
        response.status,
      );

      if (response.status >= 200 && response.status < 300) {
        console.log("✅ Delete all packages API call successful");

        // Clear application state immediately
        setPackages([]);
        setDatabaseCount(0);

        // Wait a moment then refresh to confirm
        setTimeout(async () => {
          try {
            await loadPackages();
            console.log("📦 Package list refreshed after deletion");
          } catch (refreshError) {
            console.warn(
              "Refresh failed but deletion succeeded:",
              refreshError,
            );
          }
        }, 1000);

        toast.success(
          "🗑️ All packages deleted successfully from database and application!",
        );
      } else {
        console.error(
          "❌ Delete all packages failed with status:",
          response.status,
        );
        toast.error(`Failed to delete packages: HTTP ${response.status}`);
      }
    } catch (error) {
      console.error("🔥 Error deleting all packages:", error);
      toast.error("Error deleting packages. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleEditPackage = (pkg: PackageData) => {
    setEditingPackage(pkg);

    // Extract AT subtype if applicable
    let network = pkg.network;
    let atSubtype = "";

    if (pkg.network.startsWith("at-")) {
      network = "at";
      atSubtype = pkg.network.split("-")[1];
    }

    setFormData({
      name: pkg.name || "",
      size: pkg.size || "",
      network: network,
      atSubtype: atSubtype,
      basePrice: (Number(pkg.basePrice) || 0).toString(),
      guestPrice: (Number(pkg.guestPrice) || Number(pkg.basePrice) * 1.15).toString(),
      isActive: pkg.isActive !== undefined ? pkg.isActive : true,
      sundayPrice: "",
      promotionPrice: "",
      isPromotion: false,
      promotionEndDate: "",
    });

    setShowEditModal(true);
  };

  const handleUpdatePackage = async () => {
    if (!editingPackage) return;

    setIsLoading(true);
    try {
      const basePrice = Number(formData.basePrice);
      const networkValue =
        formData.network === "at" && formData.atSubtype
          ? `at-${formData.atSubtype}`
          : formData.network;

      const guestPrice = formData.guestPrice ? parseFloat(formData.guestPrice) : basePrice * 1.15;

      const packageData = {
        name: formData.name,
        size: formData.size,
        network: networkValue,
        basePrice,
        guestPrice,
        isActive: formData.isActive,
      };

      const response = await fetch(getApiUrl(`/packages/${editingPackage.id}`), {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify(packageData),
      });

      if (response.ok) {
        toast.success("Package updated successfully!");
        setShowEditModal(false);
        setEditingPackage(null);
        loadPackages(); // Refresh the list
      } else {
        const errorBody = await response.json().catch(() => null);
        const message =
          errorBody?.error ||
          (response.status === 409
            ? "Agent prices would fall below the new base price."
            : `Failed to update package (${response.status}).`);
        console.error("Failed to update package:", response.status, errorBody);
        toast.error(message);
      }
    } catch (error) {
      console.error("Error updating package:", error);
      toast.error("Error updating package. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeletePackageClick = (pkg: PackageData) => {
    setPackageToDelete(pkg);
    setShowPasswordDialog(true);
  };

  const handleDeletePackage = async () => {
    if (!packageToDelete) return;

    try {
      setIsLoading(true);

      console.log("🗑️ Attempting to delete package:", {
        id: packageToDelete.id,
        name: packageToDelete.name,
        network: packageToDelete.network,
      });

      // Call the actual delete API endpoint
      const response = await fetch(getApiUrl(`/packages/${packageToDelete.id}`), {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      console.log("🔍 Delete API response status:", response.status);

      if (response.ok) {
        const result = await response.json();
        console.log("📋 Delete API response data:", result);
        if (result.success) {
          console.log("✅ Package deleted successfully from database");

          // Remove from local state immediately
          setPackages((prev) => prev.filter((p) => p.id !== packageToDelete.id));

          // Reload packages to confirm deletion
          await loadPackages();

          toast.success("Package deleted successfully!");
          setPackageToDelete(null);
        } else {
          console.error("❌ Delete API returned error:", result.error);
          toast.error(`Failed to delete package: ${result.error}`);
        }
      } else {
        const errorText = await response.text();
        console.error("🚨 Delete API request failed:", {
          status: response.status,
          statusText: response.statusText,
          body: errorText,
        });
        toast.error(
          `Delete failed: ${response.status} - ${errorText || response.statusText}`,
        );
      }
    } catch (error) {
      console.error("Error deleting package:", error);
      toast.error(
        "Network error: Failed to delete package. Please check your connection and try again.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleTogglePackageActive = async (pkg: PackageData) => {
    try {
      setTogglingPackageId(pkg.id);

      const response = await fetch(getApiUrl(`/packages/${pkg.id}/toggle`), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Failed to update package status");
        return;
      }

      const updated = data.data;
      setPackages((prev) =>
        prev.map((p) =>
          p.id === pkg.id
            ? { ...p, isActive: !!updated.is_active }
            : p,
        ),
      );

      if (updated.is_active) {
        toast.success(`Activated: ${pkg.name} is now visible to customers`);
      } else {
        toast.info(`Deactivated: ${pkg.name} is now hidden from customers`);
      }
    } catch (e) {
      console.error("Error toggling package status:", e);
      toast.error("Network error: failed to update package status");
    } finally {
      setTogglingPackageId(null);
    }
  };

  const filteredPackages = packages.filter((pkg) => {
    const matchesSearch =
      pkg.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      pkg.size.toLowerCase().includes(searchQuery.toLowerCase()) ||
      pkg.network.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSearch;
  });

  const sizeToMb = (sizeRaw: string): number => {
    const s = String(sizeRaw || "").trim().toLowerCase();
    // e.g. "1GB", "2 gb", "500MB", "1500mb"
    const match = s.match(/^(\d+(\.\d+)?)\s*(gb|mb)$/i);
    if (!match) return Number.POSITIVE_INFINITY;
    const value = Number(match[1]);
    const unit = (match[3] || "").toLowerCase();
    if (!Number.isFinite(value)) return Number.POSITIVE_INFINITY;
    return unit === "gb" ? value * 1000 : value;
  };

  const getNetworkLabel = (network: string) => {
    const n = (network || "").toLowerCase();
    if (n === "mtn") return "MTN";
    if (n === "mtn-express") return "MTN Express";
    if (n === "telecel") return "Telecel";
    if (n === "at-ishare") return "AirtelTigo Ishare";
    if (n === "at-bigtime") return "AirtelTigo BigTime";
    return (network || "Other").toUpperCase();
  };

  const networkOrder = (network: string) => {
    const n = (network || "").toLowerCase();
    if (n === "mtn") return 1;
    if (n === "mtn-express") return 1.5;
    if (n === "telecel") return 2;
    if (n === "at-ishare") return 3;
    if (n === "at-bigtime") return 4;
    return 99;
  };

  const groupedPackages = useMemo(() => {
    const sorted = [...filteredPackages].sort((a, b) => {
      const na = networkOrder(a.network);
      const nb = networkOrder(b.network);
      if (na !== nb) return na - nb;

      const sa = sizeToMb(a.size);
      const sb = sizeToMb(b.size);
      if (sa !== sb) return sa - sb;

      return (a.name || "").localeCompare(b.name || "");
    });

    const groups = new Map<string, PackageData[]>();
    for (const pkg of sorted) {
      const key = pkg.network || "other";
      const existing = groups.get(key) || [];
      existing.push(pkg);
      groups.set(key, existing);
    }
    return Array.from(groups.entries()).map(([network, items]) => ({
      network,
      label: getNetworkLabel(network),
      items,
    }));
  }, [filteredPackages]);

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString("en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  // Calculate revenue from actual order data instead of package revenue field
  const [dashboardStats, setDashboardStats] = useState<any>({
    totalRevenue: 0,
  });

  useEffect(() => {
    const fetchDashboardStats = async () => {
      try {
        // Calculate revenue the same way as Orders page - sum of completed orders
        const response = await fetch(getApiUrl("/data-orders/admin/all"), {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        });
        if (response.ok) {
          const data = await response.json();
          if (data.success && Array.isArray(data.data)) {
            const actualRevenue = data.data
              .filter((order: any) => order.status === "completed")
              .reduce(
                (sum: number, order: any) => sum + Number(order.amount || 0),
                0,
              );
            setDashboardStats({
              totalRevenue: actualRevenue,
            });
          }
        }
      } catch (error) {
        console.error("Failed to fetch dashboard stats:", error);
      }
    };
    fetchDashboardStats();
  }, []);

  const stats = {
    totalPackages: databaseCount > 0 ? databaseCount : packages.length, // Use database count if available
    activePackages: packages.filter((p) => p.isActive).length,
    totalRevenue: dashboardStats.totalRevenue, // Use dashboard revenue instead
    totalOrders: packages.reduce(
      (sum, p) => sum + (Number(p.totalOrders) || 0),
      0,
    ),
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Hero Header */}
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-3 sm:px-4">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
               <div className="space-y-2 min-w-0">
                 <div className="inline-block rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-600">
                   Package management
                 </div>
                 <h1 className="text-xl font-bold text-neutral-900">
                   Packages
                 </h1>
                 <p className="text-sm text-neutral-500 mt-1 max-w-xl">
                   Manage standard data packages and special MTN offers
                 </p>
                 <div className="inline-flex items-center gap-3 mt-1">
                   <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2">
                     <p className="text-[10px] sm:text-xs text-neutral-500">Database</p>
                     <p className="text-lg font-bold leading-tight text-neutral-900">
                       {databaseCount !== null ? databaseCount : "⏳"}
                     </p>
                   </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 w-full sm:flex sm:flex-wrap md:w-auto md:justify-end">
                <Button
                  variant="outline"
                  onClick={loadPackages}
                  disabled={isLoading}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 w-full min-h-[44px] touch-manipulation justify-center col-span-2 sm:col-span-1 sm:w-auto"
                >
                  <RefreshCw className={`w-4 h-4 mr-2 shrink-0 ${isLoading ? "animate-spin" : ""}`} />
                  {isLoading ? "Loading..." : "Refresh"}
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleDeleteAllPackages}
                  disabled={isLoading}
                  className="bg-red-600 hover:bg-red-700 w-full min-h-[44px] touch-manipulation justify-center sm:w-auto"
                >
                  <Trash2 className="w-4 h-4 mr-2 shrink-0" />
                  <span className="truncate">Delete all</span>
                </Button>
                <Button
                  onClick={toggleAllPromotions}
                  variant={globalPromotionsEnabled ? "default" : "outline"}
                  className={`w-full min-h-[44px] touch-manipulation justify-center sm:w-auto ${
                    globalPromotionsEnabled
                      ? "bg-amber-500 hover:bg-amber-600 text-white col-span-2 sm:col-span-1"
                      : "inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 col-span-2 sm:col-span-1"
                  }`}
                >
                  <span className="truncate text-sm">
                    {globalPromotionsEnabled ? "Disable Promotions" : "Enable Promotions"}
                  </span>
                </Button>
                <Dialog open={showCreateModal} onOpenChange={setShowCreateModal}>
                  <DialogTrigger asChild>
                    <Button className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white w-full min-h-[44px] touch-manipulation justify-center col-span-2 sm:col-span-1 sm:w-auto">
                      <Plus className="w-4 h-4 mr-2 shrink-0" />
                      Add package
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="w-[calc(100vw-1.25rem)] max-w-2xl max-h-[90dvh] overflow-y-auto rounded-xl border border-neutral-200 p-4 sm:p-6">
                    <DialogHeader>
                      <DialogTitle className="text-xl font-bold">Create new package</DialogTitle>
                    </DialogHeader>
                    <div className="flex-1 overflow-y-auto">
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <Label htmlFor="packageName" className="text-sm font-semibold">Package Name *</Label>
                          <Input
                            id="packageName"
                            value={formData.name}
                            onChange={(e) =>
                              setFormData({ ...formData, name: e.target.value })
                            }
                            placeholder="MTN 10GB"
                            className="border-neutral-300"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="network" className="text-sm font-semibold">Network *</Label>
                            <Select
                              value={formData.network}
                              onValueChange={(value) =>
                                setFormData({
                                  ...formData,
                                  network: value,
                                  atSubtype: "",
                                })
                              }
                            >
                              <SelectTrigger className="border-neutral-300">
                                <SelectValue placeholder="Select network" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="mtn">MTN</SelectItem>
                                <SelectItem value="mtn-express">MTN Express</SelectItem>
                                <SelectItem value="telecel">Telecel</SelectItem>
                                <SelectItem value="at">AirtelTigo</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="packageSize" className="text-sm font-semibold">Package Size *</Label>
                            <Input
                              id="packageSize"
                              value={formData.size}
                              onChange={(e) =>
                                setFormData({ ...formData, size: e.target.value })
                              }
                              placeholder="10GB"
                              className="border-neutral-300"
                            />
                          </div>
                        </div>

                        {formData.network === "at" && (
                          <div className="space-y-2">
                            <Label htmlFor="atSubtype" className="text-sm font-semibold">AT Package Type *</Label>
                            <Select
                              value={formData.atSubtype}
                              onValueChange={(value) =>
                                setFormData({ ...formData, atSubtype: value })
                              }
                            >
                              <SelectTrigger className="border-neutral-300">
                                <SelectValue placeholder="Select AT type" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="ishare">Ishare</SelectItem>
                                <SelectItem value="bigtime">BigTime</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="basePrice" className="text-sm font-semibold">Base Price (GHS) *</Label>
                            <p className="text-xs text-neutral-500">Price for agents</p>
                            <Input
                              id="basePrice"
                              type="number"
                              step="0.01"
                              value={formData.basePrice}
                              onChange={(e) =>
                                setFormData({
                                  ...formData,
                                  basePrice: e.target.value,
                                  // Auto-calculate guest_price if not set
                                  guestPrice: formData.guestPrice || (e.target.value ? (parseFloat(e.target.value) * 1.15).toFixed(2) : ""),
                                })
                              }
                              placeholder="25.00"
                              className="border-neutral-300"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="guestPrice" className="text-sm font-semibold">Guest Price (GHS) *</Label>
                            <p className="text-xs text-neutral-500">Price for regular customers</p>
                            <Input
                              id="guestPrice"
                              type="number"
                              step="0.01"
                              value={formData.guestPrice}
                              onChange={(e) =>
                                setFormData({
                                  ...formData,
                                  guestPrice: e.target.value,
                                })
                              }
                              placeholder={formData.basePrice ? (parseFloat(formData.basePrice) * 1.15).toFixed(2) : "28.75"}
                              className="border-neutral-300"
                            />
                            <p className="text-xs text-amber-600">
                              Must be higher than base price. Regular customers see this price, not base price.
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="sundayPrice" className="text-sm font-semibold">
                            Sunday Special Price (GHS)
                          </Label>
                          <Input
                            id="sundayPrice"
                            type="number"
                            step="0.01"
                            value={formData.sundayPrice}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                sundayPrice: e.target.value,
                              })
                            }
                            placeholder={
                              formData.basePrice
                                ? (parseFloat(formData.basePrice) * 0.85).toFixed(2)
                                : "21.25"
                            }
                            className="border-neutral-300"
                          />
                          <p className="text-xs text-neutral-500 mt-1">
                            Optional: Special pricing for Sundays (leave empty for regular price)
                          </p>
                        </div>

                        {/* Promotion Section */}
                        <div className="border-t border-neutral-200 pt-4">
                          <div className="flex items-center justify-between mb-4">
                            <div className="flex-1">
                              <Label htmlFor="isPromotion" className="text-base font-semibold text-neutral-900">
                                Promotion
                              </Label>
                              <p className="text-sm text-neutral-500 mt-1">
                                Apply special promotional pricing
                              </p>
                            </div>
                            <Switch
                              id="isPromotion"
                              checked={formData.isPromotion}
                              onCheckedChange={(checked) =>
                                setFormData({ ...formData, isPromotion: checked })
                              }
                            />
                          </div>

                          {formData.isPromotion && (
                            <div className="space-y-4 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                  <Label htmlFor="promotionPrice" className="text-sm font-semibold">
                                    Promotion Price (GHS) *
                                  </Label>
                                  <Input
                                    id="promotionPrice"
                                    type="number"
                                    step="0.01"
                                    value={formData.promotionPrice}
                                    onChange={(e) =>
                                      setFormData({
                                        ...formData,
                                        promotionPrice: e.target.value,
                                      })
                                    }
                                    placeholder={
                                      formData.basePrice
                                        ? (
                                            parseFloat(formData.basePrice) * 0.8
                                          ).toFixed(2)
                                        : "20.00"
                                    }
                                    className="border-neutral-300"
                                  />
                                  <p className="text-xs text-neutral-500 mt-1">
                                    Special promotional price (affects all customer tiers equally)
                                  </p>
                                </div>

                                <div className="space-y-2">
                                  <Label htmlFor="promotionEndDate" className="text-sm font-semibold">
                                    Promotion End Date *
                                  </Label>
                                  <Input
                                    id="promotionEndDate"
                                    type="date"
                                    value={formData.promotionEndDate}
                                    onChange={(e) =>
                                      setFormData({
                                        ...formData,
                                        promotionEndDate: e.target.value,
                                      })
                                    }
                                    className="border-neutral-300"
                                  />
                                  <p className="text-xs text-neutral-500 mt-1">
                                    When the promotion expires
                                  </p>
                                </div>
                              </div>

                              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3">
                                <p className="text-sm text-blue-800">
                                  <strong>Promotion info:</strong> When enabled, this promotional price will be applied to all customer tiers (Regular, VIP, Premium, Diamond) equally. The promotion will automatically expire on the specified date.
                                </p>
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between py-4 border-t border-neutral-200">
                          <div className="flex-1">
                            <Label htmlFor="isActive" className="text-base font-semibold text-neutral-900">
                              Package is active
                            </Label>
                            <p className="text-sm text-neutral-500 mt-1">
                              Make this package available for purchase
                            </p>
                          </div>
                          <Switch
                            id="isActive"
                            checked={formData.isActive}
                            onCheckedChange={(checked) =>
                              setFormData({ ...formData, isActive: checked })
                            }
                          />
                        </div>
                      </div>
                    </div>
                    <DialogFooter className="sticky bottom-0 bg-white border-t border-neutral-200 pt-4 gap-2 flex-col-reverse sm:flex-row">
                      <Button
                        variant="outline"
                        onClick={() => {
                          setShowCreateModal(false);
                          resetForm();
                        }}
                        className="w-full sm:w-auto min-h-[44px] touch-manipulation border-neutral-300"
                      >
                        Cancel
                      </Button>
                      <Button 
                        onClick={handleCreatePackage} 
                        disabled={isLoading}
                        className="w-full sm:w-auto min-h-[44px] touch-manipulation bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                      >
                        <Save className="w-4 h-4 mr-2" />
                        Create package
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-3 sm:px-4 py-4 sm:py-8 pb-[max(1rem,env(safe-area-inset-bottom))]">

          {/* Stats Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 md:gap-6 mb-6 sm:mb-8">
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                    <Package className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total packages
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.totalPackages}
                  </p>
                  <p className="text-xs text-neutral-500 mt-1">
                    {stats.activePackages} active
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                    <Smartphone className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total orders
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {Number(stats.totalOrders) || 0}
                  </p>
                  <p className="text-xs text-neutral-500 mt-1">All time</p>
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
                    Total revenue
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-amber-600">
                    {formatMoney((Number(stats.totalRevenue) || 0))}
                  </p>
                  <p className="text-xs text-neutral-500 mt-1">All time</p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                    <Eye className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Active rate
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.totalPackages > 0
                      ? Math.round(
                          (stats.activePackages / stats.totalPackages) * 100,
                        )
                      : 0}
                    %
                  </p>
                  <p className="text-xs text-neutral-500 mt-1">Active packages</p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 sm:mt-6 space-y-4 sm:space-y-8">
          <div className="bg-white rounded-xl border border-neutral-200/60 p-4 sm:p-6 shadow-sm">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-neutral-400" />
              <Input
                placeholder="Search packages..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 border-neutral-300 min-h-[44px] text-base sm:text-sm"
              />
            </div>
          </div>

          {/* Packages List */}
          <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-neutral-200">
              <h2 className="text-lg sm:text-xl font-bold text-neutral-900">
                Data Packages ({filteredPackages.length})
              </h2>
            </div>
            
            <div className="p-3 sm:p-6">
              {filteredPackages.length === 0 ? (
                <div className="text-center py-12">
                  <Package className="w-12 h-12 text-neutral-400 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold text-neutral-900 mb-2">
                    No packages found
                  </h3>
                  <p className="text-sm text-neutral-500 mb-4">
                    {packages.length === 0
                      ? "Create your first data package to get started"
                      : "No packages match your search criteria"}
                  </p>
                  {packages.length === 0 && (
                    <Button 
                      onClick={() => setShowCreateModal(true)}
                      className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                    >
                      <Plus className="w-4 h-4 mr-2" />
                      Create package
                    </Button>
                  )}
                </div>
              ) : (
                <div className="space-y-6">
                  {groupedPackages.map((group) => (
                    <div key={group.network} className="space-y-3">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-neutral-900">
                            {group.label}
                          </span>
                          <Badge className="bg-neutral-100 text-neutral-700 text-xs border-0">
                            {group.items.length}
                          </Badge>
                        </div>
                        <span className="text-[11px] text-neutral-500 hidden sm:inline">
                          Sorted by size (small → big)
                        </span>
                      </div>

                      <div className="space-y-3">
                        {group.items.map((pkg) => (
                          <div
                            key={pkg.id}
                            className="border border-neutral-200 rounded-xl p-3 sm:p-4 hover:bg-neutral-50 transition-colors"
                          >
                            <div className="flex flex-col gap-4">
                              <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                                <NetworkLogo network={pkg.network} className="w-9 h-9 sm:w-10 sm:h-10 flex-shrink-0" />
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                                    <h3 className="text-sm sm:text-base font-bold text-neutral-900 break-words">{pkg.name}</h3>
                                    <Badge
                                      className={pkg.isActive 
                                        ? "bg-emerald-100 text-emerald-700 text-[10px] sm:text-xs border-0" 
                                        : "bg-neutral-100 text-neutral-600 text-[10px] sm:text-xs border-0"
                                      }
                                    >
                                      {pkg.isActive ? "Active" : "Inactive"}
                                    </Badge>
                                    <Badge className="bg-neutral-100 text-neutral-700 text-[10px] sm:text-xs border-0">
                                      {pkg.size}
                                    </Badge>
                                  </div>
                                  {!pkg.isActive && (
                                    <p className="text-xs text-neutral-500 mb-2">
                                      Hidden from customers. Not shown in app or buy links.
                                    </p>
                                  )}
                                  <p className="text-[11px] sm:text-xs text-neutral-500">
                                    <span className="font-medium text-neutral-700">Created:</span> {formatDate(pkg.createdAt)}
                                  </p>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-3 sm:gap-4 border-t border-neutral-100 pt-3">
                                <div>
                                  <p className="text-[10px] sm:text-xs text-neutral-500 mb-0.5">Agent price</p>
                                  <p className="font-extrabold text-base sm:text-lg text-neutral-900">
                                    {formatMoney((Number(pkg.basePrice) || 0))}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] sm:text-xs text-neutral-500 mb-0.5">Customer price</p>
                                  <p className="font-bold text-base text-amber-600">
                                    {formatMoney((Number(pkg.guestPrice) || Number(pkg.basePrice) * 1.15))}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] sm:text-xs text-neutral-500 mb-0.5">Orders</p>
                                  <p className="font-semibold text-sm text-neutral-900">
                                    {Number(pkg.totalOrders) || 0}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] sm:text-xs text-neutral-500 mb-0.5">Revenue</p>
                                  <p className="font-semibold text-sm text-neutral-900">
                                    {formatMoney((Number(pkg.revenue) || 0))}
                                  </p>
                                </div>
                              </div>

                              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-neutral-100 pt-3">
                                <div className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-3 py-2.5 min-h-[44px]">
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-neutral-900 leading-tight">
                                      Visible to customers
                                    </p>
                                    <p className="text-[11px] text-neutral-500 leading-tight">
                                      {pkg.isActive ? "Live in store" : "Hidden"}
                                    </p>
                                  </div>
                                  <Switch
                                    checked={!!pkg.isActive}
                                    disabled={togglingPackageId === pkg.id || isLoading}
                                    onCheckedChange={() => handleTogglePackageActive(pkg)}
                                  />
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleEditPackage(pkg)}
                                    className="border-neutral-300 hover:bg-neutral-50 min-h-[44px] touch-manipulation w-full"
                                  >
                                    <Edit className="w-4 h-4 mr-1.5 shrink-0" />
                                    Edit
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    onClick={() => handleDeletePackageClick(pkg)}
                                    className="bg-red-600 hover:bg-red-700 min-h-[44px] touch-manipulation w-full"
                                  >
                                    <Trash2 className="w-4 h-4 mr-1.5 shrink-0" />
                                    Delete
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          </div>

          {/* Edit Package Modal */}
          <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
            <DialogContent className="w-[calc(100vw-1.25rem)] max-w-2xl max-h-[90dvh] overflow-y-auto rounded-xl border border-neutral-200 p-4 sm:p-6">
              <DialogHeader>
                <DialogTitle className="text-lg sm:text-xl font-bold">Edit package</DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-name" className="text-sm font-semibold">Package name</Label>
                    <Input
                      id="edit-name"
                      value={formData.name}
                      onChange={(e) =>
                        setFormData({ ...formData, name: e.target.value })
                      }
                      placeholder="e.g., MTN 5GB"
                      className="border-neutral-300"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-size" className="text-sm font-semibold">Size</Label>
                    <Input
                      id="edit-size"
                      value={formData.size}
                      onChange={(e) =>
                        setFormData({ ...formData, size: e.target.value })
                      }
                      placeholder="e.g., 5GB"
                      className="border-neutral-300"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-network" className="text-sm font-semibold">Network</Label>
                    <Select
                      value={formData.network}
                      onValueChange={(value) =>
                        setFormData({ ...formData, network: value })
                      }
                    >
                      <SelectTrigger className="border-neutral-300">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mtn">MTN</SelectItem>
                        <SelectItem value="mtn-express">MTN Express</SelectItem>
                        <SelectItem value="telecel">Telecel</SelectItem>
                        <SelectItem value="at">AT</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-base-price" className="text-sm font-semibold">Base Price (GHS)</Label>
                    <p className="text-xs text-neutral-500">Price for agents</p>
                    <Input
                      id="edit-base-price"
                      type="number"
                      step="0.01"
                      value={formData.basePrice}
                      onChange={(e) =>
                        setFormData({ 
                          ...formData, 
                          basePrice: e.target.value,
                          // Auto-calculate guest_price if not set
                          guestPrice: formData.guestPrice || (e.target.value ? (parseFloat(e.target.value) * 1.15).toFixed(2) : ""),
                        })
                      }
                      className="border-neutral-300"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-guest-price" className="text-sm font-semibold">Guest Price (GHS)</Label>
                    <p className="text-xs text-neutral-500">Price for regular customers</p>
                    <Input
                      id="edit-guest-price"
                      type="number"
                      step="0.01"
                      value={formData.guestPrice}
                      onChange={(e) =>
                        setFormData({ ...formData, guestPrice: e.target.value })
                      }
                      className="border-neutral-300"
                    />
                    <p className="text-xs text-amber-600">
                      Must be higher than base price. Regular customers see this price.
                    </p>
                  </div>
                </div>

                {/* Promotion Section for Edit */}
                <div className="border-t border-neutral-200 pt-4">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex-1">
                      <Label htmlFor="edit-isPromotion" className="text-base font-semibold text-neutral-900">
                        Promotion
                      </Label>
                      <p className="text-sm text-neutral-500 mt-1">
                        Apply special promotional pricing
                      </p>
                    </div>
                    <Switch
                      id="edit-isPromotion"
                      checked={formData.isPromotion}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, isPromotion: checked })
                      }
                    />
                  </div>

                  {formData.isPromotion && (
                    <div className="space-y-4 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="edit-promotionPrice" className="text-sm font-semibold">
                            Promotion Price (GHS) *
                          </Label>
                          <Input
                            id="edit-promotionPrice"
                            type="number"
                            step="0.01"
                            value={formData.promotionPrice}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                promotionPrice: e.target.value,
                              })
                            }
                            className="border-neutral-300"
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="edit-promotionEndDate" className="text-sm font-semibold">
                            Promotion End Date *
                          </Label>
                          <Input
                            id="edit-promotionEndDate"
                            type="date"
                            value={formData.promotionEndDate}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                promotionEndDate: e.target.value,
                              })
                            }
                            className="border-neutral-300"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between py-4 border-t border-neutral-200">
                  <div className="flex-1">
                    <Label htmlFor="edit-active" className="text-base font-semibold text-neutral-900">
                      Package is active
                    </Label>
                    <p className="text-sm text-neutral-500 mt-1">
                      Make this package available for purchase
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

              <DialogFooter className="sticky bottom-0 bg-white border-t border-neutral-200 pt-4 gap-2 flex-col-reverse sm:flex-row">
                <Button 
                  variant="outline" 
                  onClick={() => setShowEditModal(false)}
                  className="w-full sm:w-auto min-h-[44px] touch-manipulation border-neutral-300"
                >
                  Cancel
                </Button>
                <Button 
                  onClick={handleUpdatePackage} 
                  disabled={isLoading}
                  className="w-full sm:w-auto min-h-[44px] touch-manipulation bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                >
                  {isLoading ? "Updating..." : "Update Package"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Password Confirmation Dialog for Delete */}
      <PasswordConfirmDialog
        open={showPasswordDialog}
        onOpenChange={setShowPasswordDialog}
        onConfirm={handleDeletePackage}
        title="Delete Package"
        description="This action cannot be undone. Please enter your password to confirm deletion."
        actionName="Delete Package"
        itemName={packageToDelete?.name}
        destructive={true}
      />
    </AdminLayout>
  );
}
