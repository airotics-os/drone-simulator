import React from "react";

const NAVY = "#14213d";

export default function TopNavbar() {
  return (
    <nav
      style={{
        width: "100vw",
        height: 44,
        background: NAVY,
        color: "#fff",
        display: "flex",
        alignItems: "center",
        padding: "0 24px",
        fontWeight: 600,
        fontSize: 18,
        boxShadow: "0 2px 6px rgba(0,0,0,0.08)",
        position: "fixed",
        top: 0,
        left: 0,
        zIndex: 100,
      }}
    >
      Drone Simulator
    </nav>
  );
}
