import { NextRequest, NextResponse } from 'next/server';

/**
 * Middleware de segurança (roda em toda requisição):
 *  - Cabeçalhos de proteção (HTTPS obrigatório, anti-clickjacking, CSP)
 *  - Redireciona /admin para o login quando não há cookie de sessão
 *    (a validação real da sessão acontece no servidor, em exigirAdmin)
 *  - Bloqueia robôs conhecidos nas rotas de checkout e login
 */

const DOMINIOS_PERMITIDOS = [
  "'self'",
  'https://*.mercadopago.com', 'https://*.mercadolibre.com', 'https://*.mlstatic.com', // checkout
  'https://challenges.cloudflare.com',                                                  // Turnstile
  'https://connect.facebook.net', 'https://www.facebook.com',                           // Meta Pixel
  'https://analytics.tiktok.com',                                                       // TikTok Pixel
  'https://www.googletagmanager.com', 'https://*.google-analytics.com',                 // GTM / GA4
  'https://cdn.brezzoshop.com.br',
].join(' ');

const CSP = [
  `default-src 'self'`,
  // 'unsafe-eval' só no modo de desenvolvimento (o React precisa dele para o recarregamento rápido)
  `script-src ${DOMINIOS_PERMITIDOS} 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  `connect-src ${DOMINIOS_PERMITIDOS} https://*.analytics.google.com`,
  `img-src 'self' data: blob: https:`,
  `style-src 'self' 'unsafe-inline'`,
  `font-src 'self' data:`,
  `frame-src https://*.mercadopago.com https://challenges.cloudflare.com https://www.googletagmanager.com`,
  `frame-ancestors 'none'`,
  `form-action 'self' https://*.mercadopago.com`,
  `base-uri 'self'`,
  `object-src 'none'`,
  `upgrade-insecure-requests`,
].join('; ');

const ROBOS = /(curl|wget|python-requests|httpclient|scrapy|headlesschrome|phantomjs|go-http-client)/i;

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Robôs automatizados não fazem checkout nem login
  if ((pathname.startsWith('/api/checkout') || pathname.startsWith('/api/admin/login')) &&
      ROBOS.test(req.headers.get('user-agent') ?? '')) {
    return NextResponse.json({ erro: 'Acesso negado.' }, { status: 403 });
  }

  // Painel: sem cookie → tela de login
  if (pathname.startsWith('/admin') && !pathname.startsWith('/admin/login') &&
      !pathname.startsWith('/admin/primeiro-acesso') &&
      !pathname.startsWith('/admin/instalar') && !pathname.startsWith('/admin/recuperar-acesso') && !req.cookies.has('brezzo_sessao')) {
    const url = req.nextUrl.clone();
    url.pathname = '/admin/login';
    return NextResponse.redirect(url);
  }

  const resp = NextResponse.next();
  resp.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  resp.headers.set('X-Content-Type-Options', 'nosniff');
  resp.headers.set('X-Frame-Options', 'DENY');
  resp.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  resp.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self "https://*.mercadopago.com")');
  resp.headers.set('Content-Security-Policy', CSP);
  if (pathname.startsWith('/admin') || pathname.startsWith('/api/admin')) {
    resp.headers.set('Cache-Control', 'no-store');
    resp.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return resp;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|feed/).*)'],
};
