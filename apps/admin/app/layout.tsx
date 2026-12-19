import "./globals.css";
import type { Metadata } from "next";
import { Layout } from "@/components/Layout";
export const metadata: Metadata = { title: "Ai4Sex 管理后台", robots: { index: false } };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-CN"><body className="antialiased"><Layout>{children}</Layout></body></html>;
}
