import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { X, AlertTriangle, Info, CheckCircle, Wifi } from "lucide-react";
import { getApiUrl } from "@/utils/api-config";
import { formatDateTime } from "@/lib/format";

interface Notification {
  id: string;
  type: "info" | "warning" | "success" | "error";
  title: string;
  message: string;
  isActive: boolean;
  dismissible: boolean;
  createdAt: string;
  /** In-app page the notice opens, e.g. "/services". */
  link?: string | null;
}

export default function NotificationBanner() {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [isMounted, setIsMounted] = useState(true);

  const readStoredIds = (key: string): string[] => {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  };

  useEffect(() => {
    setIsMounted(true);

    // Dismissing here also clears the header bell badge (same key).
    setDismissedIds([
      ...new Set([
        ...readStoredIds("dismissedNotifications"),
        ...readStoredIds("readNotificationIds"),
      ]),
    ]);

    // Fetch straight away, then poll. Failures stay silent — a missing
    // banner must never break the page, and the next poll retries.
    const initialTimer = setTimeout(() => {
      if (isMounted) {
        void fetchNotifications();
      }
    }, 1000);

    const interval = setInterval(() => {
      if (isMounted) {
        void fetchNotifications();
      }
    }, 60000);

    return () => {
      setIsMounted(false);
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Remove auto-hide functionality - notifications stay until manually dismissed

  const fetchNotifications = async () => {
    // Skip API call if component is unmounted
    if (!isMounted) {
      return;
    }

    // Additional safety check for fetch availability
    if (typeof fetch === "undefined") {
      return;
    }

    try {
      // Add timeout to prevent hanging requests
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort();
      }, 10000);

      const response = await fetch(getApiUrl("/notifications"), {
        headers: {
          "Content-Type": "application/json",
          ...(localStorage.getItem("token")
            ? { Authorization: `Bearer ${localStorage.getItem("token")}` }
            : {}),
        },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      // Only process response if component is still mounted
      if (response.ok && isMounted) {
        const data = await response.json().catch(() => ({}));
        if (data.success && Array.isArray(data.data) && isMounted) {
          setNotifications(data.data);
          // A working backend means any old self-disable flag is stale.
          try {
            localStorage.removeItem("skipNotificationAPI");
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      // Silent on purpose — the next poll retries. Never poison
      // localStorage into giving up; an offline spell is not permanent.
    }
  };

  const dismissNotification = (id: string) => {
    const newDismissedIds = [...new Set([...dismissedIds, String(id)])];
    setDismissedIds(newDismissedIds);
    // Save so it stays dismissed, and share with the header bell badge.
    try {
      localStorage.setItem("dismissedNotifications", JSON.stringify(newDismissedIds));
      const readIds = readStoredIds("readNotificationIds");
      if (!readIds.includes(String(id))) {
        localStorage.setItem(
          "readNotificationIds",
          JSON.stringify([...readIds, String(id)]),
        );
      }
    } catch {
      /* storage blocked — dismissal is best effort */
    }
  };

  const getIcon = (type: string) => {
    switch (type) {
      case "warning":
        return <AlertTriangle className="w-4 h-4" />;
      case "success":
        return <CheckCircle className="w-4 h-4" />;
      case "error":
        return <X className="w-4 h-4" />;
      case "info":
      default:
        return <Info className="w-4 h-4" />;
    }
  };

  const getAlertVariant = (type: string) => {
    switch (type) {
      case "error":
        return "destructive";
      default:
        return "default";
    }
  };

  const activeNotifications = notifications.filter(
    (notification) =>
      notification.isActive && !dismissedIds.includes(String(notification.id)),
  );

  if (activeNotifications.length === 0) {
    return null;
  }

  // Only show the most recent active notification to keep it subtle
  const latestNotification = activeNotifications[0];

  return (
    <div className="fixed bottom-[76px] md:bottom-4 left-0 right-0 z-40 flex justify-center px-3 pointer-events-none">
      <div className="w-full max-w-md pointer-events-auto">
        <Alert
          variant={getAlertVariant(latestNotification.type)}
          className={`relative overflow-hidden rounded-2xl border border-neutral-200/70 shadow-lg bg-white/95 backdrop-blur-sm px-3 py-3 sm:px-4 sm:py-3 ${
            latestNotification.type === "warning"
              ? "border-amber-200"
              : latestNotification.type === "info"
                ? "border-blue-200"
                : latestNotification.type === "success"
                  ? "border-emerald-200"
                  : "border-red-200"
          }`}
        >
          <div className="absolute inset-y-0 right-0 w-20 opacity-10 pointer-events-none bg-[radial-gradient(circle_at_top,_#f97316,_transparent_60%)]" />
          <div className="relative flex items-start gap-3">
            <div className="mt-0.5 flex-shrink-0">
              <div className="h-7 w-7 rounded-full bg-neutral-50 flex items-center justify-center shadow-sm">
                {latestNotification.type === "warning" ? (
                  <Wifi className="w-4 h-4 text-amber-500" />
                ) : (
                  getIcon(latestNotification.type)
                )}
              </div>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-0.5">
                <span className="text-xs sm:text-sm font-semibold truncate">
                  {latestNotification.title}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wide bg-neutral-100 text-neutral-600">
                  Notice
                </span>
              </div>
              <AlertDescription className="text-[11px] sm:text-xs text-neutral-700">
                {latestNotification.message}
              </AlertDescription>
              {latestNotification.link?.startsWith("/") && (
                <Link
                  to={latestNotification.link}
                  onClick={() => dismissNotification(latestNotification.id)}
                  className="mt-1 inline-block text-xs font-semibold text-blue-600 hover:underline"
                >
                  Check it out
                </Link>
              )}
              <p className="mt-1 text-[9px] text-neutral-500">
                {formatDateTime(latestNotification.createdAt)}
              </p>
            </div>
            {latestNotification.dismissible && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => dismissNotification(latestNotification.id)}
                className="ml-1 h-7 w-7 rounded-full p-0 text-neutral-500 hover:bg-black/5 hover:text-neutral-800"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </Button>
            )}
          </div>
        </Alert>
      </div>
    </div>
  );
}
