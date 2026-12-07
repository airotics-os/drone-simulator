import { useState } from "react";
import { lazyComponent } from "@/lib/lazyComponent";
import { CesiumProvider } from "@/context/CesiumContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";

const LoginPage = lazyComponent(() => import("@/components/login/loginpage"), {
  loading: () => null,
});

const SplashScreen = lazyComponent(
  () => import("@/components/ui/SplashScreen"),
  {},
);

export default function Home() {
  const [showSplash, setShowSplash] = useState(true);

  return (
    <ClientOnly>
      {showSplash && <SplashScreen onComplete={() => setShowSplash(false)} />}
      <UIProvider>
        <CesiumProvider>
          <LoginPage />
        </CesiumProvider>
      </UIProvider>
    </ClientOnly>
  );
}
