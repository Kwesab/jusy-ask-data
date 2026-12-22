import { useState, useEffect, useCallback } from "react";
import { formatMoney, formatDate } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import Layout from "@/components/Layout";
import {
  Phone,
  AlertCircle,
  UserPlus,
  FileText,
  MapPin,
  Briefcase,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { toast } from "react-toastify";
import { useNavigate } from "react-router-dom";
import { getApiUrl } from "@/utils/api-config";
import { useWalletBalance } from "@/contexts/WalletBalanceContext";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type AFAStatus = "loading" | "none" | "pending" | "approved" | "rejected";

interface AFARegistrationInfo {
  fullName: string;
  phoneNumber: string;
  town: string;
  occupation: string;
  idType: string;
  idNumber: string;
  createdAt: string;
}

interface AFASubmission extends AFARegistrationInfo {
  id: string;
  reference: string;
  status: "pending" | "approved" | "rejected";
  fee_paid: number;
}

const EMPTY_FORM = {
  fullName: "",
  phoneNumber: "",
  town: "",
  occupation: "",
  idNumber: "",
  idType: "Ghana Card",
};

const STATUS_STYLES: Record<AFASubmission["status"], string> = {
  pending: "bg-amber-100 text-amber-800 border-amber-200",
  approved: "bg-emerald-100 text-emerald-800 border-emerald-200",
  rejected: "bg-red-100 text-red-800 border-red-200",
};

export default function AFARegistration() {
  const [user, setUser] = useState<any>(null);
  const [status, setStatus] = useState<AFAStatus>("loading");
  const [registration, setRegistration] = useState<AFARegistrationInfo | null>(null);
  const [submissions, setSubmissions] = useState<AFASubmission[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [registrationData, setRegistrationData] = useState({ ...EMPTY_FORM });
  const [idNumberError, setIdNumberError] = useState<string | null>(null);
  const [isRegistering, setIsRegistering] = useState(false);
  const { balance: liveBalance, isLoading: balanceLoading, refresh: refreshBalance } = useWalletBalance();
  // Live balance preferred; login snapshot only fills the first paint.
  // While the first fetch is in flight show an ellipsis — never 0 or stale.
  const balanceUnknown = liveBalance === null && balanceLoading;
  const shownBalance = liveBalance ?? Number(user?.walletBalance || 0);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const navigate = useNavigate();

  // Admin-set prices: agents and sub-agents pay the agent price, everyone else the customer price.
  const [afaPrices, setAfaPrices] = useState({ customer: 20, agent: 15 });
  useEffect(() => {
    fetch(getApiUrl("/system/config"))
      .then((res) => res.json())
      .then((data) => {
        if (!data?.success) return;
        setAfaPrices({
          customer: Number(data.data?.afaCustomerPrice) || 20,
          agent: Number(data.data?.afaAgentPrice) || 15,
        });
      })
      .catch(() => {});
  }, []);
  const afaRegistrationPrice =
    user?.role === "agent" || user?.role === "sub-agent" ? afaPrices.agent : afaPrices.customer;

  const fetchMyStatus = useCallback(async (showRefreshSpinner = false) => {
    if (showRefreshSpinner) setRefreshing(true);
    const token = localStorage.getItem("token");
    if (!token) {
      setStatus("none");
      if (showRefreshSpinner) setRefreshing(false);
      return;
    }
    try {
      const [meRes, mineRes] = await Promise.all([
        fetch(getApiUrl("/afa/registrations/me"), {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(getApiUrl("/afa/registrations/mine"), {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      const data = await meRes.json().catch(() => ({}));
      const mineData = await mineRes.json().catch(() => ({}));
      const list: AFASubmission[] = Array.isArray(mineData?.data) ? mineData.data : [];
      setSubmissions(list);
      if (list.length === 0) {
        setStatus("none");
        setRegistration(null);
        setShowForm(true);
      } else {
        setShowForm(false);
      }
      if (meRes.ok && data.success) {
        setStatus((data.status as AFAStatus) || "none");
        setRegistration((data.registration as AFARegistrationInfo) || null);
      } else {
        setStatus("none");
        setRegistration(null);
      }
    } catch {
      setStatus("none");
      setRegistration(null);
    } finally {
      if (showRefreshSpinner) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      const parsedUser = JSON.parse(userData);
      setUser(parsedUser);
      setRegistrationData((prev) => ({
        ...prev,
        phoneNumber: parsedUser.phone || "",
      }));
    }
    fetchMyStatus();
  }, [fetchMyStatus]);

  const handleRegistration = async () => {
    if (
      !registrationData.fullName ||
      !registrationData.phoneNumber ||
      !registrationData.town ||
      !registrationData.occupation ||
      !registrationData.idNumber
    ) {
      toast.error("Please fill in all required fields");
      return;
    }

    // Validate Ghana Card format when Ghana Card is selected
    if (registrationData.idType === "Ghana Card") {
      if (!GHANA_CARD_REGEX.test(registrationData.idNumber.trim())) {
        setIdNumberError(
          "Enter a valid Ghana Card number in the format GHA-123456789-0",
        );
        toast.error("Please enter a valid Ghana Card number.");
        return;
      }
      setIdNumberError(null);
    }

    setIsRegistering(true);

    try {
      console.log("💾 Submitting MTN AFA registration request to backend...");

      const afaRequestBody = {
        userId: user?.id,
        fullName: registrationData.fullName,
        phoneNumber: registrationData.phoneNumber,
        town: registrationData.town,
        occupation: registrationData.occupation,
        idNumber: registrationData.idNumber,
        idType: registrationData.idType,
      };

      const afaResponse = await fetch(getApiUrl("/afa/registrations"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify(afaRequestBody),
      });

      if (!afaResponse.ok) {
        let serverMessage = "";
        try {
          const errData = await afaResponse.json();
          serverMessage = errData?.error || "";
        } catch {
          serverMessage = await afaResponse.text().catch(() => "");
        }
        console.error(
          "❌ AFA registration API failed:",
          afaResponse.status,
          serverMessage,
        );
        toast.error(
          serverMessage || `Registration failed (error ${afaResponse.status}). Please try again.`,
        );
        return;
      }

      const afaResult = await afaResponse.json();
      if (!afaResult.success) {
        console.warn("⚠️ AFA registration API returned error:", afaResult.error);
        toast.error(afaResult.error || "Registration failed. Please try again.");
        return;
      }

      setShowConfirmDialog(false);
      setRegistrationData({ ...EMPTY_FORM });
      setIdNumberError(null);
      await fetchMyStatus();
      setShowForm(false);
      // Single source of truth: refresh the shared balance so the sidebar
      // shows the just-debited fee immediately.
      await refreshBalance().catch(() => null);
      toast.success(
        "Registration submitted! An admin will review it shortly. You can register another person anytime.",
      );
    } catch (error) {
      console.error("MTN AFA registration error:", error);
      toast.error("Registration failed. Please try again.");
    } finally {
      setIsRegistering(false);
    }
  };

  const formatPhoneNumber = (value: string) => {
    // Remove all non-digits
    const digits = value.replace(/\D/g, "");

    // Format as Ghana phone number
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
    if (digits.length <= 10)
      return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;

    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 10)}`;
  };

  const GHANA_CARD_REGEX = /^GHA-\d{9}-\d$/i;

  const formatGhanaCard = (value: string) => {
    const upper = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    // Ensure prefix GHA
    let formatted = upper;
    if (!formatted.startsWith("GHA")) {
      formatted = "GHA" + formatted.replace(/^GHA/, "").replace(/^GH/, "").replace(/^G/, "");
    }
    const core = formatted.slice(3); // after GHA
    const digits = core.replace(/\D/g, "").slice(0, 10); // 9 + 1 check digit

    const firstBlock = digits.slice(0, 9);
    const lastDigit = digits.slice(9, 10);

    if (!firstBlock && !lastDigit) return "GHA-";
    if (!lastDigit && firstBlock.length <= 9) {
      return `GHA-${firstBlock}`;
    }
    return `GHA-${firstBlock}-${lastDigit}`;
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatPhoneNumber(e.target.value);
    if (formatted.replace(/\s/g, "").length <= 10) {
      setRegistrationData((prev) => ({
        ...prev,
        phoneNumber: formatted,
      }));
    }
  };

  const reg = registration || registrationData;

  if (status === "loading") {
    return (
      <Layout user={user}>
        <div className="min-h-screen bg-gradient-to-br from-neutral-50 via-white to-neutral-50 flex items-center justify-center">
          <div className="text-center">
            <Loader2 className="w-12 h-12 animate-spin text-amber-600 mx-auto mb-4" />
            <p className="text-neutral-600">Checking registration status...</p>
          </div>
        </div>
      </Layout>
    );
  }

  if (!showForm && submissions.length > 0) {
    return (
      <Layout user={user}>
        <div className="min-h-screen bg-gradient-to-br from-neutral-50 via-white to-neutral-50">
          <div className="container mx-auto px-4 py-10 md:py-14">
            <div className="max-w-3xl mx-auto">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-extrabold text-neutral-900">
                    My AFA registrations
                  </h1>
                  <p className="text-neutral-600 mt-1">
                    Submitted for yourself or others. {formatMoney(afaRegistrationPrice)} per registration.
                  </p>
                </div>
                <button
                  onClick={() => { setRegistrationData({ ...EMPTY_FORM }); setIdNumberError(null); setShowForm(true); }}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg transition-all whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4" />
                  Register another person
                </button>
              </div>

              <div className="space-y-4">
                {submissions.map((sub) => (
                  <div key={sub.id} className="bg-white rounded-xl border border-neutral-200 p-5 sm:p-6 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-bold text-neutral-900">{sub.fullName || "Unnamed"}</p>
                        <p className="text-sm text-neutral-500">{sub.phoneNumber} · {sub.town}</p>
                      </div>
                      <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold border ${STATUS_STYLES[sub.status]}`}>
                        {sub.status === "pending" ? "Pending review" : sub.status === "approved" ? "Approved" : "Not approved"}
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
                      <div><dt className="text-neutral-500 text-xs">Fee paid</dt><dd className="font-medium">{formatMoney(Number(sub.fee_paid || 0))}</dd></div>
                      <div><dt className="text-neutral-500 text-xs">ID</dt><dd className="font-medium">{sub.idNumber || "-"}</dd></div>
                      <div className="col-span-2"><dt className="text-neutral-500 text-xs">Submitted</dt><dd className="font-medium">{sub.createdAt ? formatDate(sub.createdAt) : "-"}</dd></div>
                    </dl>
                    {sub.status === "rejected" && (
                      <p className="mt-3 text-sm text-neutral-600">
                        Not approved. The fee was refunded to your wallet. Contact admin for details, or submit again with corrected details.
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-6 text-center">
                <button
                  onClick={() => fetchMyStatus(true)}
                  disabled={refreshing}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 font-medium rounded-lg transition-all text-sm disabled:opacity-50"
                >
                  {refreshing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  Refresh statuses
                </button>
              </div>
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  // New submissions start on the form; existing submitters land on the list above.
  return (
    <Layout user={user}>
      <div className="min-h-screen bg-gradient-to-br from-neutral-50 via-white to-neutral-50">
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto px-4 py-5">
            <h1 className="text-2xl font-bold text-neutral-900">MTN AFA registration</h1>
            <p className="mt-1 text-sm text-neutral-500">
              Register yourself or someone else. {formatMoney(afaRegistrationPrice)} per person, tracked to approval.
            </p>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">
          {submissions.length > 0 && (
            <button
              onClick={() => setShowForm(false)}
              className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-neutral-600 hover:text-neutral-900"
            >
              ← Back to my registrations
            </button>
          )}

          {/* Registration Form */}
          <div className="grid lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2">
              <div className="bg-white rounded-xl border border-neutral-200/60 p-6 sm:p-8 shadow-sm">

                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label
                        htmlFor="fullName"
                        className="flex items-center gap-2 text-sm font-medium text-neutral-900"
                      >
                        <FileText className="w-4 h-4" />
                        Full Name *
                      </Label>
                      <Input
                        id="fullName"
                        placeholder="John Doe"
                        value={registrationData.fullName}
                        onChange={(e) =>
                          setRegistrationData({
                            ...registrationData,
                            fullName: e.target.value,
                          })
                        }
                        className="border-neutral-300 focus:border-amber-500 focus:ring-amber-500"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label
                        htmlFor="regPhoneNumber"
                        className="flex items-center gap-2 text-sm font-medium text-neutral-900"
                      >
                        <Phone className="w-4 h-4" />
                        Phone Number *
                      </Label>
                      <Input
                        id="regPhoneNumber"
                        placeholder="024 123 4567"
                        value={registrationData.phoneNumber}
                        onChange={handlePhoneChange}
                        className="border-neutral-300 focus:border-amber-500 focus:ring-amber-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label
                        htmlFor="town"
                        className="flex items-center gap-2 text-sm font-medium text-neutral-900"
                      >
                        <MapPin className="w-4 h-4" />
                        Town/City *
                      </Label>
                      <Input
                        id="town"
                        placeholder="Accra"
                        value={registrationData.town}
                        onChange={(e) =>
                          setRegistrationData({
                            ...registrationData,
                            town: e.target.value,
                          })
                        }
                        className="border-neutral-300 focus:border-amber-500 focus:ring-amber-500"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label
                        htmlFor="occupation"
                        className="flex items-center gap-2 text-sm font-medium text-neutral-900"
                      >
                        <Briefcase className="w-4 h-4" />
                        Occupation *
                      </Label>
                      <Input
                        id="occupation"
                        placeholder="Teacher"
                        value={registrationData.occupation}
                        onChange={(e) =>
                          setRegistrationData({
                            ...registrationData,
                            occupation: e.target.value,
                          })
                        }
                        className="border-neutral-300 focus:border-amber-500 focus:ring-amber-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="idType" className="text-sm font-medium text-neutral-900">
                        ID Type *
                      </Label>
                      <Input
                        id="idType"
                        value="Ghana Card"
                        disabled
                        className="border-neutral-300 bg-neutral-100 text-neutral-700"
                      />
                      <p className="text-xs text-neutral-500 mt-1">
                        Currently, only Ghana Card is accepted for MTN AFA registration.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="idNumber" className="text-sm font-medium text-neutral-900">
                        ID Number *
                      </Label>
                      <Input
                        id="idNumber"
                        placeholder={
                          registrationData.idType === "Ghana Card"
                            ? "GHA-123456789-0"
                            : "Enter ID number"
                        }
                        value={registrationData.idNumber}
                        onChange={(e) => {
                          const raw = e.target.value;
                          let nextValue = raw;

                          if (registrationData.idType === "Ghana Card") {
                            nextValue = formatGhanaCard(raw);
                          }

                          setRegistrationData({
                            ...registrationData,
                            idNumber: nextValue,
                          });

                          if (
                            registrationData.idType === "Ghana Card" &&
                            nextValue.trim() &&
                            !GHANA_CARD_REGEX.test(nextValue.trim())
                          ) {
                            setIdNumberError(
                              "Format should be GHA-123456789-0 (GHA + 9 digits + 1 check digit)",
                            );
                          } else {
                            setIdNumberError(null);
                          }
                        }}
                        className={`border-neutral-300 focus:border-amber-500 focus:ring-amber-500 ${
                          idNumberError ? "border-red-500 focus:border-red-500 focus:ring-red-500" : ""
                        }`}
                      />
                      {registrationData.idType === "Ghana Card" && (
                        <p className="text-xs text-neutral-500 mt-1">
                          Use your Ghana Card number in the format{" "}
                          <span className="font-mono font-semibold">GHA-123456789-0</span>.
                        </p>
                      )}
                      {idNumberError && (
                        <p className="text-xs text-red-600 mt-1">{idNumberError}</p>
                      )}
                    </div>
                  </div>

                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                    <h4 className="font-semibold text-blue-900 mb-2">
                      Important notes:
                    </h4>
                    <ul className="text-sm text-blue-800 space-y-1">
                      <li>
                        • Your information will be securely stored and used only
                        for MTN AFA service verification
                      </li>
                      <li>
                        • This registration is required by telecom regulations
                      </li>
                      <li>
                        • One active registration per person. The same phone or
                        Ghana Card can't be submitted twice
                      </li>
                      <li>• Rejected applications are refunded to your wallet</li>
                    </ul>
                  </div>

                  <button
                    onClick={() => setShowConfirmDialog(true)}
                    disabled={
                      !registrationData.fullName ||
                      !registrationData.phoneNumber ||
                      !registrationData.town ||
                      !registrationData.occupation ||
                      !registrationData.idNumber
                    }
                    className="w-full bg-amber-600 hover:bg-amber-700 text-white font-semibold py-3 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    Register for MTN AFA
                  </button>
                </div>
              </div>
            </div>

            {/* Registration Summary Sidebar */}
            <div className="lg:col-span-1">
              <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm sticky top-8">
                <h3 className="text-lg font-bold text-neutral-900 mb-6">
                  Registration summary
                </h3>

                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 mb-6">
                  <div className="text-3xl font-extrabold text-emerald-600">
                    {formatMoney(afaRegistrationPrice)}
                  </div>
                  <p className="text-sm text-emerald-800 mt-1">
                    One-time registration fee
                  </p>
                  {(user?.role === "agent" || user?.role === "sub-agent") && (
                    <p className="text-xs text-emerald-700 mt-2 font-medium">
                      ✓ Special rate for agents/sub-agents
                    </p>
                  )}
                </div>

                <div className="space-y-3">
                  <div className="flex justify-between text-sm">
                    <span className="text-neutral-600">Current balance:</span>
                    <span className="font-medium text-neutral-900">
                      {balanceUnknown ? "…" : `${formatMoney(shownBalance)}`}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-neutral-600">Registration fee:</span>
                    <span className="font-medium text-red-600">
                      -{formatMoney(afaRegistrationPrice)}
                    </span>
                  </div>
                  <hr className="border-neutral-200" />
                  <div className="flex justify-between font-semibold text-base">
                    <span className="text-neutral-900">Balance after:</span>
                    <span
                      className={
                        shownBalance - afaRegistrationPrice >= 0
                          ? "text-emerald-600"
                          : "text-red-600"
                      }
                    >
                      GHS{" "}
                      {(shownBalance - afaRegistrationPrice).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Confirmation Dialog */}
        <Dialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-amber-600" />
                <span>Confirm registration</span>
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4">
              <p className="text-sm text-neutral-600">
                Please confirm your MTN AFA registration details:
              </p>

              <div className="bg-neutral-50 rounded-lg p-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-neutral-600">Name:</span>
                  <span className="font-medium text-neutral-900">
                    {registrationData.fullName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Phone:</span>
                  <span className="font-medium text-neutral-900">
                    {registrationData.phoneNumber}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Town:</span>
                  <span className="font-medium text-neutral-900">{registrationData.town}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Registration fee:</span>
                  <span className="font-medium text-red-600">
                    {formatMoney(afaRegistrationPrice)}
                  </span>
                </div>
              </div>
            </div>

            <DialogFooter>
              <button
                type="button"
                onClick={() => setShowConfirmDialog(false)}
                disabled={isRegistering}
                className="px-4 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleRegistration}
                disabled={isRegistering}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                {isRegistering ? "Registering..." : "Confirm Registration"}
              </button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </Layout>
  );
}

