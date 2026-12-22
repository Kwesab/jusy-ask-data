import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import Layout from "@/components/Layout";
import NetworkLogo from "@/components/NetworkLogo";
import { cn } from "@/lib/utils";
import { getApiUrl } from "@/utils/api-config";
import { notify } from "@/components/app/notify";
import { formatDateTime, formatMoney } from "@/lib/format";
import {
  Search,
  RefreshCw,
  Package,
  CreditCard,
  DollarSign,
  Plus,
  AlertCircle,
} from "lucide-react";
import WhatsAppIcon from "@/components/WhatsAppIcon";
import { OrderStatusPill } from "@/components/app/StatusPill";
import { canCheckOnMtn } from "@/utils/mtn-check";
import MtnCheckPanel from "@/components/app/MtnCheckPanel";

/** Office WhatsApp — same line shown on login and in the site footer. */
const ADMIN_WHATSAPP = "233200000000";

export default function Orders() {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  // Set when the orders request fails — never pretend the list is empty.
  const [ordersError, setOrdersError] = useState(false);
  const [loadingTransactions, setLoadingTransactions] = useState(true);
  // Search and filter states for orders
  const [orderSearchQuery, setOrderSearchQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterNetwork, setFilterNetwork] = useState("all");

  // Search and filter states for transactions
  const [transactionSearchQuery, setTransactionSearchQuery] = useState("");
  const [filterTransactionType, setFilterTransactionType] = useState("all");

  // Pagination states
  const [orderPage, setOrderPage] = useState(1);
  const [transactionPage, setTransactionPage] = useState(1);
  const itemsPerPage = 10;

  useEffect(() => {
    // Get user from localStorage
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
  }, []);

  // Fetch data when user is loaded
  useEffect(() => {
    if (user) {
      fetchOrders();
      fetchTransactions();
    }
  }, [user]);

  // The server's status checker updates open orders every few minutes.
  // Reload quietly while any order is still open so the page shows it.
  const hasOpenOrders = orders.some((o) => o.status === "pending" || o.status === "processing");
  useEffect(() => {
    if (!user || !hasOpenOrders) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") fetchOrders(true);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [user, hasOpenOrders]);

  const fetchOrders = async (quiet = false) => {
    try {
      if (!quiet) setLoadingOrders(true);
      setOrdersError(false);

      // Try to fetch from data-orders API (real orders)
      const response = await fetch(getApiUrl(`/data-orders/user/${user?.id}`), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      if (response.ok) {
        const result = await response.json();
        if (result.success && Array.isArray(result.data)) {
          const transformedOrders = result.data.map((order: any) => ({
            id: order.id,
            packageName: order.package_name || "Unknown Package",
            packageSize: order.package_size || order.size || "N/A",
            network: order.network || "unknown",
            phoneNumber: order.phone_number,
            amount: Number(order.amount),
            status: order.status,
            createdAt: order.created_at,
            externalReference: order.external_reference || null,
            externalProvider: order.external_provider || null,
            mtnCheckResult: order.mtn_check_result || null,
            mtnCheckMessage: order.mtn_check_message || null,
          }));
          setOrders(transformedOrders);
          console.log(`Loaded ${transformedOrders.length} orders for user`);
        } else {
          setOrders([]);
        }
      } else if (!quiet) {
        setOrdersError(true);
      }
    } catch (error) {
      if (quiet) return;
      notify.error(error, "We could not load your orders. Please try again.");
      setOrdersError(true);
    } finally {
      if (!quiet) setLoadingOrders(false);
    }
  };

  const fetchTransactions = async () => {
    try {
      setLoadingTransactions(true);

      // Try to fetch wallet transactions
      const response = await fetch(getApiUrl(`/wallet/${user?.id}`), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      if (response.ok) {
        const result = await response.json();
        if (result.success && result.data?.transactions) {
          setTransactions(result.data.transactions);
          console.log(
            `Loaded ${result.data.transactions.length} transactions for user`,
          );
        } else {
          // Generate some demo transactions for now
          const demoTransactions = generateDemoTransactions();
          setTransactions(demoTransactions);
        }
      } else {
        // Generate demo transactions if API fails
        const demoTransactions = generateDemoTransactions();
        setTransactions(demoTransactions);
      }
    } catch (error) {
      notify.error(error, "We could not load your transactions. Please try again.");
      // Generate demo transactions on error
      const demoTransactions = generateDemoTransactions();
      setTransactions(demoTransactions);
    } finally {
      setLoadingTransactions(false);
    }
  };

  const generateDemoTransactions = () => {
    // No demo data - return empty array for production
    return [];
  };

  // Filter orders based on search and filters
  const filteredOrders = orders.filter((order) => {
    const matchesSearch =
      order.id.toLowerCase().includes(orderSearchQuery.toLowerCase()) ||
      order.packageName
        .toLowerCase()
        .includes(orderSearchQuery.toLowerCase()) ||
      (order.phoneNumber && order.phoneNumber.includes(orderSearchQuery));

    const matchesStatus =
      filterStatus === "all" ||
      order.status === filterStatus ||
      (filterStatus === "failed" && order.status === "rejected");
    const matchesNetwork =
      filterNetwork === "all" || String(order.network).toLowerCase().startsWith(filterNetwork);

    return matchesSearch && matchesStatus && matchesNetwork;
  });

  // Filter transactions based on search and filters
  const filteredTransactions = transactions.filter((transaction) => {
    const matchesSearch =
      transaction.id
        .toLowerCase()
        .includes(transactionSearchQuery.toLowerCase()) ||
      transaction.description
        .toLowerCase()
        .includes(transactionSearchQuery.toLowerCase());

    const matchesType =
      filterTransactionType === "all" ||
      transaction.type === filterTransactionType;

    return matchesSearch && matchesType;
  });

  // Pagination logic
  const totalOrderPages = Math.ceil(filteredOrders.length / itemsPerPage);
  const totalTransactionPages = Math.ceil(
    filteredTransactions.length / itemsPerPage,
  );

  const paginatedOrders = filteredOrders.slice(
    (orderPage - 1) * itemsPerPage,
    orderPage * itemsPerPage,
  );

  const paginatedTransactions = filteredTransactions.slice(
    (transactionPage - 1) * itemsPerPage,
    transactionPage * itemsPerPage,
  );

  // Reset pagination when filters change
  useEffect(() => {
    setOrderPage(1);
  }, [orderSearchQuery, filterStatus, filterNetwork]);

  useEffect(() => {
    setTransactionPage(1);
  }, [transactionSearchQuery, filterTransactionType]);

  // Shared formatter: "30 Sep 2026, 14:05" (docs/DESIGN_STANDARD.md §4).
  const formatDate = (dateString: string) => formatDateTime(dateString);

  // One tap to the office on WhatsApp with the order pre-filled — no forms,
  // no slide-over. The admin sees everything needed to act immediately.
  const getOrderReportUrl = (order: any) => {
    const message = [
      "Hello, I need help with my order.",
      `*Order:* ${order.packageName} for ${order.phoneNumber}`,
      `*Amount:* ${formatMoney(order.amount)}`,
      `*Status:* ${order.status}`,
      `*Ordered:* ${formatDate(order.createdAt)}`,
      `*Order ID:* ${order.id}`,
    ].join("\n");
    return `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(message)}`;
  };

  const orderStats = {
    totalOrders: orders.length,
    completedOrders: orders.filter((o) => o.status === "completed").length,
    pendingOrders: orders.filter((o) => o.status === "pending").length,
    totalSpent: orders
      .filter((o) => o.status === "completed")
      .reduce((sum, o) => sum + Number(o.amount || 0), 0),
  };

  const transactionStats = {
    totalTransactions: transactions.length,
    totalCredits: transactions
      .filter((t) => t.type === "credit")
      .reduce((sum, t) => sum + Number(t.amount || 0), 0),
    totalDebits: transactions
      .filter((t) => t.type === "debit")
      .reduce((sum, t) => sum + Number(t.amount || 0), 0),
    netAmount: transactions.reduce((sum, t) => {
      return t.type === "credit"
        ? sum + Number(t.amount || 0)
        : sum - Number(t.amount || 0);
    }, 0),
  };

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">
        {/* Page header — quiet row: title + one action */}
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto flex items-center justify-between gap-3 px-4 py-4">
            <h1 className="text-xl font-bold text-neutral-900">Orders</h1>
            <button
              onClick={() => {
                fetchOrders();
                fetchTransactions();
              }}
              disabled={loadingOrders || loadingTransactions}
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${loadingOrders || loadingTransactions ? "animate-spin" : ""}`}
              />
              {loadingOrders || loadingTransactions ? "Loading…" : "Refresh"}
            </button>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">

        {/* Tabs for Orders and Transactions */}
        <Tabs defaultValue="orders" className="space-y-6">
          <TabsList className="grid w-full grid-cols-2 bg-transparent gap-2 h-auto p-2">
            <TabsTrigger 
              value="orders" 
              className="min-h-[44px] rounded-full px-6 text-sm font-semibold transition-colors border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 data-[state=active]:border-neutral-900 data-[state=active]:bg-neutral-900 data-[state=active]:text-white data-[state=active]:shadow-sm"
            >
              Orders
            </TabsTrigger>
            <TabsTrigger
              value="transactions"
              className="min-h-[44px] rounded-full px-6 text-sm font-semibold transition-colors border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 data-[state=active]:border-neutral-900 data-[state=active]:bg-neutral-900 data-[state=active]:text-white data-[state=active]:shadow-sm"
            >
              Money
            </TabsTrigger>
          </TabsList>

          {/* Orders Tab */}
          <TabsContent value="orders" className="space-y-6">
            {/* Slim summary strip instead of four cards */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-neutral-200/60 bg-white px-4 py-3 text-sm">
              <span className="font-bold text-neutral-900">{orderStats.totalOrders} sent</span>
              <span className="text-neutral-300">•</span>
              <span className="font-semibold text-amber-700">{orderStats.pendingOrders} on the way</span>
              <span className="text-neutral-300">•</span>
              <span className="font-semibold text-neutral-700">{formatMoney(orderStats.totalSpent)} spent</span>
            </div>

            {/* Order Filters */}
            <div className="bg-white rounded-xl border border-neutral-200/60 p-4 shadow-sm mb-6">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="flex-1">
                  <div className="relative">
                    <Search className="absolute left-3 top-3 h-4 w-4 text-neutral-400" />
                    <Input
                      placeholder="Search by number or bundle"
                      value={orderSearchQuery}
                      onChange={(e) => setOrderSearchQuery(e.target.value)}
                      className="pl-10 border-neutral-300"
                    />
                  </div>
                </div>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger className="w-full sm:w-[150px] border-neutral-300">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="processing">Processing</SelectItem>
                    <SelectItem value="completed">Delivered</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={filterNetwork} onValueChange={setFilterNetwork}>
                  <SelectTrigger className="w-full sm:w-[150px] border-neutral-300">
                    <SelectValue placeholder="All networks" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All networks</SelectItem>
                    <SelectItem value="mtn">MTN</SelectItem>
                    <SelectItem value="telecel">Telecel</SelectItem>
                    <SelectItem value="at">AirtelTigo</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Orders List */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-neutral-900">Orders ({filteredOrders.length})</h2>
              </div>

              {/* Money info — collapsed by default, there when needed */}
              <details className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-xs sm:text-sm text-amber-900">
                <summary className="font-semibold cursor-pointer list-none flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  How your money is handled
                </summary>
                <div className="mt-2 space-y-1 pl-6">
                  <p>
                    Each order moves through three steps:{" "}
                    <span className="font-medium">Payment received → Processing → Delivered / Did not go through</span>.
                    If an order does not go through, the office sends it again
                    or returns the full amount{" "}
                    <span className="font-medium">to your wallet</span>.
                  </p>
                  <p className="text-[11px] sm:text-xs text-amber-800">
                    Always make sure the number and network are correct before you pay.
                    If you type a wrong number and the network delivers to that SIM,
                    we cannot reverse the bundle.
                  </p>
                </div>
              </details>

              {loadingOrders ? (
                <div className="text-center py-12">
                  <RefreshCw className="w-8 h-8 animate-spin text-neutral-400 mx-auto mb-3" />
                  <p className="text-sm font-medium text-neutral-700">Loading orders...</p>
                </div>
              ) : ordersError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-8 text-center">
                  <AlertCircle className="mx-auto mb-3 h-10 w-10 text-red-500" />
                  <p className="text-sm font-semibold text-red-800">We couldn't load your orders</p>
                  <p className="mt-1 text-xs text-red-700">
                    Your orders are safe. This is a connection problem on our side or yours.
                  </p>
                  <Button onClick={() => fetchOrders()} variant="outline" className="mt-4 h-11 border-red-300 bg-white">
                    <RefreshCw className="mr-2 h-4 w-4" />
                    Try again
                  </Button>
                </div>
              ) : filteredOrders.length === 0 ? (
                <div className="text-center py-12">
                  <Package className="w-12 h-12 text-neutral-400 mx-auto mb-3" />
                  <p className="text-sm font-medium text-neutral-700 mb-1">
                    {orders.length === 0 ? "No orders yet" : "Nothing matches your search"}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {orders.length === 0
                      ? "Your data purchases will show up here."
                      : "Try another number, bundle or filter."}
                  </p>
                  {orders.length === 0 && (
                    <a
                      href="/packages"
                      className="mt-4 inline-flex h-11 items-center justify-center rounded-xl bg-amber-400 px-5 text-sm font-bold text-neutral-900 hover:bg-amber-300"
                    >
                      Buy data
                    </a>
                  )}
                </div>
              ) : (
                <div className="border border-neutral-200 rounded-xl overflow-hidden">
                  {paginatedOrders.map((order, index) => {
                    const isFirst = index === 0;
                    const isLast = index === paginatedOrders.length - 1;

                    return (
                      <div key={order.id}>
                        <button
                          type="button"
                          onClick={() => navigate(`/orders/${order.id}`)}
                          aria-label={`Open order ${order.packageName} for ${order.phoneNumber}`}
                          className={cn(
                            "w-full flex items-center justify-between gap-4 p-4 text-left hover:bg-neutral-50 transition-colors",
                            // With "Check on MTN" under it, the line goes under the panel instead.
                            !isLast && !canCheckOnMtn(order) && "border-b border-neutral-200",
                            isFirst && "rounded-t-xl",
                            isLast && !canCheckOnMtn(order) && "rounded-b-xl",
                          )}
                        >
                          <div className="flex items-center gap-3 flex-1 min-w-0 text-left">
                            <NetworkLogo
                              network={order.network}
                              className="w-9 h-9 flex-shrink-0"
                            />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-bold text-neutral-900 truncate mb-0.5">
                                {order.packageName}
                              </p>
                              <div className="flex items-center gap-2 text-xs text-neutral-500">
                                <span className="font-medium text-neutral-700">
                                  {order.phoneNumber}
                                </span>
                                <span>•</span>
                                <span className="whitespace-nowrap">{formatDate(order.createdAt)}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 sm:gap-3 flex-shrink-0">
                            <div className="text-right">
                              <p className="text-sm font-bold text-neutral-900">
                                {formatMoney(order.amount)}
                              </p>
                            </div>
                            <OrderStatusPill status={order.status} />
                            <a
                              href={getOrderReportUrl(order)}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-700 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800 transition-colors"
                              title="Report this order on WhatsApp"
                              aria-label={`Report order ${order.packageName} for ${order.phoneNumber} on WhatsApp`}
                            >
                              <WhatsAppIcon className="h-4 w-4" />
                              Report
                            </a>
                          </div>
                        </button>

                        {/* Check on MTN: right under the order, any status, like AFA Portal */}
                        {canCheckOnMtn(order) && (
                          <MtnCheckPanel
                            className={cn("px-4 pb-4 pl-16", !isLast && "border-b border-neutral-200")}
                            orderId={order.id}
                            lastResult={order.mtnCheckResult}
                            lastMessage={order.mtnCheckMessage}
                            onChecked={(status) => {
                              if (status) setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, status } : o)));
                            }}
                          />
                        )}

                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination for Orders */}
              {totalOrderPages > 1 && (
                <div className="mt-6">
                  <Pagination>
                    <PaginationContent>
                      <PaginationItem>
                        <PaginationPrevious
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            setOrderPage(Math.max(1, orderPage - 1));
                          }}
                          className={
                            orderPage === 1
                              ? "pointer-events-none opacity-50"
                              : ""
                          }
                        />
                      </PaginationItem>

                      {[...Array(totalOrderPages)].map((_, i) => {
                        const page = i + 1;
                        if (
                          page === 1 ||
                          page === totalOrderPages ||
                          (page >= orderPage - 2 && page <= orderPage + 2)
                        ) {
                          return (
                            <PaginationItem key={page}>
                              <PaginationLink
                                href="#"
                                onClick={(e) => {
                                  e.preventDefault();
                                  setOrderPage(page);
                                }}
                                isActive={page === orderPage}
                              >
                                {page}
                              </PaginationLink>
                            </PaginationItem>
                          );
                        } else if (
                          page === orderPage - 3 ||
                          page === orderPage + 3
                        ) {
                          return (
                            <PaginationItem key={page}>
                              <PaginationEllipsis />
                            </PaginationItem>
                          );
                        }
                        return null;
                      })}

                      <PaginationItem>
                        <PaginationNext
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            setOrderPage(
                              Math.min(totalOrderPages, orderPage + 1),
                            );
                          }}
                          className={
                            orderPage === totalOrderPages
                              ? "pointer-events-none opacity-50"
                              : ""
                          }
                        />
                      </PaginationItem>
                    </PaginationContent>
                  </Pagination>
                </div>
              )}
            </div>
          </TabsContent>

          {/* Transactions Tab */}
          <TabsContent value="transactions" className="space-y-6">
            {/* Transaction Stats */}
            {/* Transaction Stats � quiet rows */}
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-xl border border-neutral-200 bg-white p-4">
                <p className="text-xs font-medium text-neutral-500">Transactions</p>
                <p className="mt-2 text-xl font-bold text-neutral-900">{transactionStats.totalTransactions}</p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-4">
                <p className="text-xs font-medium text-neutral-500">Credits</p>
                <p className="mt-2 text-xl font-bold text-neutral-900">{formatMoney(transactionStats.totalCredits)}</p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-4">
                <p className="text-xs font-medium text-neutral-500">Debits</p>
                <p className="mt-2 text-xl font-bold text-neutral-900">{formatMoney(transactionStats.totalDebits)}</p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-4">
                <p className="text-xs font-medium text-neutral-500">Net</p>
                <p className={`mt-2 text-xl font-bold ${transactionStats.netAmount >= 0 ? "text-emerald-700" : "text-red-700"}`}>
                  {formatMoney(transactionStats.netAmount)}
                </p>
              </div>
            </div>

            {/* Transaction Filters */}
            <div className="bg-white rounded-xl border border-neutral-200/60 p-4 shadow-sm mb-6">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="flex-1">
                  <div className="relative">
                    <Search className="absolute left-3 top-3 h-4 w-4 text-neutral-400" />
                    <Input
                      placeholder="Search transactions..."
                      value={transactionSearchQuery}
                      onChange={(e) => setTransactionSearchQuery(e.target.value)}
                      className="pl-10 border-neutral-300"
                    />
                  </div>
                </div>
                <Select value={filterTransactionType} onValueChange={setFilterTransactionType}>
                  <SelectTrigger className="w-full sm:w-[150px] border-neutral-300">
                    <SelectValue placeholder="All Types" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    <SelectItem value="credit">Credits</SelectItem>
                    <SelectItem value="debit">Debits</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Transactions List */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-neutral-900">Transactions ({filteredTransactions.length})</h2>
              </div>

              {loadingTransactions ? (
                <div className="text-center py-12">
                  <RefreshCw className="w-8 h-8 animate-spin text-neutral-400 mx-auto mb-3" />
                  <p className="text-sm font-medium text-neutral-700">Loading transactions...</p>
                </div>
              ) : filteredTransactions.length === 0 ? (
                <div className="text-center py-12">
                  <CreditCard className="w-12 h-12 text-neutral-400 mx-auto mb-3" />
                  <p className="text-sm font-medium text-neutral-700 mb-1">No transactions found</p>
                  <p className="text-xs text-neutral-500">
                    {transactions.length === 0
                      ? "No transactions have been made yet"
                      : "No transactions match your search criteria"}
                  </p>
                </div>
              ) : (
                <div className="border border-neutral-200 rounded-xl overflow-hidden">
                  {paginatedTransactions.map((transaction, index) => {
                    const isFirst = index === 0;
                    const isLast = index === paginatedTransactions.length - 1;
                    const isCredit = transaction.type === "credit";
                    
                    return (
                      <div
                        key={transaction.id}
                        className={cn(
                          "p-4 hover:bg-neutral-50 transition-colors",
                          !isLast && "border-b border-neutral-200",
                          isFirst && "rounded-t-xl",
                          isLast && "rounded-b-xl"
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3 flex-1 min-w-0">
                            <div className={cn(
                              "w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0",
                              isCredit ? "bg-emerald-100" : "bg-red-100"
                            )}>
                              {isCredit ? (
                                <Plus className="w-5 h-5 text-emerald-600" />
                              ) : (
                                <DollarSign className="w-5 h-5 text-red-600" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-bold text-neutral-900 truncate mb-0.5">
                                {transaction.description}
                              </p>
                              <p className="text-xs text-neutral-500">
                                {formatDate(transaction.created_at)}
                              </p>
                            </div>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <p className={cn(
                              "text-base font-extrabold",
                              isCredit ? "text-emerald-600" : "text-red-600"
                            )}>
                              {isCredit ? "+" : "-"}{formatMoney(transaction.amount)}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination for Transactions */}
              {totalTransactionPages > 1 && (
                <div className="mt-6">
                  <Pagination>
                    <PaginationContent>
                      <PaginationItem>
                        <PaginationPrevious
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            setTransactionPage(Math.max(1, transactionPage - 1));
                          }}
                          className={
                            transactionPage === 1
                              ? "pointer-events-none opacity-50"
                              : ""
                          }
                        />
                      </PaginationItem>

                      {[...Array(totalTransactionPages)].map((_, i) => {
                        const page = i + 1;
                        if (
                          page === 1 ||
                          page === totalTransactionPages ||
                          (page >= transactionPage - 2 && page <= transactionPage + 2)
                        ) {
                          return (
                            <PaginationItem key={page}>
                              <PaginationLink
                                href="#"
                                onClick={(e) => {
                                  e.preventDefault();
                                  setTransactionPage(page);
                                }}
                                isActive={page === transactionPage}
                              >
                                {page}
                              </PaginationLink>
                            </PaginationItem>
                          );
                        } else if (
                          page === transactionPage - 3 ||
                          page === transactionPage + 3
                        ) {
                          return (
                            <PaginationItem key={page}>
                              <PaginationEllipsis />
                            </PaginationItem>
                          );
                        }
                        return null;
                      })}

                      <PaginationItem>
                        <PaginationNext
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            setTransactionPage(
                              Math.min(totalTransactionPages, transactionPage + 1)
                            );
                          }}
                          className={
                            transactionPage === totalTransactionPages
                              ? "pointer-events-none opacity-50"
                              : ""
                          }
                        />
                      </PaginationItem>
                    </PaginationContent>
                  </Pagination>
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
        </div>
      </div>
    </Layout>
  );
}

