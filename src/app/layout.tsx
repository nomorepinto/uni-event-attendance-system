import type { Metadata, Viewport } from "next";
import {
  Baloo_2,
  Geist,
  Geist_Mono,
  Pacifico,
} from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Landing page candy lettering: script title + rounded display headings.
const pacifico = Pacifico({
  variable: "--font-pacifico",
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

const baloo = Baloo_2({
  variable: "--font-baloo",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "Arcus • AWS SBG Mapua University Makati Attendance Portal",
  description:
    "Real-time event check-in, DynamoDB cloud verification, and CSV attendance reporting for AWS SBG Mapua University Makati.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${pacifico.variable} ${baloo.variable} min-h-dvh overflow-x-clip antialiased`}
    >
      <body 
        className="flex min-h-dvh w-full min-w-0 flex-col overflow-x-clip bg-background font-sans text-foreground"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
