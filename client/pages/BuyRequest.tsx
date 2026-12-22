import { useState, useEffect } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { QrCode, AlertCircle, Loader } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import NetworkLogo from "@/components/NetworkLogo";
import { cn } from "@/lib/utils";
import { getApiUrl } from "@/utils/api-config";
import { detectNetworkFromPhone } from "@/utils/phone-validation";
import { phoneNumberProblem } from "@shared/phone";
import MtnNumberCheck from "@/components/MtnNumberCheck";
import { networkColors } from "@/utils/network-colors";
import SeoHead from "@/components/SeoHead";
import { SITE } from "@/seo/site";
import { STORE_AGENT_USERNAME } from "@shared/store";
import { getSignedInUser } from "@/utils/session";
import QrPurchaseSuccess from "@/components/receipt/QrPurchaseSuccess";

export default function BuyRequest() {
  const { username } = useParams<{ username: string }>();
  const navigate = useNavigate();
  const [agentInfo, setAgentInfo] = useState<any>(null);
  const [packages, setPackages] = useState<any[]>([]);
  const [selectedPackage, setSelectedPackage] = useState<any>(null);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [selectedNetwork, setSelectedNetwork] = useState<string>("");
  const [isLoading, setIsLoading] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [payReference, setPayReference] = useState("");
  // What the server says was bought, so the confirmation survives a refresh or
  // a callback that drops the package id from the URL.
  const [purchaseView, setPurchaseView] = useState<any>(null);
  // Where the order stands after payment, as the provider reported it.
  const [orderStatus, setOrderStatus] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [isProcessingPaystack, setIsProcessingPaystack] = useState(false);
  // Guests keep the reference, not an account, so offer it for safe-keeping.
  const [copiedReference, setCopiedReference] = useState(false);

  const copyReference = async () => {
    const reference = purchaseView?.reference || payReference;
    if (!reference) return;
    try {
      await navigator.clipboard.writeText(String(reference));
      setCopiedReference(true);
      window.setTimeout(() => setCopiedReference(false), 2200);
    } catch {
      // Clipboard can be blocked; the reference is still on the receipt.
    }
  };

  useEffect(() => {
    if (!username) {
      setError("Invalid agent link");
      setIsLoading(false);
      return;
    }

    // Check for Paystack payment callback parameters
    const urlParams = new URLSearchParams(window.location.search);
    const paymentStatus = urlParams.get("payment");
    const reference = urlParams.get("reference");
    const trxref = urlParams.get("trxref");
    const packageIdFromUrl = urlParams.get("packageId");
    const phoneFromUrl = urlParams.get("phone");

    // Verify the payment before anything else: the confirmation must never
    // depend on the catalogue or the agent lookup loading successfully.
    if ((paymentStatus === "success" || trxref) && reference) {
      verifyPaystackPayment(reference);
    }

    // Always load agent and packages first (needed for success screen)
    loadAgentAndPackages().then((loadedPackages) => {
      // Restore package and phone from URL if present (Paystack callback)
      if (packageIdFromUrl && loadedPackages && loadedPackages.length > 0) {
        const restoredPackage = loadedPackages.find((pkg: any) => pkg.id === packageIdFromUrl);
        if (restoredPackage) {
          setSelectedPackage(restoredPackage);
        }
      }
      if (phoneFromUrl) {
        setPhoneNumber(decodeURIComponent(phoneFromUrl));
      }
    });
  }, [username]);

  /** The public view of this purchase, used for the confirmation and ticket. */
  const loadPurchaseView = async (reference: string) => {
    try {
      const response = await fetch(
        getApiUrl(`/customer-requests/paystack/status/${encodeURIComponent(reference)}`),
      );
      const body = await response.json().catch(() => ({}));
      if (response.ok && body?.success) {
        setPurchaseView(body.data);
        if (body.data?.status) setOrderStatus(body.data.status);
      }
    } catch {
      // The confirmation still renders from what the page knows.
    }
  };

  const verifyPaystackPayment = async (reference: string, attempt = 1) => {
    setIsProcessingPaystack(true);
    const maxAttempts = 8;

    try {
      const response = await fetch(getApiUrl("/customer-requests/paystack/verify"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ reference }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setSubmitted(true);
        setOrderStatus(data.data?.needsReview ? "review" : data.data?.status ?? null);
        setPayReference(reference);
        setError("");
        // Keep the reference in the URL: a refresh should show the same
        // confirmation and ticket, not a blank buy page.
        void loadPurchaseView(reference);
        setIsProcessingPaystack(false);
        return;
      }

      if (data?.data?.retryable && attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        return verifyPaystackPayment(reference, attempt + 1);
      }

      const status = data?.data?.status;
      const isOrderFailed = status === "failed";
      const baseMessage =
        data.error || "Payment verification failed. Please contact support.";

      if (isOrderFailed || String(baseMessage).toLowerCase().includes("data purchase failed")) {
        setError(
          `${baseMessage} If money was deducted, your payment is safe but the bundle could not be delivered automatically. Please contact support with this reference: ${reference}. You can also track this order anytime at /check-order using this reference.`,
        );
      } else {
        setError(baseMessage);
      }
      setIsProcessingPaystack(false);
    } catch (err: any) {
      console.error("Error verifying Paystack payment:", err);
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        return verifyPaystackPayment(reference, attempt + 1);
      }
      setError("Failed to verify payment. Please contact support with your Paystack reference.");
      setIsProcessingPaystack(false);
    }
  };

  const loadAgentAndPackages = async () => {
    try {
      setIsLoading(true);

      // Fetch agent info first
      const agentResponse = await fetch(getApiUrl(`/agent/by-username/${username}`));

      if (!agentResponse.ok) {
        const errorData = await agentResponse.json().catch(() => ({}));
        setError(errorData.error || "Agent not found");
        setIsLoading(false);
        return [];
      }

      const agentData = await agentResponse.json();
      if (!agentData.success) {
        setError(agentData.error || "Agent not found");
        setIsLoading(false);
        return [];
      }

      setAgentInfo(agentData.data);

      // Fetch packages with agent-specific prices for public audience (guest)
      const packagesResponse = await fetch(getApiUrl(`/agent/${agentData.data.id}/packages-with-prices?audience=guest`));

      if (packagesResponse.ok) {
        const packagesData = await packagesResponse.json();
        if (packagesData.success && Array.isArray(packagesData.data)) {
          // Sort packages by network, then by price (lowest to highest), then by name
          const sortedPackages = packagesData.data.sort((a: any, b: any) => {
            // First sort by network
            if (a.network !== b.network) {
              return (a.network || '').localeCompare(b.network || '');
            }
            // Then by display price (lowest to highest)
            const priceA = Number(a.displayPrice || a.agentPrice || a.base_price || 0);
            const priceB = Number(b.displayPrice || b.agentPrice || b.base_price || 0);
            if (priceA !== priceB) {
              return priceA - priceB;
            }
            // Finally by name
            return (a.name || '').localeCompare(b.name || '');
          });
          setPackages(sortedPackages);
          return sortedPackages;
        }
      } else {
        // Never fall back to platform packages: their base_price is the agent's
        // wholesale cost, and the server would reject that price at payment.
        setError("We couldn't load this shop's prices. Please refresh the page to try again.");
      }
      return [];
    } catch (err) {
      console.error("Error loading agent:", err);
      setError("Failed to load agent information");
      return [];
    } finally {
      setIsLoading(false);
    }
  };

  const handlePaystackPayment = async () => {
    if (!selectedPackage) {
      setError("Please select a data package");
      return;
    }

    // More flexible phone number validation
    const phoneProblem = phoneNumberProblem(phoneNumber);
    if (phoneProblem) {
      setError(phoneProblem);
      return;
    }

    // Validate phone number matches selected network (if network was auto-detected)
    if (selectedNetwork) {
      try {
        const { validatePhoneNetworkMatch } = await import("@/utils/phone-validation");
        // Use selected network for validation (map at-ishare to at for validation)
        const validationNetwork = selectedNetwork === 'at-ishare' ? 'at' : selectedNetwork;
        const phoneValidation = validatePhoneNetworkMatch(phoneNumber.trim(), validationNetwork);
        if (!phoneValidation.isValid) {
          // A wrong number never goes through — the provider would refuse it
          // after the customer has already paid.
          setError(phoneValidation.error || "Check the phone number and try again.");
          return;
        }
      } catch (validationError) {
        console.error("Error validating phone network:", validationError);
        // Continue - backend will also validate
      }
    }

    setError("");
    setIsProcessingPaystack(true);

    if (!agentInfo?.id) {
      setError("Agent information is missing. Please refresh the page.");
      setIsProcessingPaystack(false);
      return;
    }

    try {
      const guestPrice = Number(selectedPackage.agentPrice || selectedPackage.displayPrice || selectedPackage.base_price || selectedPackage.current_price || 0);
      // Calculate payment amount: guest_price + 2% Paystack fee
      const paymentAmount = Math.round((guestPrice * 1.02) * 100) / 100;
      
      // Initialize Paystack payment
      const response = await fetch(getApiUrl(`/customer-requests/paystack/initialize`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          agentId: agentInfo.id,
          packageId: selectedPackage.id,
          phoneNumber: phoneNumber.trim(),
          network: selectedPackage.network,
          packageName: selectedPackage.name,
          packageSize: selectedPackage.size,
          amount: guestPrice, // Send guest_price (backend will add 2% fee)
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        // Check for authorization_url in response
        const authUrl = data.data?.authorization_url || data.data?.authorizationUrl;
        if (authUrl) {
          // Redirect to Paystack payment page
          window.location.href = authUrl;
        } else {
          setError("Payment initialization failed: No authorization URL received");
          console.error("Paystack initialization failed - no auth URL:", data);
        }
      } else {
        setError(data.error || "Failed to initialize payment. Please try again.");
        console.error("Paystack initialization failed:", data);
      }
    } catch (err: any) {
      console.error("Error initializing Paystack payment:", err);
      setError(err.message || "Network error. Please check your connection and try again.");
    } finally {
      setIsProcessingPaystack(false);
    }
  };

  const phoneProblemNow = phoneNumberProblem(phoneNumber);
  const isPhoneValid = phoneProblemNow === null;
  const isReadyToPay = Boolean(selectedPackage && isPhoneValid && selectedNetwork);

  const getPackagePrice = (pkg: any) =>
    Number(pkg.agentPrice || pkg.displayPrice || pkg.base_price || pkg.current_price || 0);

  const availableNetworks = Array.from(
    new Set(
      packages.map((pkg: any) => {
        const net = pkg.network?.toLowerCase() || "";
        if (net === "at-bigtime" || net === "at-ishare") return "at-ishare";
        return net;
      }),
    ),
  ).filter(Boolean) as string[];

  const getNetworkLabel = (net: string) =>
    net === "mtn"
      ? "MTN"
      : net === "mtn-express"
        ? "MTN Express"
        : net === "telecel"
        ? "Telecel"
        : net === "at-ishare"
          ? "AirtelTigo"
          : net.toUpperCase();

  if (isLoading) {
    return (
      <div className="min-h-[100dvh] bg-gradient-to-br from-neutral-950 via-neutral-900 to-neutral-950 flex items-center justify-center p-4">
        <Card className="w-full max-w-md border-neutral-800 bg-neutral-900/50 backdrop-blur-sm">
          <CardContent className="flex flex-col items-center justify-center p-10 sm:p-12">
            <Loader className="h-8 w-8 animate-spin text-amber-400" />
            <p className="mt-4 text-sm sm:text-base text-neutral-300">Loading packages...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isProcessingPaystack && !submitted) {
    return (
      <div className="min-h-[100dvh] bg-gradient-to-br from-neutral-950 via-neutral-900 to-neutral-950 flex items-center justify-center p-4">
        <Card className="w-full max-w-md border-neutral-800 bg-neutral-900/50 backdrop-blur-sm">
          <CardContent className="flex flex-col items-center justify-center p-10 sm:p-12">
            <Loader className="h-8 w-8 animate-spin text-emerald-400" />
            <p className="mt-4 text-sm sm:text-base text-neutral-300 text-center">
              Confirming your payment...
            </p>
            <p className="mt-2 text-xs text-neutral-500 text-center max-w-xs">
              Please wait. Do not close this page.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error && !agentInfo) {
    return (
      <div className="min-h-[100dvh] bg-gradient-to-br from-neutral-950 via-neutral-900 to-neutral-950 flex items-center justify-center p-4">
        <Card className="w-full max-w-md border-neutral-800 bg-neutral-900/50 backdrop-blur-sm">
          <CardContent className="p-6 sm:p-8">
            <div className="flex items-center gap-3 text-red-400 mb-4">
              <AlertCircle className="h-6 w-6 shrink-0" />
              <h2 className="text-lg sm:text-xl font-bold text-white">Error</h2>
            </div>
            <p className="text-sm sm:text-base text-neutral-300 leading-relaxed">{error}</p>
            <Button
              onClick={() => navigate("/")}
              className="mt-6 w-full min-h-[48px] bg-amber-500 hover:bg-amber-600 text-white touch-manipulation"
            >
              Go Home
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (submitted) {
    // Prefer what the server recorded. A Paystack redirect can drop the package
    // from the URL, so the confirmation must not depend on client state.
    const view = purchaseView;
    const bundleSize = view?.packageSize || selectedPackage?.size || "";
    const network = view?.network || selectedPackage?.network || "";
    const recipient = view?.recipientPhone || phoneNumber || "";
    const bundlePrice = selectedPackage ? getPackagePrice(selectedPackage) : 0;
    const amountPaid =
      Number(view?.amount ?? 0) || Math.round(bundlePrice * 1.02 * 100) / 100;
    const reference = view?.reference || payReference;
    const agentName =
      [
        agentInfo?.first_name || agentInfo?.firstName,
        agentInfo?.last_name || agentInfo?.lastName,
      ]
        .filter(Boolean)
        .join(" ") ||
      username ||
      SITE.name;

    return (
      <QrPurchaseSuccess
        status={view?.status || orderStatus}
        agentName={agentName}
        network={network}
        bundleSize={bundleSize}
        recipient={recipient}
        amount={amountPaid}
        reference={reference}
        orderId={view?.orderId}
        createdAt={view?.createdAt}
        completedAt={view?.completedAt}
        onTrack={() => navigate("/check-order")}
        onCopyReference={copyReference}
        copiedReference={copiedReference}
      />
    );
  }

  return (
    <>
      {agentInfo && username && (
        <SeoHead
          title={`Buy Data from ${agentInfo.first_name || agentInfo.firstName || username} | ${SITE.name}`}
          description={`Purchase MTN, Telecel, and AirtelTigo data bundles from ${agentInfo.first_name || agentInfo.firstName || username}. Secure Mobile Money checkout on ${SITE.name}.`}
          canonicalPath={`/buy/${username}`}
          keywords={[
            "buy data Ghana",
            `${agentInfo.first_name || agentInfo.firstName || username} data`,
            "MTN data",
            "Telecel data",
            "AirtelTigo data",
            SITE.name,
          ]}
        />
      )}
    <div className="min-h-[100dvh] bg-gradient-to-br from-neutral-950 via-neutral-900 to-neutral-950 py-2 sm:py-4 px-3 sm:px-4 pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:pb-6">
      <div className="container mx-auto max-w-3xl">
        {/* Header - More compact on mobile */}
        <div className="text-center mb-3 sm:mb-6">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full bg-white/10 backdrop-blur-sm border border-white/20 mb-2 sm:mb-3">
            <QrCode className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-amber-400" />
            <span className="text-xs sm:text-sm font-medium text-white/80">
              Quick Request
            </span>
          </div>
          <h1 className="text-2xl sm:text-4xl md:text-5xl font-extrabold text-white mb-1 sm:mb-2 leading-tight">
            {agentInfo?.first_name || agentInfo?.firstName}'s Data
          </h1>
          <p className="text-white/60 text-xs sm:text-base max-w-xl mx-auto px-1">
            Select your data package and enter your phone number
          </p>
        </div>

        {/* The store's own link is where returning customers land from "Buy data".
            Point them to their wallet. Other agents' links stay untouched so
            their customers keep buying through them. */}
        {username?.toLowerCase() === STORE_AGENT_USERNAME && (
          <div className="mx-auto mb-4 max-w-md rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-center text-sm text-amber-100">
            {getSignedInUser() ? (
              <>
                You're signed in.{" "}
                <Link to="/packages" className="font-semibold text-amber-300 underline">
                  Buy from your wallet
                </Link>{" "}
                at your price instead.
              </>
            ) : (
              <>
                Have an account?{" "}
                <Link to="/login" state={{ from: { pathname: "/packages" } }} className="font-semibold text-amber-300 underline">
                  Sign in
                </Link>{" "}
                to buy from your wallet at your price.
              </>
            )}
          </div>
        )}

        {/* Subtle "Powered by" footer */}
        <div className="text-center mb-3 sm:mb-4">
          <p className="text-[10px] sm:text-xs text-white/30">
            Powered by <span className="text-white/50 font-medium">JEHUCAL E-Business Centre</span>
          </p>
        </div>

        {/* Step-by-Step Flow */}
        <div className="space-y-3 sm:space-y-4">
          {/* Step 1: Phone Number */}
          <div className="space-y-2 sm:space-y-2.5">
            <div className="flex items-center gap-2.5 sm:gap-3">
              <div className="flex-shrink-0 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-amber-500 text-white font-bold flex items-center justify-center text-sm shadow-lg shadow-amber-500/30">
                1
              </div>
              <div className="flex-1">
                <h2 className="text-base sm:text-lg font-bold text-white">Phone number</h2>
                <p className="text-[11px] sm:text-xs text-neutral-400 mt-0.5">
                  The number that will receive the data bundle
                </p>
              </div>
            </div>
            <Input
              type="tel"
              inputMode="numeric"
              placeholder="0244xxxxxx"
              value={phoneNumber}
              onChange={(e) => {
                const value = e.target.value;
                setPhoneNumber(value);
                setError(""); // Clear error when user types
                
                // Auto-detect network from phone number if user hasn't selected one
                if (value.trim().length >= 3 && !selectedNetwork) {
                  const detected = detectNetworkFromPhone(value.trim());
                  if (detected) {
                    // Map detected network to package network format
                    const networkMap: Record<string, string> = {
                      'mtn': 'mtn',
                      'telecel': 'telecel',
                      'at': 'at-ishare' // Default to ishare for AT
                    };
                    const mappedNetwork = networkMap[detected];
                    if (mappedNetwork && packages.some((pkg: any) => {
                      const pkgNetwork = pkg.network?.toLowerCase() || '';
                      return pkgNetwork === mappedNetwork || 
                             (mappedNetwork === 'at-ishare' && (pkgNetwork === 'at-bigtime' || pkgNetwork === 'at-ishare'));
                    })) {
                      setSelectedNetwork(mappedNetwork);
                    }
                  }
                }
              }}
              onFocus={(e) => {
                // Scroll input into view on mobile when keyboard appears
                setTimeout(() => {
                  e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 300);
              }}
              disabled={submitted || isProcessingPaystack}
              className={cn(
                "w-full text-base sm:text-xl py-3.5 sm:py-4 bg-neutral-800/90 border-2 text-white placeholder:text-neutral-500",
                "focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 rounded-xl",
                "transition-all disabled:opacity-50 disabled:cursor-not-allowed touch-manipulation",
                "min-h-[52px] sm:min-h-[60px]",
                error && !selectedPackage ? "border-red-500/50" : "border-neutral-700/50",
              )}
            />
            {phoneNumber && !isPhoneValid && (
              <p className="text-[11px] sm:text-xs text-amber-400 ml-11 sm:ml-12">
                {phoneProblemNow}
              </p>
            )}
            <MtnNumberCheck phone={phoneNumber} tone="dark" />
            <p className="text-[10px] sm:text-[11px] text-neutral-400 ml-11 sm:ml-12 max-w-md leading-relaxed">
              Check the number and network before you pay. A bundle sent to a wrong number can't be
              taken back.
            </p>
          </div>

          {/* Step 2: Network Selection */}
          <div className="space-y-2 sm:space-y-2.5">
            <div className="flex items-center gap-2.5 sm:gap-3">
              <div className="flex-shrink-0 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-emerald-500 text-white font-bold flex items-center justify-center text-sm shadow-lg shadow-emerald-500/30">
                2
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-white">Choose the network</h2>
                <p className="text-[11px] sm:text-xs text-neutral-400 mt-0.5">
                  Choose the network you want to buy data for
                </p>
              </div>
            </div>

            {/* Mobile: tap-friendly network pills */}
            <div className="grid grid-cols-3 gap-2 sm:hidden">
              {availableNetworks.map((net) => {
                const isSelected = selectedNetwork === net;
                return (
                  <button
                    key={net}
                    type="button"
                    onClick={() => {
                      setSelectedNetwork(net);
                      setSelectedPackage(null);
                      setError("");
                    }}
                    disabled={submitted || isProcessingPaystack}
                    className={cn(
                      "flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 p-3 min-h-[72px] touch-manipulation transition-all",
                      "disabled:opacity-50 disabled:cursor-not-allowed",
                      isSelected
                        ? networkColors(net, "dark").selected
                        : networkColors(net, "dark").idle,
                    )}
                  >
                    <NetworkLogo network={net} className="w-7 h-7" />
                    <span className="text-[11px] font-semibold leading-tight text-center">
                      {getNetworkLabel(net)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Desktop: dropdown */}
            <Select
              value={selectedNetwork}
              onValueChange={(value) => {
                setSelectedNetwork(value);
                setSelectedPackage(null);
                setError("");
              }}
              disabled={submitted || isProcessingPaystack}
            >
              <SelectTrigger className={cn(
                "hidden sm:flex w-full text-base sm:text-lg py-3 sm:py-4 bg-neutral-800/90 border-2 text-white",
                "focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 rounded-xl",
                "transition-all disabled:opacity-50 disabled:cursor-not-allowed",
                "min-h-[52px] touch-manipulation",
                !selectedNetwork ? "border-neutral-700/50" : "border-emerald-500/50"
              )}>
                <SelectValue placeholder="Choose your network..." />
              </SelectTrigger>
              <SelectContent className="bg-neutral-800 border-neutral-700 max-h-[50vh]">
                {availableNetworks.map((net) => (
                  <SelectItem
                    key={net}
                    value={net}
                    className="text-white hover:bg-neutral-700 focus:bg-neutral-700 min-h-[44px]"
                  >
                    <div className="flex items-center gap-2">
                      <NetworkLogo network={net} className="w-5 h-5" />
                      <span>{getNetworkLabel(net)}</span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedNetwork && (
              <p className="text-[11px] sm:text-xs text-emerald-400 ml-11 sm:ml-12">
                Showing packages for {getNetworkLabel(selectedNetwork)}
              </p>
            )}
          </div>

          {/* Error Message - Only show if not related to package selection */}
            {error && !selectedPackage && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 backdrop-blur-sm">
              <div className="flex items-start gap-2.5 sm:gap-3">
                <AlertCircle className="h-4 w-4 sm:h-5 sm:w-5 text-red-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm text-red-300 leading-relaxed">{error}</p>
              </div>
            </div>
          )}

          {/* Step 3: Package Selection */}
          <div className="space-y-3 sm:space-y-4">
            <div className="flex items-center gap-2.5 sm:gap-3">
              <div className="flex-shrink-0 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-blue-500 text-white font-bold flex items-center justify-center text-sm shadow-lg shadow-blue-500/30">
                3
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-white">Choose a bundle</h2>
                <p className="text-[11px] sm:text-xs text-neutral-400 mt-0.5">
                  Tap to select a data bundle
                </p>
              </div>
            </div>
            {error && selectedPackage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30">
                <p className="text-xs sm:text-sm text-red-300">{error}</p>
              </div>
            )}
            
            {packages.length === 0 ? (
              <div className="p-3 sm:p-4 rounded-xl bg-neutral-900/40 border border-neutral-800">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="h-5 w-5 text-amber-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-white">
                      No packages available right now
                    </p>
                    <p className="text-xs text-white/60 mt-1 leading-relaxed">
                      This usually means the agent has turned off all packages, or hasn’t set guest prices for any package. Please try again later or contact the agent.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              /* Group packages by network */
              (() => {
              // Group packages by network
              const groupedByNetwork = packages.reduce((acc, pkg) => {
                const network = pkg.network || "other";
                if (!acc[network]) {
                  acc[network] = [];
                }
                acc[network].push(pkg);
                return acc;
              }, {} as Record<string, any[]>);

              // Filter packages by selected network if one is chosen
              const filteredGrouped = selectedNetwork 
                ? Object.entries(groupedByNetwork).filter(([network]) => {
                    const net = network.toLowerCase();
                    if (selectedNetwork === 'at-ishare') {
                      return net === 'at-ishare' || net === 'at-bigtime';
                    }
                    return net === selectedNetwork.toLowerCase();
                  })
                : Object.entries(groupedByNetwork);

              return filteredGrouped.length === 0 ? (
                <div className="p-3 sm:p-4 rounded-xl bg-neutral-900/40 border border-neutral-800">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-5 w-5 text-amber-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-white">
                        No packages available for {getNetworkLabel(selectedNetwork)}
                      </p>
                      <p className="text-xs text-white/60 mt-1 leading-relaxed">
                        This network may not have packages set up yet. Please try another network or contact the agent.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                filteredGrouped.map(([network, networkPackages]) => (
                  <div key={network} className="space-y-2 sm:space-y-2.5">
                    {/* Network Header */}
                    <div className="flex items-center gap-2 pb-1.5 border-b border-neutral-700/50">
                      <NetworkLogo network={network} className="w-5 h-5 sm:w-6 sm:h-6 flex-shrink-0" />
                      <h3 className="text-sm sm:text-base font-bold text-white uppercase tracking-wide">
                        {network}
                      </h3>
                      <span className="text-[10px] sm:text-xs text-neutral-400 ml-auto">
                        ({(networkPackages as any[]).length} {(networkPackages as any[]).length === 1 ? 'pkg' : 'pkgs'})
                      </span>
                    </div>
                  
                  {/* Packages Grid for this network */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4">
                    {(networkPackages as any[]).map((pkg) => {
                      const isSelected = selectedPackage?.id === pkg.id;
                      const price = getPackagePrice(pkg);
                      return (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => {
                            setSelectedPackage(pkg);
                            setError("");
                            setTimeout(() => {
                              const element = document.getElementById(`package-${pkg.id}`);
                              element?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                            }, 100);
                          }}
                          id={`package-${pkg.id}`}
                          disabled={submitted || isProcessingPaystack}
                          className={cn(
                            "p-3 sm:p-5 rounded-xl border-2 transition-all relative overflow-hidden flex flex-col",
                            "min-h-[148px] sm:min-h-[160px]",
                            "active:scale-[0.96] sm:hover:scale-[1.02] sm:active:scale-[0.98]",
                            "disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100",
                            "touch-manipulation",
                            isSelected
                              ? "border-amber-500 bg-amber-500/10 text-white shadow-lg shadow-amber-500/20 ring-2 ring-amber-500/30"
                              : "border-neutral-700 bg-neutral-800/90 active:border-neutral-600 active:bg-neutral-800 text-neutral-200",
                          )}
                        >
                          {isSelected && (
                            <div className="absolute top-2 right-2 z-10">
                              <div className="h-3.5 w-3.5 rounded-full bg-amber-400 shadow-lg shadow-amber-400/60 animate-pulse" />
                            </div>
                          )}

                          <div className="flex flex-col items-center mb-2 sm:mb-3">
                            <NetworkLogo network={pkg.network} className="w-9 h-9 sm:w-14 sm:h-14 mb-1.5 sm:mb-2" />
                            <span className="text-[10px] sm:text-xs font-medium opacity-70 uppercase tracking-wide">
                              {pkg.network}
                            </span>
                          </div>

                          <div className="text-base sm:text-2xl font-extrabold mb-1.5 sm:mb-2 text-center text-white leading-tight">
                            {pkg.size}
                          </div>

                          <div className="text-center space-y-0.5 mt-auto">
                            <div className={cn(
                              "text-sm sm:text-lg font-bold",
                              isSelected ? "text-amber-300" : "text-amber-400",
                            )}>
                              GHS {price.toFixed(2)}
                            </div>
                            {pkg.agentPrice && (
                              <div className="text-[10px] sm:text-xs opacity-60 line-through text-neutral-400">
                                GHS {Number(pkg.base_price || 0).toFixed(2)}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                    </div>
                  </div>
                ))
              );
              })() )}
          </div>

          {/* Payment note */}
          <div className="pt-2 sm:pt-3">
            <div className="p-3 sm:p-4 rounded-xl bg-emerald-500/10 backdrop-blur-sm border border-emerald-500/20">
              <div className="flex items-start gap-2.5 sm:gap-3">
                <AlertCircle className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm text-white/90 leading-relaxed">
                  Pay securely with Mobile Money or card via Paystack. Your bundle is delivered automatically after payment.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Fixed/Sticky Submit Buttons */}
      <div className={cn(
        "fixed bottom-0 left-0 right-0 z-50 sm:sticky sm:bottom-0",
        "bg-gradient-to-t from-neutral-950 via-neutral-950/98 to-neutral-950/90",
        "pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pt-4 sm:pb-4 px-3 sm:px-0",
        "border-t border-neutral-800/50 sm:border-t-0",
        "backdrop-blur-lg sm:backdrop-blur-none",
        "shadow-[0_-4px_20px_rgba(0,0,0,0.5)] sm:shadow-none",
      )}>
        <div className="container mx-auto max-w-3xl">
          <div className="space-y-2 sm:space-y-3">
            {selectedPackage && (
              <div className="flex items-center gap-3 rounded-xl border border-neutral-700/60 bg-neutral-800/90 px-3 py-2.5 sm:hidden">
                <NetworkLogo network={selectedPackage.network} className="w-9 h-9 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-white truncate">{selectedPackage.size}</p>
                  <p className="text-[11px] text-neutral-400 truncate">
                    {isPhoneValid ? phoneNumber : "Enter phone number above"}
                  </p>
                </div>
                <p className="text-sm font-bold text-amber-400 shrink-0">
                  GHS {getPackagePrice(selectedPackage).toFixed(2)}
                </p>
              </div>
            )}

            {/* Paystack Payment Button - Primary */}
            <Button
              onClick={handlePaystackPayment}
              disabled={!isReadyToPay || isProcessingPaystack || submitted}
              className={cn(
                "w-full text-sm sm:text-lg font-semibold",
                "bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800",
                "text-white shadow-lg shadow-emerald-500/30 hover:shadow-xl hover:shadow-emerald-500/40",
                "transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:shadow-lg",
                "rounded-xl border border-emerald-500/20",
                "touch-manipulation min-h-[52px] sm:min-h-[64px] h-auto py-3 sm:py-4",
              )}
            >
              {isProcessingPaystack ? (
                <>
                  <Loader className="mr-2 h-4 w-4 sm:h-5 sm:w-5 animate-spin" />
                  <span className="text-sm sm:text-base">Processing Payment...</span>
                </>
              ) : !isReadyToPay ? (
                <span className="text-sm sm:text-base">Complete steps above to pay</span>
              ) : (() => {
                const guestPrice = getPackagePrice(selectedPackage);
                const paymentAmount = Math.round((guestPrice * 1.02) * 100) / 100;
                return (
                  <span className="flex items-center justify-center gap-1.5 sm:gap-2 flex-wrap">
                    <span className="text-sm sm:text-base">Pay GHS {paymentAmount.toFixed(2)}</span>
                    <span className="text-[10px] sm:text-xs opacity-80">(incl. 2% fee)</span>
                  </span>
                );
              })()}
            </Button>

            {!isReadyToPay && (
              <p className="text-[10px] sm:text-xs text-center text-neutral-400 px-2 leading-relaxed">
                {!isPhoneValid && "Enter phone number • "}
                {!selectedNetwork && "Select network • "}
                {!selectedPackage && "Select a package"}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
    </>
  );
}

