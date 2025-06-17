"use client";
import { CesiumProvider } from "@/context/CesiumContext";
import { UIProvider } from "@/context/UIContext";
import LoginPage from "@/components/login/loginpage";


export default function Home() {

    return (
        <UIProvider>
            <CesiumProvider>
                <LoginPage />
            </CesiumProvider>
        </UIProvider>
    );
}


