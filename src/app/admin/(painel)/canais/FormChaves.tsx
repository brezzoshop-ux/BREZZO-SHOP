'use client';

import { useActionState } from 'react';
import { salvarChavesIntegracao } from '../acoes';

interface Campo { chave: string; rotulo: string; atual: string | null; publica: boolean }

export default function FormChaves({ codigo, campos }: { codigo: string; campos: Campo[] }) {
  const [estado, acao, enviando] = useActionState(salvarChavesIntegracao, null);
  return (
    <form action={acao} className="adm-form" autoComplete="off">
      <input type="hidden" name="codigo" value={codigo} />
      {campos.map((c) => (
        <label key={c.chave}>
          {c.rotulo}
          <input
            name={c.chave}
            type={c.publica ? 'text' : 'password'}
            placeholder={c.atual ? `Atual: ${c.atual} (deixe em branco para manter)` : 'Cole aqui'}
            autoComplete="new-password"
            spellCheck={false}
          />
          {c.atual && (
            <span className="adm-remover">
              <input type="checkbox" name={`remover_${c.chave}`} /> remover esta chave
            </span>
          )}
        </label>
      ))}
      <button className="adm-botao adm-botao-primario" disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar'}</button>
      {estado && <p className={estado.ok ? 'adm-faixa' : 'adm-erro'}>{estado.mensagem}</p>}
    </form>
  );
}
