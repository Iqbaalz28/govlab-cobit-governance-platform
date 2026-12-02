import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "GOVLAB — Platform Tata Kelola, Risiko, dan Layanan TI",
  description:
    "Platform tata kelola, risiko, dan manajemen layanan TI untuk laboratorium komputer perguruan tinggi mengacu pada COBIT 7.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="id">
      <body className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
        {children}
      </body>
    </html>
  );
}
