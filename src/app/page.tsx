"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import { CesiumProvider } from "@/context/CesiumContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";

const LoginPage = dynamic(() => import("@/components/login/loginpage"), {
  ssr: false,
  loading: () => null,
});

const SplashScreen = dynamic(() => import("@/components/ui/SplashScreen"), {
  ssr: false,
});

export default function Home() {
  const [showSplash, setShowSplash] = useState(true);

  return (
    <ClientOnly>
      {showSplash && (
        <SplashScreen onComplete={() => setShowSplash(false)} />
      )}
      <UIProvider>
        <CesiumProvider>
          <LoginPage />
        </CesiumProvider>
      </UIProvider>
    </ClientOnly>
  );
}
