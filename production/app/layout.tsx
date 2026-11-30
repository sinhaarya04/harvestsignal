import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HarvestSignal · Field intelligence",
  description: "Real satellite vegetation, climate history, and market-price research for Bihar.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
