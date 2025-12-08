"use client";

import "@ant-design/v5-patch-for-react-19";
import "@/polyfills/storage";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import NavigationSidebar from "@/components/navigation/NavigationSidebar";
import { usePathname } from "next/navigation";
import { UserProvider } from "@/context/UserContext";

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
    <html lang="en">
      <head>
        <title>Drone Delivery Management System</title>
        <meta
          name="description"
          content="Professional drone delivery control and management platform"
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <UserProvider>
          {!isLoginPage && <NavigationSidebar />}
          <div
            className={
              !isLoginPage ? "lg:ml-64 transition-all duration-300" : ""
            }
          >
            {children}
          </div>
        </UserProvider>
      </body>
    </html>
  );
}
