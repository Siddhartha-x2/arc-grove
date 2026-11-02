import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import './workspace.css';
import './study-hub.css';
import './account.css';
import './calendar.css';
import './themes.css';
import './daily-pilot.css';
import './grove-ux.css';
import './local-coach.css';
import './time-first.css';
import './voice-assistant.css';
import { themeScript } from '@/lib/theme';
import { startupScript } from '@/lib/startup';
import StartupBridge from './startup-bridge';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'Grove — Your study space',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/favicon.svg' },
  description:
    'Plan your study day with your live clock, tasks, focus sessions, and room to recharge.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: startupScript }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
        <StartupBridge />
      </body>
    </html>
  );
}
