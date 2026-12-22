/**
 * Layout — Just Ask Data Agent/Customer Shell
 * Design inspired by jehucale-business.com agent dashboard:
 *   - Clean white left sidebar with collapse arrow
 *   - Section heading "AGENT" above nav items
 *   - Icon + label nav rows, active row highlighted blue
 *   - Top bar: logo left, notification bell + cart + user avatar right
 */
import { useState, useEffect, useCallback } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard, ShoppingCart, Wallet, Smartphone, History,
  Shield, GraduationCap, FileText, Globe, Layers, MessageSquare,
  Coins, DollarSign, TrendingUp, Settings, LogOut, Bell,
  ChevronLeft, Menu, X, User, Sparkles, BookOpen, HelpCircle,
  ShoppingBag,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { logout } from "@/utils/logout";
import { getApiUrl } from "@/utils/api-config";
import BottomNav from "./BottomNav";
import NotificationBanner from "./NotificationBanner";
import WhatsAppFAB from "./WhatsAppFAB";

interface LayoutProps {
  children: React.ReactNode;
  user?: any;
}

// ── Logo ─────────────────────────────────────────────────────────────────────
function SidebarLogo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-8 w-8 shrink-0 flex-col items-center justify-center rounded-lg bg-amber-400 leading-none py-1">
        <span className="text-[6px] font-black" style={{ color: "#0f1f3d" }}>JUST</span>
        <span className="text-[6px] font-black" style={{ color: "#0f1f3d" }}>ASK</span>
        <span className="text-[6px] font-black" style={{ color: "#166534" }}>DATA</span>
      </div>
      <div>
        <p className="text-sm font-black tracking-tight text-neutral-900 leading-none">Just Ask Data</p>
        <p className="text-[9px] text-neutral-400 leading-none mt-0.5">JEHUCAL</p>
      </div>
    </div>
  );
}

// ── Nav item ─────────────────────────────────────────────────────────────────
function NavItem({
  href, label, icon: Icon, active, collapsed,
  onClick,
}: {
  href: string; label: string; icon: any; active: boolean; collapsed: boolean;
  onClick?: () => void;
}) {
  return (
    <Link
      to={href}
      onClick={onClick}
      title={collapsed ? label : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all",
        active
          ? "bg-blue-50 text-blue-600"
          : "text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900",
        collapsed && "justify-center px-2",
      )}
    >
      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-blue-500" : "text-neutral-400")} />
      {!collapsed && <span className="truncate">{label}</span>}
    </Link>
  );
}

