import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./koe/koe.css";

export const metadata: Metadata = {
  title: "koé",
  description: "Rotas de ônibus, metrô e VLT no Rio que desviam de interdições e riscos.",
  openGraph: { title: "koé" },
  twitter: { card: "summary_large_image", title: "koé" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#3e3efa" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>{children}</body>
    </html>
  );
}
