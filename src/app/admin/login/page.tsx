import { redirect } from 'next/navigation';
import { adminDaSessao } from '@/lib/admin/sessao';
import FormLogin from './FormLogin';

export const metadata = { title: 'Entrar' };
export const dynamic = 'force-dynamic';

export default async function PaginaLogin() {
  if (await adminDaSessao()) redirect('/admin');
  return (
    <main className="adm-auth">
      <div className="adm-auth-cartao">
        <a href="/" className="adm-logo">BREZZO<span>®</span></a>
        <h1>Entrar no painel</h1>
        <p className="adm-sutil">Use seu e-mail, sua senha e o código de 6 dígitos do app autenticador.</p>
        {process.env.NODE_ENV === 'production' && !process.env.TURNSTILE_SECRET && (
          <p className="adm-sutil"><small>
            Dica: ative a proteção anti-robô (Cloudflare Turnstile) quando puder. Ela é obrigatória para o checkout
            da loja funcionar (veja docs/PAINEL.md).
          </small></p>
        )}
        <FormLogin siteKeyTurnstile={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null} />
        <p className="adm-rodape-auth">
          Primeira vez? <a href="/admin/primeiro-acesso">Criar o acesso do dono</a>
          <br />Sem o código do celular? <a href="/admin/recuperar-acesso">Recuperar acesso</a>
        </p>
      </div>
    </main>
  );
}
