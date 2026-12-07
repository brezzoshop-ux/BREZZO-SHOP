import type { Metadata, Viewport } from 'next';
import { Inter, Space_Grotesk } from 'next/font/google';
import './globals.css';

const corpo = Inter({ subsets: ['latin'], variable: '--fonte-corpo', display: 'swap' });
const titulo = Space_Grotesk({ subsets: ['latin'], variable: '--fonte-titulo', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://brezzoshop.com.br'),
  title: {
    default: 'Brezzo Shop — Moda e achados virais',
    template: '%s | Brezzo Shop',
  },
  description:
    'Moda e produtos virais com envio para todo o Brasil. Pague com Pix ou cartão em ambiente seguro do Mercado Pago.',
  openGraph: {
    type: 'website',
    locale: 'pt_BR',
    siteName: 'Brezzo Shop',
  },
};

export const viewport: Viewport = {
  themeColor: '#0b0b0f',
  width: 'device-width',
  initialScale: 1,
};

export default function LayoutRaiz({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${corpo.variable} ${titulo.variable}`}>
      <body>{children}</body>
    </html>
  );
}
