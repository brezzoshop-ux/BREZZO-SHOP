'use client';

import { useState } from 'react';
import { INTERESSES, TEXTO_CONSENTIMENTO } from '@/lib/leads';

/** Cadastro de ofertas no WhatsApp, com consentimento LGPD explícito. */
export default function CapturaWhatsApp() {
  const [escolhidos, setEscolhidos] = useState<string[]>([]);
  const [estado, setEstado] = useState<'livre' | 'enviando' | 'ok'>('livre');
  const [erro, setErro] = useState<string | null>(null);

  const alternar = (i: string) =>
    setEscolhidos((atual) => (atual.includes(i) ? atual.filter((x) => x !== i) : [...atual, i]));

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(null);
    const dados = new FormData(e.currentTarget);
    setEstado('enviando');
    try {
      const resp = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: dados.get('nome'),
          whatsapp: dados.get('whatsapp'),
          interesses: escolhidos,
          consentimento: dados.get('consentimento') === 'on',
          site: dados.get('site'),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErro(json.erro ?? 'Não foi possível concluir agora.');
        setEstado('livre');
        return;
      }
      setEstado('ok');
    } catch {
      setErro('Sem conexão. Tente novamente.');
      setEstado('livre');
    }
  }

  if (estado === 'ok') {
    return (
      <div className="captura-ok">
        <strong>Pronto! 🎉</strong>
        <p>Você vai receber no WhatsApp as novidades que combinam com você.</p>
      </div>
    );
  }

  return (
    <form className="captura-form" onSubmit={enviar}>
      <fieldset className="captura-interesses">
        <legend>O que você procura?</legend>
        {INTERESSES.map((i) => (
          <button
            type="button" key={i} onClick={() => alternar(i)}
            className={escolhidos.includes(i) ? 'ativo' : undefined} aria-pressed={escolhidos.includes(i)}
          >
            {i}
          </button>
        ))}
      </fieldset>
      <div className="captura-campos">
        <input name="nome" placeholder="Nome completo" autoComplete="name" required minLength={5} />
        <input name="whatsapp" placeholder="WhatsApp com DDD" inputMode="tel" autoComplete="tel" required />
        <input name="site" tabIndex={-1} autoComplete="off" className="sr-only" aria-hidden="true" />
        <button className="botao botao-claro" disabled={estado === 'enviando'}>
          {estado === 'enviando' ? 'Enviando…' : 'Quero receber'}
        </button>
      </div>
      <label className="captura-consentimento">
        <input type="checkbox" name="consentimento" required />
        <span>{TEXTO_CONSENTIMENTO}</span>
      </label>
      {erro && <p className="captura-erro" role="alert">{erro}</p>}
    </form>
  );
}
