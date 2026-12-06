import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "RamzLIMS",
    short_name: "RamzLIMS",
    description: "Ramz Al Emarat Laboratory Information Management System",
    lang: "ar",
    dir: "rtl",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1e3a5f",
    icons: [
      { src: "/ramz-notification-192.png", sizes: "192x192", type: "image/png" },
      { src: "/ramz-notification-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
