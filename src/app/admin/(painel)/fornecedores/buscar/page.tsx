import { consultarOuPadrao } from '@/lib/admin/sessao';
import { reais, porcentagem } from '@/lib/admin/formato';
import { buscarFornecedores, NOME_PLATAFORMA, plataformasConectadas } from '@/services/busca-fornecedores';
import { calcularComConfig, carregarConfigPrecificacao } from '@/services/precificacao-db';
import BotaoImportar from './BotaoImportar';

export const metadata = { title: 'Buscar fornecedores' };
export const maxDuration = 60;

export default async function BuscarFornecedores({ searchParams }: { searchParams: Promise<{ q?: string; so_brasil?: string }> }) {
  const { q, so_brasil } = await searchParams;
  const termo = (q ?? '').trim().slice(0, 80);
  const soBrasil = so_brasil === '1';
  const plataformas = await plataformasConectadas();
  const sugestoes = await consultarOuPadrao<{ termo: string; titulo_sugerido: string | null }>(
    `SELECT termo, titulo_sugerido FROM oportunidades_produto WHERE status = 'aprovada' ORDER BY decidido_em DESC LIMIT 8`, [], []);

  const busca = termo && plataformas.length ? await buscarFornecedores(termo) : null;
  const resultados = (busca?.resultados ?? []).filter((r) => !soBrasil || r.enviaDoBrasil === true);
  const cfg = resultados.length ? await carregarConfigPrecificacao().catch(() => null) : null;

  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Buscar fornecedores</h1>
          <p className="adm-sutil">
            Procura o produto nas plataformas de dropshipping conectadas e dá uma nota de confiança a cada fornecedor:
            avaliação da loja, vendas, de onde sai o envio e prazo. O custo já inclui impostos estimados quando vem do exterior.
          </p>
        </div>
        <a href="/admin/fornecedores" className="adm-botao">Voltar</a>
      </header>

      {!plataformas.length ? (
        <div className="adm-cartao adm-vazio">
          Nenhuma plataforma de fornecedores conectada ainda. Em <a className="adm-link" href="/admin/canais">Canais e integrações</a>,
          configure a <strong>CJ Dropshipping</strong> (só uma API Key, cadastro grátis) e/ou o <strong>AliExpress</strong>.
        </div>
      ) : (
        <form className="adm-cartao adm-busca" method="get">
          <input name="q" defaultValue={termo} placeholder="O que você quer vender? Ex.: conjunto alfaiataria feminino" required />
          <label className="adm-remover"><input type="checkbox" name="so_brasil" value="1" defaultChecked={soBrasil} /> só com envio do Brasil</label>
          <button className="adm-botao adm-botao-primario">Buscar em {plataformas.map((p) => NOME_PLATAFORMA[p]).join(' e ')}</button>
          {sugestoes.length > 0 && (
            <div className="adm-etiquetas">
              <span className="adm-sutil">Oportunidades aprovadas:</span>
              {sugestoes.map((s) => <a key={s.termo} href={`?q=${encodeURIComponent(s.termo)}`}>{s.titulo_sugerido ?? s.termo}</a>)}
            </div>
          )}
        </form>
      )}

      {busca?.erros.map((e) => (
        <p key={e.plataforma} className="adm-erro">{NOME_PLATAFORMA[e.plataforma]}: {e.mensagem}</p>
      ))}

      {busca && !resultados.length && !busca.erros.length && <p className="adm-cartao adm-vazio">Nenhum fornecedor encontrado para “{termo}”.</p>}

      <div className="adm-grade-cartoes">
        {resultados.map((r) => {
          const loja = cfg ? calcularComConfig(r.custoTotal, cfg).find((x) => x.canal === 'loja_propria') : null;
          return (
            <article key={`${r.plataforma}-${r.produtoId}`} className="adm-cartao adm-resultado">
              <div className="adm-resultado-topo">
                {r.imagem ? <img src={r.imagem} alt="" loading="lazy" /> : <span className="adm-produto-sem-foto" />}
                <div>
                  <span className={`adm-nota ${r.confianca >= 70 ? 'alta' : r.confianca >= 45 ? 'media' : 'baixa'}`} title="Nota de confiança">{r.confianca}</span>
                  <span className="adm-tipo">{NOME_PLATAFORMA[r.plataforma]}{r.lojaNome && r.plataforma !== 'cj' ? ` · ${r.lojaNome}` : ''}</span>
                </div>
              </div>
              <h3>{r.titulo}</h3>
              <span className={`adm-status ${r.enviaDoBrasil ? 'adm-canal-conectado' : r.enviaDoBrasil === false ? 'adm-canal-parcial' : ''}`}>
                {r.enviaDoBrasil ? '🇧🇷 Envia do Brasil' : r.enviaDoBrasil === false ? '✈ Envio internacional' : 'Origem do envio não informada'}
                {r.prazoDias ? ` · ~${r.prazoDias} dias` : ''}
              </span>
              <dl className="adm-numeros">
                <div><dt>Custo{r.moeda !== 'BRL' ? ` (${r.moeda} ${r.precoOriginal.toFixed(2)})` : ''}</dt><dd>{reais(r.custoProduto)}</dd></div>
                <div><dt>Impostos est.</dt><dd>{reais(r.custoImportacao)}</dd></div>
                <div><dt>Venda sugerida</dt><dd>{loja?.viavel ? reais(loja.precoSugerido) : '—'}</dd></div>
              </dl>
              {loja?.viavel && <p className="adm-sutil">Lucro líquido na loja: <strong className="positivo">{reais(loja.margemLiquidaValor)}</strong> ({porcentagem(loja.margemLiquidaPct)}) por venda.</p>}
              <details className="adm-detalhes">
                <summary>Por que esta nota?</summary>
                <ul className="adm-motivos">{r.motivos.map((m) => <li key={m}>{m}</li>)}</ul>
              </details>
              <div className="adm-acoes">
                {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="adm-link">Ver na plataforma ↗</a>}
                <BotaoImportar plataforma={r.plataforma} id={r.produtoId} enviaDoBrasil={r.enviaDoBrasil} />
              </div>
            </article>
          );
        })}
      </div>
      {resultados.length > 0 && (
        <p className="adm-nota-rodape">
          A nota de confiança é calculada com os dados que a plataforma informa. Antes de vender em volume, faça um pedido de
          teste para conferir qualidade, embalagem e prazo.
        </p>
      )}
    </>
  );
}
