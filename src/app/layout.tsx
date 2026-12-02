import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { APP_NAME } from "@/lib/brand";
import { FAVICON_DATA_URI } from "@/lib/logo";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: APP_NAME,
  description: "Manage your rental fleet, bookings, clients and revenue in one place.",
  icons: {
    icon: [{ url: FAVICON_DATA_URI, type: "image/png" }],
    apple: [{ url: FAVICON_DATA_URI }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

// Applies the saved theme (or the OS preference) before paint, so there is no flash.
const themeScript = `(function(){try{if(localStorage.getItem('theme')==='dark'){document.documentElement.classList.add('dark');}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className={jakarta.className}>{children}</body>
    </html>
  );
}
