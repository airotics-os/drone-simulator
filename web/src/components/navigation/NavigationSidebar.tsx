import { Link, useLocation, useNavigate } from "react-router";
import { useState } from "react";
import {
  LayoutDashboard,
  Drone,
  Package,
  BarChart3,
  Settings,
  Map,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  LogOut,
  User as UserIcon,
  ShieldCheck,
  Cpu,
  Signal,
  Wifi,
  FileText,
} from "lucide-react";
import { useUser } from "@/context/UserContext";
import { useTranslation } from "@/context/LocaleContext";

export default function NavigationSidebar() {
  // "/missions/" and "/missions" are the same page.
  const pathname = useLocation().pathname.replace(/(.)\/+$/, "$1");
  const navigate = useNavigate();
  const { user, logout } = useUser();
  const { t } = useTranslation();
  const [isCollapsed, setIsCollapsed] = useState(true);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);

  const navItems = [
    {
      name: t("nav.commandCenter"),
      href: "/dashboard",
      icon: LayoutDashboard,
      description: t("nav.commandCenter.desc"),
    },
    {
      name: t("nav.flightControl"),
      href: "/main",
      icon: Map,
      description: t("nav.flightControl.desc"),
    },
    {
      name: t("nav.fleetStatus"),
      href: "/fleet",
      icon: Drone,
      description: t("nav.fleetStatus.desc"),
    },
    {
      name: t("nav.missions"),
      href: "/missions",
      icon: Package,
      description: t("nav.missions.desc"),
    },
    {
      name: t("nav.analytics"),
      href: "/reports",
      icon: BarChart3,
      description: t("nav.analytics.desc"),
    },
    {
      name: t("nav.flightLogs"),
      href: "/flight-logs",
      icon: FileText,
      description: t("nav.flightLogs.desc"),
    },
    {
      name: t("nav.configuration"),
      href: "/settings",
      icon: Settings,
      description: t("nav.configuration.desc"),
    },
  ];

  const handleLogout = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setShowUserMenu(false);
    logout();
  };

  return (
    <>
      {/* Mobile Menu Button - High Tech Style */}
      <button
        onClick={() => setIsMobileOpen(!isMobileOpen)}
        className="fixed top-4 left-4 z-50 lg:hidden tech-border bg-card/80 p-2.5 rounded-sm text-foreground hover:bg-primary/20 hover:border-primary/50 transition-all backdrop-blur-md"
      >
        {isMobileOpen ? (
          <X className="w-5 h-5" />
        ) : (
          <Menu className="w-5 h-5" />
        )}
      </button>

      {/* Mobile Overlay with Grid Pattern */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 bg-background/90 z-40 lg:hidden backdrop-blur-sm bg-[linear-gradient(rgba(6,182,212,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(6,182,212,0.05)_1px,transparent_1px)] bg-[size:20px_20px]"
        />
      )}

      {/* Sidebar - Precision Dock */}
      <div
        className={`fixed top-0 left-0 h-full border-r border-border bg-card/95 backdrop-blur-xl transition-all duration-300 z-50 flex flex-col shadow-[4px_0_24px_rgba(0,0,0,0.5)] ${
          isCollapsed ? "w-[4.5rem]" : "w-72"
        } ${
          isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        {/* Header - Holographic Style */}
        <div className="h-20 flex items-center justify-between px-5 border-b border-border bg-gradient-to-b from-white/5 to-transparent">
          {!isCollapsed && (
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className="absolute inset-0 bg-primary/20 blur-md rounded-full animate-pulse"></div>
                <div className="relative border border-primary/50 bg-primary/10 w-10 h-10 flex items-center justify-center rounded-sm">
                  <Drone className="w-6 h-6 text-primary" />
                </div>
              </div>
              <div>
                <h1 className="text-lg font-bold text-foreground tracking-widest uppercase font-mono leading-none">
                  Drone<span className="text-primary">OS</span>
                </h1>
                <p className="text-[10px] text-primary/70 mt-1 font-mono tracking-widest">
                  {t("nav.sysVer")}
                </p>
              </div>
            </div>
          )}
          {isCollapsed && (
            <div className="w-full flex justify-center">
              <div className="relative border border-primary/50 bg-primary/10 w-10 h-10 flex items-center justify-center rounded-sm hover:bg-primary/20 transition-colors cursor-default">
                <Drone className="w-5 h-5 text-primary" />
              </div>
            </div>
          )}
        </div>

        {/* Status Indicators */}
        <div
          className={`px-4 py-2 border-b border-white/5 flex justify-between transition-opacity duration-300 ${isCollapsed ? "opacity-0 h-0 overflow-hidden" : "opacity-100"}`}
        >
          <div className="flex flex-col items-center">
            <span className="text-[8px] text-muted-foreground font-mono mb-1">
              {t("status.cpu")}
            </span>
            <div className="flex gap-0.5 h-2 items-end">
              <div className="w-1 bg-primary/40 h-full animate-[pulse_1s_ease-in-out_infinite]" />
              <div className="w-1 bg-primary/60 h-3/4 animate-[pulse_1.2s_ease-in-out_infinite]" />
              <div className="w-1 bg-primary h-1/2 animate-[pulse_0.8s_ease-in-out_infinite]" />
            </div>
          </div>
          <div className="flex flex-col items-center">
            <span className="text-[8px] text-muted-foreground font-mono mb-1">
              {t("status.net")}
            </span>
            <div className="w-6 h-2 bg-primary/20 rounded-sm overflow-hidden relative">
              <div className="absolute inset-0 bg-primary/60 w-3/4 animate-[shimmer_2s_linear_infinite]" />
            </div>
          </div>
          <div className="flex flex-col items-center">
            <span className="text-[8px] text-muted-foreground font-mono mb-1">
              {t("status.sig")}
            </span>
            <div className="flex gap-0.5 items-end h-2">
              <div className="w-1 h-1 bg-success rounded-full animate-bounce delay-75" />
              <div className="w-1 h-1.5 bg-success rounded-full animate-bounce delay-150" />
              <div className="w-1 h-2 bg-success rounded-full animate-bounce delay-300" />
            </div>
          </div>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto custom-scrollbar">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href;

            return (
              <Link
                key={item.href}
                to={item.href}
                title={`${item.name} — ${item.description}`}
                onClick={() => setIsMobileOpen(false)}
                className={`relative flex items-center gap-3 px-3 py-3 rounded-sm transition-all group overflow-hidden ${
                  isActive
                    ? "bg-primary/10 border-l-2 border-primary text-primary"
                    : "text-muted-foreground hover:text-foreground hover:bg-white/5 border-l-2 border-transparent hover:border-white/20"
                }`}
              >
                <Icon
                  className={`w-5 h-5 shrink-0 transition-all ${isActive ? "text-primary drop-shadow-[0_0_5px_rgba(6,182,212,0.5)]" : "group-hover:text-white"}`}
                />

                {!isCollapsed && (
                  <div className="flex-1">
                    <div
                      className={`text-sm font-medium tracking-wide ${isActive ? "text-foreground" : ""}`}
                    >
                      {item.name}
                    </div>
                  </div>
                )}

                {/* Active Indicator Line (Right) */}
                {isActive && !isCollapsed && (
                  <div className="w-1 h-1 bg-primary rounded-full shadow-[0_0_5px_currentColor]"></div>
                )}

                {/* Collapsed Tooltip */}
                {isCollapsed && (
                  <div className="absolute left-[3.8rem] bg-popover border border-border px-3 py-2.5 rounded-sm opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-200 translate-x-1 group-hover:translate-x-0 z-50 whitespace-nowrap shadow-xl">
                    <div className="text-xs font-bold text-foreground font-mono uppercase tracking-wider">
                      {item.name}
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">
                      {item.description}
                    </div>
                  </div>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Footer Area */}
        <div className="border-t border-border bg-black/20">
          {/* Collapse Button */}
          <button
            onClick={() => setIsCollapsed(!isCollapsed)}
            className="hidden lg:flex w-full items-center justify-center py-3 text-muted-foreground hover:text-primary transition-colors border-b border-border/50"
          >
            {isCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>

          <div className="p-3">
            {!isCollapsed ? (
              <div className="relative">
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className="w-full bg-secondary/50 border border-white/5 rounded-sm p-3 hover:bg-white/5 hover:border-primary/30 transition-all group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-sm bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-bold ring-1 ring-white/10 group-hover:ring-primary/50 transition-all">
                      {user?.initials || "A"}
                    </div>
                    <div className="flex-1 text-left overflow-hidden">
                      <div className="text-sm font-bold text-foreground truncate font-mono">
                        {user?.name || "Admin"}
                      </div>
                      <div className="text-[10px] text-primary flex items-center gap-1 uppercase tracking-wider">
                        <ShieldCheck className="w-3 h-3" />
                        {t("nav.admin")}
                      </div>
                    </div>
                    <Settings className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors hover:animate-spin" />
                  </div>
                </button>

                {/* User Menu Dropdown */}
                {showUserMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-[60]"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowUserMenu(false);
                      }}
                    />
                    <div
                      className="absolute bottom-full left-0 right-0 mb-2 bg-popover border border-border rounded-sm shadow-2xl animate-in slide-in-from-bottom-2 fade-in duration-200 p-1 z-[70]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Link
                        to="/settings"
                        onClick={() => setShowUserMenu(false)}
                        className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-white/5 rounded-sm transition-colors"
                      >
                        <Settings className="w-4 h-4 text-primary" />{" "}
                        {t("nav.settings")}
                      </Link>
                      <Link
                        to="/profile"
                        onClick={() => setShowUserMenu(false)}
                        className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-white/5 rounded-sm transition-colors"
                      >
                        <UserIcon className="w-4 h-4 text-primary" />{" "}
                        {t("nav.profile")}
                      </Link>
                      <div className="h-px bg-white/10 my-1" />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setShowUserMenu(false);
                          // Clear local app data, then end the server
                          // session (clears the HttpOnly cookie) and
                          // return to the login screen.
                          try {
                            localStorage.clear();
                          } catch {
                            // storage unavailable: nothing to clear
                          }
                          logout();
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 text-sm text-destructive hover:bg-destructive/10 rounded-sm transition-colors cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" />{" "}
                        {t("nav.terminateSession")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="relative group flex justify-center">
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className="w-9 h-9 rounded-sm bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-bold ring-1 ring-white/10 hover:ring-primary/50 transition-all"
                >
                  {user?.initials || "A"}
                </button>
                {showUserMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-[60]"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowUserMenu(false);
                      }}
                    />
                    <div
                      className="absolute bottom-0 left-16 mb-0 bg-popover border border-border p-1 rounded-sm w-48 shadow-2xl animate-in slide-in-from-left-2 fade-in z-[70]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="px-3 py-2 border-b border-border mb-1">
                        <p className="text-sm font-bold text-foreground font-mono">
                          {user?.name || "Admin"}
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          ID: 884-XJ-22
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setShowUserMenu(false);
                          // Clear local app data, then end the server
                          // session (clears the HttpOnly cookie) and
                          // return to the login screen.
                          try {
                            localStorage.clear();
                          } catch {
                            // storage unavailable: nothing to clear
                          }
                          logout();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-destructive hover:bg-destructive/10 rounded-sm cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" /> {t("nav.logout")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
