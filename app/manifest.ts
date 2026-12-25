// PWA manifest (UI_GUIDE.md §9): makes the live site installable on phones. There is no
// service worker, so no API data is ever cached: every cart, preview and order is live.
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Twiggy Genie",
    short_name: "Genie",
    description: "Order food from any AI assistant, safely: guardrails enforced in code.",
    start_url: "/chat",
    display: "standalone",
    theme_color: "#B83A0B",
    background_color: "#FFF8F0",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
