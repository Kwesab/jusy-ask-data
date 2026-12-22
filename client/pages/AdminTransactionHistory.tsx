import { useState, useEffect } from "react";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  PaginationEllipsis,
} from "@/components/ui/pagination";
import AdminLayout from "@/components/AdminLayout";
import {
  Search,
  Download,
  RefreshCw,
  ArrowUpCircle,
  ArrowDownCircle,
  CreditCard,
  Users,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Eye,
  Calendar,
} from "lucide-react";
import { getApiUrl } from "@/utils/api-config";

interface AdminTransaction {
  id: string;
  userId: string;
  userName: string;
  userPhone: string;
  type: "credit" | "debit";
  category:
    | "wallet_topup"
    | "order_payment"
    | "refund"
    | "registration_fee"
    | "commission"
    | "withdrawal"
    | "admin_credit"
    | "admin_debit";
  description: string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  date: string;
  reference?: string;
  status: "completed" | "pending" | "failed";
  source: "user" | "admin" | "system";
}

export default function AdminTransactionHistory() {
  const [user, setUser] = useState<any>(null);
  const [transactions, setTransactions] = useState<AdminTransaction[]>([]);
  // Whole-ledger totals from the server (the list feed is newest-100 only).
  const [ledgerSummary, setLedgerSummary] = useState<{
    totalCredits: number;
    creditCount: number;
    totalDebits: number;
    debitCount: number;
    uniqueUsers: number;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState("all");
  const [filterCategory, setFilterCategory] = useState("all");
  const [filterSource, setFilterSource] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(15);
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    // Get admin user from localStorage
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
    loadTransactions();
  }, []);

  const loadTransactions = async () => {
    setIsLoading(true);
    try {
      // List feed (newest 100, both directions) + whole-ledger summary.
      const [listResponse, summaryResponse] = await Promise.all([
        fetch(getApiUrl("/wallet/admin/all?type=all"), {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        }),
        fetch(getApiUrl("/wallet/admin/summary"), {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        }),
      ]);

      if (summaryResponse.ok) {
        const summaryData = await summaryResponse.json().catch(() => ({}));
        if (summaryData.success && summaryData.data) {
          setLedgerSummary({
            totalCredits: Number(summaryData.data.totalCredits) || 0,
            creditCount: Number(summaryData.data.creditCount) || 0,
            totalDebits: Number(summaryData.data.totalDebits) || 0,
            debitCount: Number(summaryData.data.debitCount) || 0,
            uniqueUsers: Number(summaryData.data.uniqueUsers) || 0,
          });
        }
      }

      const response = listResponse;

      if (!response.ok) {
        console.warn(
          "AdminTransactionHistory: API responded with status",
          response.status,
        );
        setTransactions([]);
        return;
      }

      const data = await response.json();
      if (!data.success || !Array.isArray(data.data)) {
        console.warn(
          "AdminTransactionHistory: invalid API payload",
          data,
        );
        setTransactions([]);
        return;
      }

      const mapped: AdminTransaction[] = data.data
        // Hide internal commission accruals from this list
        .filter(
          (row: any) =>
            !String(row.description || "")
              .toLowerCase()
              .includes("commission from completed order"),
        )
        .map((row: any) => {
          const type: "credit" | "debit" =
            row.type === "debit" ? "debit" : "credit";

          let category: AdminTransaction["category"] = "wallet_topup";
          const descRaw = String(row.description || "");
          const desc = descRaw.toLowerCase();

          // Only treat as commission if it's an explicit commission payout / collection,
          // not the internal "Commission from completed order" accrual we filtered out above.
          if (desc.includes("commission") || desc.includes("payout")) {
            category = "commission";
          } else if (desc.includes("afa registration")) {
            category = "registration_fee";
          } else if (
            desc.includes("afa minutes") ||
            desc.includes("at fuse") ||
            desc.includes("data purchase")
          ) {
            category = "order_payment";
          } else if (desc.includes("withdrawal")) {
            category = "withdrawal";
          }

          const source: AdminTransaction["source"] = "system";

          // Derive status, but force Paystack failures to show as failed
          let status: AdminTransaction["status"] =
            (row.status as any) || "completed";
          const isFailedPaystackTopup = desc
            .trim()
            .startsWith("paystack top-up failed");
          if (isFailedPaystackTopup) {
            status = "failed";
          }

          return {
            id: row.id,
            userId: row.user_id,
            userName:
              row.first_name && row.last_name
                ? `${row.first_name} ${row.last_name}`
                : "Unknown User",
            userPhone: row.phone || "N/A",
            type,
            category,
            description: row.description || "",
            amount: Number(row.amount || 0),
            balanceBefore: Number(row.balance_before || 0),
            balanceAfter: Number(row.balance_after || 0),
            date: row.created_at,
            reference: row.transaction_id || undefined,
            status,
            source,
          };
        });

      setTransactions(mapped);
    } catch (error) {
      console.error("Error loading admin transactions:", error);
      setTransactions([]);
    } finally {
      setIsLoading(false);
    }
  };

  // Filter transactions
  const filteredTransactions = transactions.filter((transaction) => {
    const matchesSearch =
      transaction.description
        .toLowerCase()
        .includes(searchQuery.toLowerCase()) ||
      transaction.userName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      transaction.userPhone.includes(searchQuery) ||
      transaction.reference
        ?.toLowerCase()
        .includes(searchQuery.toLowerCase()) ||
      transaction.id.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesType = filterType === "all" || transaction.type === filterType;
    const matchesCategory =
      filterCategory === "all" || transaction.category === filterCategory;
    const matchesSource =
      filterSource === "all" || transaction.source === filterSource;

    return matchesSearch && matchesType && matchesCategory && matchesSource;
  });

  // Pagination logic
  const totalPages = Math.ceil(filteredTransactions.length / itemsPerPage);
  const paginatedTransactions = filteredTransactions.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage,
  );

  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterType, filterCategory, filterSource]);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      // Prepare CSV data
      const csvHeaders = [
        "Date",
        "Time",
        "Transaction ID",
        "User Name",
        "User Phone",
        "Type",
        "Category",
        "Description",
        "Amount (GHS)",
        "Balance Before (GHS)",
        "Balance After (GHS)",
        "Reference",
        "Status",
        "Source",
      ];

      const csvData = filteredTransactions.map((transaction) => {
        const date = new Date(transaction.date);
        return [
          date.toLocaleDateString("en-GB"),
          date.toLocaleTimeString("en-GB"),
          transaction.id,
          transaction.userName,
          transaction.userPhone,
          transaction.type.charAt(0).toUpperCase() + transaction.type.slice(1),
          transaction.category
            .replace(/_/g, " ")
            .replace(/\b\w/g, (l) => l.toUpperCase()),
          transaction.description,
          transaction.amount.toFixed(2),
          transaction.balanceBefore.toFixed(2),
          transaction.balanceAfter.toFixed(2),
          transaction.reference || "N/A",
          transaction.status.charAt(0).toUpperCase() +
            transaction.status.slice(1),
          transaction.source.charAt(0).toUpperCase() +
            transaction.source.slice(1),
        ];
      });

      // Convert to CSV format
      const csvContent = [
        csvHeaders.join(","),
        ...csvData.map((row) =>
          row
            .map((cell) =>
              typeof cell === "string" &&
              (cell.includes(",") || cell.includes('"') || cell.includes("\n"))
                ? `"${cell.replace(/"/g, '""')}"`
                : cell,
            )
            .join(","),
        ),
      ].join("\n");

      // Create blob and download
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;

      const now = new Date();
      const dateStr = now.toISOString().split("T")[0];
      const timeStr = now.toTimeString().split(" ")[0].replace(/:/g, "-");
      link.download = `admin_transaction_history_${dateStr}_${timeStr}.csv`;

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Export failed:", error);
    } finally {
      setIsExporting(false);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return "Invalid Date";
    return date.toLocaleDateString("en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const getTransactionIcon = (type: string, description: string) => {
    const normalized = description.trim().toLowerCase();
    const isFailedPaystackTopup =
      type === "credit" && normalized.startsWith("paystack top-up failed");
    if (type === "credit" && !isFailedPaystackTopup) {
      return <ArrowUpCircle className="w-5 h-5 text-green-600" />;
    }
    return <ArrowDownCircle className="w-5 h-5 text-red-600" />;
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed":
        return <Badge className="bg-green-100 text-green-800">Completed</Badge>;
      case "pending":
        return <Badge className="bg-yellow-100 text-yellow-800">Pending</Badge>;
      case "failed":
        return <Badge className="bg-red-100 text-red-800">Failed</Badge>;
      default:
        return <Badge variant="secondary">{status}</Badge>;
    }
  };

  const getSourceBadge = (source: string) => {
    switch (source) {
      case "user":
        return <Badge className="bg-blue-100 text-blue-800">User</Badge>;
      case "admin":
        return <Badge className="bg-purple-100 text-purple-800">Admin</Badge>;
      case "system":
        return <Badge className="bg-gray-100 text-gray-800">System</Badge>;
      default:
        return <Badge variant="secondary">{source}</Badge>;
    }
  };

  const getCategoryLabel = (category: string) => {
    const labels = {
      wallet_topup: "Wallet Top-up",
      order_payment: "Order Payment",
      refund: "Refund",
      registration_fee: "Registration Fee",
      commission: "Commission",
      withdrawal: "Withdrawal",
      admin_credit: "Admin Credit",
      admin_debit: "Admin Debit",
    };
    return labels[category as keyof typeof labels] || category;
  };

  // Calculate stats — whole-ledger server totals win over the newest-100
  // list whenever available.
  const stats = ledgerSummary
    ? {
        totalTransactions: ledgerSummary.creditCount + ledgerSummary.debitCount,
        totalCredits: ledgerSummary.totalCredits,
        totalDebits: ledgerSummary.totalDebits,
        uniqueUsers: ledgerSummary.uniqueUsers,
      }
    : {
        totalTransactions: transactions.length,
        totalCredits: transactions
          .filter((t) => t.type === "credit" && t.status === "completed")
          .reduce((sum, t) => sum + t.amount, 0),
        totalDebits: transactions
          .filter((t) => t.type === "debit" && t.status === "completed")
          .reduce((sum, t) => sum + t.amount, 0),
        uniqueUsers: new Set(transactions.map((t) => t.userId)).size,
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
                  Transaction history
                </div>
                <h1 className="text-xl font-bold text-neutral-900">
                  All transactions
                </h1>
                <p className="text-sm text-neutral-500 mt-1">
                  Monitor all user transactions and system activities
                </p>
              </div>
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  onClick={loadTransactions}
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
                  onClick={handleExport}
                  disabled={isExporting || filteredTransactions.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
                >
                  <Download className="w-4 h-4 mr-2" />
                  {isExporting ? "Exporting..." : "Export"}
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">

          {/* Stats */}
          <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-6 mb-8">
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                    <CreditCard className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total transactions
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.totalTransactions}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                    <TrendingUp className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total credits
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-emerald-600">
                    {formatMoney(stats.totalCredits)}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                    <TrendingDown className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Total debits
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-red-600">
                    {formatMoney(stats.totalDebits)}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="relative">
                <div className="flex items-start justify-between mb-2 md:mb-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <Users className="w-4 h-4 md:w-5 md:h-5" />
                  </div>
                </div>
                <div>
                  <p className="text-[10px] md:text-xs text-neutral-500 font-medium mb-1">
                    Active users
                  </p>
                  <p className="text-lg md:text-2xl lg:text-3xl font-extrabold text-neutral-900">
                    {stats.uniqueUsers}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="bg-white rounded-xl border border-neutral-200/60 p-6 shadow-sm mb-8">
            <div className="flex flex-col lg:flex-row gap-4">
              <div className="flex-1">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-neutral-400" />
                  <Input
                    placeholder="Search by user, description, reference, or transaction ID..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10 border-neutral-300"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <Select value={filterType} onValueChange={setFilterType}>
                  <SelectTrigger className="w-32 border-neutral-300">
                    <SelectValue placeholder="Type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    <SelectItem value="credit">Credits</SelectItem>
                    <SelectItem value="debit">Debits</SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={filterCategory}
                  onValueChange={setFilterCategory}
                >
                  <SelectTrigger className="w-40 border-neutral-300">
                    <SelectValue placeholder="Category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    <SelectItem value="wallet_topup">Wallet Top-up</SelectItem>
                    <SelectItem value="order_payment">Order payment</SelectItem>
                    <SelectItem value="refund">Refund</SelectItem>
                    <SelectItem value="registration_fee">
                      Registration fee
                    </SelectItem>
                    <SelectItem value="commission">Commission</SelectItem>
                    <SelectItem value="withdrawal">Withdrawal</SelectItem>
                    <SelectItem value="admin_credit">Admin credit</SelectItem>
                    <SelectItem value="admin_debit">Admin debit</SelectItem>
                  </SelectContent>
                </Select>

                <Select value={filterSource} onValueChange={setFilterSource}>
                  <SelectTrigger className="w-32 border-neutral-300">
                    <SelectValue placeholder="Source" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All sources</SelectItem>
                    <SelectItem value="user">User</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                    <SelectItem value="system">System</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Transactions List */}
          <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm">
            <div className="p-6 border-b border-neutral-200">
              <h2 className="text-xl font-bold text-neutral-900">
                All Transactions ({filteredTransactions.length})
              </h2>
            </div>
            
            <div className="p-6">
              {paginatedTransactions.length === 0 ? (
                <div className="text-center py-12">
                  <CreditCard className="w-12 h-12 text-neutral-400 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold text-neutral-900 mb-2">
                    No transactions found
                  </h3>
                  <p className="text-sm text-neutral-500">
                    {transactions.length === 0
                      ? "No transactions have been recorded yet"
                      : "No transactions match your search criteria"}
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {paginatedTransactions.map((transaction) => (
                      <div
                        key={transaction.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between p-4 sm:p-5 border border-neutral-200 rounded-xl bg-white hover:border-amber-300 transition-colors gap-3 sm:gap-4"
                      >
                        {/* Left side: meta */}
                        <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
                          <div className="flex-shrink-0 mt-0.5 sm:mt-1">
                            {getTransactionIcon(
                              transaction.type,
                              transaction.description,
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 mb-1.5">
                              <h3 className="font-semibold text-neutral-900 text-[13px] sm:text-sm md:text-base truncate max-w-full">
                                {transaction.description}
                              </h3>
                              <Badge className="bg-neutral-100 text-neutral-700 text-[10px] sm:text-xs border-0">
                                {getCategoryLabel(transaction.category)}
                              </Badge>
                              {getSourceBadge(transaction.source)}
                            </div>
                            <div className="text-[11px] sm:text-xs text-neutral-500 space-y-0.5">
                              <p className="truncate">
                                <span className="font-medium text-neutral-700">User:</span>{" "}
                                {transaction.userName} ({transaction.userPhone})
                              </p>
                              <p>
                                <span className="font-medium text-neutral-700">ID:</span>{" "}
                                <span className="font-mono">
                                  {transaction.id.substring(0, 8)}...
                                </span>
                              </p>
                              {transaction.reference && (
                                <p className="truncate">
                                  <span className="font-medium text-neutral-700">Ref:</span>{" "}
                                  {transaction.reference}
                                </p>
                              )}
                              <p>{formatDate(transaction.date)}</p>
                            </div>
                          </div>
                        </div>

                        {/* Right side: amount + status */}
                        <div className="flex items-end justify-between sm:flex-col sm:items-end gap-2 sm:gap-3">
                          <div className="text-right">
                            <p
                              className={`text-sm sm:text-base md:text-lg font-extrabold mb-0.5 sm:mb-1 ${
                                transaction.type === "credit" &&
                                !transaction.description
                                  .trim()
                                  .toLowerCase()
                                  .startsWith("paystack top-up failed")
                                  ? "text-emerald-600"
                                  : "text-red-600"
                              }`}
                            >
                              {transaction.type === "credit" ? "+" : "-"}GHS{" "}
                              {transaction.amount.toFixed(2)}
                            </p>
                            <div className="text-[11px] sm:text-xs text-neutral-500 space-y-0.5">
                              {transaction.balanceBefore === 0 &&
                              transaction.balanceAfter === 0 ? (
                                <p>Balance change details not tracked for this transaction.</p>
                              ) : (
                                <>
                                  <p>
                                    Before: {formatMoney(transaction.balanceBefore)}
                                  </p>
                                  <p>
                                    After: {formatMoney(transaction.balanceAfter)}
                                  </p>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="flex-shrink-0">
                            {getStatusBadge(transaction.status)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Pagination */}
                  {filteredTransactions.length > itemsPerPage && (
                    <div className="mt-6 flex flex-col sm:flex-row items-center justify-between gap-4 pt-6 border-t border-neutral-200">
                      <div className="text-sm text-neutral-500">
                        Showing {(currentPage - 1) * itemsPerPage + 1} to{" "}
                        {Math.min(
                          currentPage * itemsPerPage,
                          filteredTransactions.length,
                        )}{" "}
                        of {filteredTransactions.length} transactions
                      </div>

                    <Pagination>
                      <PaginationContent>
                        <PaginationItem>
                          <PaginationPrevious
                            onClick={() =>
                              setCurrentPage(Math.max(1, currentPage - 1))
                            }
                            className={
                              currentPage === 1
                                ? "pointer-events-none opacity-50"
                                : "cursor-pointer"
                            }
                          />
                        </PaginationItem>

                        {totalPages > 0 && (
                          <PaginationItem>
                            <PaginationLink
                              onClick={() => setCurrentPage(1)}
                              isActive={currentPage === 1}
                              className="cursor-pointer"
                            >
                              1
                            </PaginationLink>
                          </PaginationItem>
                        )}

                        {totalPages > 1 && (
                          <>
                            {currentPage > 3 && totalPages > 4 && (
                              <PaginationItem>
                                <PaginationEllipsis />
                              </PaginationItem>
                            )}

                            {currentPage > 2 && currentPage <= totalPages && (
                              <PaginationItem>
                                <PaginationLink
                                  onClick={() =>
                                    setCurrentPage(currentPage - 1)
                                  }
                                  className="cursor-pointer"
                                >
                                  {currentPage - 1}
                                </PaginationLink>
                              </PaginationItem>
                            )}

                            {currentPage > 1 && currentPage < totalPages && (
                              <PaginationItem>
                                <PaginationLink
                                  isActive={true}
                                  className="cursor-pointer"
                                >
                                  {currentPage}
                                </PaginationLink>
                              </PaginationItem>
                            )}

                            {currentPage < totalPages - 1 &&
                              currentPage >= 1 && (
                                <PaginationItem>
                                  <PaginationLink
                                    onClick={() =>
                                      setCurrentPage(currentPage + 1)
                                    }
                                    className="cursor-pointer"
                                  >
                                    {currentPage + 1}
                                  </PaginationLink>
                                </PaginationItem>
                              )}

                            {currentPage < totalPages - 2 && totalPages > 4 && (
                              <PaginationItem>
                                <PaginationEllipsis />
                              </PaginationItem>
                            )}

                            {totalPages > 1 && (
                              <PaginationItem>
                                <PaginationLink
                                  onClick={() => setCurrentPage(totalPages)}
                                  isActive={currentPage === totalPages}
                                  className="cursor-pointer"
                                >
                                  {totalPages}
                                </PaginationLink>
                              </PaginationItem>
                            )}
                          </>
                        )}

                        <PaginationItem>
                          <PaginationNext
                            onClick={() =>
                              setCurrentPage(
                                Math.min(totalPages, currentPage + 1),
                              )
                            }
                            className={
                              currentPage === totalPages
                                ? "pointer-events-none opacity-50"
                                : "cursor-pointer"
                            }
                          />
                        </PaginationItem>
                      </PaginationContent>
                    </Pagination>
                  </div>
                    )}
                  </>
                )}
            </div>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
