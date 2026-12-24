import { Suspense } from "react";
import { lazyWithReload as lazy } from "./utils/lazy-with-reload";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import RouteSeo from "./components/RouteSeo";
import ScrollToTop from "./components/ScrollToTop";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { ThemeProvider } from "./contexts/ThemeContext";
import { WalletBalanceProvider } from "./contexts/WalletBalanceContext";
import { ConfirmProvider } from "./components/app/ConfirmDialog";
import { RequireAdmin, RequireAuth, RequireAgent, RequireAgentSetup, RequireFinance, RequireSupport, RequireSuperAdmin } from "./components/RouteGuards";
import MaintenanceGuard from "./components/MaintenanceGuard";

// Pages
// The store is the landing page and stays eager (first paint). Everything
// behind auth loads on demand so the initial bundle is storefront + shell only.
import StoreIndex from "./pages/StoreIndex";
import Login from "./pages/Login";
import ForgotPassword from "./pages/ForgotPassword";
import Signup from "./pages/Signup";
const Dashboard = lazy(() => import("./pages/Dashboard"));
const DataPackages = lazy(() => import("./pages/DataPackages"));
const Airtime = lazy(() => import("./pages/Airtime"));
const Receipt = lazy(() => import("./pages/Receipt"));
const Orders = lazy(() => import("./pages/Orders"));
const OrderDetail = lazy(() => import("./pages/OrderDetail"));
const Wallet = lazy(() => import("./pages/Wallet"));
const AFARegistration = lazy(() => import("./pages/AFARegistration"));
const Profile = lazy(() => import("./pages/Profile"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));
const Commissions = lazy(() => import("./pages/Commissions"));
const ClientTransactions = lazy(() => import("./pages/ClientTransactions"));
const AgentServices = lazy(() => import("./pages/AgentServices"));
const AdminAgentServices = lazy(() => import("./pages/AdminAgentServices"));
// Admin pages load on demand — they pull heavy libraries (charts, Excel)
// no customer should download on first paint.
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminUsers = lazy(() => import("./pages/AdminUsers"));
const AdminPackages = lazy(() => import("./pages/AdminPackages"));
const AdminOrders = lazy(() => import("./pages/AdminOrders"));
const AdminAirtime = lazy(() => import("./pages/AdminAirtime"));
const AdminTransactionHistory = lazy(() => import("./pages/AdminTransactionHistory"));
const AdminNotifications = lazy(() => import("./pages/AdminNotifications"));
const AdminSMS = lazy(() => import("./pages/AdminSMS"));
const AdminAFARegistrations = lazy(() => import("./pages/AdminAFARegistrations"));
const AdminSystemConfig = lazy(() => import("./pages/AdminSystemConfig"));
const AdminWithdrawals = lazy(() => import("./pages/AdminWithdrawals"));
const AdminManualPayments = lazy(() => import("./pages/AdminManualPayments"));
const AdminRevenueAnalytics = lazy(() => import("./pages/AdminRevenueAnalytics"));
const AdminDeveloperAPI = lazy(() => import("./pages/AdminDeveloperAPI"));
const AdminIssues = lazy(() => import("./pages/AdminIssues"));
const AdminCheckers = lazy(() => import("./pages/AdminCheckers"));
const AdminUserLookup = lazy(() => import("./pages/AdminUserLookup"));
const AdminOwnerDashboard = lazy(() => import("./pages/AdminOwnerDashboard"));
const AdminContactSettings = lazy(() => import("./pages/AdminContactSettings"));
const AdminPhoneBlocking = lazy(() => import("./pages/AdminPhoneBlocking"));
const AdminCommissionPayouts = lazy(() => import("./pages/AdminCommissionPayouts"));
const FinanceDashboard = lazy(() => import("./pages/FinanceDashboard"));
const SupportDashboard = lazy(() => import("./pages/SupportDashboard"));
const AdminBroadcasts = lazy(() => import("./pages/AdminBroadcasts"));
const AdminReports = lazy(() => import("./pages/AdminReports"));
const Messages = lazy(() => import("./pages/Messages"));
import ReportIssue from "./pages/ReportIssue";
import DeveloperDocs from "./pages/DeveloperDocs";
import BuyRequest from "./pages/BuyRequest";
import CheckOrderStatus from "./pages/CheckOrderStatus";
const AgentSetup = lazy(() => import("./pages/AgentSetup"));
const AgentStorefront = lazy(() => import("./pages/AgentStorefront"));
const BulkOrder = lazy(() => import("./pages/BulkOrder"));
const Checkers = lazy(() => import("./pages/Checkers"));
import NotFound from "./pages/NotFound";
const StoreCheckers = lazy(() => import("./pages/StoreCheckers"));
const StoreAFA = lazy(() => import("./pages/StoreAFA"));
const StoreServices = lazy(() => import("./pages/StoreServices"));
const StoreMtnCheck = lazy(() => import("./pages/StoreMtnCheck"));

