import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: {
    default: "Nexelt Website Manager Agent — Website Maintenance Platform",
    template: "%s · Nexelt Website Manager Agent",
  },
  description: "AI-powered website monitoring, maintenance auditing and reporting for client portfolios.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafc" },
    { media: "(prefers-color-scheme: dark)", color: "#070c17" },
  ],
};

const themeScript = `
(function() {
  try {
    var stored = localStorage.getItem('sg-theme');
    var dark = stored ? stored === 'dark' : false;
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      {/*
        Browser extensions (Grammarly, ColorZilla, password managers) inject
        data-* attributes into <body> before hydration. React treats those as
        an attribute mismatch and logs a hydration warning. The application
        itself does not write attributes to <body>.
      */}
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
