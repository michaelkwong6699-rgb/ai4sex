import "./globals.css";
import type { Metadata, Viewport } from "next";
import { AppProvider } from "@/lib/app";
import { Shell } from "@/components/Shell";

export const metadata: Metadata = {
  title: "Ai4Sex — AI Companions (18+)", description: "AI companions for adults.", robots: { index: false },
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  openGraph: { title: "Ai4Sex — AI Companions (18+)", description: "AI companions for adults.", siteName: "Ai4Sex", type: "website" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0d0a12" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">
        <AppProvider><Shell>{children}</Shell></AppProvider>
        <script src="https://support-hub-black-ten.vercel.app/widget.js" data-site="ai4sex" defer></script>
      </body>
    </html>
  );
}
