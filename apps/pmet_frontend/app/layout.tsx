import './globals.css';
import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Toaster } from 'react-hot-toast';
import { I18nProvider } from '@/lib/i18n';
import { HtmlLangSync } from '@/components/HtmlLangSync';
import { NavBar } from '@/components/NavBar';
import { SiteFooter } from '@/components/SiteFooter';
import { SkipLink } from '@/components/SkipLink';
import { AdminInitializer } from '@/components/AdminInitializer';
import { THEME_SCRIPT } from '@/lib/theme-script';

// Served from this site, so visitors never contact a font provider.
const sans = localFont({ src: './fonts/PublicSans.woff2', weight: '100 900', variable: '--font-sans' });
const mono = localFont({ src: './fonts/JetBrainsMono.woff2', weight: '100 800', variable: '--font-mono' });

export const metadata: Metadata = {
  title: 'PMET - Paired Motif Enrichment Tool',
  description:
    'Identify cooperative transcription factor activity by evaluating motif combinations across promoter sets',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8fafc' },
    { media: '(prefers-color-scheme: dark)', color: '#0c1a1a' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`scroll-smooth ${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-screen flex-col">
        <Toaster
          position="bottom-right"
          toastOptions={{ style: { background: 'var(--surface)', color: 'inherit', border: '1px solid var(--hairline)' } }}
        />
        <I18nProvider>
          <HtmlLangSync />
          <AdminInitializer />
          <SkipLink />
          <NavBar />
          <main id="main-content" tabIndex={-1} className="page-shell flex-1 py-8 focus:outline-none">
            {children}
          </main>
          <SiteFooter />
        </I18nProvider>
      </body>
    </html>
  );
}
