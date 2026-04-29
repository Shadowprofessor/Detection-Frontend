import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ESP32-CAM Surveillance — Live AI Detection",
  description:
    "Real-time MJPEG video feed with YOLOv8 AI detection overlay. Person, animal, and bicycle tracking with instant alerts.",
  keywords: ["surveillance", "ESP32-CAM", "AI detection", "YOLOv8", "MJPEG", "live stream"],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body>{children}</body>
    </html>
  );
}
