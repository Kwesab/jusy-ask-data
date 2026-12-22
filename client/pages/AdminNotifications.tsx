import { useState, useEffect } from "react";
import { formatDate } from "@/lib/format";
import { useConfirm } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import AdminLayout from "@/components/AdminLayout";
import {
  Plus,
  Edit,
  Trash2,
  Eye,
  EyeOff,
  AlertTriangle,
  Info,
  CheckCircle,
  Bell,
  RefreshCw,
} from "lucide-react";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";

interface Notification {
  id: string;
  type: "info" | "warning" | "success" | "error";
  title: string;
  message: string;
  isActive: boolean;
  dismissible: boolean;
  audience: string;
  audienceList?: string[];
  audienceLabel?: string;
  createdAt: string;
  updatedAt: string;
}

const AUDIENCE_OPTIONS = [
  { value: "customers", label: "Regular customers", hint: "Everyday buyers" },
  { value: "agents", label: "Agents", hint: "People who sell for you" },
  { value: "subagents", label: "Sub-agents", hint: "Sellers under agents" },
];

function audienceLabel(value: string | undefined, list?: string[]): string {
  if (!value || value === "all") return "Everyone";
  const parts = (list && list.length > 0 ? list : String(value).split(","))
    .map((v) => AUDIENCE_OPTIONS.find((option) => option.value === v.trim())?.label)
    .filter(Boolean) as string[];
  return parts.length > 0 ? parts.join(" + ") : "Everyone";
}

