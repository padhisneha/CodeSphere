import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodeSphere — AI Code Intelligence",
  description: "Ingest any GitHub repository and unlock AI-powered search, documentation, and code understanding.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
