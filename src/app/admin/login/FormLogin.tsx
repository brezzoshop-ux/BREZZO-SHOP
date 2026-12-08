'use client';

import Script from 'next/script';
import { useState } from 'react';

export default function FormLogin({ siteKeyTurnstile }: { siteKeyTurnstile: string | null }) {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    const dados = new FormData(e.currentTarget);
    try {
      const resp = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: dados.get('email'),
          senha: dados.get('senha'),
          codigo2fa: dados.get('codigo2fa'),
          turnstileToken: dados.get('cf-turnstile-response'),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErro(json.erro ?? 'Não foi possível entrar.');
        (window as unknown as { turnstile?: { reset: () => void } }).turnstile?.reset();
        return;
      }
      window.location.href = '/admin';
    } catch {
      setErro('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="adm-form" onSubmit={entrar}>
      <label>
        E-mail
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Senha
        <input name="senha" type="password" autoComplete="current-password" required minLength={12} />
      </label>
      <label>
        Código do app autenticador
        <input name="codigo2fa" inputMode="numeric" pattern="[0-9 ]{6,7}" autoComplete="one-time-code" placeholder="000000" required />
      </label>
      {siteKeyTurnstile && (
        <>
          <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
          <div className="cf-turnstile" data-sitekey={siteKeyTurnstile} data-language="pt-br" />
        </>
      )}
      {erro && <p className="adm-erro" role="alert">{erro}</p>}
      <button className="adm-botao adm-botao-primario adm-botao-largo" disabled={enviando}>
        {enviando ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}