export default function Layout({ children, user: propUser }: LayoutProps) {
  const location   = useLocation();
  const navigate   = useNavigate();
  const [user, setUser]               = useState<any>(propUser || null);
  const [collapsed, setCollapsed]     = useState(false);
  const [mobileOpen, setMobileOpen]   = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [siteName, setSiteName]       = useState("Just Ask Data");

  useEffect(() => {
    if (!propUser) {
      const raw = localStorage.getItem("user");
      if (raw) try { setUser(JSON.parse(raw)); } catch { /* ignore */ }
    }
  }, [propUser]);

  useEffect(() => {
    const saved = localStorage.getItem("platformSettings");
    if (saved) try { const s = JSON.parse(saved); if (s.siteName) setSiteName(s.siteName); } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    const load = async () => {
      try {
        const token = localStorage.getItem("token");
        const res = await fetch(getApiUrl("/notifications"), {
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success) setNotifications(data.data?.filter((n: any) => n.isActive) ?? []);
        }
      } catch { /* silent */ }
    };
    load();
    const id = window.setInterval(load, 60_000);
    return () => clearInterval(id);
  }, []);

  const isActive = (href: string) =>
    location.pathname === href || (href !== "/dashboard" && href !== "/" && location.pathname.startsWith(href));

  const isAdmin    = user?.role === "admin" || user?.role === "super-admin";
  const isAgent    = user?.role === "agent" || user?.role === "sub-agent" || user?.tier === "vip" || user?.tier === "premium";
  const isLoggedIn = !!user;

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const getUserInitials = () => {
    const f = (user?.firstName || user?.first_name || "").trim();
    const l = (user?.lastName  || user?.last_name  || "").trim();
    return ((f[0] || "") + (l[0] || "")).toUpperCase() || "U";
  };

  // ── Nav sections ──────────────────────────────────────────────────────────
  const mainNav = [
    { label: "Dashboard",      href: "/dashboard",        icon: LayoutDashboard },
    { label: "Orders",         href: "/orders",           icon: ShoppingCart },
    { label: "Wallet",         href: "/wallet",           icon: Wallet },
    { label: "AFA",            href: "/afa-registration", icon: Shield },
    { label: "Result Checker", href: "/checkers",         icon: GraduationCap },
    { label: "Store Dashboard",href: "/storefront",       icon: Globe },
    { label: "Settings",       href: "/profile",          icon: Settings },
  ];

  const servicesNav: { label: string; href: string; icon: any }[] = [];
  const bottomNav: { label: string; href: string; icon: any }[] = [];

  // ── Logged-out: no sidebar ────────────────────────────────────────────────
  if (!isLoggedIn) {
    return (
      <>
        <NotificationBanner />
        <main>{children}</main>
        <WhatsAppFAB />
      </>
    );
  }

  // ── Sidebar content (shared between mobile drawer and desktop) ────────────
  const SidebarContent = ({ onNav }: { onNav?: () => void }) => (
    <div className="flex h-full flex-col">
      {/* Logo + collapse */}
      <div className="flex h-14 items-center justify-between border-b border-neutral-100 px-4">
        {!collapsed && <SidebarLogo />}
        <button
          onClick={() => setCollapsed(c => !c)}
          className="hidden lg:flex h-7 w-7 items-center justify-center rounded-md hover:bg-neutral-100 text-neutral-400 hover:text-neutral-700 transition-colors ml-auto"
          title={collapsed ? "Expand" : "Collapse"}
        >
          <ChevronLeft className={cn("h-4 w-4 transition-transform", collapsed && "rotate-180")} />
        </button>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto px-2 py-4 space-y-1">
          {!collapsed && (
            <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-widest text-neutral-400">
              {isAgent ? "Agent" : "Account"}
            </p>
          )}
          {mainNav.map(item => (
            <NavItem key={item.href} {...item} active={isActive(item.href)} collapsed={collapsed} onClick={onNav} />
          ))}
        </nav>

      {/* Logout */}
      <div className="border-t border-neutral-100 p-2">
        <button
          onClick={handleLogout}
          className={cn(
            "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-neutral-500 hover:bg-red-50 hover:text-red-600 transition-all",
            collapsed && "justify-center px-2"
          )}
          title={collapsed ? "Log out" : undefined}
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {!collapsed && "Log out"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-neutral-50 overflow-hidden">

      {/* ── Desktop sidebar ── */}
      <aside className={cn(
        "hidden lg:flex flex-col flex-shrink-0 bg-white border-r border-neutral-200 transition-[width] duration-200 overflow-hidden",
        collapsed ? "w-14" : "w-56"
      )}>
        <SidebarContent />
      </aside>

      {/* ── Mobile sidebar drawer ── */}
      {mobileOpen && (
        <>
          <div className="fixed inset-0 z-40 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="fixed left-0 top-0 z-50 h-full w-64 bg-white border-r border-neutral-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-neutral-100 px-4 h-14">
              <SidebarLogo />
              <button onClick={() => setMobileOpen(false)} className="p-1 text-neutral-400 hover:text-neutral-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="h-[calc(100%-3.5rem)] overflow-y-auto">
              <SidebarContent onNav={() => setMobileOpen(false)} />
            </div>
          </aside>
        </>
      )}

      {/* ── Main area ── */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">

        {/* Top bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-4 gap-3">
          {/* Mobile menu + logo */}
          <div className="flex items-center gap-3">
            <button
              className="lg:hidden p-1.5 rounded-md hover:bg-neutral-100 text-neutral-500"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="lg:hidden text-sm font-black text-neutral-900">{siteName}</span>
          </div>

          {/* Right: bell + user */}
          <div className="flex items-center gap-2 ml-auto">
            {/* Notification bell */}
            <button className="relative p-2 rounded-lg hover:bg-neutral-100 text-neutral-500 transition-colors">
              <Bell className="h-5 w-5" />
              {notifications.length > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-blue-500" />
              )}
            </button>

            {/* User chip */}
            <div className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-sm">
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">
                {getUserInitials()}
              </div>
              <span className="hidden sm:block font-medium text-neutral-700 max-w-[120px] truncate">
                {(user?.firstName || user?.first_name || "")} {(user?.lastName || user?.last_name || "")}
              </span>
            </div>
          </div>
        </header>

        <NotificationBanner />

        {/* Page content */}
        <main id="main-content" className="flex-1 overflow-y-auto">
          {children}
        </main>

        {/* Mobile bottom nav */}
        <BottomNav />
      </div>

      <WhatsAppFAB />
    </div>
  );
}