const App = () => (
    <TooltipProvider>
      <ThemeProvider>
        <WalletBalanceProvider>
        <ConfirmProvider>
        <Sonner />
        <ToastContainer
          position="top-right"
          autoClose={3000}
          hideProgressBar={false}
          newestOnTop={true}
          closeOnClick
          rtl={false}
          pauseOnFocusLoss
          draggable
          pauseOnHover
          className="custom-toast-container"
          toastClassName="custom-toast"
          progressClassName="custom-toast-progress"
        />
        <BrowserRouter>
          <RouteSeo />
          <ScrollToTop />
          <MaintenanceGuard>
          <Suspense
            fallback={
              <div className="flex min-h-screen items-center justify-center">
                <p className="text-sm text-neutral-500">Loading…</p>
              </div>
            }
          >
          <Routes>
            {/* Public routes */}
            {/* The store is the front door: every service, buyable in one tap */}
            <Route path="/" element={<StoreIndex />} />
            <Route path="/store" element={<StoreIndex />} />
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/privacy-policy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsOfService />} />
            <Route path="/buy/:username" element={<BuyRequest />} />
            <Route path="/check-order" element={<CheckOrderStatus />} />
            {/* Standalone product storefronts (public, single-purpose pages) */}
            <Route path="/store/checkers" element={<StoreCheckers />} />
            <Route path="/store/afa" element={<StoreAFA />} />
            <Route path="/store/services" element={<StoreServices />} />
            <Route path="/store/mtn-check" element={<StoreMtnCheck />} />
            {/* Customer routes (protected) */}
            <Route path="/dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
            <Route path="/packages" element={<RequireAuth><DataPackages /></RequireAuth>} />
            <Route path="/airtime" element={<RequireAuth><Airtime /></RequireAuth>} />
            <Route path="/receipt/:kind/:id" element={<RequireAuth><Receipt /></RequireAuth>} />
            {/* QR sales are paid by guests: the payment reference is the key, no session. */}
            <Route path="/receipt/qr/:id" element={<Receipt />} />
            <Route path="/wallet" element={<RequireAuth><Wallet /></RequireAuth>} />
            <Route path="/orders" element={<RequireAuth><Orders /></RequireAuth>} />
            <Route path="/orders/:id" element={<RequireAuth><OrderDetail /></RequireAuth>} />
            <Route path="/afa-registration" element={<RequireAuth><AFARegistration /></RequireAuth>} />
            <Route path="/checkers" element={<RequireAuth><Checkers /></RequireAuth>} />
            <Route path="/afa" element={<Navigate to="/afa-registration" replace />} />
            <Route path="/profile" element={<RequireAuth><Profile /></RequireAuth>} />
            <Route path="/commissions" element={<RequireAgent><Commissions /></RequireAgent>} />
            <Route path="/storefront" element={<RequireAgent><AgentStorefront /></RequireAgent>} />
            <Route path="/bulk-order" element={<RequireAgent><BulkOrder /></RequireAgent>} />
            {/* Sellers only: today's top-ups and sales, lifetime and average sales, refunds */}
            <Route path="/client-transactions" element={<RequireAgent><ClientTransactions /></RequireAgent>} />
            <Route path="/services" element={<RequireAuth><AgentServices /></RequireAuth>} />
            {/* Settings only held switches nothing read — the profile is the real place. */}
            <Route path="/settings" element={<Navigate to="/profile" replace />} />
            {/* Agent-only routes (vip/premium tiers) */}
            {/* One "My prices" page; both addresses lead to it. */}
            <Route path="/agent-pricing" element={<RequireAgent><AgentSetup /></RequireAgent>} />
            <Route path="/agent-setup" element={<RequireAgentSetup><AgentSetup /></RequireAgentSetup>} />
            {/* API Integration guide */}
            {/* Public developer API docs */}
            <Route path="/developer" element={<DeveloperDocs />} />
            {/* Admin routes (admin only) */}
            <Route path="/admin" element={<RequireAdmin><AdminDashboard /></RequireAdmin>} />
            <Route path="/admin/users" element={<RequireAdmin><AdminUsers /></RequireAdmin>} />
            <Route path="/admin/user-lookup" element={<RequireSuperAdmin><AdminUserLookup /></RequireSuperAdmin>} />
            <Route path="/admin/packages" element={<RequireSuperAdmin><AdminPackages /></RequireSuperAdmin>} />
            <Route path="/admin/orders" element={<RequireAdmin><AdminOrders /></RequireAdmin>} />
            <Route path="/admin/airtime" element={<RequireSuperAdmin><AdminAirtime /></RequireSuperAdmin>} />
            <Route
              path="/admin/transactions"
              element={<RequireSuperAdmin><AdminTransactionHistory /></RequireSuperAdmin>}
            />
            {/* Old business-registration review page — its API no longer exists. */}
            <Route path="/admin/order-processing" element={<Navigate to="/admin/orders" replace />} />
            {/* Promotions were a stub (the server stored nothing) — removed. */}
            <Route path="/admin/promotions" element={<Navigate to="/admin" replace />} />
            <Route
              path="/admin/agent-services"
              element={<RequireAdmin><AdminAgentServices /></RequireAdmin>}
            />
            <Route
              path="/admin/notifications"
              element={<RequireAdmin><AdminNotifications /></RequireAdmin>}
            />
            <Route
              path="/admin/sms"
              element={<RequireAdmin><AdminSMS /></RequireAdmin>}
            />
            <Route
              path="/admin/system-config"
              element={<RequireSuperAdmin><AdminSystemConfig /></RequireSuperAdmin>}
            />
            <Route
              path="/admin/afa-registrations"
              element={<RequireSuperAdmin><AdminAFARegistrations /></RequireSuperAdmin>}
            />
            <Route path="/admin/withdrawals" element={<RequireSuperAdmin><AdminWithdrawals /></RequireSuperAdmin>} />
            <Route path="/admin/manual-payments" element={<RequireSuperAdmin><AdminManualPayments /></RequireSuperAdmin>} />
            <Route path="/admin/revenue-analytics" element={<RequireSuperAdmin><AdminRevenueAnalytics /></RequireSuperAdmin>} />
            <Route path="/admin/developer-api" element={<RequireSuperAdmin><AdminDeveloperAPI /></RequireSuperAdmin>} />
            <Route path="/admin/checkers" element={<RequireSuperAdmin><AdminCheckers /></RequireSuperAdmin>} />
            {/* Store cards now live on the Store & services page. */}
            <Route path="/admin/store-cards" element={<Navigate to="/admin/agent-services?to=store" replace />} />
            <Route path="/admin/issues" element={<RequireAdmin><AdminIssues /></RequireAdmin>} />
            {/* Owner Dashboard — full financial visibility + audit trail */}
            <Route path="/admin/owner" element={<RequireSuperAdmin><AdminOwnerDashboard /></RequireSuperAdmin>} />
            {/* Contact & Payment Settings — super admin only */}
            <Route path="/admin/contact-settings" element={<RequireSuperAdmin><AdminContactSettings /></RequireSuperAdmin>} />
            {/* Phone blocking */}
            <Route path="/admin/phone-blocking" element={<RequireAdmin><AdminPhoneBlocking /></RequireAdmin>} />
            {/* Commission payout requests */}
            <Route path="/admin/commission-payouts" element={<RequireAdmin><AdminCommissionPayouts /></RequireAdmin>} />
            {/* Finance Officer — MoMo verification, reconciliation */}
            <Route path="/admin/finance" element={<RequireFinance><FinanceDashboard /></RequireFinance>} />
            {/* Customer Support — complaints + escalation */}
            <Route path="/admin/support" element={<RequireSupport><SupportDashboard /></RequireSupport>} />
            {/* SMS Broadcasts */}
            <Route path="/admin/broadcasts" element={<RequireAdmin><AdminBroadcasts /></RequireAdmin>} />
            {/* Business Reports */}
            <Route path="/admin/reports" element={<RequireSuperAdmin><AdminReports /></RequireSuperAdmin>} />
            {/* Internal Messaging — agents + staff */}
            <Route path="/messages" element={<RequireAuth><Messages /></RequireAuth>} />
            {/* User support */}
            <Route path="/report-issue" element={<RequireAuth><ReportIssue /></RequireAuth>} />
            {/* Catch-all route */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
          </MaintenanceGuard>
        </BrowserRouter>
        </ConfirmProvider>
        </WalletBalanceProvider>
      </ThemeProvider>
    </TooltipProvider>
);

export default App;