function audienceListOf(value: string | undefined, list?: string[]): string[] {
  if (list && list.length > 0) return list;
  if (!value || value === "all") return ["customers", "agents", "subagents"];
  return String(value)
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

export default function AdminNotifications() {
  const confirm = useConfirm();
  const [user, setUser] = useState<any>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingNotification, setEditingNotification] =
    useState<Notification | null>(null);

  const [formData, setFormData] = useState({
    type: "info",
    title: "",
    message: "",
    dismissible: true,
    audience: ["customers", "agents", "subagents"],
  });

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
    fetchNotifications();
  }, []);

  const fetchNotifications = async () => {
    try {
      // Add timeout to prevent hanging requests
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort();
      }, 8000); // 8 second timeout

      const response = await fetch(getApiUrl("/notifications"), {
        // The token lets the API include notices that are switched off, so they can
        // be edited or turned back on.
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const data = await response.json();
          if (data.success) {
            setNotifications(data.data || []);
          }
        } else {
          console.warn("AdminNotifications: API returned non-JSON response");
          setNotifications([]);
        }
      } else {
        console.warn(
          `AdminNotifications: API responded with status: ${response.status}`,
        );
        setNotifications([]);
      }
    } catch (error: any) {
      if (error.name === "AbortError") {
        console.warn(
          "AdminNotifications: Request timeout - using empty notifications",
        );
      } else if (
        error instanceof TypeError &&
        error.message.includes("Failed to fetch")
      ) {
        console.warn(
          "AdminNotifications: API unavailable - using empty notifications",
        );
      } else {
        console.warn("AdminNotifications: Fetch error:", error.message);
      }
      setNotifications([]);
    }
  };

  const handleCreateNotification = async () => {
    try {
      const response = await fetch(getApiUrl("/notifications"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify(formData),
      });

      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) {
        toast.success("Notification created successfully!");
        setShowCreateModal(false);
        resetForm();
        fetchNotifications();
        return;
      }
      toast.error(data.error || "Failed to create notification");
    } catch (error) {
      console.error("Failed to create notification:", error);
      toast.error("Failed to create notification");
    }
  };

  const handleUpdateNotification = async () => {
    if (!editingNotification) return;

    try {
      const response = await fetch(
        getApiUrl(`/notifications/${editingNotification.id}`),
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify(formData),
        },
      );

      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) {
        toast.success("Notification updated successfully!");
        setEditingNotification(null);
        resetForm();
        fetchNotifications();
        return;
      }
      toast.error(data.error || "Failed to update notification");
    } catch (error) {
      console.error("Failed to update notification:", error);
      toast.error("Failed to update notification");
    }
  };

  const handleToggleActive = async (notification: Notification) => {
    try {
      const response = await fetch(getApiUrl(`/notifications/${notification.id}`), {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ isActive: !notification.isActive }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) {
        toast.success(notification.isActive ? "Notification hidden" : "Notification is live");
        fetchNotifications();
        return;
      }
      toast.error(data.error || "Failed to toggle notification");
    } catch (error) {
      console.error("Failed to toggle notification:", error);
      toast.error("Failed to toggle notification");
    }
  };

  const handleDeleteNotification = async (id: string) => {
    if (await confirm({ title: "Delete this notice?", description: "Customers will stop seeing it.", tone: "danger", confirmLabel: "Delete" })) {
      try {
        const response = await fetch(getApiUrl(`/notifications/${id}`), {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        });

        const data = await response.json().catch(() => ({}));
        if (response.ok && data.success) {
          toast.success("Notification deleted successfully!");
          fetchNotifications();
          return;
        }
        toast.error(data.error || "Failed to delete notification");
      } catch (error) {
        console.error("Failed to delete notification:", error);
        toast.error("Failed to delete notification");
      }
    }
  };

  const resetForm = () => {
    setFormData({
      type: "info",
      title: "",
      message: "",
      dismissible: true,
      audience: ["customers", "agents", "subagents"],
    });
  };

  const startEdit = (notification: Notification) => {
    setEditingNotification(notification);
    setFormData({
      type: notification.type,
      title: notification.title,
      message: notification.message,
      dismissible: notification.dismissible,
      audience: audienceListOf(notification.audience, notification.audienceList),
    });
  };

  const toggleAudience = (value: string) => {
    setFormData((current) => {
      const list = audienceListOf(undefined, current.audience);
      const next = list.includes(value)
        ? list.filter((v) => v !== value)
        : [...list, value];
      return { ...current, audience: next };
    });
  };

  const toggleEveryone = () => {
    setFormData((current) => {
      const list = audienceListOf(undefined, current.audience);
      const all = ["customers", "agents", "subagents"];
      const everyone = all.every((v) => list.includes(v));
      return { ...current, audience: everyone ? [] : all };
    });
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case "warning":
        return <AlertTriangle className="w-5 h-5 text-white" />;
      case "success":
        return <CheckCircle className="w-5 h-5 text-white" />;
      case "error":
        return <AlertTriangle className="w-5 h-5 text-white" />;
      default:
        return <Info className="w-5 h-5 text-white" />;
    }
  };

  const getTypeBadge = (type: string) => {
    const colors = {
      info: "bg-blue-100 text-blue-700",
      warning: "bg-amber-100 text-amber-700",
      success: "bg-emerald-100 text-emerald-700",
      error: "bg-red-100 text-red-700",
    };

    return (
      <Badge className={colors[type as keyof typeof colors] + " text-xs border-0 font-semibold"}>
        {type.toUpperCase()}
      </Badge>
    );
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
                  Notifications
                </div>
                <h1 className="text-xl font-bold text-neutral-900">
                  Notification management
                </h1>
                <p className="text-sm text-neutral-500 mt-1">
                  Create and manage customer notifications
                </p>
              </div>
              <div className="flex gap-3 flex-wrap">
                <Button
                  variant="outline"
                  onClick={fetchNotifications}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
                >
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Refresh
                </Button>
                <Dialog
                  open={showCreateModal || !!editingNotification}
                  onOpenChange={(open) => {
                    if (!open) {
                      setShowCreateModal(false);
                      setEditingNotification(null);
                      resetForm();
                    }
                  }}
                >
                  <Button
                    onClick={() => setShowCreateModal(true)}
                    className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    Create notification
                  </Button>
                  <DialogContent className="w-[calc(100vw-1.5rem)] sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl border border-neutral-200">
                    <DialogHeader>
                      <DialogTitle className="text-xl font-bold">
                        {editingNotification
                          ? "Edit Notification"
                          : "Create Notification"}
                      </DialogTitle>
                      <p className="text-sm text-neutral-500">
                        Configure the message and visibility for this system notification.
                      </p>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="type" className="text-sm font-semibold">Type</Label>
                        <Select
                          value={formData.type}
                          onValueChange={(value) =>
                            setFormData({ ...formData, type: value })
                          }
                        >
                          <SelectTrigger className="border-neutral-300">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="info">Info</SelectItem>
                            <SelectItem value="warning">Warning</SelectItem>
                            <SelectItem value="success">Success</SelectItem>
                            <SelectItem value="error">Error</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-2">
                        <Label className="text-sm font-semibold">Who sees this</Label>
                        <div className="space-y-2 rounded-xl border border-neutral-200 p-3">
                          <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
                            <input
                              type="checkbox"
                              checked={["customers", "agents", "subagents"].every((v) =>
                                audienceListOf(undefined, formData.audience).includes(v),
                              )}
                              onChange={toggleEveryone}
                              className="h-5 w-5 shrink-0 accent-amber-600"
                            />
                            <span>
                              <span className="block text-sm font-bold text-neutral-900">
                                Everyone
                              </span>
                              <span className="block text-xs text-neutral-500">
                                All customers, agents and sub-agents
                              </span>
                            </span>
                          </label>
                          <div className="border-t border-neutral-100" />
                          {AUDIENCE_OPTIONS.map((option) => {
                            const checked = audienceListOf(
                              undefined,
                              formData.audience,
                            ).includes(option.value);
                            return (
                              <label
                                key={option.value}
                                className="flex min-h-[44px] cursor-pointer items-center gap-3"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleAudience(option.value)}
                                  className="h-5 w-5 shrink-0 accent-amber-600"
                                  aria-label={option.label}
                                />
                                <span>
                                  <span className="block text-sm font-medium text-neutral-900">
                                    {option.label}
                                  </span>
                                  <span className="block text-xs text-neutral-500">
                                    {option.hint}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        {audienceListOf(undefined, formData.audience).length === 0 && (
                          <p className="text-xs text-red-600">
                            Tick at least one group, or Everyone above.
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="title" className="text-sm font-semibold">Title</Label>                        <Input
                          id="title"
                          value={formData.title}
                          onChange={(e) =>
                            setFormData({ ...formData, title: e.target.value })
                          }
                          placeholder="Notification title"
                          className="border-neutral-300"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="message" className="text-sm font-semibold">Message</Label>
                        <Textarea
                          id="message"
                          value={formData.message}
                          onChange={(e) =>
                            setFormData({ ...formData, message: e.target.value })
                          }
                          placeholder="Notification message"
                          rows={3}
                          className="border-neutral-300"
                        />
                      </div>

                      <div className="flex items-center justify-between py-4 border-t border-neutral-200">
                        <div className="flex-1">
                          <Label className="text-base font-semibold text-neutral-900">
                            Allow users to dismiss
                          </Label>
                          <p className="text-sm text-neutral-500 mt-1">
                            Users can close this notification
                          </p>
                        </div>
                        <Switch
                          checked={formData.dismissible}
                          onCheckedChange={(checked) =>
                            setFormData({ ...formData, dismissible: checked })
                          }
                        />
                      </div>

                      <div className="flex gap-2 pt-2">
                        <Button
                          onClick={
                            editingNotification
                              ? handleUpdateNotification
                              : handleCreateNotification
                          }
                          disabled={
                            !formData.title ||
                            !formData.message ||
                            audienceListOf(undefined, formData.audience).length === 0
                          }
                          className="flex-1 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                        >
                          {editingNotification ? "Update" : "Create"} Notification
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setShowCreateModal(false);
                            setEditingNotification(null);
                            resetForm();
                          }}
                          className="border-neutral-300"
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">

          {/* Stats Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-6 mb-8">
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                    <Bell className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total notifications
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {notifications.length}
                  </p>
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
                    Active
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-emerald-600">
                    {notifications.filter((n) => n.isActive).length}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                    <AlertTriangle className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Warnings
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {notifications.filter((n) => n.type === "warning").length}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Notifications List */}
          <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm">
            <div className="p-6 border-b border-neutral-200">
              <h2 className="text-xl font-bold text-neutral-900">
                All Notifications ({notifications.length})
              </h2>
            </div>
            
            <div className="p-6">
              {notifications.length === 0 ? (
                <div className="text-center py-12">
                  <Bell className="w-12 h-12 text-neutral-400 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold text-neutral-900 mb-2">
                    No notifications yet
                  </h3>
                  <p className="text-sm text-neutral-500 mb-4">
                    Create your first notification to communicate with customers
                  </p>
                  <Button
                    onClick={() => setShowCreateModal(true)}
                    className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white"
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    Create notification
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  {notifications.map((notification) => (
                    <div
                      key={notification.id}
                      className="bg-white rounded-xl border border-neutral-200 p-4 sm:p-5 hover:border-amber-300 transition-colors"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start justify-between">
                        <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
                          <div className={`p-3 rounded-xl flex-shrink-0 ${
                            notification.type === "error" 
                              ? "bg-gradient-to-br from-red-500 to-red-600"
                              : notification.type === "warning"
                              ? "bg-gradient-to-br from-amber-500 to-amber-600"
                              : notification.type === "success"
                              ? "bg-gradient-to-br from-emerald-500 to-emerald-600"
                              : "bg-gradient-to-br from-blue-500 to-blue-600"
                          }`}>
                            {getTypeIcon(notification.type)}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 mb-2">
                              <h3 className="text-sm sm:text-base md:text-lg font-bold text-neutral-900">
                                {notification.title}
                              </h3>
                              {getTypeBadge(notification.type)}
                              <Badge className="bg-violet-100 text-violet-700 text-xs border-0 font-semibold">
                                {notification.audienceLabel ||
                                  audienceLabel(notification.audience, notification.audienceList)}
                              </Badge>
                              <Badge 
                                className={
                                  notification.isActive 
                                    ? "bg-emerald-100 text-emerald-700 text-xs border-0 font-semibold" 
                                    : "bg-neutral-100 text-neutral-600 text-xs border-0 font-semibold"
                                }
                              >
                                {notification.isActive ? (
                                  <>
                                    <Eye className="w-3 h-3 mr-1" />
                                    Active
                                  </>
                                ) : (
                                  <>
                                    <EyeOff className="w-3 h-3 mr-1" />
                                    Inactive
                                  </>
                                )}
                              </Badge>
                              {notification.dismissible && (
                                <Badge className="bg-neutral-100 text-neutral-600 text-xs border-0">
                                  Dismissible
                                </Badge>
                              )}
                            </div>
                            <p className="text-xs sm:text-sm text-neutral-600 mb-2 break-words">
                              {notification.message}
                            </p>
                            <p className="text-xs text-neutral-500">
                              Created: {formatDate(notification.createdAt)}
                              {notification.updatedAt !== notification.createdAt && (
                                <span className="ml-2">
                                  • Updated: {formatDate(notification.updatedAt)}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 sm:flex-nowrap sm:justify-end lg:flex-col lg:flex-shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleToggleActive(notification)}
                            className={`border-neutral-300 hover:bg-neutral-100 text-[11px] sm:text-xs w-full sm:w-auto justify-center ${
                              notification.isActive
                                ? "border-red-300 hover:bg-red-50 text-red-600"
                                : "border-emerald-300 hover:bg-emerald-50 text-emerald-600"
                            }`}
                          >
                            {notification.isActive ? (
                              <>
                                <EyeOff className="w-3.5 h-3.5 mr-1.5" />
                                Deactivate
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5 mr-1.5" />
                                Activate
                              </>
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => startEdit(notification)}
                            className="border-neutral-300 hover:bg-neutral-100 text-[11px] sm:text-xs w-full sm:w-auto justify-center"
                          >
                            <Edit className="w-3.5 h-3.5 mr-1.5" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => handleDeleteNotification(notification.id)}
                            className="bg-red-600 hover:bg-red-700 text-[11px] sm:text-xs w-full sm:w-auto justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5 mr-1.5" />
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
    </AdminLayout>
  );
}
