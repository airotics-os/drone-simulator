"use client";
import { useEffect } from "react";
import MainCesiumMap from "@/components/map/cesium/MainCesiumMap";
import MiniCesiumMap from "@/components/map/cesium/MiniCesiumMap";
import { CesiumProvider } from "@/context/CesiumContext";
import { UIProvider } from "@/context/UIContext";
import LocationTable from "@/components/map/ui/LocationTable";
import { IconToolbar } from "@/components/map/ui/IconToolbar";
import TopNavbar from "@/components/map/ui/TopNavbar";

export default function Home() {

    return (
        <UIProvider>
            <CesiumProvider>
                <HomeContent />
            </CesiumProvider>
        </UIProvider>
    );
}

function HomeContent() {
    return (
        <div
            style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                height: "100vh",
                width: "100vw",
            }}
        >
            <TopNavbar />
            <div style={{ position: "relative", display: "flex", marginTop: 44 }}>
                <LocationTable />
                <IconToolbar />
                <MainCesiumMap />
                <MiniCesiumMap />
            </div>
        </div>
    );
}
