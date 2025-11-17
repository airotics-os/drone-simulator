"use client";
import dynamic from "next/dynamic";
import { MapLibreProvider } from "@/context/MapLibreContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";

const LoginPage = dynamic(() => import("@/components/login/loginpage"), {
  ssr: false,
  loading: () => <div>Loading...</div>,
});

export default function Home() {
  return (
    <ClientOnly>
      <UIProvider>
        <MapLibreProvider>
          <LoginPage />
        </MapLibreProvider>
      </UIProvider>
    </ClientOnly>
  );
}
