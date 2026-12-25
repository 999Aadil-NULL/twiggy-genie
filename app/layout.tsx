import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

// UI_GUIDE.md §2: headings Bricolage Grotesque, body Inter, code and trace JetBrains Mono.
const bricolage = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-bricolage" });
const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-jetbrains" });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food from any AI assistant, safely: an MCP server with guardrails enforced in code.",
  icons: { icon: "/icons/icon.svg", apple: "/icons/icon-192.png" },
};

// Phone browser chrome and the installed app's title bar use the brand colour (UI_GUIDE §9).
export const viewport: Viewport = { themeColor: "#B83A0B" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${bricolage.variable} ${inter.variable} ${jetbrains.variable}`}>
      <body className="min-h-dvh bg-cream text-ink">{children}</body>
    </html>
  );
}
