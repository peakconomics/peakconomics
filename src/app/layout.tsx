import type { Metadata } from 'next';
import 'katex/dist/katex.min.css';
import './globals.css';
import { AuthProvider } from '@/contexts/AuthContext';
import { Navbar } from '@/components/layout/Navbar';
import { AppShell } from '@/components/layout/AppShell';
import { Footer } from '@/components/layout/Footer';

export const metadata: Metadata = {
  title: 'Peakconomics — OSN Economics Platform',
  description:
    'Bilingual (ID/EN) OSN Economics problem archive, timed contests, Peak Trillion daily trivia, and problem setter studio.',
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
    <html lang="id" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&family=Merriweather:wght@400;700;900&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="flex min-h-screen flex-col bg-canvas font-sans text-fg antialiased">
        <AuthProvider>
          <Navbar />
          <div className="flex-1">
            <AppShell>{children}</AppShell>
          </div>
          <Footer />
        </AuthProvider>
      </body>
    </html>
  );
}
