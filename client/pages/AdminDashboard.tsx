import { useState, useEffect } from "react";
import { formatMoney } from "@/lib/format";
import { getApiUrl } from "@/utils/api-config";
import { useNavigate } from "react-router-dom";
import AdminLayout from "@/components/AdminLayout";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { safeFetch, NetworkError } from "@/utils/safeFetch";
import { toast } from "react-toastify";
import {
  DollarSign,
  Landmark,
  TrendingUp,
  Smartphone,
  Wifi,
  AlertTriangle,
  RefreshCw,
  Trash2,
  Settings,
  Copy,
  Clock,
  CheckCircle,
  XCircle,
  ChevronRight,
} from "lucide-react";

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [showResetDialog, setShowResetDialog] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [dashboardStats, setDashboardStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [apiCallInProgress, setApiCallInProgress] = useState(false);
  const [refreshing, setRefreshing] = useState(false);


  useEffect(() => {
    // Get admin user from localStorage
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    } else {
      // Default admin user
      const adminUser = {
        id: "admin1",
        firstName: "JOSHUA",
        lastName: "ADMIN",
        phone: "0200000000",
        role: "admin",
        walletBalance: 0,
      };
      setUser(adminUser);
    }

    // Initialize dashboard with error boundary
    const initializeWithErrorBoundary = async () => {
      try {
        await initializeDashboard();
      } catch (error) {
        console.error("Dashboard initialization failed:", error);
        setConnectionError(`Database connection failed: ${error.message}`);
        setLoading(false);
        setApiCallInProgress(false);
      }
    };

    // Initialize dashboard with timeout for better user experience
    const initializeWithDelay = setTimeout(() => {
      initializeWithErrorBoundary();
    }, 100);

    // Cleanup function
    return () => clearTimeout(initializeWithDelay);
  }, []);

  const initializeDashboard = async () => {
    try {
      // Always connect to database - no localStorage checks

      // Direct database connection only
      try {
        await fetchDashboardStats();
      } catch (fetchError: any) {
        console.error("fetchDashboardStats failed:", fetchError);
        setConnectionError(`Database connection failed: ${fetchError.message}`);
        setLoading(false);
        setApiCallInProgress(false);
      }
    } catch (error: any) {
      console.error("Critical error in initializeDashboard:", error);
      setConnectionError(`Dashboard initialization failed: ${error.message}`);
      setLoading(false);
      setApiCallInProgress(false);
    }
  };

  const fetchDashboardStats = async (fresh = false): Promise<boolean> => {
    console.log("🔄 Starting dashboard stats fetch...");

    try {
      // Connect directly to database
      setLoading(false); // Show UI immediately
      setApiCallInProgress(true);

      console.log("🔍 Starting API calls for dashboard data...");

      // Basic connectivity check
      if (!navigator.onLine) {
        console.warn("🔍 Browser is offline");
        setConnectionError("No internet connection detected");
        setApiCallInProgress(false);
        return;
      }

      // Check if we have a valid token
      const token = localStorage.getItem("token");
      if (!token) {
        console.warn("No authentication token found");
        setConnectionError("Authentication required - please log in again");
        setApiCallInProgress(false);
        return;
      }

      // Reset connection error at start
      setConnectionError(null);

      // Fast path: server-side aggregates over the FULL tables. The per-row
      // feeds below are capped (newest 100), so they must never drive money
      // totals — they remain only as a fallback for older backends.
      try {
        const summaryResponse = await fetch(getApiUrl(`/admin/dashboard-summary${fresh ? "?fresh=1" : ""}`), {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (summaryResponse.ok) {
          const summaryJson = await summaryResponse.json().catch(() => ({}));
          if (summaryJson?.success && summaryJson.data) {
            const d = summaryJson.data;
            setDashboardStats({
              totalSales: Number(d.totalSales) || 0,
              todayRevenue: Number(d.todayRevenue) || 0,
              totalCommissions: Number(d.totalCommissions) || 0,
              todayCommissions: Number(d.todayCommissions) || 0,
              todayCommissionCount: Number(d.todayCommissionCount) || 0,
              totalDeposited: Number(d.totalDeposited) || 0,
              todayDeposited: Number(d.todayDeposited) || 0,
              failedOrders: d.failedOrders || { mtn: 0, telecel: 0, at: 0, afa: 0 },
              autoSend: d.autoSend !== false,
            });
            console.log("✅ Dashboard stats loaded from summary endpoint");
            setConnectionError(null);
            setLoading(false);
            setApiCallInProgress(false);
            return true;
          }
        }
        console.warn("Summary endpoint unavailable, falling back to per-row feeds");
      } catch (summaryError) {
        console.warn("Summary endpoint failed, falling back to per-row feeds:", summaryError);
      }

      // Bulletproof database connection that handles "Failed to fetch" gracefully
      console.log(
        "🔄 Attempting database connection with bulletproof error handling...",
      );

      let ordersData: any[] = [];
      let hasAnyConnection = false;

      // Ultra-safe fetch wrapper that never throws
      const ultraSafeFetch = async (
        url: string,
        options: any,
      ): Promise<{ success: boolean; data?: any; error?: string }> => {
        // Promise that absolutely cannot reject
        return new Promise((resolve) => {
          let hasResolved = false;

          const safeResolve = (result: {
            success: boolean;
            data?: any;
            error?: string;
          }) => {
            if (!hasResolved) {
              hasResolved = true;
              resolve(result);
            }
          };

          // Immediate fallback timeout
          const fallbackTimeout = setTimeout(() => {
            safeResolve({ success: false, error: "Network request timeout" });
          }, 6000);

          try {
            console.log(`🌐 Safe fetch attempt: ${url}`);

            // Check fetch availability
            if (typeof fetch === "undefined" || typeof window === "undefined") {
              clearTimeout(fallbackTimeout);
              safeResolve({ success: false, error: "Fetch not available" });
              return;
            }

            // Execute fetch in isolated context
            const executeFetch = async () => {
              try {
                const controller = new AbortController();
                const abortTimeout = setTimeout(() => {
                  try {
                    controller.abort();
                  } catch (abortError) {
                    // Ignore abort errors
                  }
                }, 5000);

                const response = await fetch(url, {
                  ...options,
                  signal: controller.signal,
                });

                clearTimeout(abortTimeout);
                clearTimeout(fallbackTimeout);

                if (!hasResolved) {
                  console.log(`📡 Response: ${response.status}`);

                  if (response.ok) {
                    try {
                      const contentType = response.headers.get("content-type");
                      if (
                        contentType &&
                        contentType.includes("application/json")
                      ) {
                        const data = await response.json();
                        safeResolve({ success: true, data });
                      } else {
                        safeResolve({
                          success: false,
                          error: "Non-JSON response",
                        });
                      }
                    } catch (jsonError) {
                      safeResolve({
                        success: false,
                        error: "JSON parse failed",
                      });
                    }
                  } else {
                    safeResolve({
                      success: false,
                      error: `HTTP ${response.status}`,
                    });
                  }
                }
              } catch (fetchError: any) {
                clearTimeout(fallbackTimeout);

                if (!hasResolved) {
                  console.warn(
                    `🚫 Network error for ${url}:`,
                    fetchError?.message || "Unknown",
                  );

                  let errorMsg = "Network error";
                  try {
                    if (fetchError?.message?.includes("Failed to fetch")) {
                      errorMsg = "Connection failed - server unreachable";
                    } else if (fetchError?.name === "AbortError") {
                      errorMsg = "Request timeout";
                    } else if (fetchError?.message) {
                      errorMsg = fetchError.message;
                    }
                  } catch (errorProcessingError) {
                    errorMsg = "Unknown network error";
                  }

                  safeResolve({ success: false, error: errorMsg });
                }
              }
            };

            // Execute with final safety net
            executeFetch().catch((finalError) => {
              clearTimeout(fallbackTimeout);
              if (!hasResolved) {
                console.warn(
                  `🚫 Final error for ${url}:`,
                  finalError?.message || "Unknown",
                );
                safeResolve({
                  success: false,
                  error: "Request failed completely",
                });
              }
            });
          } catch (setupError: any) {
            clearTimeout(fallbackTimeout);
            console.warn(
              `🚫 Setup error for ${url}:`,
              setupError?.message || "Unknown",
            );
            safeResolve({ success: false, error: "Request setup failed" });
          }
        });
      };

      // Try orders API with bulletproof handling
      console.log("📊 Attempting orders API call...");
      const ordersResult = await ultraSafeFetch(getApiUrl("/data-orders/admin/all"), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      if (
        ordersResult.success &&
        ordersResult.data?.success &&
        Array.isArray(ordersResult.data.data)
      ) {
        ordersData = ordersResult.data.data;
        console.log(
          `✅ Orders API success: ${ordersData.length} orders loaded`,
        );
        hasAnyConnection = true;
      } else {
        console.warn(`❌ Orders API failed:`, ordersResult.error);
      }


      // Get all wallet transactions to calculate total deposited amount
      console.log(
        "💳 Attempting to fetch all wallet transactions for total deposited calculation...",
      );
      let allWalletTransactions: any[] = [];
      const allWalletResult = await ultraSafeFetch(getApiUrl("/wallet/admin/all"), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      if (
        allWalletResult.success &&
        allWalletResult.data?.success &&
        Array.isArray(allWalletResult.data.data)
      ) {
        allWalletTransactions = allWalletResult.data.data;
        console.log(
          `✅ All wallet transactions API success: ${allWalletTransactions.length} transactions loaded`,
        );
        hasAnyConnection = true;
      } else {
        console.warn(
          `❌ All wallet transactions API failed:`,
          allWalletResult.error,
        );
        console.info(
          "Will calculate total deposited from completed orders as fallback",
        );
      }

      console.log(
        "👥 Attempting to fetch all users for commission calculation...",
      );
      let allUsers: any[] = [];
      const usersResult = await ultraSafeFetch(getApiUrl("/users?limit=500"), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      if (
        usersResult.success &&
        usersResult.data?.success &&
        Array.isArray(usersResult.data.data)
      ) {
        allUsers = usersResult.data.data;
        console.log(
          `✅ All users API success: ${allUsers.length} users loaded`,
        );
        hasAnyConnection = true;
      } else {
        console.warn(`❌ All users API failed:`, usersResult.error);
      }

      // Get AFA registration transactions for revenue calculation
      console.log(
        "🔰 Attempting to fetch AFA registrations for revenue calculation...",
      );
      let afaRegistrations: any[] = [];
      const afaResult = await ultraSafeFetch(getApiUrl("/afa/admin/registrations"), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      if (
        afaResult.success &&
        afaResult.data?.success &&
        Array.isArray(afaResult.data.data)
      ) {
        afaRegistrations = afaResult.data.data;
        console.log(
          `✅ AFA registrations API success: ${afaRegistrations.length} registrations loaded`,
        );
        console.log("🔍 AFA registrations data:", afaRegistrations);
        hasAnyConnection = true;
      } else {
        console.warn(`❌ AFA registrations API failed:`, afaResult.error);
        console.log(
          "📊 No AFA registration data available from database - using empty dataset",
        );
        afaRegistrations = [];
      }

      // Get AFA minutes transactions for revenue calculation
      console.log(
        "⏱️ Attempting to fetch AFA minutes transactions for revenue calculation...",
      );
      let afaMinutesTransactions: any[] = [];
      const afaMinutesResult = await ultraSafeFetch(
        getApiUrl("/afa/admin/minutes-transactions"),
        {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (
        afaMinutesResult.success &&
        afaMinutesResult.data?.success &&
        Array.isArray(afaMinutesResult.data.data)
      ) {
        afaMinutesTransactions = afaMinutesResult.data.data;
        console.log(
          `✅ AFA minutes transactions API success: ${afaMinutesTransactions.length} transactions loaded`,
        );
        hasAnyConnection = true;
      } else {
        console.warn(
          `❌ AFA minutes transactions API failed:`,
          afaMinutesResult.error,
        );
      }

      // Get AT Fuse minutes transactions for revenue calculation
      console.log(
        "🔥 Attempting to fetch AT Fuse minutes transactions for revenue calculation...",
      );
      let atFuseTransactions: any[] = [];
      const atFuseResult = await ultraSafeFetch(
        getApiUrl("/at-fuse/admin/transactions"),
        {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (
        atFuseResult.success &&
        atFuseResult.data?.success &&
        Array.isArray(atFuseResult.data.data)
      ) {
        atFuseTransactions = atFuseResult.data.data;
        console.log(
          `✅ AT Fuse transactions API success: ${atFuseTransactions.length} transactions loaded`,
        );
        hasAnyConnection = true;
      } else {
        console.warn(`❌ AT Fuse transactions API failed:`, atFuseResult.error);
      }

      // Handle complete connection failure
      if (!hasAnyConnection) {
        console.error("🚨 All API connections failed - network issue detected");
        setConnectionError(
          "Cannot reach database APIs - check network connection or try refreshing",
        );

        // Show empty dashboard state
        setDashboardStats({
          totalSales: 0,
          totalCommissions: 0,
          totalDeposited: 0,
          failedOrders: { mtn: 0, telecel: 0, at: 0, afa: 0 },
        });
        return;
      } else {
        // At least one API worked
        setConnectionError(null);
      }

      // Process real database data

      // Count failed orders by network from real database data
      const failedOrders = ordersData.filter(
        (order: any) => order.status === "failed",
      );

      console.log(
        "🔍 All failed orders from database:",
        failedOrders.map((order) => ({
          id: order.id,
          network: order.network,
          status: order.status,
        })),
      );

      const uniqueNetworks = [
        ...new Set(failedOrders.map((order) => order.network)),
      ];
      console.log("🔍 Unique network values from database:", uniqueNetworks);

      const failedOrdersByNetwork = {
        mtn: failedOrders.filter((order: any) => {
          const network = order.network?.toLowerCase();
          return network === "mtn";
        }).length,
        telecel: failedOrders.filter((order: any) => {
          const network = order.network?.toLowerCase();
          return network === "telecel";
        }).length,
        at: failedOrders.filter((order: any) => {
          const network = order.network?.toLowerCase();
          return (
            network === "at" ||
            network === "airteltigo" ||
            network === "airtel-tigo" ||
            network === "airtel_tigo" ||
            network === "at-ishare" ||
            network.includes("airtel")
          );
        }).length,
        afa: failedOrders.filter((order: any) => {
          const network = order.network?.toLowerCase();
          return network === "afa";
        }).length,
      };

      console.log(
        "🔍 Database failed orders by network:",
        failedOrdersByNetwork,
      );

      // Calculate comprehensive financial stats from real database data

      // Calculate Total Commissions - sum of current commission balances

      let totalCommissions = 0;
      if (Array.isArray(allUsers) && allUsers.length > 0) {
        totalCommissions = allUsers.reduce((sum: number, currentUser: any) => {
          const commission =
            Number(
              currentUser.commission_balance ??
                currentUser.commissionBalance ??
                0,
            ) || 0;
          return sum + commission;
        }, 0);
        console.log(
          `💸 Total commissions calculated from ${allUsers.length} users: ₵${Number(totalCommissions).toFixed(2)}`,
        );
      }

      // 2. Calculate Total Sales - sum of all revenue sources

      // 2a. Order Revenue (data packages) - ensure safe calculation
      const completedOrders = Array.isArray(ordersData)
        ? ordersData.filter((order: any) => order.status === "completed")
        : [];
      const orderRevenue =
        completedOrders.length > 0
          ? completedOrders.reduce((sum: number, order: any) => {
              const amount = Number(order.amount) || 0;
              return sum + amount;
            }, 0)
          : 0;
      console.log(
        `📱 Order revenue: ₵${Number(orderRevenue).toFixed(2)} from ${completedOrders.length} completed orders`,
      );

      // 2b. AFA Registration Revenue - ensure safe calculation
      console.log("🔍 Raw AFA registrations data:", afaRegistrations);
      const completedAFARegistrations = Array.isArray(afaRegistrations)
        ? afaRegistrations.filter((reg: any) => {
            console.log(
              `🔍 Checking AFA registration:`,
              reg,
              `Status: ${reg.status}, isCompleted: ${reg.isCompleted}`,
            );
            return (
              reg.status === "completed" ||
              reg.status === "approved" ||
              reg.isCompleted === true
            );
          })
        : [];

      console.log("🔍 Completed AFA registrations:", completedAFARegistrations);

      const afaRegistrationRevenue =
        completedAFARegistrations.length > 0
          ? completedAFARegistrations.reduce((sum: number, reg: any) => {
              const amount =
                Number(reg.amount || reg.price || reg.registrationFee) || 0;
              console.log(
                `🔍 Adding AFA registration revenue: ₵${amount} from registration:`,
                reg,
              );
              return sum + amount;
            }, 0)
          : 0;
      console.log(
        `🔰 AFA registration revenue: ₵${Number(afaRegistrationRevenue).toFixed(2)} from ${completedAFARegistrations.length} registrations`,
      );

      // 2c. AFA Minutes Revenue - ensure safe calculation
      const completedAFAMinutes = Array.isArray(afaMinutesTransactions)
        ? afaMinutesTransactions.filter(
            (transaction: any) =>
              transaction.status === "completed" ||
              transaction.status === "approved",
          )
        : [];
      const afaMinutesRevenue =
        completedAFAMinutes.length > 0
          ? completedAFAMinutes.reduce((sum: number, transaction: any) => {
              const amount = Number(transaction.amount) || 0;
              return sum + amount;
            }, 0)
          : 0;
      console.log(
        `⏱️ AFA minutes revenue: ₵${Number(afaMinutesRevenue).toFixed(2)} from ${completedAFAMinutes.length} transactions`,
      );

      // 2d. AT Fuse Minutes Revenue - ensure safe calculation
      const completedATFuse = Array.isArray(atFuseTransactions)
        ? atFuseTransactions.filter(
            (transaction: any) =>
              transaction.status === "completed" ||
              transaction.status === "approved",
          )
        : [];
      const atFuseRevenue =
        completedATFuse.length > 0
          ? completedATFuse.reduce((sum: number, transaction: any) => {
              const amount = Number(transaction.amount) || 0;
              return sum + amount;
            }, 0)
          : 0;
      console.log(
        `🔥 AT Fuse revenue: ₵${Number(atFuseRevenue).toFixed(2)} from ${completedATFuse.length} transactions`,
      );

      // Total Sales = sum of all revenue sources - ensure all are numbers
      const totalSales =
        Number(orderRevenue) +
        Number(afaRegistrationRevenue) +
        Number(afaMinutesRevenue) +
        Number(atFuseRevenue);
      console.log(
        `💰 Total Sales calculated: ₵${Number(totalSales).toFixed(2)} (Orders: ₵${Number(orderRevenue).toFixed(2)} + AFA Reg: ₵${Number(afaRegistrationRevenue).toFixed(2)} + AFA Minutes: ₵${Number(afaMinutesRevenue).toFixed(2)} + AT Fuse: ₵${Number(atFuseRevenue).toFixed(2)})`,
      );

      // Calculate today's revenue - filter by today's date
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      const todayCompletedOrders = completedOrders.filter((order: any) => {
        if (!order.completed_at) return false;
        const orderDate = new Date(order.completed_at);
        return orderDate >= today && orderDate < tomorrow;
      });
      const todayOrderRevenue = todayCompletedOrders.reduce((sum: number, order: any) => {
        return sum + Number(order.amount || 0);
      }, 0);

      const todayAFARegistrations = completedAFARegistrations.filter((reg: any) => {
        if (!reg.created_at) return false;
        const regDate = new Date(reg.created_at);
        return regDate >= today && regDate < tomorrow;
      });
      const todayAFARegistrationRevenue = todayAFARegistrations.reduce((sum: number, reg: any) => {
        return sum + Number(reg.amount || reg.price || reg.registrationFee || 0);
      }, 0);

      const todayAFAMinutes = completedAFAMinutes.filter((trans: any) => {
        if (!trans.created_at) return false;
        const transDate = new Date(trans.created_at);
        return transDate >= today && transDate < tomorrow;
      });
      const todayAFAMinutesRevenue = todayAFAMinutes.reduce((sum: number, trans: any) => {
        return sum + Number(trans.amount || 0);
      }, 0);

      const todayATFuse = completedATFuse.filter((trans: any) => {
        if (!trans.created_at) return false;
        const transDate = new Date(trans.created_at);
        return transDate >= today && transDate < tomorrow;
      });
      const todayATFuseRevenue = todayATFuse.reduce((sum: number, trans: any) => {
        return sum + Number(trans.amount || 0);
      }, 0);

      const todayRevenue = todayOrderRevenue + todayAFARegistrationRevenue + todayAFAMinutesRevenue + todayATFuseRevenue;
      console.log(
        `📅 Today's revenue: ₵${Number(todayRevenue).toFixed(2)} (Orders: ₵${todayOrderRevenue.toFixed(2)} + AFA Reg: ₵${todayAFARegistrationRevenue.toFixed(2)} + AFA Minutes: ₵${todayAFAMinutesRevenue.toFixed(2)} + AT Fuse: ₵${todayATFuseRevenue.toFixed(2)})`,
      );

      // 3. Calculate total deposited from approved wallet top-ups - ensure safe calculation
      let totalDeposited = 0;
      let approvedCount = 0;

      if (
        Array.isArray(allWalletTransactions) &&
        allWalletTransactions.length > 0
      ) {
        // Filter for credit transactions (deposits) that are approved or completed
        // Also include transactions with descriptions indicating successful top-ups
        const approvedDeposits = allWalletTransactions.filter(
          (transaction: any) => {
            // Must be a credit transaction (deposit)
            if (transaction.type !== "credit") return false;
            
            // Check status if available
            if (transaction.status) {
              return (
                transaction.status === "approved" ||
                transaction.status === "completed"
              );
            }
            
            // If no status field, check description for successful top-ups
            const desc = (transaction.description || "").toLowerCase();
            return (
              desc.includes("top-up") ||
              desc.includes("paystack") ||
              desc.includes("manual top-up") ||
              desc.includes("approved")
            );
          }
        );
        totalDeposited =
          approvedDeposits.length > 0
            ? approvedDeposits.reduce((sum: number, transaction: any) => {
                const amount = Number(transaction.amount) || 0;
                return sum + amount;
              }, 0)
            : 0;
        approvedCount = approvedDeposits.length;
        console.log(
          `💳 Total deposited from API: ₵${Number(totalDeposited).toFixed(2)} from ${approvedCount} transactions`,
        );
        console.log(
          `💳 Sample deposit transactions:`,
          approvedDeposits.slice(0, 3).map((t: any) => ({
            amount: t.amount,
            status: t.status,
            description: t.description,
          })),
        );
      } else {
        console.log(
          "💳 No wallet transactions data available from database - total deposited will be ₵0.00",
        );
        totalDeposited = 0;
        approvedCount = 0;
      }

      const stats = {
        totalSales: Number(totalSales) || 0,
        todayRevenue: Number(todayRevenue) || 0,
        totalCommissions: Number(totalCommissions) || 0,
        totalDeposited: Number(totalDeposited) || 0,
        failedOrders: failedOrdersByNetwork,
      };

      setDashboardStats(stats);
      console.log("✅ Dashboard stats updated from database:", stats);

      // Clear connection errors if we got valid data
      if (
        hasAnyConnection &&
        ordersData.length > 0
      ) {
        setConnectionError(null);
      }
    } catch (error: any) {
      console.error("Critical error in fetchDashboardStats:", error);
      setConnectionError(
        `Database connection failed: ${error?.message || "Unknown error"}`,
      );
      // No fallback data - show error state only
    } finally {
      setLoading(false);
      setApiCallInProgress(false);
    }
  };

  const calculateDashboardStats = (orderStats: any) => {
    // Count failed orders by network from actual stats only
    const failedOrders = {
      mtn:
        orderStats?.failedOrdersByNetwork?.mtn ||
        orderStats?.failedOrders?.mtn ||
        0,
      telecel:
        orderStats?.failedOrdersByNetwork?.telecel ||
        orderStats?.failedOrders?.telecel ||
        0,
      at:
        orderStats?.failedOrdersByNetwork?.at ||
        orderStats?.failedOrders?.at ||
        0,
      afa:
        orderStats?.failedOrdersByNetwork?.afa ||
        orderStats?.failedOrders?.afa ||
        0,
    };

    // Calculate financial data from actual API data only
    const totalSales =
      orderStats?.overview?.total_revenue ||
      orderStats?.totalRevenue ||
      orderStats?.sales?.total ||
      0; // Use actual data only

    const totalDeposited =
      orderStats?.overview?.total_deposited ||
      orderStats?.totalDeposited ||
      orderStats?.deposits?.total ||
      0; // Use actual data only

    return {
      totalSales,
      totalCommissions: orderStats?.overview?.total_commissions || 0,
      totalDeposited,
      failedOrders,
    };
  };

  // Removed fallback data function - dashboard only shows real database data

  const handleResetSite = async () => {
    setIsResetting(true);
    try {
      // Clear all localStorage data except user session
      const keysToKeep = ["user", "token"];
      const allKeys = Object.keys(localStorage);

      allKeys.forEach((key) => {
        if (!keysToKeep.includes(key)) {
          localStorage.removeItem(key);
        }
      });

      toast.success("Site data has been reset successfully!");
      setShowResetDialog(false);

      // Refresh the page to reload with empty data
      window.location.reload();
    } catch (error) {
      console.error("Reset failed:", error);
      toast.error("Failed to reset site data. Please try again.");
    } finally {
      setIsResetting(false);
    }
  };

  // Financial stats calculated from dashboard data
  const financialStats = dashboardStats || {
    totalSales: 0,
    totalCommissions: 0,
    todayRevenue: 0,
    totalDeposited: 0,
  };

  // Pending orders by network
  const manualMode = dashboardStats?.autoSend === false;
  const failedOrdersByNetwork = dashboardStats?.failedOrders || {
    mtn: 0,
    telecel: 0,
    at: 0,
    afa: 0,
  };

  const getNetworkColor = (network: string) => {
    switch (network.toLowerCase()) {
      case "mtn":
        return "bg-yellow-600 hover:bg-yellow-700";
      case "telecel":
        return "bg-red-600 hover:bg-red-700";
      case "at":
        return "bg-purple-600 hover:bg-purple-700";
      case "afa":
        return "bg-blue-600 hover:bg-blue-700";
      default:
        return "bg-gray-600 hover:bg-gray-700";
    }
  };

  const getNetworkIcon = (network: string) => {
    const iconClass =
      "w-12 h-12 rounded-lg flex items-center justify-center text-white text-sm font-bold";
    switch (network.toLowerCase()) {
      case "mtn":
        return (
          <img
            src="https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F75208014356f467a819ee8988a47d231?format=webp&width=96"
            alt="MTN Logo"
            className="w-12 h-12 rounded-lg object-contain"
          />
        );
      case "telecel":
        return (
          <img
            src="https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F03655b60a0564bb789e0b4e18345a753?format=webp&width=96"
            alt="Telecel Logo"
            className="w-12 h-12 rounded-lg object-contain"
          />
        );
      case "at":
        return (
          <img
            src="https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F16e6aa76bee64a0fb0a76db2e39cd1dc?format=webp&width=96"
            alt="AirtelTigo Logo"
            className="w-12 h-12 rounded-lg object-contain"
          />
        );
      case "afa":
        return <div className={`${iconClass} bg-green-500`}>AFA</div>;
      default:
        return <div className={`${iconClass} bg-gray-500`}>?</div>;
    }
  };

  // Debug function for testing error handling (remove in production)
  if (typeof window !== "undefined") {
    (window as any).testDashboardError = () => {
      console.log("Testing dashboard error handling...");
      fetchDashboardStats().catch((err) => console.log("Error caught:", err));
    };
  }

  if (loading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center min-h-screen">
          <div className="text-center">
            <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-4" />
            <p>Loading dashboard...</p>
          </div>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Hero Header Section — same dark-band language as the store */}
        <div className="bg-gradient-to-br from-neutral-900 via-neutral-900 to-neutral-950 text-white">
          <div className="container mx-auto px-4 sm:px-6 py-6 sm:py-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 mb-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-xs font-medium text-white/80">Live dashboard</span>
                </div>
                <h1 className="text-xl font-bold text-white">
                  Command center
                </h1>
                <p className="text-sm text-white/70 mt-1 max-w-2xl">
                  Real-time insights and complete control over your business operations
                </p>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={async () => {
                    if (refreshing) return;
                    setRefreshing(true);
                    try {
                      if (await fetchDashboardStats(true)) toast.success("Dashboard updated");
                    } finally {
                      setRefreshing(false);
                    }
                  }}
                  disabled={refreshing}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-neutral-900 transition hover:bg-amber-300 active:bg-amber-500 disabled:opacity-70"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
                  {refreshing ? "Refreshing…" : "Refresh"}
                </button>
                <button
                  onClick={() => setShowResetDialog(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-red-400/40 bg-red-600 px-4 text-sm font-semibold text-white transition hover:bg-red-700"
                >
                  <Trash2 className="w-4 h-4" />
                  Reset site
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 sm:px-6 py-8 sm:py-10 -mt-6">
        {/* Connection Error - Non-intrusive Toast */}
        {connectionError && (
          <div className="mb-4 fixed top-20 right-4 z-50 max-w-md animate-in slide-in-from-right">
            <div className="bg-white border border-red-200 rounded-lg shadow-xl p-4 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-red-900 mb-1">Connection issue</p>
                <p className="text-xs text-red-700">{connectionError}</p>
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

        {/* Money at a glance: one line for each kind of money, not three claims per card */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 mb-10">
          {/* Total Sales */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
            <div className="h-1 bg-amber-400" />
            <div className="p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700 mb-4">
                <DollarSign className="w-5 h-5" />
              </div>
              <p className="text-xs sm:text-sm text-neutral-600 font-medium mb-2 uppercase tracking-wide">
                Total sales (lifetime)
              </p>
              <p className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-neutral-900">
                {formatMoney(financialStats.totalSales ?? 0)}
              </p>
              <p className="text-xs text-emerald-700 font-semibold mt-2">
                Delivered today: {formatMoney(dashboardStats?.todayRevenue ?? 0)}
              </p>
              <p className="text-[11px] text-neutral-500 mt-1">
                All data, AFA and Fuse sales. The profit report covers the selected dates.
              </p>
            </div>
          </div>

          {/* Agent commissions */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm overflow-hidden flex flex-col">
            <div className="h-1 bg-indigo-400" />
            <div className="p-5 flex flex-col flex-1">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 mb-4">
                <TrendingUp className="w-5 h-5" />
              </div>
              <p className="text-xs sm:text-sm text-neutral-600 font-medium mb-2 uppercase tracking-wide">
                Agent commissions
              </p>
              <p className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-neutral-900">
                {formatMoney(financialStats.todayCommissions ?? 0)}
              </p>
              <p className="text-xs text-neutral-500 mt-2">
                {financialStats.todayCommissionCount ?? 0} earned today
                {Number(financialStats.totalCommissions ?? 0) > 0 && (
                  <> · {formatMoney(financialStats.totalCommissions ?? 0)} owed to agents</>
                )}
              </p>
              <a
                href="/admin/revenue-analytics#commissions"
                className="mt-3 flex items-center justify-between border-t border-neutral-100 pt-2.5 text-sm font-semibold text-indigo-700 hover:text-indigo-800"
              >
                Commissions by day
                <ChevronRight className="w-4 h-4" />
              </a>
            </div>
          </div>

          {/* Total Deposited */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
            <div className="h-1 bg-emerald-400" />
            <div className="p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 mb-4">
                <Landmark className="w-5 h-5" />
              </div>
              <p className="text-xs sm:text-sm text-neutral-600 font-medium mb-2 uppercase tracking-wide">
                Total deposited
              </p>
              <p className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-neutral-900">
                {formatMoney(financialStats.totalDeposited ?? 0)}
              </p>
              {typeof dashboardStats?.todayDeposited === "number" && (
                <p className="text-xs text-emerald-700 font-semibold mt-2">
                  Today: {formatMoney(dashboardStats.todayDeposited)}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Orders to act on: failures (automatic mode) or also unsent ones (manual) */}
        <div className="bg-white rounded-xl border border-neutral-200 p-5 sm:p-6 mb-6 sm:mb-8">
          <div className="flex flex-row items-center justify-between mb-4">
            <div>
              <h2 className="text-lg font-bold text-neutral-900">
                {manualMode ? "Orders to send" : "Failed orders"}
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                {manualMode
                  ? "Manual mode is on. These paid orders are waiting for you to send them (failed ones included)."
                  : "Orders are sent to the provider automatically. These didn't go through. Retry, confirm or refund them."}
              </p>
            </div>
            <a
              href="/admin/orders"
              className="text-sm font-medium text-amber-600 hover:text-amber-700"
            >
              View All Orders →
            </a>
          </div>
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
              {Object.entries(failedOrdersByNetwork).map(
                ([network, count]: [string, any]) => (
                  <a
                    key={network}
                    href={manualMode ? `/admin/orders` : `/admin/orders?network=${network}&status=failed`}
                    className="group relative bg-white rounded-xl border border-neutral-200 p-6 hover:border-amber-300 transition-colors flex flex-col items-center justify-center"
                  >
                    {getNetworkIcon(network)}
                    <div className="mt-4 text-center">
                      <div className={`inline-flex items-center justify-center w-8 h-8 rounded-full ${count > 0 ? "bg-red-500" : "bg-neutral-400"} text-white text-sm font-bold mb-2`}>
                        {count}
                      </div>
                      <p className="text-xs font-semibold text-neutral-600 uppercase tracking-wide">
                        {network}
                      </p>
                      <p className="text-xs text-neutral-400 mt-1">{manualMode ? "To send" : "Failed"}</p>
                    </div>
                    {count > 0 && (
                      <div className="absolute top-2 right-2 w-3 h-3 bg-red-500 rounded-full animate-pulse" />
                    )}
                  </a>
                ),
              )}
            </div>
            {Object.values(failedOrdersByNetwork).every(
              (count: any) => count === 0,
            ) && (
              <div className="text-center py-8 text-neutral-600">
                <Smartphone className="w-12 h-12 mx-auto mb-4 opacity-50" />
                <p className="text-sm font-medium">{manualMode ? "Nothing to send" : "No failed orders"}</p>
                <p className="text-xs text-neutral-500 mt-1">{manualMode ? "All paid orders have been handled." : "Every order went through to the provider."}</p>
              </div>
            )}
          </div>
        </div>

        </div>
      </div>

      {/* Reset Confirmation Dialog */}
      <Dialog open={showResetDialog} onOpenChange={setShowResetDialog}>
        <DialogContent>
          <div className="flex items-center gap-2 mb-4">
            <AlertTriangle className="w-5 h-5 text-red-500" />
            <h3 className="text-xl font-bold text-neutral-900">Reset site data</h3>
          </div>

          <div className="space-y-4">
            <p className="text-sm text-neutral-600">
              This will permanently delete all site data including:
            </p>
            <ul className="text-sm space-y-1 ml-4 text-neutral-600">
              <li>• Customer accounts and profiles</li>
              <li>• Order history and statistics</li>
              <li>• Transaction history</li>
              <li>• Reviews and ratings</li>
              <li>• Financial statistics</li>
            </ul>
            <p className="text-sm text-neutral-600">
              <strong>This will NOT delete:</strong>
            </p>
            <ul className="text-sm space-y-1 ml-4 text-neutral-600">
              <li>• Admin accounts</li>
              <li>• User accounts</li>
              <li>• Data packages and pricing</li>
              <li>• System configurations</li>
            </ul>
            <div className="bg-red-50 border border-red-200 rounded-lg p-3">
              <p className="text-sm text-red-800 font-medium">
                ⚠️ This action cannot be undone!
              </p>
            </div>
          </div>

          <div className="flex gap-3 mt-6">
            <button
              onClick={() => setShowResetDialog(false)}
              disabled={isResetting}
              className="btn-outline flex-1"
            >
              Cancel
            </button>
            <button
              onClick={handleResetSite}
              disabled={isResetting}
              className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition flex-1 disabled:opacity-50"
            >
              {isResetting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Resetting...
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4" />
                  Reset site
                </>
              )}
            </button>
          </div>
        </DialogContent>
      </Dialog>

    </AdminLayout>
  );
}
