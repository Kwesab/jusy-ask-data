import { useState, useEffect, useRef } from "react";
import { formatMoney } from "@/lib/format";
import { notify } from "@/components/app/notify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import AdminLayout from "@/components/AdminLayout";
import { Link } from "react-router-dom";
import {
  Search,
  Copy,
  RefreshCw,
  UserCheck,
  Phone,
  MapPin,
  Briefcase,
  CreditCard,
  Users,
  DollarSign,
  Clock,
  CheckCircle,
  Settings,
  Check,
  XCircle,
  Loader2,
  CloudDownload,
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { getApiUrl } from "@/utils/api-config";
import { cn } from "@/lib/utils";
import { toast } from "react-toastify";

interface AFARegistration {
  id: string;
  userId: string;
  fullName: string;
  phoneNumber: string;
  town: string;
  occupation: string;
  idNumber: string;
  idType: string;
  registrationFee: number;
  createdAt: string;
  status?: "pending" | "completed" | "rejected";
  providerReference?: string | null;
}

interface RegistrationStatus {
  id: string;
  copiedAt: number;
  completedAt?: number;
  isCompleted: boolean;
}

export default function AdminAFARegistrations() {
  const [user, setUser] = useState<any>(null);
  const [registrations, setRegistrations] = useState<AFARegistration[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSyncingProvider, setIsSyncingProvider] = useState(false);
  const [copiedRegistrations, setCopiedRegistrations] = useState<string[]>([]);
  const [registrationStatuses, setRegistrationStatuses] = useState<
    RegistrationStatus[]
  >([]);
  const [autoCompleteMinutes, setAutoCompleteMinutes] = useState(10);
  const [showTimerSettings, setShowTimerSettings] = useState(false);
  const [showRegistrationDetails, setShowRegistrationDetails] = useState(false);
  const [selectedRegistration, setSelectedRegistration] =
    useState<AFARegistration | null>(null);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<AFARegistration | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [recentlyApprovedIds, setRecentlyApprovedIds] = useState<Set<string>>(new Set());
  const [recentlyRejectedIds, setRecentlyRejectedIds] = useState<Set<string>>(new Set());
  const timersRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  useEffect(() => {
    // Get admin user from localStorage
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }

    // Load timer settings
    const savedMinutes = localStorage.getItem("afaAutoCompleteMinutes");
    if (savedMinutes) {
      setAutoCompleteMinutes(parseInt(savedMinutes, 10));
    }

    // Load registration statuses
    const savedStatuses = localStorage.getItem("afaRegistrationStatuses");
    if (savedStatuses) {
      const statuses: RegistrationStatus[] = JSON.parse(savedStatuses);
      setRegistrationStatuses(statuses);

      // Restart timers for non-completed copied registrations
      const now = Date.now();
      statuses.forEach((status) => {
        if (!status.isCompleted && status.copiedAt) {
          const timeElapsed = now - status.copiedAt;
          const timeRemaining = autoCompleteMinutes * 60 * 1000 - timeElapsed;

          if (timeRemaining > 0) {
            startCompletionTimer(status.id, timeRemaining);
          } else {
            // Auto-complete if time has already passed
            markAsCompleted(status.id);
          }
        }
      });
    }

    loadRegistrations();
  }, []);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  // Refresh countdown displays. Ten seconds is plenty — these count down
  // minutes, and ticking every second re-renders the whole list for nothing.
  useEffect(() => {
    const interval = setInterval(() => {
      // Force re-render to update countdown displays
      setRegistrationStatuses((prev) => [...prev]);
    }, 10000);

    return () => clearInterval(interval);
  }, []);

  const startCompletionTimer = (
    registrationId: string,
    delay: number = autoCompleteMinutes * 60 * 1000,
  ) => {
    // Clear existing timer if any
    const existingTimer = timersRef.current.get(registrationId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    // Start new timer
    const timer = setTimeout(() => {
      markAsCompleted(registrationId);
      timersRef.current.delete(registrationId);
    }, delay);

    timersRef.current.set(registrationId, timer);
  };

  const markAsCompleted = (registrationId: string) => {
    const now = Date.now();
    setRegistrationStatuses((prev) => {
      const updated = prev.map((status) =>
        status.id === registrationId
          ? { ...status, completedAt: now, isCompleted: true }
          : status,
      );

      // Save to localStorage
      localStorage.setItem("afaRegistrationStatuses", JSON.stringify(updated));
      return updated;
    });

    // Remove from copied list
    setCopiedRegistrations((prev) =>
      prev.filter((id) => id !== registrationId),
    );
  };

  const saveTimerSettings = (minutes: number) => {
    setAutoCompleteMinutes(minutes);
    localStorage.setItem("afaAutoCompleteMinutes", minutes.toString());

    // Update existing timers
    registrationStatuses.forEach((status) => {
      if (!status.isCompleted && status.copiedAt) {
        const timeElapsed = Date.now() - status.copiedAt;
        const newTimeRemaining = minutes * 60 * 1000 - timeElapsed;

        if (newTimeRemaining > 0) {
          startCompletionTimer(status.id, newTimeRemaining);
        } else {
          markAsCompleted(status.id);
        }
      }
    });
  };

  const getRegistrationStatus = (
    registrationId: string,
  ): RegistrationStatus | null => {
    return registrationStatuses.find((s) => s.id === registrationId) || null;
  };

  const getRemainingTime = (registrationId: string): number => {
    const status = getRegistrationStatus(registrationId);
    if (!status || status.isCompleted) return 0;

    const timeElapsed = Date.now() - status.copiedAt;
    const totalTime = autoCompleteMinutes * 60 * 1000;
    return Math.max(0, totalTime - timeElapsed);
  };

  const formatRemainingTime = (ms: number): string => {
    const minutes = Math.floor(ms / (1000 * 60));
    const seconds = Math.floor((ms % (1000 * 60)) / 1000);
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  };

  const loadRegistrations = async () => {
    setIsLoading(true);
    try {
      // Try to fetch from API first
      const response = await fetch(
        getApiUrl("/afa/admin/registrations"),
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );

      if (response.ok) {
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const data = await response.json();
          if (data.success && Array.isArray(data.data)) {
            // Transform API shape into AFARegistration[]
            const mapped: AFARegistration[] = data.data.map((row: any) => {
              const meta = row.metadata?.afa || {};
              const provider = row.metadata?.afa_provider || {};
              return {
                id: row.id,
                userId: row.user_id,
                fullName:
                  meta.fullName ||
                  (row.first_name && row.last_name
                    ? `${row.first_name} ${row.last_name}`
                    : "Unknown Name"),
                phoneNumber: meta.phoneNumber || row.phone || "N/A",
                town: meta.town || "N/A",
                occupation: meta.occupation || "N/A",
                idNumber: meta.idNumber || "N/A",
                idType: meta.idType || "Ghana Card",
                registrationFee: Number(row.amount || 0),
                createdAt: row.created_at,
                status: row.status || "pending",
                providerReference: provider.reference || null,
              };
            });
            setRegistrations(mapped);
            console.log(
              `Loaded ${mapped.length} AFA registrations from API`,
            );
            return;
          }
        } else {
          console.warn("AFA registrations API returned non-JSON response");
        }
      } else {
        console.warn(
          `AFA registrations API responded with status: ${response.status}`,
        );
      }

      // Never invent registrations from browser storage.
      notify.error("Couldn't load AFA registrations. Refresh to try again.");
      setRegistrations([]);
    } catch (error) {
      console.error("Error loading AFA registrations:", error);
      setRegistrations([]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopyRegistration = async (registration: AFARegistration) => {
    // Format as requested: Name: Albert Prah, Phone: etc
    const copyText = `Name: ${registration.fullName}\nPhone: ${registration.phoneNumber}\nTown: ${registration.town}\nOccupation: ${registration.occupation}\nID: ${registration.idType} - ${registration.idNumber}`;

    let copySuccess = false;

    // Method 1: Try modern Clipboard API
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(copyText);
        copySuccess = true;
      }
    } catch (error) {
      console.warn("Clipboard API failed, trying fallback method");
    }

    // Method 2: Fallback using textarea (works in more environments)
    if (!copySuccess) {
      try {
        const textArea = document.createElement("textarea");
        textArea.value = copyText;
        textArea.style.position = "absolute";
        textArea.style.left = "-9999px";
        textArea.style.top = "-9999px";
        textArea.style.opacity = "0";
        textArea.style.pointerEvents = "none";
        textArea.setAttribute("readonly", "");
        textArea.setAttribute("contenteditable", "true");

        document.body.appendChild(textArea);

        // Select the text
        if (navigator.userAgent.match(/ipad|ipod|iphone/i)) {
          // iOS specific selection
          textArea.contentEditable = "true";
          textArea.readOnly = false;
          const range = document.createRange();
          range.selectNodeContents(textArea);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          textArea.setSelectionRange(0, 999999);
        } else {
          textArea.select();
          textArea.setSelectionRange(0, 999999);
        }

        // Execute copy command
        copySuccess = document.execCommand("copy");
        document.body.removeChild(textArea);
      } catch (error) {
        console.error("Fallback copy method failed:", error);
      }
    }

    // Method 3: Final fallback - show text in prompt for manual copy
    if (!copySuccess) {
      notify.error("Couldn't copy automatically. Select the text and copy it yourself.");
      // Still mark as "copied" for UI feedback
      copySuccess = true;
    }

    if (copySuccess) {
      const now = Date.now();
      setCopiedRegistrations([...copiedRegistrations, registration.id]);
      console.log(`AFA registration copied:`, copyText);

      // Update registration status
      const newStatus: RegistrationStatus = {
        id: registration.id,
        copiedAt: now,
        isCompleted: false,
      };

      setRegistrationStatuses((prev) => {
        const updated = prev.filter((s) => s.id !== registration.id);
        updated.push(newStatus);
        localStorage.setItem(
          "afaRegistrationStatuses",
          JSON.stringify(updated),
        );
        return updated;
      });

      // Start completion timer
      startCompletionTimer(registration.id);

      // Remove from copied list after 5 seconds (visual feedback)
      setTimeout(() => {
        setCopiedRegistrations((prev) =>
          prev.filter((id) => id !== registration.id),
        );
      }, 5000);
    }
  };

  const handleBulkCopy = async () => {
    const copyText = filteredRegistrations
      .map(
        (reg) =>
          `Name: ${reg.fullName}\nPhone: ${reg.phoneNumber}\nTown: ${reg.town}\nOccupation: ${reg.occupation}\nID: ${reg.idType} - ${reg.idNumber}`,
      )
      .join("\n\n---\n\n");

    let copySuccess = false;

    // Method 1: Try modern Clipboard API
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(copyText);
        copySuccess = true;
      }
    } catch (error) {
      console.warn("Clipboard API failed for bulk copy, trying fallback");
    }

    // Method 2: Fallback using textarea
    if (!copySuccess) {
      try {
        const textArea = document.createElement("textarea");
        textArea.value = copyText;
        textArea.style.position = "absolute";
        textArea.style.left = "-9999px";
        textArea.style.top = "-9999px";
        textArea.style.opacity = "0";
        textArea.style.pointerEvents = "none";
        textArea.setAttribute("readonly", "");

        document.body.appendChild(textArea);
        textArea.select();
        textArea.setSelectionRange(0, 999999);

        copySuccess = document.execCommand("copy");
        document.body.removeChild(textArea);
      } catch (error) {
        console.error("Fallback bulk copy method failed:", error);
      }
    }

    // Method 3: Final fallback - show in prompt
    if (!copySuccess) {
      notify.error("Couldn't copy automatically. Select the text and copy it yourself.");
      // Still mark as success for UI feedback
      copySuccess = true;
    }

    if (copySuccess) {
      // Mark all as copied
      setCopiedRegistrations(filteredRegistrations.map((reg) => reg.id));

      notify.success(`${filteredRegistrations.length} AFA registrations copied successfully!`);

      // Clear copied status after 5 seconds
      setTimeout(() => {
        setCopiedRegistrations([]);
      }, 5000);
    }
  };

  const handleApprove = async (registration: AFARegistration) => {
    setActionLoadingId(registration.id);
    try {
      const res = await fetch(
        getApiUrl(`/afa/admin/registrations/${registration.id}/approve`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setShowRegistrationDetails(false);
        setSelectedRegistration(null);
        setRegistrations((prev) =>
          prev.map((r) =>
            r.id === registration.id ? { ...r, status: "completed" as const } : r,
          ),
        );
        setRecentlyApprovedIds((s) => new Set(s).add(registration.id));
        setTimeout(() => {
          setRecentlyApprovedIds((prev) => {
            const next = new Set(prev);
            next.delete(registration.id);
            return next;
          });
        }, 3000);
        toast.success(
          data?.data?.providerReference
            ? `Approved and sent to provider (ref ${data.data.providerReference}).`
            : "AFA registration approved and sent to provider.",
        );
        await loadRegistrations();
      } else {
        toast.error(data.error || "Failed to approve registration");
      }
    } catch (e) {
      toast.error("Network error. Please try again.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleSyncProvider = async () => {
    setIsSyncingProvider(true);
    try {
      const res = await fetch(getApiUrl("/afa/admin/reconcile-provider"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const c = data.counts || {};
        toast.success(
          `Provider sync done: ${c.approved || 0} approved, ${c.rejected || 0} rejected (${c.refunded || 0} refunded), ${c.skipped || 0} unchanged.`,
        );
        await loadRegistrations();
      } else {
        toast.error(data.error || "Provider sync failed");
      }
    } catch (e) {
      toast.error("Network error. Please try again.");
    } finally {
      setIsSyncingProvider(false);
    }
  };

  const openRejectDialog = (registration: AFARegistration) => {    setRejectTarget(registration);
    setRejectReason("");
    setShowRejectDialog(true);
  };

  const handleRejectConfirm = async () => {
    if (!rejectTarget) return;
    setActionLoadingId(rejectTarget.id);
    try {
      const res = await fetch(
        getApiUrl(`/afa/admin/registrations/${rejectTarget.id}/reject`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({ reason: rejectReason.trim() || undefined }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setShowRejectDialog(false);
        setRejectTarget(null);
        setRejectReason("");
        setShowRegistrationDetails(false);
        setSelectedRegistration(null);
        setRegistrations((prev) =>
          prev.map((r) =>
            r.id === rejectTarget.id ? { ...r, status: "rejected" as const } : r,
          ),
        );
        setRecentlyRejectedIds((s) => new Set(s).add(rejectTarget.id));
        setTimeout(() => {
          setRecentlyRejectedIds((prev) => {
            const next = new Set(prev);
            next.delete(rejectTarget.id);
            return next;
          });
        }, 3000);
        toast.success("AFA registration rejected. Registration fee refunded to user.");
        await loadRegistrations();
      } else {
        toast.error(data.error || "Failed to reject registration");
      }
    } catch (e) {
      toast.error("Network error. Please try again.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const filteredRegistrations = registrations.filter((reg) => {
    const matchesSearch =
      reg.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      reg.phoneNumber.includes(searchQuery) ||
      reg.town.toLowerCase().includes(searchQuery.toLowerCase()) ||
      reg.occupation.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSearch;
  });

  const stats = {
    totalRegistrations: registrations.length,
    totalRevenue: registrations.reduce(
      (sum, reg) => sum + reg.registrationFee,
      0,
    ),
    recentRegistrations: registrations.filter((reg) => {
      const regDate = new Date(reg.createdAt);
      const today = new Date();
      const diffTime = Math.abs(today.getTime() - regDate.getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      return diffDays <= 7;
    }).length,
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString("en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Hero Header */}
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="inline-block rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-600 mb-2">
                  AFA Registrations
                </div>
                <h1 className="text-xl font-bold text-neutral-900">
                  MTN AFA Registrations
                </h1>
                <p className="text-sm text-neutral-500 mt-1">
                  View and manage MTN AFA customer registrations
                </p>
              </div>
              <div className="flex gap-3 flex-wrap">
                <Button
                  variant="outline"
                  onClick={() => setShowTimerSettings(true)}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
                >
                  <Clock className="w-4 h-4 mr-2" />
                  Timer ({autoCompleteMinutes}m)
                </Button>
                <Button
                  variant="outline"
                  onClick={loadRegistrations}
                  disabled={isLoading}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
                >
                  <RefreshCw
                    className={`w-4 h-4 mr-2 ${isLoading ? "animate-spin" : ""}`}
                  />
                  {isLoading ? "Loading..." : "Refresh"}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleSyncProvider}
                  disabled={isSyncingProvider}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
                  title="Sync with provider"
                >
                  <CloudDownload
                    className={`w-4 h-4 mr-2 ${isSyncingProvider ? "animate-spin" : ""}`}
                  />
                  {isSyncingProvider ? "Syncing..." : "Sync provider"}
                </Button>
                {filteredRegistrations.length > 0 && (
                  <Button 
                    onClick={handleBulkCopy}
                    className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                  >
                    <Copy className="w-4 h-4 mr-2" />
                    Copy All ({filteredRegistrations.length})
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">

          <div className="mb-8">
            <p className="text-sm text-neutral-500">
              AFA registration prices are set in 
              <Link to="/admin/system-config?tab=pricing" className="font-semibold text-neutral-900 underline underline-offset-2">
                System Config, Pricing
              </Link>
              .
            </p>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-6 mb-8">
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="p-2 md:flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <Users className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total registrations
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.totalRegistrations}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="p-2 md:flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                    <DollarSign className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Registration revenue
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-emerald-600">
                    {formatMoney(stats.totalRevenue)}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="p-2 md:flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <UserCheck className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    This week
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.recentRegistrations}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Search */}
          <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm mb-8">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-neutral-400" />
              <Input
                placeholder="Search by name, phone, town, or occupation..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 border-neutral-300"
              />
            </div>
          </div>

          {/* Registrations List */}
          <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm">
            <div className="p-6 border-b border-neutral-200">
              <h2 className="text-xl font-bold text-neutral-900">
                AFA Registrations ({filteredRegistrations.length})
              </h2>
            </div>
            
            <div className="p-6">
              {filteredRegistrations.length === 0 ? (
                <div className="text-center py-12">
                  <UserCheck className="w-12 h-12 text-neutral-400 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold text-neutral-900 mb-2">
                    No registrations
                  </h3>
                  <p className="text-sm text-neutral-500">
                    {registrations.length === 0
                      ? "No customers have registered for MTN AFA yet"
                      : "No registrations match your search criteria"}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredRegistrations.map((registration) => {
                    const status = getRegistrationStatus(registration.id);
                    const isCompleted = status?.isCompleted || false;
                    const remainingTime = getRemainingTime(registration.id);

                    const justApproved = recentlyApprovedIds.has(registration.id);
                    const justRejected = recentlyRejectedIds.has(registration.id);
                    return (
                      <div
                        key={registration.id}
                        className={cn(
                          "border rounded-xl p-4 transition-all duration-300",
                          justApproved && "border-emerald-400 bg-emerald-50/60 shadow-sm shadow-emerald-200/50",
                          justRejected && "border-red-300 bg-red-50/60 shadow-sm shadow-red-200/50",
                          !justApproved && !justRejected && "border-neutral-200 hover:bg-neutral-50",
                        )}
                      >
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 mb-2">
                              <h3 className="text-base font-bold text-neutral-900">
                                {registration.fullName}
                              </h3>
                              {registration.status === "pending" && (
                                <Badge className="bg-amber-100 text-amber-700 text-xs border-0">
                                  Pending
                                </Badge>
                              )}
                              {registration.status === "completed" && (
                                <Badge className="bg-emerald-100 text-emerald-700 text-xs border-0">
                                  <CheckCircle className="w-3 h-3 mr-1" />
                                  Approved
                                </Badge>
                              )}
                              {registration.status === "rejected" && (
                                <Badge className="bg-red-100 text-red-700 text-xs border-0">
                                  <XCircle className="w-3 h-3 mr-1" />
                                  Rejected
                                </Badge>
                              )}
                              {copiedRegistrations.includes(registration.id) && (
                                <Badge className="bg-blue-100 text-blue-700 text-xs border-0">
                                  Copied!
                                </Badge>
                              )}
                              {isCompleted && (
                                <Badge className="bg-emerald-100 text-emerald-700 text-xs border-0">
                                  <CheckCircle className="w-3 h-3 mr-1" />
                                  Completed
                                </Badge>
                              )}
                              {status && !isCompleted && remainingTime > 0 && (
                                <Badge className="bg-amber-100 text-amber-700 text-xs border-0">
                                  <Clock className="w-3 h-3 mr-1" />
                                  {formatRemainingTime(remainingTime)}
                                </Badge>
                              )}
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-neutral-500">
                              <div className="flex items-center gap-2">
                                <Phone className="w-3 h-3 flex-shrink-0" />
                                <span className="truncate">{registration.phoneNumber}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <MapPin className="w-3 h-3 flex-shrink-0" />
                                <span className="truncate">{registration.town}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <Briefcase className="w-3 h-3 flex-shrink-0" />
                                <span className="truncate">{registration.occupation}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <CreditCard className="w-3 h-3 flex-shrink-0" />
                                <span className="truncate">
                                  {registration.idType}: {registration.idNumber}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                            <div className="text-right sm:text-left">
                              <p className="font-extrabold text-lg text-neutral-900 mb-1">
                                {formatMoney(registration.registrationFee)}
                              </p>
                              <p className="text-xs text-neutral-500">
                                {formatDate(registration.createdAt)}
                              </p>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {registration.status === "pending" && (
                                <>
                                  <Button
                                    size="sm"
                                    onClick={() => handleApprove(registration)}
                                    disabled={actionLoadingId === registration.id}
                                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                                  >
                                    {actionLoadingId === registration.id ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <>
                                        <Check className="w-4 h-4 mr-1" />
                                        Approve
                                      </>
                                    )}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openRejectDialog(registration)}
                                    disabled={actionLoadingId !== null}
                                    className="border-red-300 text-red-700 hover:bg-red-50"
                                  >
                                    <XCircle className="w-4 h-4 mr-1" />
                                    Reject
                                  </Button>
                                </>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSelectedRegistration(registration);
                                  setShowRegistrationDetails(true);
                                }}
                                className="border-neutral-300 hover:bg-neutral-50"
                              >
                                View details
                              </Button>
                              <Button
                                size="sm"
                                onClick={() =>
                                  handleCopyRegistration(registration)
                                }
                                className={
                                  copiedRegistrations.includes(registration.id)
                                    ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                                    : "bg-blue-600 hover:bg-blue-700 text-white"
                                }
                              >
                                <Copy className="w-4 h-4 mr-1" />
                                {copiedRegistrations.includes(registration.id)
                                  ? "Copied!"
                                  : "Copy"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Registration Details Modal */}
          <Dialog
            open={showRegistrationDetails}
            onOpenChange={setShowRegistrationDetails}
          >
            <DialogContent className="sm:max-w-lg rounded-xl border border-neutral-200">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">AFA Registration Details</DialogTitle>
              </DialogHeader>

              {selectedRegistration && (
                <div className="space-y-4">
                  <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200">
                    <h3 className="font-bold text-lg mb-4 text-neutral-900">
                      {selectedRegistration.fullName}
                    </h3>
                    <div className="space-y-3 text-sm">
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500">Phone:</span>
                        <span className="font-semibold text-neutral-900">
                          {selectedRegistration.phoneNumber}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500">Town:</span>
                        <span className="font-semibold text-neutral-900">
                          {selectedRegistration.town}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500">Occupation:</span>
                        <span className="font-semibold text-neutral-900">
                          {selectedRegistration.occupation}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500">ID Type:</span>
                        <span className="font-semibold text-neutral-900">
                          {selectedRegistration.idType}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500">ID Number:</span>
                        <span className="font-semibold text-neutral-900">
                          {selectedRegistration.idNumber}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500">
                          Registration fee:
                        </span>
                        <span className="font-extrabold text-emerald-600">
                          {formatMoney(selectedRegistration.registrationFee)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500">
                          Registration date:
                        </span>
                        <span className="font-semibold text-neutral-900">
                          {formatDate(selectedRegistration.createdAt)}
                        </span>
                      </div>
                      {selectedRegistration.providerReference && (
                        <div className="flex justify-between items-center">
                          <span className="text-neutral-500">
                            Provider ref:
                          </span>
                          <span className="font-mono font-semibold text-neutral-900">
                            {selectedRegistration.providerReference}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {selectedRegistration.status === "pending" && (
                      <>
                        <Button
                          onClick={() => handleApprove(selectedRegistration)}
                          disabled={actionLoadingId === selectedRegistration.id}
                          className="flex-1 min-w-[120px] bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          {actionLoadingId === selectedRegistration.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <>
                              <Check className="w-4 h-4 mr-2" />
                              Approve
                            </>
                          )}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setShowRegistrationDetails(false);
                            openRejectDialog(selectedRegistration);
                          }}
                          disabled={actionLoadingId !== null}
                          className="flex-1 min-w-[120px] border-red-300 text-red-700 hover:bg-red-50"
                        >
                          <XCircle className="w-4 h-4 mr-2" />
                          Reject
                        </Button>
                      </>
                    )}
                    <Button
                      onClick={() => handleCopyRegistration(selectedRegistration)}
                      className="flex-1 min-w-[120px] bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                    >
                      <Copy className="w-4 h-4 mr-2" />
                      Copy
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>

          {/* Reject confirmation dialog */}
          <Dialog
            open={showRejectDialog}
            onOpenChange={(open) => {
              setShowRejectDialog(open);
              if (!open) {
                setRejectTarget(null);
                setRejectReason("");
              }
            }}
          >
            <DialogContent className="sm:max-w-md rounded-xl border border-neutral-200">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">Reject AFA registration</DialogTitle>
              </DialogHeader>
              {rejectTarget && (
                <div className="space-y-4">
                  <p className="text-sm text-neutral-600">
                    Reject <strong>{rejectTarget.fullName}</strong>? The registration fee (GHS{" "}
                    {rejectTarget.registrationFee.toFixed(2)}) will be refunded to their wallet.
                  </p>
                  <div className="space-y-2">
                    <Label htmlFor="reject-reason" className="text-sm font-medium">
                      Reason (optional)
                    </Label>
                    <Textarea
                      id="reject-reason"
                      placeholder="e.g. Invalid ID, duplicate registration..."
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      className="min-h-[80px] resize-y border-neutral-300"
                    />
                  </div>
                </div>
              )}
              <DialogFooter className="border-t border-neutral-200 pt-4 gap-2 sm:gap-0">
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowRejectDialog(false);
                    setRejectTarget(null);
                    setRejectReason("");
                  }}
                  className="border-neutral-300"
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleRejectConfirm}
                  disabled={!rejectTarget || actionLoadingId !== null}
                  className="bg-red-600 hover:bg-red-700 text-white"
                >
                  {rejectTarget && actionLoadingId === rejectTarget.id ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <XCircle className="w-4 h-4 mr-2" />
                      Confirm reject
                    </>
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Timer Settings Modal */}
          <Dialog open={showTimerSettings} onOpenChange={setShowTimerSettings}>
            <DialogContent className="sm:max-w-md rounded-xl border border-neutral-200">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-xl font-bold">
                  <Settings className="w-5 h-5 text-blue-600" />
                  Auto-Completion Timer Settings
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                  <h3 className="font-semibold text-blue-900 mb-2">
                    How it works:
                  </h3>
                  <ul className="text-sm text-blue-800 space-y-1">
                    <li>• When you copy a registration, a timer starts</li>
                    <li>
                      • After the set time, it automatically shows as "Completed"
                    </li>
                    <li>• You can change the timer duration below</li>
                  </ul>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="timer-minutes" className="text-sm font-semibold">
                    Auto-completion time (minutes)
                  </Label>
                  <Input
                    id="timer-minutes"
                    type="number"
                    min="1"
                    max="120"
                    value={autoCompleteMinutes}
                    onChange={(e) => {
                      const value = parseInt(e.target.value, 10);
                      if (value >= 1 && value <= 120) {
                        setAutoCompleteMinutes(value);
                      }
                    }}
                    className="text-center border-neutral-300"
                  />
                  <p className="text-xs text-neutral-500">
                    Recommended: 10-30 minutes. Current setting:{" "}
                    {autoCompleteMinutes} minutes
                  </p>
                </div>
              </div>

              <DialogFooter className="border-t border-neutral-200 pt-4">
                <Button
                  variant="outline"
                  onClick={() => setShowTimerSettings(false)}
                  className="border-neutral-300"
                >
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    saveTimerSettings(autoCompleteMinutes);
                    setShowTimerSettings(false);
                  }}
                  className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                >
                  <CheckCircle className="w-4 h-4 mr-2" />
                  Save settings
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </AdminLayout>
  );
}
