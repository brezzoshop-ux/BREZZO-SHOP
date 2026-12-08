import { consultarOuPadrao } from '@/lib/admin/sessao';
import { reais } from '@/lib/admin/formato';
import { aprovarConteudoIA, mudarStatusProduto } from '../acoes';
import BotaoGerarIA from './BotaoGerarIA';
import { MercadoLivreProduto, SincronizarML } from './MercadoLivre';
import { mercadoLivreConectado } from '@/services/marketplaces/mercado-livre';

export const metadata = { title: 'Produtos' };

const ROTULO: Record<string, string> = { rascunho: 'Rascunho', ativo: 'Ativo', pausado: 'Pausado', arquivado: 'Arquivado' };

export default async function Produtos() {
  const produtos = await consultarOuPadrao<{
    id: string; titulo: string; sku_pai: string; status: string; conteudo_ia_aprovado: boolean;
    preco: string | null; custo: string | null; estoque: string | null; imagem: string | null; tem_conteudo: boolean;
    ml_item: string | null; ml_status: string | null; ml_erro: string | null; ml_categoria_id: string | null;
    ml_atributos: Record<string, string> | null;
  }>(
    `SELECT p.id, p.titulo, p.sku_pai, p.status, p.conteudo_ia_aprovado,
            MIN(pc.preco_praticado) AS preco, MIN(v.custo_fornecedor) AS custo, SUM(v.estoque_publicado) AS estoque,
            (SELECT url FROM produto_imagens i WHERE i.produto_id = p.id ORDER BY ordem LIMIT 1) AS imagem,
            EXISTS (SELECT 1 FROM conteudos_ia c WHERE c.produto_id = p.id AND c.tipo = 'seo_catalogo' AND NOT c.aprovado) AS tem_conteudo,
            ml.item AS ml_item, ml.status AS ml_status, ml.erro AS ml_erro, p.ml_categoria_id, p.ml_atributos
       FROM produtos p
       LEFT JOIN LATERAL (
         SELECT MAX(a.id_externo_pai) AS item, MIN(a.status::text) AS status, MAX(a.ultimo_erro) AS erro
           FROM anuncios_canal a JOIN produto_variacoes va ON va.id = a.variacao_id
          WHERE va.produto_id = p.id AND a.canal = 'mercado_livre'
       ) ml ON true
       LEFT JOIN produto_variacoes v ON v.produto_id = p.id AND v.ativo
       LEFT JOIN precos_canal pc ON pc.variacao_id = v.id AND pc.canal = 'loja_propria'
      GROUP BY p.id, ml.item, ml.status, ml.erro
      ORDER BY p.atualizado_em DESC LIMIT 200`,
    [], [],
  );
  const conectadoML = await mercadoLivreConectado().catch(() => false);

  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Produtos</h1>
          <p className="adm-sutil">Gere título, descrição e roteiros com IA, aprove, ative na loja e publique no Mercado Livre.</p>
        </div>
        {conectadoML && <SincronizarML />}
      </header>
      <section className="adm-cartao">
        {produtos.length ? (
          <table className="adm-tabela">
            <thead><tr><th>Produto</th><th>Status</th><th>Custo</th><th>Preço loja</th><th>Lucro bruto</th><th>Estoque</th><th>Conteúdo IA</th><th>Mercado Livre</th><th></th></tr></thead>
            <tbody>
              {produtos.map((p) => {
                const lucro = p.preco && p.custo ? Number(p.preco) - Number(p.custo) : null;
                return (
                  <tr key={p.id}>
                    <td>
                      <div className="adm-produto">
                        {p.imagem ? <img src={p.imagem} alt="" /> : <span className="adm-produto-sem-foto" />}
                        <div><strong>{p.titulo}</strong><span className="adm-sutil">{p.sku_pai}</span></div>
                      </div>
                    </td>
                    <td><span className={`adm-status adm-status-${p.status}`}>{ROTULO[p.status] ?? p.status}</span></td>
                    <td>{reais(p.custo)}</td>
                    <td>{reais(p.preco)}</td>
                    <td className={lucro !== null && lucro > 0 ? 'positivo' : undefined}>{lucro !== null ? reais(lucro) : '—'}</td>
                    <td>{p.estoque ?? 0}</td>
                    <td>
                      {p.tem_conteudo ? (
                        <form action={aprovarConteudoIA}>
                          <input type="hidden" name="id" value={p.id} />
                          <button className="adm-botao adm-botao-pequeno adm-botao-primario">Aprovar texto</button>
                        </form>
                      ) : p.conteudo_ia_aprovado ? <span className="adm-ok">✓ Aprovado</span> : <BotaoGerarIA id={p.id} />}
                    </td>
                    <td>
                      <MercadoLivreProduto id={p.id} item={p.ml_item} status={p.ml_status} erro={p.ml_erro}
                        categoria={p.ml_categoria_id} atributos={p.ml_atributos ?? {}} conectado={conectadoML} />
                    </td>
                    <td>
                      <form action={mudarStatusProduto} className="adm-linha-acoes">
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="status" value={p.status === 'ativo' ? 'pausado' : 'ativo'} />
                        <button className="adm-botao adm-botao-pequeno">{p.status === 'ativo' ? 'Pausar' : 'Ativar'}</button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="adm-vazio">
            Nenhum produto cadastrado ainda. Aprove oportunidades no radar e importe os produtos do fornecedor para começar.
          </p>
        )}
      </section>
    </>
  );
}
