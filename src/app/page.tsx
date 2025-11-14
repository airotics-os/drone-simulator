"use client";
import dynamic from "next/dynamic";
import { CesiumProvider } from "@/context/CesiumContext";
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
        <CesiumProvider>
          <LoginPage />
        </CesiumProvider>
      </UIProvider>
    </ClientOnly>
  );
}
