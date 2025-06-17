"use client";
import MainCesiumMap from "@/components/map/cesium/MainCesiumMap";
import MiniCesiumMap from "@/components/map/cesium/MiniCesiumMap";
import { CesiumProvider } from "@/context/CesiumContext";
import { UIProvider } from "@/context/UIContext";
import LocationTable from "@/components/map/ui/LocationTable";
import { IconToolbar } from "@/components/map/ui/IconToolbar";
import TopNavbar from "@/components/map/ui/TopNavbar";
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


