import './globals.css'
import React from 'react'
import { League_Spartan, Source_Serif_4 } from 'next/font/google'
import { ThemeProvider } from '@/components/providers/theme-provider'
import { LocaleProvider } from '@/components/providers/locale-provider'
import { Toaster } from 'sonner'

// Rediseño con marca naawa (B-014): League Spartan para UI, etiquetas y cifras; Source Serif 4
// para texto de lectura (párrafos). Autohospedadas vía next/font — sin request a Google en runtime.
const leagueSpartan = League_Spartan({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-spartan',
  display: 'swap',
})

const sourceSerif = Source_Serif_4({
  subsets: ['latin', 'latin-ext'],
  weight: ['300', '400', '600'],
  style: ['normal', 'italic'],
  variable: '--font-source-serif',
  display: 'swap',
})

export const metadata = {
  title: 'aion',
  description: 'Marketing mix modeling — un producto de naawa',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${leagueSpartan.variable} ${sourceSerif.variable}`}>
      <body className="antialiased">
        <ThemeProvider>
          <LocaleProvider>
            {children}
            <Toaster
              richColors
              position="top-right"
              closeButton
              duration={4000}
              toastOptions={{ style: { borderRadius: 0, fontFamily: 'var(--font-ui)' } }}
            />
          </LocaleProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
