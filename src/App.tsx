import { useEffect } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import NavigationSidebar from "@/components/navigation/NavigationSidebar";
import { UserProvider } from "@/context/UserContext";
import { LocaleProvider, useTranslation } from "@/context/LocaleContext";
import { initRouteStoreSync } from "@/lib/routeStoreSync";
import { initSimulationFlightLogger } from "@/lib/simulationFlightLogger";
import { lazyComponent } from "@/lib/lazyComponent";
import ChatBot from "@/components/chatbot/ChatBot";
import LoginRoute from "@/pages/LoginRoute";

// Initialize route→mission sync once at module load (before any component renders)
initRouteStoreSync();
initSimulationFlightLogger();

// Each page is its own chunk, so the login screen loads without the maps.
const DashboardPage = lazyComponent(() => import("@/pages/DashboardPage"));
const MainPage = lazyComponent(() => import("@/pages/MainPage"));
const FleetPage = lazyComponent(() => import("@/pages/FleetPage"));
const MissionsPage = lazyComponent(() => import("@/pages/MissionsPage"));
const ReportsPage = lazyComponent(() => import("@/pages/ReportsPage"));
const FlightLogsPage = lazyComponent(() => import("@/pages/FlightLogsPage"));
const SettingsPage = lazyComponent(() => import("@/pages/SettingsPage"));
const ProfilePage = lazyComponent(() => import("@/pages/ProfilePage"));
const CctvPage = lazyComponent(() => import("@/pages/CctvPage"));

export default function App() {
  return (
    <LocaleProvider>
      <UserProvider>
        <Routes>
          <Route index element={<LoginRoute />} />
          <Route element={<AppShell />}>
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="main" element={<MainPage />} />
            <Route path="fleet" element={<FleetPage />} />
            <Route path="missions" element={<MissionsPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="flight-logs" element={<FlightLogsPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="cctv" element={<CctvPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <DocumentMeta />
      </UserProvider>
    </LocaleProvider>
  );
}

/** Sidebar + assistant around every page except the login screen. */
function AppShell() {
  return (
    <>
      <NavigationSidebar />
      <div className="lg:ml-[4.5rem] transition-all duration-300">
        <Outlet />
      </div>
      <ChatBot />
    </>
  );
}

/** Keeps <html lang>, the title and the description in the UI language. */
function DocumentMeta() {
  const { locale, t } = useTranslation();
  const { pathname } = useLocation();
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t("app.title");
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute("content", t("app.description"));
  }, [locale, t, pathname]);
  return null;
}
