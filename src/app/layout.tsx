"use client";

import "@/polyfills/storage";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import NavigationSidebar from "@/components/navigation/NavigationSidebar";
import { usePathname } from "next/navigation";
import { UserProvider } from "@/context/UserContext";
import { LocaleProvider, useTranslation } from "@/context/LocaleContext";
import { initRouteStoreSync } from "@/lib/routeStoreSync";
import { initSimulationFlightLogger } from "@/lib/simulationFlightLogger";
import ChatBot from "@/components/chatbot/ChatBot";

// Initialize route→mission sync once at module load (before any component renders)
initRouteStoreSync();
initSimulationFlightLogger();

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const pathname = usePathname();
  const isLoginPage = pathname === "/";

  return (
    <LocaleProvider>
      <LayoutInner isLoginPage={isLoginPage}>{children}</LayoutInner>
    </LocaleProvider>
  );
}

function LayoutInner({
  children,
  isLoginPage,
}: {
  children: React.ReactNode;
  isLoginPage: boolean;
}) {
  const { locale, t } = useTranslation();

  return (
    <html lang={locale}>
      <head>
        <title>{t("app.title")}</title>
        <meta name="description" content={t("app.description")} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <UserProvider>
          {!isLoginPage && <NavigationSidebar />}
          <div
            className={
              !isLoginPage ? "lg:ml-[4.5rem] transition-all duration-300" : ""
            }
          >
            {children}
          </div>
          {!isLoginPage && <ChatBot />}
        </UserProvider>
      </body>
    </html>
  );
}
