'use client';

import { useActionState } from 'react';
import { publicarProdutoML, salvarAjustesML, sincronizarMLAgora } from '../acoes';

const ROTULO: Record<string, string> = {
  ativo: 'No ar', pausado_estoque: 'Pausado (sem estoque)', pausado_manual: 'Pausado', publicando: 'Publicando', erro: 'Erro',
};

export const linkML = (item: string) => `https://produto.mercadolivre.com.br/${item.replace(/^MLB/, 'MLB-')}`;

/** Status do anúncio no ML + botão de publicar + ajustes de categoria/atributos. */
export function MercadoLivreProduto({ id, item, status, erro, categoria, atributos, conectado }: {
  id: string; item: string | null; status: string | null; erro: string | null;
  categoria: string | null; atributos: Record<string, string>; conectado: boolean;
}) {
  const [estado, publicar, publicando] = useActionState(publicarProdutoML, null);
  const [estadoAjuste, salvar, salvando] = useActionState(salvarAjustesML, null);
  const mensagemErro = estado && !estado.ok ? estado.mensagem : !estado && erro ? erro : null;

  return (
    <div className="adm-ml">
      {item ? (
        <a href={linkML(item)} target="_blank" rel="noreferrer" className={`adm-status adm-anuncio-${status ?? 'ativo'}`}>
          {ROTULO[status ?? 'ativo'] ?? status} ↗
        </a>
      ) : null}
      {conectado ? (
        <form action={publicar}>
          <input type="hidden" name="id" value={id} />
          <button className="adm-botao adm-botao-pequeno" disabled={publicando}>
            {publicando ? 'Enviando…' : item ? 'Atualizar' : 'Publicar no ML'}
          </button>
        </form>
      ) : !item ? <span className="adm-sutil">Conecte o ML em Canais</span> : null}
      {estado?.ok && <p className="adm-ok adm-ml-msg">{estado.mensagem}</p>}
      {mensagemErro && <p className="adm-erro adm-ml-msg">{mensagemErro}</p>}
      {conectado && (
        <details className="adm-detalhes adm-ml-ajustes">
          <summary>Ajustes ML</summary>
          <form action={salvar} className="adm-form">
            <input type="hidden" name="id" value={id} />
            <label>Categoria (vazio = o ML escolhe)
              <input name="categoria" defaultValue={categoria ?? ''} placeholder="MLB1234" />
            </label>
            <label>Atributos exigidos (um por linha: ID=valor)
              <textarea name="atributos" rows={3} placeholder={'MATERIAL=Algodão\nSTYLE=Casual'}
                defaultValue={Object.entries(atributos ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')} />
            </label>
            <button className="adm-botao adm-botao-pequeno" disabled={salvando}>Salvar ajustes</button>
            {estadoAjuste && <p className={estadoAjuste.ok ? 'adm-ok' : 'adm-erro'}>{estadoAjuste.mensagem}</p>}
          </form>
        </details>
      )}
    </div>
  );
}

/** Botão do cabeçalho: envia preço/estoque e busca vendas agora. */
export function SincronizarML() {
  const [estado, acao, rodando] = useActionState(sincronizarMLAgora, null);
  return (
    <form action={acao} className="adm-sync-ml">
      <button className="adm-botao" disabled={rodando}>{rodando ? 'Sincronizando…' : '↻ Sincronizar Mercado Livre'}</button>
      {estado && <p className={estado.ok ? 'adm-ok' : 'adm-erro'}>{estado.mensagem}</p>}
    </form>
  );
}
