import "@/polyfills/storage";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./globals.css";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App";
import { reloadForNewBuild } from "@/lib/lazyComponent";

// A preloaded dependency of a lazy chunk failed (stale build after a deploy).
window.addEventListener("vite:preloadError", (event) => {
  if (reloadForNewBuild()) event.preventDefault();
});

// No <StrictMode>: the live video/WebSocket lifecycles (LiveVideoFeed,
// MediaSource) don't tolerate its dev-only double mount, which tears the
// /video socket down right after it connects.
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
