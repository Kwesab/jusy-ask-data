import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import Layout from "@/components/Layout";
import NetworkLogo from "@/components/NetworkLogo";
import {
  Smartphone,
  Search,
  ShoppingBag,
  Phone,
  RefreshCw,
  Loader,
  Wallet,
  Plus,
  ReceiptText,
} from "lucide-react";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { useWalletBalance } from "@/contexts/WalletBalanceContext";
import { formatMoney } from "@/lib/format";
import MtnNumberCheck from "@/components/MtnNumberCheck";
import ReceiptDownloadButton from "@/components/receipt/ReceiptDownloadButton";
import PurchaseReceiptSheet, {
  type JustPurchased,
} from "@/components/receipt/PurchaseReceiptSheet";
import { networkTabClasses } from "@/utils/network-colors";

/** Network tabs in telco colors; AirtelTigo covers both of its products (iShare + BigTime). */
const NETWORK_TABS = [
  { value: "mtn", label: "MTN", networks: ["mtn"] },
  { value: "mtn-express", label: "MTN Express", networks: ["mtn-express"] },
  { value: "airteltigo", label: "AirtelTigo", networks: ["at-ishare", "at-bigtime"] },
  { value: "telecel", label: "Telecel", networks: ["telecel"] },
];

export default function DataPackages() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [user, setUser] = useState<any>(null);
  const [selectedNetwork, setSelectedNetwork] = useState("mtn");
  const [searchQuery, setSearchQuery] = useState("");
  const [packages, setPackages] = useState<any[]>([]);
  const [isLoadingPackages, setIsLoadingPackages] = useState(false);
  const [hasNoPricesSet, setHasNoPricesSet] = useState(false);

  // Buy modal state
  const [showBuyModal, setShowBuyModal] = useState(false);
  const [selectedPackage, setSelectedPackage] = useState<any>(null);
  const [recipientNumber, setRecipientNumber] = useState("");

  // The order that was just paid for — its receipt is offered before anything else.
  const [justBought, setJustBought] = useState<JustPurchased | null>(null);

  // Processing state
  const [isProcessingOrder, setIsProcessingOrder] = useState(false);
  // Prevent double-taps/clicks before React state updates render
  const isProcessingOrderRef = useRef(false);
  // One-shot "buy again" handoff from the dashboard (consumed once).
  const rebuyConsumedRef = useRef(false);

  // Wallet state
  const { balance: liveBalance, isLoading: walletLoading, refresh: refreshBalance } = useWalletBalance();
  // Live balance preferred; 0 only until the first fetch resolves.
  const walletBalance = liveBalance ?? 0;
  const isLoadingWallet = walletLoading && liveBalance === null;
  // While the first packages fetch is in flight the grids would flash their
  // "no packages" empty states — show skeleton cards instead.
  const showPackageSkeletons = isLoadingPackages && packages.length === 0;
  const isAgentView = user?.role === "agent" || user?.role === "sub-agent";

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      const parsedUser = JSON.parse(userData);
      setUser(parsedUser);
    }

    // Clear any cached packages and start fresh
    setPackages([]);
    localStorage.removeItem("demoPackages");
    localStorage.removeItem("adminPackages");
    localStorage.removeItem("packageCache");

    loadPackages();
  }, []);

  // Wallet balance comes from the shared WalletBalanceProvider
  // (mount + tab-visible refetch, 30s cache) — no page-local polling.

  // "Buy again" from the dashboard: open the same bundle with the same
  // number already filled in, so repeat buys take one confirmation tap.
  useEffect(() => {
    if (rebuyConsumedRef.current || packages.length === 0) return;
    let rebuy: { packageId?: string; phone?: string } | null = null;
    try {
      rebuy = JSON.parse(sessionStorage.getItem("rebuyOrder") || "null");
    } catch {
      rebuy = null;
    }
    if (!rebuy?.packageId) return;
    rebuyConsumedRef.current = true;
    sessionStorage.removeItem("rebuyOrder");
    const match = packages.find((pkg: any) => String(pkg.id) === String(rebuy!.packageId));
    if (match && (match.isActive || !isAgentView)) {
      setSelectedPackage(match);
      setRecipientNumber(String(rebuy.phone || "").replace(/\D/g, "").slice(0, 10));
      setShowBuyModal(true);
      toast.info("Same bundle loaded. Check the number and send.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packages]);

  // Balance refreshes via the shared provider (including after each purchase
  // below) — no page-local polling needed.

  const loadPackages = async () => {
    if (isLoadingPackages) return;

    setIsLoadingPackages(true);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      // Use the same approach as AgentPricing page
      const userData = localStorage.getItem("user");
      let response;
      
      if (!userData) {
        // No user logged in - use standard packages endpoint
        response = await fetch(getApiUrl("/packages?active=true"), {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
          },
          signal: controller.signal,
        });
      } else {
        const parsedUser = JSON.parse(userData);
        
        // Regular users (customers) should use standard packages endpoint with platform guest_price
        if (parsedUser.role === 'customer') {
          console.log("👤 Regular user detected - using standard packages endpoint with platform guest_price");
          response = await fetchWithSilentTokenRefresh(getApiUrl("/packages?active=true"), {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${localStorage.getItem("token")}`,
            },
            signal: controller.signal,
          });
        } else {
          // Agents and sub-agents use agent pricing endpoint
          // Check if user is a sub-agent first (same as AgentPricing page)
          let isSubAgentUser = false;
          if (parsedUser.role === 'sub-agent') {
            isSubAgentUser = true;
          }

          // Load packages with agent prices
          // For sub-agents, use audience=subagent to get their inherited prices
          // For agents buying data, use audience=agent to see platform base_price (what they pay)
          let audience = 'agent'; // Agents see platform base_price when buying
          if (isSubAgentUser) {
            audience = 'subagent';
          }
          // Note: Agents see platform base_price when buying (not their custom guest prices)

          response = await fetchWithSilentTokenRefresh(getApiUrl(`/agent/${parsedUser.id}/packages-with-prices?audience=${audience}`), {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${localStorage.getItem("token")}`,
            },
            signal: controller.signal,
          });
        }
      }

      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === 401) {
          localStorage.removeItem("token");
          localStorage.removeItem("user");
          localStorage.removeItem("refreshToken");
          toast.error("Session expired. Please log in again.");
          navigate("/login", { replace: true });
          return;
        }
        console.warn(`Packages API HTTP error: ${response.status}`);
        setPackages([]);
        return;
      }

      const data = await response.json();

      if (data.success && Array.isArray(data.data)) {
        // Check if agent has no prices set (from backend flag)
        const hasNoPricesSet = data.hasNoPricesSet || false;
        setHasNoPricesSet(hasNoPricesSet);
        
        // Transform packages based on endpoint type
        // Standard packages endpoint uses current_price, agent pricing endpoint uses displayPrice
        const transformedPackages = data.data.map((pkg: any) => {
          // For regular users: always use guest_price/current_price, NEVER base_price
          // Priority: displayPrice (agent endpoint) > current_price (standard endpoint) > guest_price > base_price fallback
          let displayPrice = null;
          
          if (pkg.displayPrice !== undefined && pkg.displayPrice !== null) {
            // From agent pricing endpoint
            displayPrice = Number(pkg.displayPrice);
          } else if (pkg.current_price !== undefined && pkg.current_price !== null) {
            // From standard packages endpoint (should be guest_price)
            displayPrice = Number(pkg.current_price);
          } else if (pkg.guest_price !== undefined && pkg.guest_price !== null) {
            // Fallback to guest_price field
            displayPrice = Number(pkg.guest_price);
          } else {
            // Last resort: calculate from base_price (shouldn't happen if admin set guest_price)
            const basePrice = Number(pkg.base_price || 0);
            displayPrice = basePrice * 1.15; // 15% markup
            console.warn(`⚠️ Package ${pkg.id} missing guest_price, using calculated fallback: ${displayPrice}`);
          }
          
          
          return {
            ...pkg,
            validity: "30 days",
            description: `${pkg.name} - ${pkg.size} data package`,
            basePrice: displayPrice, // This is what regular users should see (guest_price)
            originalBasePrice: pkg.base_price, // Keep original for reference
            tierPrices: pkg.tier_prices,
            isActive: pkg.is_active !== undefined ? pkg.is_active : true,
          };
        });

        // Sort packages by network, then by price (lowest to highest), then by name
        transformedPackages.sort((a: any, b: any) => {
          // First sort by network
          if (a.network !== b.network) {
            return (a.network || '').localeCompare(b.network || '');
          }
          // Then by price (lowest to highest) - use basePrice which includes agent pricing
          const priceA = Number(a.basePrice || a.base_price || 0);
          const priceB = Number(b.basePrice || b.base_price || 0);
          if (priceA !== priceB) {
            return priceA - priceB;
          }
          // Finally by name
          return (a.name || '').localeCompare(b.name || '');
        });

        setPackages(transformedPackages);
        console.log(
          `🔍 CUSTOMER DEBUG: Raw API returned ${data.data.length} packages`,
        );
        console.log(
          `📱 CUSTOMER DEBUG: Displaying ${transformedPackages.length} packages in customer side`,
        );
        console.log(
          "🔍 CUSTOMER DEBUG: Package networks:",
          data.data.map((p) => p.network),
        );
      } else {
        console.warn("Packages API returned invalid data:", data);
        setPackages([]);
      }
    } catch (error) {
      if (error.name === "AbortError") {
        console.warn("Packages request timed out");
      } else {
        console.warn("Error loading packages:", error);
      }
      setPackages([]);
    } finally {
      setIsLoadingPackages(false);
    }
  };

  const networks = [
    {
      id: "mtn",
      name: "MTN",
      logo: (
        <img
          src="https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2Fee3073e4652c454699b2328fdbc7a8cb?format=webp&width=96"
          alt="MTN Logo"
          className="w-full h-full object-cover"
        />
      ),
      color: "border-yellow-400",
      bgColor: "bg-yellow-50",
    },
    {
      id: "airteltigo",
      name: "AIRTELTIGO",
      logo: (
        <img
          src="https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F6c4a0ff5f390472b93465e6eac027df9?format=webp&width=96"
          alt="AirtelTigo Logo"
          className="w-full h-full object-contain"
        />
      ),
      color: "border-blue-500",
      bgColor: "bg-blue-50",
    },
    {
      id: "telecel",
      name: "TELECEL",
      logo: (
        <img
          src="https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F62b36e8337274896a9f30d9b516412a5?format=webp&width=96"
          alt="Telecel Logo"
          className="w-full h-full object-contain"
        />
      ),
      color: "border-red-500",
      bgColor: "bg-red-50",
    },
  ];

  const filteredPackages = packages.filter((pkg) => {
    const matchesNetwork =
      !selectedNetwork ||
      pkg.network === selectedNetwork ||
      (selectedNetwork === "airteltigo" &&
        (pkg.network === "at-ishare" || pkg.network === "at-bigtime"));
    const matchesSearch = pkg.name
      .toLowerCase()
      .includes(searchQuery.toLowerCase());
    const isActivePackage = pkg.isActive;

    return matchesNetwork && matchesSearch && isActivePackage;
  });

  const handlePackageClick = (pkg: any) => {
    setSelectedPackage(pkg);
    setRecipientNumber("");
    setShowBuyModal(true);
  };

  const handleBuyNow = async () => {
    if (isProcessingOrderRef.current) return;
    isProcessingOrderRef.current = true;
    setIsProcessingOrder(true);

    const trimmedNumber = recipientNumber.trim();

    try {
      if (!trimmedNumber) {
        toast.error("Please enter a recipient phone number");
        return;
      }

      const { phoneNumberProblem } = await import("@shared/phone");
      const phoneProblem = phoneNumberProblem(trimmedNumber);
      if (phoneProblem) {
        toast.error(phoneProblem);
        return;
      }

      // Validate phone number matches package network
      if (selectedPackage) {
        const { validatePhoneNetworkMatch } = await import(
          "@/utils/phone-validation"
        );
        const network = selectedPackage.network;
        const phoneValidation = validatePhoneNetworkMatch(
          trimmedNumber,
          network,
        );
        if (!phoneValidation.isValid) {
          toast.error(
            phoneValidation.error ||
              "Phone number does not match package network",
          );
          return;
        }
      }



      // CRITICAL: For sub-agents, ensure we're using the correct price
      // Check displayPrice first (from backend), then basePrice (from transformation), then fallback
      let packagePrice = Number(selectedPackage?.basePrice || 0);

      // For sub-agents, double-check we have the right price
      if (user?.role === "sub-agent") {
        // Priority: displayPrice > sub_agent_price > basePrice
        if (
          selectedPackage?.displayPrice &&
          Number(selectedPackage.displayPrice) > 0
        ) {
          packagePrice = Number(selectedPackage.displayPrice);
          console.log(
            `✅ Sub-agent: Using displayPrice=${packagePrice} for purchase`,
          );
        } else if (
          selectedPackage?.sub_agent_price &&
          Number(selectedPackage.sub_agent_price) > 0
        ) {
          packagePrice = Number(selectedPackage.sub_agent_price);
          console.log(
            `✅ Sub-agent: Using sub_agent_price=${packagePrice} for purchase`,
          );
        } else {
          console.error(
            `❌ ERROR: Sub-agent attempting to purchase but no valid price found!`,
            {
              displayPrice: selectedPackage?.displayPrice,
              sub_agent_price: selectedPackage?.sub_agent_price,
              basePrice: selectedPackage?.basePrice,
              base_price: selectedPackage?.base_price,
              selectedPackage,
            },
          );
        }
      }

      // Refresh the shared balance first and check the fresh value directly
      // (state would still hold the pre-refresh number here).
      const freshBalance = await refreshBalance().catch(() => null);
      const effectiveBalance = freshBalance ?? walletBalance;

      // Check wallet balance
      if (effectiveBalance < packagePrice) {
        toast.error(
          `Not enough money. You need ${formatMoney(packagePrice - effectiveBalance)} more. Add money first, then try again.`,
        );
        return;
      }

      const orderData = {
        userId: user?.id,
        packageId: selectedPackage.id,
        recipientPhone: trimmedNumber,
        expectedPrice: packagePrice, // Send expected price for validation
      };

      console.log("📦 Placing order:", orderData);

      const response = await fetchWithSilentTokenRefresh(getApiUrl("/data-orders"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify(orderData),
      });

      if (response.ok) {
        const result = await response.json();
        if (result.success) {
          // Say what the provider said, not what we hope.
          const what = `${selectedPackage.name} for ${trimmedNumber}`;
          const status = result.data?.status;
          if (status === "completed") {
            toast.success(`Delivered. ${what} has been delivered.`);
          } else if (status === "processing") {
            toast.success(`Processing. ${what} is on its way. It shows as delivered once it arrives — we will text you.`);
          } else if (status === "failed" || status === "review") {
            toast.warning(`Order received, but ${what} did not go through yet. We are checking it. See Orders for updates.`);
          } else {
            toast.info(`Order received. ${what} will be sent soon. We will text you when it is delivered.`);
          }

          // The receipt is the proof of payment — offer it now, not later.
          const orderId = result.data?.orderId;
          if (orderId) {
            setJustBought({
              id: String(orderId),
              status: String(status || "pending"),
              network: String(selectedPackage.network || "mtn"),
              name: String(selectedPackage.name || "Data bundle"),
              size: String(selectedPackage.size || ""),
              phone: trimmedNumber,
              amount: Number(result.data?.amount ?? packagePrice) || 0,
            });
          }

          setShowBuyModal(false);
          setSelectedPackage(null);
          setRecipientNumber("");
          await refreshBalance().catch(() => null);
          await loadPackages();
        } else {
          toast.error(`We could not send that bundle. ${result.error || "Please try again."}`);
        }
      } else {
        console.error(`🚨 HTTP Error ${response.status}`);
        toast.error("We could not send that bundle. Please try again.");
      }
    } catch (error) {
      console.error("🔥 Network/JS Error:", error);
      toast.error("Network problem. Check your connection and try again.");
    } finally {
      setIsProcessingOrder(false);
      isProcessingOrderRef.current = false;
    }
  };

  const getNetworkCardStyle = (network: string) => {
    switch (network) {
      case "mtn":
      case "mtn-express":
      case "at-ishare":
      case "at-bigtime":
        return "border-yellow-300 bg-yellow-50 hover:border-yellow-400";
      case "telecel":
        return "border-red-300 bg-red-50 hover:border-red-400";
      default:
        return "border-blue-300 bg-blue-50 hover:border-blue-400";
    }
  };

  const selectedPackagePrice = Number(selectedPackage?.basePrice || 0);

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-white">
        <div className="container mx-auto px-4 py-6">
          {/* Balance + Refresh — know your money before you shop */}
          <div className="flex items-center justify-between gap-3 mb-6">
            <div className="flex items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2">
              <Wallet className="w-4 h-4 text-emerald-600" />
              <span className="text-xs text-neutral-500">Balance:</span>
              <span className="text-sm font-bold tabular-nums text-neutral-900">
                {isLoadingWallet ? "…" : formatMoney(walletBalance)}
              </span>
            </div>
            <button
              onClick={loadPackages}
              disabled={isLoadingPackages}
              className="px-4 py-2 bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingPackages ? "animate-spin" : ""}`} />
              {isLoadingPackages ? "Loading..." : "Refresh"}
            </button>
          </div>

          {/* Message for agents who haven't set prices */}
          {hasNoPricesSet && user?.role === 'agent' && (
            <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-lg">
              <div className="flex items-start gap-3">
                <div className="flex-shrink-0">
                  <svg className="w-5 h-5 text-amber-600 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <div className="flex-1">
                  <h3 className="text-sm font-semibold text-amber-900 mb-1">
                    Set your prices
                  </h3>
                  <p className="text-sm text-amber-800 mb-3">
                    You haven't set prices for your packages yet. Set your guest and sub-agent prices to see packages with your custom pricing.
                  </p>
                  <button
                    onClick={() => navigate("/agent-setup")}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    Go to agent setup
                  </button>
                </div>
              </div>
            </div>
          )}

        {/* Network tabs — one row, one obvious selection */}
        <Tabs value={selectedNetwork} onValueChange={setSelectedNetwork}>
          <TabsList className="mb-6 grid h-auto w-full grid-cols-2 gap-2 sm:grid-cols-4 bg-transparent p-0">
            {NETWORK_TABS.map((tab) => (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className={cn(
                  "min-h-[44px] rounded-full border px-2 text-sm font-semibold transition-colors",
                  "data-[state=active]:shadow-sm",
                  networkTabClasses(tab.value),
                )}
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {showPackageSkeletons && (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4" aria-label="Loading packages">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="rounded-xl border border-neutral-200 bg-white p-4">
                  <Skeleton className="mb-3 h-8 w-8 rounded-lg" />
                  <Skeleton className="mb-2 h-6 w-16" />
                  <Skeleton className="mb-4 h-5 w-20" />
                  <Skeleton className="h-11 w-full rounded-xl" />
                </div>
              ))}
            </div>
          )}

          {NETWORK_TABS.map((tab) => {
            const shown = packages.filter(
              (pkg) => tab.networks.includes(pkg.network) && (isAgentView ? true : pkg.isActive),
            );
            const anyActive = shown.some((pkg) => pkg.isActive);
            return (
              <TabsContent key={tab.value} value={tab.value}>
                <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
                  {shown.map((pkg) => {
                    const available = pkg.isActive || !isAgentView;
                    // "MTN 1GB" under "1GB" says nothing new; "AT iShare 1GB" does.
                    const subtitle = pkg.name && !new RegExp(`^${tab.label}\\s*${pkg.size}$`, "i").test(pkg.name.trim()) ? pkg.name : null;
                    return (
                      <div
                        key={pkg.id}
                        onClick={() => available && handlePackageClick(pkg)}
                        className={cn(
                          "flex cursor-pointer flex-col rounded-xl border bg-white p-4 transition-colors",
                          available
                            ? "border-neutral-200 hover:border-neutral-400"
                            : "cursor-not-allowed border-dashed border-neutral-300 bg-neutral-50 opacity-70",
                        )}
                      >
                        <NetworkLogo network={pkg.network} className="h-8 w-8" />
                        <h3 className="mt-3 text-xl font-extrabold text-neutral-900">{pkg.size}</h3>
                        {subtitle && <p className="text-xs text-neutral-500 line-clamp-1">{subtitle}</p>}
                        <p className="mt-2 flex-1 text-base font-bold tabular-nums text-neutral-900">
                          {formatMoney(pkg.basePrice)}
                        </p>
                        <Button
                          className={cn(
                            "mt-3 h-11 w-full rounded-xl text-sm font-bold",
                            available
                              ? "bg-amber-400 text-neutral-900 hover:bg-amber-300"
                              : "cursor-not-allowed bg-neutral-200 text-neutral-500 hover:bg-neutral-200",
                          )}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (available) handlePackageClick(pkg);
                          }}
                          disabled={!available}
                        >
                          {available ? "Buy" : "Unavailable"}
                        </Button>
                        {!available && (
                          <p className="mt-2 text-[11px] text-neutral-500">Paused for now. Check back later.</p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {!anyActive && !isLoadingPackages && (
                  <div className="rounded-xl border border-neutral-200 bg-white px-4 py-8 text-center">
                    <Smartphone className="mx-auto mb-2 h-8 w-8 text-neutral-400" />
                    <h3 className="text-sm font-semibold text-neutral-900">No {tab.label} bundles right now</h3>
                    <p className="mt-1 text-xs text-neutral-500">
                      The office may have paused them for a moment. Please check back soon.
                    </p>
                  </div>
                )}
              </TabsContent>
            );
          })}
        </Tabs>
        </div>
      </div>

      {/* Buy Now Modal */}
      <Dialog open={showBuyModal} onOpenChange={setShowBuyModal}>
          <DialogContent className="sm:max-w-md rounded-xl border border-neutral-200 max-h-[85vh] sm:max-h-[90vh] overflow-y-auto sm:overflow-y-visible top-[5%] sm:top-[50%] translate-y-0 sm:translate-y-[-50%] my-4 sm:my-0">
            <DialogHeader className="pb-3">
              <DialogTitle className="text-xl font-bold">Buy data</DialogTitle>
              <DialogDescription>
                Type the number that should receive the data, then send.
              </DialogDescription>
            </DialogHeader>

            {selectedPackage && (
              <div className="space-y-6 pb-4 sm:pb-0">
                {/* Package Info */}
                <div className="flex items-center gap-4 p-4 border border-neutral-200/60 rounded-xl">
                  <NetworkLogo
                    network={selectedPackage.network || "mtn"}
                    className="w-12 h-12"
                  />
                  <div className="flex-1">
                    <h4 className="text-lg font-bold text-neutral-900">{selectedPackage.size}</h4>
                    <p className="text-sm text-neutral-500">{selectedPackage.name}</p>
                  </div>
                  <div>
                    <p className="text-2xl font-extrabold text-amber-600">
                      {formatMoney(selectedPackagePrice)}
                    </p>
                  </div>
                </div>

                {/* Phone Number Input */}
                <div className="space-y-2">
                  <Label htmlFor="recipientNumber" className="text-sm font-semibold">
                    Recipient number
                  </Label>
                  <Input
                    id="recipientNumber"
                    type="tel"
                    inputMode="numeric"
                    placeholder="0241234567"
                    value={recipientNumber}
                    onChange={(e) => setRecipientNumber(e.target.value.replace(/\D/g, ""))}
                    className="border-neutral-300 text-base"
                    maxLength={10}
                    autoFocus={false}
                    onFocus={(e) => {
                      // Scroll input into view when focused (helps with mobile keyboard)
                      setTimeout(() => {
                        e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }, 300);
                    }}
                  />
                  <MtnNumberCheck phone={recipientNumber} />
                </div>

                {/* Wallet Balance Warning */}
                {walletBalance < selectedPackagePrice && (
                  <div className="bg-red-50 border border-red-200 p-3 rounded-lg">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        <p className="text-red-800 text-sm font-semibold">
                          Not enough money
                        </p>
                        <p className="text-red-600 text-sm mt-1">
                          You need {formatMoney(selectedPackagePrice - walletBalance)} more
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          setShowBuyModal(false);
                          navigate("/wallet");
                        }}
                        className="flex items-center gap-1.5 px-4 h-10 text-sm font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors whitespace-nowrap"
                        title="Add money to your wallet"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add money</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="gap-2 pt-4 mt-4">
              <Button
                variant="outline"
                onClick={() => {
                  setShowBuyModal(false);
                  setSelectedPackage(null);
                  setRecipientNumber("");
                }}
                disabled={isProcessingOrder}
                className="border-neutral-300"
              >
                Cancel
              </Button>
              <Button
                onClick={handleBuyNow}
                disabled={
                  isProcessingOrder ||
                  isLoadingWallet ||
                  !recipientNumber.trim() ||
                  walletBalance < selectedPackagePrice
                }
                className={
                  walletBalance < selectedPackagePrice
                    ? "bg-neutral-300 text-neutral-500 cursor-not-allowed hover:bg-neutral-300"
                    : "bg-emerald-600 hover:bg-emerald-700 text-white"
                }
              >
                {isProcessingOrder ? (
                  <>
                    <Loader className="w-4 h-4 mr-2 animate-spin" />
                    Processing
                  </>
                ) : isLoadingWallet ? (
                  "Checking balance…"
                ) : walletBalance < selectedPackagePrice ? (
                  "Insufficient Balance"
                ) : (
                  "Confirm Purchase"
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <PurchaseReceiptSheet purchase={justBought} onClose={() => setJustBought(null)} />
    </Layout>
  );
}
