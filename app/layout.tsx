import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ThemeProvider } from "next-themes";
import "./globals.css";

// Self-hosted (npm @fontsource-variable/*): the build never needs to reach Google Fonts.
const inter = localFont({
  variable: "--font-inter", display: "swap", weight: "100 900",
  src: [
    { path: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", style: "normal" },
    { path: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-italic.woff2", style: "italic" },
  ],
});
const jetbrainsMono = localFont({
  variable: "--font-jetbrains-mono", display: "swap", weight: "100 800",
  src: [{ path: "../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2", style: "normal" }],
});

export const metadata: Metadata = {
  title: "Anchorline Capital — Autonomous News-Driven Paper Trading",
  description: "Autonomous, rules-gated paper-trading pilot for Anchorline Capital. Paper money only. Not investment advice.",
};
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F6F7F9" }, { media: "(prefers-color-scheme: dark)", color: "#0D0D0F" }] };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen">
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
