'use client';

import { useState } from 'react';

interface Resposta {
  variaveis: { nome: string; para: string; obrigatoria: boolean; ok: boolean }[];
  etapas: { arquivo: string; nome: string; aplicada: boolean; agora?: boolean; erro?: string }[];
  dono: boolean;
  erro?: string;
}

export default function FormInstalar() {
  const [chave, setChave] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [r, setR] = useState<Resposta | null>(null);

  async function enviar(aplicar: boolean) {
    setErro(null);
    setEnviando(true);
    try {
      const resp = await fetch('/api/admin/instalar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chave, aplicar }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) setErro(json.erro ?? 'Não foi possível verificar.');
      else setR(json);
    } catch {
      setErro('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setEnviando(false);
    }
  }

  const pendentes = r?.etapas.filter((e) => !e.aplicada).length ?? 0;
  const faltaVariavel = r?.variaveis.some((v) => v.obrigatoria && !v.ok);

  return (
    <div className="adm-form">
      <label>Chave de instalação
        <input type="password" value={chave} onChange={(e) => setChave(e.target.value)} autoComplete="off" />
      </label>
      {!r && <button className="adm-botao adm-botao-primario" disabled={!chave || enviando} onClick={() => enviar(false)}>
        {enviando ? 'Verificando…' : 'Verificar'}</button>}
      {erro && <p className="adm-erro">{erro}</p>}

      {r && (
        <>
          <h2>1. Variáveis na Vercel</h2>
          <ul className="adm-checklist">
            {r.variaveis.map((v) => (
              <li key={v.nome} className={v.ok ? 'ok' : v.obrigatoria ? 'falta' : 'opcional'}>
                <span>{v.ok ? '✓' : v.obrigatoria ? '✗' : '–'}</span> <code>{v.nome}</code> <small>{v.para}</small>
              </li>
            ))}
          </ul>
          {faltaVariavel && <p className="adm-sutil">Cadastre as que faltam em Vercel → Settings → Environment Variables e faça <strong>Redeploy</strong>.</p>}

          <h2>2. Banco de dados</h2>
          {r.erro && <p className="adm-erro">{r.erro}</p>}
          {r.etapas.length > 0 && (
            <ul className="adm-checklist">
              {r.etapas.map((e) => (
                <li key={e.arquivo} className={e.aplicada ? 'ok' : 'falta'}>
                  <span>{e.aplicada ? '✓' : '✗'}</span> {e.nome} {e.agora && <small>(aplicado agora)</small>}
                  {e.erro && <p className="adm-erro">{e.erro}</p>}
                </li>
              ))}
            </ul>
          )}
          {pendentes > 0 && (
            <button className="adm-botao adm-botao-primario" disabled={enviando} onClick={() => enviar(true)}>
              {enviando ? 'Instalando…' : `Instalar ${pendentes} etapa(s) pendente(s)`}
            </button>
          )}

          {r.etapas.length > 0 && pendentes === 0 && (
            <>
              <h2>3. Acesso ao painel</h2>
              {r.dono
                ? <p>Tudo pronto. <a href="/admin/login" className="adm-link">Entrar no painel →</a></p>
                : <p>Banco pronto. <a href="/admin/primeiro-acesso" className="adm-link">Criar o acesso do dono →</a></p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
