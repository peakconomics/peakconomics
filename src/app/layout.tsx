import type { Metadata } from 'next';
import { JetBrains_Mono, Newsreader, Plus_Jakarta_Sans } from 'next/font/google';
import 'katex/dist/katex.min.css';
import './globals.css';
import { AuthProvider } from '@/contexts/AuthContext';
import { Navbar } from '@/components/layout/Navbar';
import { AppShell } from '@/components/layout/AppShell';
import { SiteFooter } from '@/components/SiteFooter';
import { CornerStarsBackdrop } from '@/components/CornerStarsBackdrop';

const newsreader = Newsreader({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-serif',
  display: 'swap',
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://peakconomics.vercel.app';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Peakconomics | Economics Problem Solving',
    template: '%s',
  },
  description:
    'Editorial economics problem-solving archive, timed contests, and daily Peak Trillion trivia.',
  openGraph: {
    type: 'website',
    siteName: 'Peakconomics',
    title: 'Peakconomics | Economics Problem Solving',
    description:
      'Editorial economics problem-solving archive, timed contests, and daily Peak Trillion trivia.',
    images: [
      {
        url: '/og-default.png',
        width: 1200,
        height: 630,
        alt: 'Peakconomics Economics Problem Solving',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Peakconomics | Economics Problem Solving',
    description:
      'Editorial economics problem-solving archive, timed contests, and daily Peak Trillion trivia.',
    images: ['/og-default.png'],
  },
  icons: {
    icon: '/logo.png',
    shortcut: '/logo.png',
    apple: '/logo.png',
  },
};

// Dark is the default theme; only an explicit "light" preference disables it.
const themeInitScript = `
(function () {
  try {
    var t = localStorage.getItem('pkc_theme_v2');
    if (t !== 'light') document.documentElement.classList.add('dark');
  } catch (e) { document.documentElement.classList.add('dark'); }
})();
`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="id"
      className={`dark ${newsreader.variable} ${plusJakartaSans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="flex min-h-screen flex-col bg-canvas font-sans text-fg antialiased selection:bg-gold/25 selection:text-fg">
        <AuthProvider>
          <Navbar />
          <div className="relative flex flex-1 flex-col overflow-x-clip">
            <CornerStarsBackdrop />
            {/* Do NOT set a z-index on this wrapper so fixed z-50 modals inside pages escape above the z-40 navbar */}
            <div className="relative flex-1">
              <AppShell>{children}</AppShell>
            </div>
            <SiteFooter />
          </div>
        </AuthProvider>
      </body>
    </html>
  );
}
