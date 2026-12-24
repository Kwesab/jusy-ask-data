import { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { logout } from "@/utils/logout";
import {
	LayoutDashboard,
	Users,
	PackageOpen,
	ShoppingCart,
	History,
	Settings,
	Bell,
	Shield,
	Banknote,
	LogOut,
	Menu,
	X,
	HelpCircle,
	ChevronLeft,
	DollarSign,
	CreditCard,
	Wallet,
	Sparkles,
	Zap,
	Phone,
	Code2,
	MessageSquare,
	MessageSquareText,
	FileText,
	BookOpen,
	GraduationCap,
	Crown,
	BadgeDollarSign,
	HeadphonesIcon,
	TrendingUp,
	Send,
} from "lucide-react";

type AdminLayoutProps = {
	children: React.ReactNode;
};

// Sections visible to ALL admin roles
const coreSections = [
  {
    title: "Core",
    items: [
      { name: "Dashboard",          href: "/admin",                  icon: LayoutDashboard },
      { name: "Users / Agents",     href: "/admin/users",            icon: Users },
      { name: "Orders",             href: "/admin/orders",           icon: ShoppingCart },
      { name: "Commission Payouts", href: "/admin/commission-payouts",icon: DollarSign },
      { name: "Phone Blocking",     href: "/admin/phone-blocking",   icon: Shield },
      { name: "Notifications",      href: "/admin/notifications",    icon: Bell },
    ],
  },
  {
    title: "Communications",
    items: [
      { name: "SMS",             href: "/admin/sms",         icon: MessageSquareText },
      { name: "SMS Broadcasts",  href: "/admin/broadcasts",  icon: Send },
      { name: "Support Desk",    href: "/admin/support",     icon: HeadphonesIcon },
      { name: "Issue Reports",   href: "/admin/issues",      icon: MessageSquare },
    ],
  },
];

// Sections ONLY for super-admin
const superAdminSections = [
  {
    title: "Finance",
    items: [
      { name: "Super Admin",     href: "/admin/owner",           icon: Crown },
      { name: "Finance / MoMo",  href: "/admin/finance",         icon: BadgeDollarSign },
      { name: "Withdrawals",     href: "/admin/withdrawals",     icon: Banknote },
      { name: "Manual Payments", href: "/admin/manual-payments", icon: CreditCard },
      { name: "Transactions",    href: "/admin/transactions",    icon: History },
      { name: "Revenue",         href: "/admin/revenue-analytics", icon: DollarSign },
      { name: "Reports",         href: "/admin/reports",         icon: TrendingUp },
    ],
  },
  {
    title: "Catalogue",
    items: [
      { name: "Packages",        href: "/admin/packages",        icon: PackageOpen },
      { name: "Airtime",         href: "/admin/airtime",         icon: Phone },
      { name: "AFA Registrations",href: "/admin/afa-registrations",icon: Shield },
      { name: "Result Checkers", href: "/admin/checkers",        icon: GraduationCap },
      { name: "Store & Services",href: "/admin/agent-services",  icon: Sparkles },
    ],
  },
  {
    title: "Config",
    items: [
      { name: "Contact & Payment",   href: "/admin/contact-settings", icon: Phone },
      { name: "System Config",       href: "/admin/system-config",    icon: Settings },
      { name: "Developer API",       href: "/admin/developer-api",    icon: Code2 },
      { name: "User Lookup",         href: "/admin/user-lookup",      icon: Wallet },
    ],
  },
];

export default function AdminLayout({ children }: AdminLayoutProps) {
	const location = useLocation();
	const navigate = useNavigate();
	const [sidebarOpen, setSidebarOpen] = useState(false);
	const [user, setUser] = useState<any>(null);
	const [isCollapsed, setIsCollapsed] = useState(false);

	useEffect(() => {
		const data = localStorage.getItem("user");
		if (data) setUser(JSON.parse(data));
	}, []);

	// Close the mobile drawer with Escape for keyboard users
	useEffect(() => {
		if (!sidebarOpen) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setSidebarOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [sidebarOpen]);

	const isActivePath = (href: string) =>
		location.pathname === href ||
		(href !== "/admin" && location.pathname.startsWith(href));

	const handleLogout = async () => {
		await logout();
		navigate("/login");
	};

	const getUserInitials = (u: any) => {
		const first = (u?.firstName || "").toString().trim();
		const last = (u?.lastName || "").toString().trim();
		const a = first ? first[0] : "";
		const b = last ? last[0] : "";
		const fallback = (u?.username || u?.phone || "U").toString().trim();
		const c = !a && !b ? (fallback ? fallback[0] : "U") : "";
		return (a + b + c).toUpperCase();
	};

	// Build sidebar sections based on role
	const isSuperAdmin = user?.role === "super-admin";
	const sections = isSuperAdmin
		? [...coreSections, ...superAdminSections]
		: coreSections; // regular admin: core only

	return (
		<div className="min-h-screen bg-neutral-50">
			<a
				href="#admin-main-content"
				className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg"
			>
				Skip to main content
			</a>
			{/* Top bar */}
			<header className="sticky top-0 z-50 bg-white border-b border-neutral-200">
				<div className="h-16 px-4 sm:px-6 flex items-center justify-between">
					<div className="flex items-center gap-3">
						<button
							className="lg:hidden inline-flex items-center justify-center h-9 w-9 rounded-md border border-neutral-200 hover:bg-neutral-100"
							onClick={() => setSidebarOpen(true)}
							aria-label="Open menu"
							aria-expanded={sidebarOpen}
							aria-controls="admin-mobile-nav"
						>
							<Menu className="w-5 h-5" />
						</button>
						<Link to="/" className="flex items-center gap-2">
              <div className="flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-md bg-amber-400 shadow-sm leading-none py-1">
                <span className="text-[6px] font-black tracking-tight" style={{ color: "#0f1f3d" }}>JUST</span>
                <span className="text-[6px] font-black tracking-tight" style={{ color: "#0f1f3d" }}>ASK</span>
                <span className="text-[6px] font-black tracking-tight" style={{ color: "#166534" }}>DATA</span>
              </div>
              <div className="leading-tight">
                <span className="font-black text-xs text-[#0f1f3d] tracking-wide block">JUST ASK DATA</span>
                <span className="text-[8px] text-neutral-400 tracking-wide block">JEHUCAL E-Business Centre</span>
              </div>
            </Link>
					</div>
					<div className="flex items-center gap-3">
						<button
							className="hidden lg:inline-flex items-center gap-2 px-3 py-2 rounded-md text-sm border border-neutral-200 hover:bg-neutral-100"
							onClick={() => setIsCollapsed(!isCollapsed)}
							title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
							aria-label="Toggle sidebar"
						>
							<ChevronLeft
								className={cn("w-4 h-4 transition-transform", isCollapsed ? "rotate-180" : "")}
							/>
							<span className={cn(isCollapsed ? "hidden" : "inline")}>Collapse</span>
						</button>
						{user && (
							<div className="hidden sm:flex items-center gap-3 text-sm text-neutral-700">
								<span className="font-semibold">
									{user.firstName} {user.lastName}
								</span>
								<span className="text-neutral-400">•</span>
								{user.role === "super-admin" ? (
									<span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-xs font-black text-neutral-900">
										👑 Super Admin
									</span>
								) : (
									<span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700 uppercase">
										Admin
									</span>
								)}
							</div>
						)}
						<button
							onClick={handleLogout}
							className="inline-flex items-center gap-2 px-3 py-2 rounded-md text-sm text-red-600 hover:bg-red-50"
						>
							<LogOut className="w-4 h-4" />
							Logout
						</button>
					</div>
				</div>
			</header>

			{/* Layout */}
			<div className="flex">
				{/* Sidebar (desktop) */}
				<aside
					className={cn(
						"hidden lg:flex flex-col bg-white border-r border-neutral-200 h-[calc(100vh-4rem)] fixed top-16 left-0 transition-[width] duration-200",
						isCollapsed ? "w-16" : "w-72"
					)}
				>
					{/* Make sidebar not scrollable on desktop */}
					<nav className="p-3 flex-1 overflow-y-auto overflow-x-hidden">
						{sections.map((section) => (
							<div key={section.title} className="mb-4">
								<div
									className={cn(
										"text-xs font-bold text-neutral-500 px-3 py-2",
										isCollapsed ? "sr-only" : "block"
									)}
								>
									{section.title}
								</div>
								<ul className="space-y-1">
								{section.items.map((item) => {
									const Icon = item.icon;
									const isActive = isActivePath(item.href);
									return (
										<li key={item.href}>
											<Link
												to={item.href}
												className={cn(
													"flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium",
													isActive
														? "bg-amber-400 text-neutral-900 font-semibold"
														: "text-neutral-700 hover:bg-neutral-100"
												)}
												aria-current={isActive ? "page" : undefined}
												title={item.name}
											>
													<Icon className="w-4 h-4" />
													<span className={cn(isCollapsed ? "hidden" : "inline")}>
														{item.name}
													</span>
												</Link>
											</li>
										);
									})}
								</ul>
							</div>
						))}
					</nav>
					{/* Footer actions + avatar at bottom-left */}
					<div className="p-3 border-t border-neutral-200">
						<div className={cn("flex items-center justify-between", isCollapsed ? "justify-center" : "")}>
							<div className="flex items-center gap-2">
								<Link
									to="/admin/system-config"
									title="Settings"
									className={cn(
										"inline-flex items-center justify-center rounded-md hover:bg-neutral-100",
										isCollapsed ? "h-9 w-9" : "px-3 py-2 text-sm text-neutral-700"
									)}
								>
									<Settings className="w-4 h-4" />
									<span className={cn("ml-2", isCollapsed ? "hidden" : "inline")}>Settings</span>
								</Link>
							<Link
								to="/admin/issues"
								title="Help"
								className={cn(
									"inline-flex items-center justify-center rounded-md hover:bg-neutral-100",
									isCollapsed ? "h-9 w-9" : "px-3 py-2 text-sm text-neutral-700"
								)}
							>
									<HelpCircle className="w-4 h-4" />
									<span className={cn("ml-2", isCollapsed ? "hidden" : "inline")}>Help</span>
								</Link>
							</div>
						</div>
						{/* Avatar pinned to bottom-left like the reference */}
						<div className={cn("mt-3 flex items-center", isCollapsed ? "justify-center" : "justify-start")}>
							<button
								title={`${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || "User"}
								className={cn(
									"h-10 w-10 rounded-full bg-neutral-900 text-white text-sm font-bold flex items-center justify-center",
									"hover:bg-neutral-800 transition-colors"
								)}
								onClick={() => navigate("/profile")}
								aria-label="Profile"
							>
								{getUserInitials(user)}
							</button>
							{!isCollapsed && user && (
								<div className="ml-3">
									<div className="text-sm font-semibold text-neutral-900">
										{user.firstName} {user.lastName}
									</div>
									<div className="text-xs text-neutral-500">{user.role}</div>
								</div>
							)}
						</div>
					</div>
				</aside>

				{/* Mobile sidebar (drawer) */}
				{sidebarOpen && (
					<>
						<div
							className="fixed inset-0 bg-black/30 z-40 lg:hidden"
							onClick={() => setSidebarOpen(false)}
						/>
						<aside id="admin-mobile-nav" role="dialog" aria-modal="true" aria-label="Admin menu" className="fixed inset-y-0 left-0 w-72 bg-white border-r border-neutral-200 z-50 lg:hidden">
							<div className="h-16 px-4 border-b border-neutral-200 flex items-center justify-between">
								<span className="font-bold">Admin</span>
								<button
									className="inline-flex items-center justify-center h-9 w-9 rounded-md border border-neutral-200 hover:bg-neutral-100"
									onClick={() => setSidebarOpen(false)}
									aria-label="Close menu"
								>
									<X className="w-5 h-5" />
								</button>
							</div>
							<nav className="p-3 overflow-y-auto h-[calc(100vh-4rem)]">
								{sections.map((section) => (
									<div key={section.title} className="mb-4">
										<div className="text-xs font-bold text-neutral-500 px-3 py-2">
											{section.title}
										</div>
										<ul className="space-y-1">
										{section.items.map((item) => {
											const Icon = item.icon;
											const isActive = isActivePath(item.href);
											return (
												<li key={item.href}>
													<Link
														to={item.href}
														onClick={() => setSidebarOpen(false)}
														aria-current={isActive ? "page" : undefined}
														className={cn(
															"flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium",
															isActive
																? "bg-amber-400 text-neutral-900 font-semibold"
																: "text-neutral-700 hover:bg-neutral-100"
														)}
													>
															<Icon className="w-4 h-4" />
															<span>{item.name}</span>
														</Link>
													</li>
												);
											})}
										</ul>
									</div>
								))}
							</nav>
						</aside>
					</>
				)}

				{/* Content */}
				<main id="admin-main-content" className={cn("flex-1 min-w-0 transition-[margin] duration-200", isCollapsed ? "lg:ml-16" : "lg:ml-72")}>
					<div className="p-4 sm:p-6">{children}</div>
				</main>
			</div>
		</div>
	);
}

