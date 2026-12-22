import { useState, useEffect, lazy, Suspense } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DollarSign,
  Calendar,
  Download,
  RefreshCw,
  BarChart3,
} from "lucide-react";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import DataProfitPanel from "@/components/DataProfitPanel";
import CommissionAnalytics from "@/components/CommissionAnalytics";

// Charts load on demand — recharts is ~400KB nobody else needs.
const RevenueCharts = lazy(() => import("@/components/RevenueCharts"));

export default function AdminRevenueAnalytics() {
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [startDate, setStartDate] = useState(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today.toISOString().split("T")[0];
  });
  const [endDate, setEndDate] = useState(() => {
    const today = new Date();
    today.setHours(23, 59, 59, 999);
    return today.toISOString().split("T")[0];
  });
  const [analytics, setAnalytics] = useState<any>(null);
  // Bumped on "Apply Filter" so the profit panel reloads with the page.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
    loadAnalytics();
  }, []);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const response = await fetch(
        getApiUrl(`/admin/revenue-analytics?startDate=${startDate}&endDate=${endDate}`),
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        }
      );

      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setAnalytics(data.data);
        } else {
          toast.error(data.error || "Failed to load revenue analytics");
        }
      } else {
        toast.error("Failed to load revenue analytics");
      }
    } catch (error) {
      console.error("Error loading revenue analytics:", error);
      toast.error("Error loading revenue analytics");
    } finally {
      setLoading(false);
    }
  };

  const handleDateChange = () => {
    loadAnalytics();
    setReloadKey((k) => k + 1);
  };

  const exportToCSV = () => {
    if (!analytics) return;

    const csvRows = [];
    csvRows.push("Date,Revenue,Order Count");
    analytics.dailyBreakdown.forEach((day: any) => {
      csvRows.push(`${day.date},${day.revenue},${day.orderCount}`);
    });

    const csvContent = csvRows.join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `revenue-analytics-${startDate}-to-${endDate}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const formatCurrency = (amount: number) => {
    return `GHS ${amount.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Hero Header */}
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
              <div>
                <div className="inline-block rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-600 mb-2">
                  Analytics
                </div>
                <h1 className="text-xl font-bold text-neutral-900">
                  Revenue analytics
                </h1>
                <p className="text-sm text-neutral-500 mt-1">
                  Revenue and profit by date range
                </p>
              </div>
              <Button
                onClick={exportToCSV}
                disabled={!analytics || loading}
                className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <Download className="w-4 h-4" />
                Export CSV
              </Button>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8 -mt-6">

          {/* Date Range Filter */}
          <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm p-6 mb-6">
            <div className="flex items-center gap-2 mb-4">
              <Calendar className="w-5 h-5 text-neutral-600" />
              <h2 className="text-lg font-semibold text-neutral-900">Date range</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="startDate" className="text-sm font-medium text-neutral-700">Start date</Label>
                <Input
                  id="startDate"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="endDate" className="text-sm font-medium text-neutral-700">End date</Label>
                <Input
                  id="endDate"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full"
                />
              </div>
              <div className="flex items-end">
                <Button
                  onClick={handleDateChange}
                  disabled={loading}
                  className="w-full flex items-center gap-2 bg-neutral-900 hover:bg-neutral-800 text-white"
                >
                  {loading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <BarChart3 className="w-4 h-4" />
                  )}
                  {loading ? "Loading..." : "Apply Filter"}
                </Button>
              </div>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <RefreshCw className="w-8 h-8 animate-spin text-neutral-400" />
            </div>
          ) : analytics ? (
            <>
              {/* Revenue Summary: one card, so a zero-value source cannot take a phone screen. */}
              <div className="rounded-xl border border-neutral-200 bg-white shadow-sm overflow-hidden mb-6">
                <div className="h-1 bg-amber-400" />
                <div className="p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs text-neutral-600 font-medium mb-2 uppercase tracking-wide">Total revenue</p>
                      <p className="text-2xl sm:text-3xl font-extrabold text-neutral-900">
                        {formatCurrency(analytics.totalRevenue)}
                      </p>
                      <p className="text-xs text-neutral-500 mt-1">Delivered in the selected date range</p>
                    </div>
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                      <DollarSign className="w-5 h-5" />
                    </div>
                  </div>
                </div>

                <div className="px-5 sm:px-6 pb-4">
                  {[
                    { label: "Order revenue", value: analytics.orderRevenue },
                    { label: "AFA registration", value: analytics.afaRegistrationRevenue },
                    { label: "AFA minutes", value: analytics.afaMinutesRevenue },
                    { label: "AirtelTigo Fuse", value: analytics.atFuseRevenue },
                  ].map((source) => (
                    <div
                      key={source.label}
                      className="flex items-center justify-between gap-3 border-t border-neutral-100 py-2.5 first:border-t-0"
                    >
                      <span className="text-sm text-neutral-600">{source.label}</span>
                      <span
                        className={
                          Number(source.value) > 0
                            ? "text-sm font-semibold text-neutral-900 tabular-nums"
                            : "text-sm text-neutral-400 tabular-nums"
                        }
                      >
                        {formatCurrency(Number(source.value) || 0)}
                      </span>
                    </div>
                  ))}
                  {(Number(analytics.afaRegistrationRevenue) || 0) +
                    (Number(analytics.afaMinutesRevenue) || 0) +
                    (Number(analytics.atFuseRevenue) || 0) === 0 && (
                    <p className="pt-2 text-xs text-neutral-500">
                      No AFA or AirtelTigo Fuse sales in this range.
                    </p>
                  )}
                </div>
              </div>

              <DataProfitPanel startDate={startDate} endDate={endDate} reloadKey={reloadKey} />

              <CommissionAnalytics startDate={startDate} endDate={endDate} reloadKey={reloadKey} />

              {/* Daily Revenue Chart */}
              <Suspense
                fallback={
                  <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm p-6 mb-6">
                    <div className="h-6 w-48 bg-neutral-100 rounded mb-4" />
                    <div className="h-[400px] bg-neutral-50 rounded" />
                  </div>
                }
              >
                <RevenueCharts
                  dailyBreakdown={analytics.dailyBreakdown}
                  byNetwork={analytics.byNetwork}
                  formatCurrency={formatCurrency}
                />
              </Suspense>

              {/* Daily Breakdown Table */}
              <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm p-6">
                <h2 className="text-lg font-semibold text-neutral-900 mb-4">Daily breakdown</h2>
                <div>
                {analytics.dailyBreakdown.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b border-neutral-200">
                          <th className="text-left py-3 px-4 font-semibold text-neutral-700">Date</th>
                          <th className="text-right py-3 px-4 font-semibold text-neutral-700">Revenue</th>
                          <th className="text-right py-3 px-4 font-semibold text-neutral-700">Orders</th>
                        </tr>
                      </thead>
                      <tbody>
                        {analytics.dailyBreakdown.map((day: any, index: number) => (
                          <tr
                            key={index}
                            className="border-b border-neutral-100 hover:bg-neutral-50"
                          >
                            <td className="py-3 px-4">
                              {new Date(day.date).toLocaleDateString("en-GB", {
                                year: "numeric",
                                month: "long",
                                day: "numeric",
                              })}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-emerald-600">
                              {formatCurrency(day.revenue)}
                            </td>
                            <td className="py-3 px-4 text-right text-neutral-600">
                              {day.orderCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-center py-12 text-neutral-500">
                    No daily breakdown data for the selected date range
                  </div>
                )}
                </div>
              </div>
            </>
          ) : (
            <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm p-12 text-center">
              <p className="text-neutral-500">No data available</p>
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
