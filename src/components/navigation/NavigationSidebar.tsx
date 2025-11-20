"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  LayoutDashboard,
  Plane,
  Package,
  BarChart3,
  Settings,
  Map,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  LogOut,
  User as UserIcon
} from "lucide-react";
import { useUser } from "@/context/UserContext";

export default function NavigationSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useUser();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);

  const navItems = [
    { 
      name: "Dashboard", 
      href: "/dashboard", 
      icon: LayoutDashboard,
      description: "Overview & metrics"
    },
    { 
      name: "Flight Control", 
      href: "/main", 
      icon: Map,
      description: "Live map control"
    },
    { 
      name: "Fleet", 
      href: "/fleet", 
      icon: Plane,
      description: "Manage drones"
    },
    { 
      name: "Missions", 
      href: "/missions", 
      icon: Package,
      description: "Delivery missions"
    },
    { 
      name: "Reports", 
      href: "/reports", 
      icon: BarChart3,
      description: "Analytics & stats"
    },
    { 
      name: "Settings", 
      href: "/settings", 
      icon: Settings,
      description: "System config"
    },
  ];

  const handleLogout = () => {
    logout();
    router.push("/");
  };

  return (
    <>
      {/* Mobile Menu Button */}
      <button
        onClick={() => setIsMobileOpen(!isMobileOpen)}
        className="fixed top-4 left-4 z-50 lg:hidden bg-slate-800 border border-slate-700 p-2 rounded-lg text-white hover:bg-slate-700 transition-all"
      >
        {isMobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
      </button>

      {/* Mobile Overlay */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
        />
      )}

      {/* Sidebar */}
      <div
        className={`fixed top-0 left-0 h-full bg-slate-900 border-r border-slate-700 transition-all duration-300 z-50 ${
          isCollapsed ? "w-20" : "w-64"
        } ${
          isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        {/* Header */}
        <div className="h-16 border-b border-slate-700 flex items-center justify-between px-4">
          {!isCollapsed && (
            <div>
              <h1 className="text-xl font-bold text-white">Drone Control</h1>
              <p className="text-xs text-slate-400">Delivery System</p>
            </div>
          )}
          {isCollapsed && (
            <div className="w-full flex justify-center">
              <Plane className="w-6 h-6 text-cyan-400" />
            </div>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="p-4 space-y-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href;
            
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setIsMobileOpen(false)}
                className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all group ${
                  isActive
                    ? "bg-cyan-500 text-white shadow-lg shadow-cyan-500/30"
                    : "text-slate-400 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                {!isCollapsed && (
                  <div className="flex-1">
                    <div className="font-medium">{item.name}</div>
                    <div className="text-xs opacity-70">{item.description}</div>
                  </div>
                )}
                {isCollapsed && (
                  <div className="absolute left-20 bg-slate-800 border border-slate-700 px-3 py-2 rounded-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity whitespace-nowrap">
                    <div className="text-sm font-medium text-white">{item.name}</div>
                    <div className="text-xs text-slate-400">{item.description}</div>
                  </div>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Collapse Button */}
        <button
          onClick={() => setIsCollapsed(!isCollapsed)}
          className="hidden lg:flex absolute -right-3 top-20 bg-slate-800 border border-slate-700 p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-700 transition-all"
        >
          {isCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>

        {/* Footer */}
        <div className="absolute bottom-0 left-0 right-0 p-4 border-t border-slate-700">
          {!isCollapsed ? (
            <div className="relative">
              <button
                onClick={() => setShowUserMenu(!showUserMenu)}
                className="w-full bg-slate-800/50 rounded-lg p-3 hover:bg-slate-700 transition-all"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 bg-cyan-500 rounded-full flex items-center justify-center text-white font-bold shrink-0">
                    {user?.initials || "A"}
                  </div>
                  <div className="flex-1 text-left">
                    <div className="text-sm font-semibold text-white">{user?.name || "Admin User"}</div>
                    <div className="text-xs text-slate-400">{user?.role || "System Administrator"}</div>
                  </div>
                </div>
              </button>

              {/* User Menu Dropdown */}
              {showUserMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowUserMenu(false)}
                  />
                  <div className="absolute bottom-full left-4 right-4 mb-2 bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-50 overflow-hidden">
                    <Link
                      href="/settings"
                      onClick={() => {
                        setShowUserMenu(false);
                        setIsMobileOpen(false);
                      }}
                      className="flex items-center gap-3 px-4 py-3 text-slate-300 hover:bg-slate-700 hover:text-white transition-all"
                    >
                      <Settings className="w-4 h-4" />
                      <span>Settings</span>
                    </Link>
                    <Link
                      href="/profile"
                      onClick={() => {
                        setShowUserMenu(false);
                        setIsMobileOpen(false);
                      }}
                      className="flex items-center gap-3 px-4 py-3 text-slate-300 hover:bg-slate-700 hover:text-white transition-all"
                    >
                      <UserIcon className="w-4 h-4" />
                      <span>Profile</span>
                    </Link>
                    <div className="border-t border-slate-700">
                      <button
                        onClick={handleLogout}
                        className="w-full flex items-center gap-3 px-4 py-3 text-red-400 hover:bg-slate-700 transition-all"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Logout</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="relative group">
              <button
                onClick={() => setShowUserMenu(!showUserMenu)}
                className="w-full flex justify-center hover:bg-slate-700 p-2 rounded-lg transition-all"
              >
                <div className="w-8 h-8 bg-cyan-500 rounded-full flex items-center justify-center text-white font-bold">
                  {user?.initials || "A"}
                </div>
              </button>

              {/* Collapsed User Menu */}
              {showUserMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowUserMenu(false)}
                  />
                  <div className="absolute bottom-0 left-20 bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-50 overflow-hidden w-48">
                    <div className="px-4 py-3 border-b border-slate-700">
                      <div className="text-sm font-semibold text-white">{user?.name || "Admin User"}</div>
                      <div className="text-xs text-slate-400">{user?.email || "admin@drone.com"}</div>
                    </div>
                    <Link
                      href="/settings"
                      onClick={() => {
                        setShowUserMenu(false);
                        setIsMobileOpen(false);
                      }}
                      className="flex items-center gap-3 px-4 py-3 text-slate-300 hover:bg-slate-700 hover:text-white transition-all"
                    >
                      <Settings className="w-4 h-4" />
                      <span>Settings</span>
                    </Link>
                    <Link
                      href="/profile"
                      onClick={() => {
                        setShowUserMenu(false);
                        setIsMobileOpen(false);
                      }}
                      className="flex items-center gap-3 px-4 py-3 text-slate-300 hover:bg-slate-700 hover:text-white transition-all"
                    >
                      <UserIcon className="w-4 h-4" />
                      <span>Profile</span>
                    </Link>
                    <div className="border-t border-slate-700">
                      <button
                        onClick={handleLogout}
                        className="w-full flex items-center gap-3 px-4 py-3 text-red-400 hover:bg-slate-700 transition-all"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Logout</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
