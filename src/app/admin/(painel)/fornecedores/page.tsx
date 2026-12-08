import { consultarOuPadrao } from '@/lib/admin/sessao';
import { dataHora } from '@/lib/admin/formato';
import { FormFornecedor, FormImportar, BotaoSincronizar } from './Formularios';

export const metadata = { title: 'Fornecedores' };

export default async function Fornecedores() {
  const fornecedores = await consultarOuPadrao<{
    id: string; nome: string; cnpj: string | null; contato_nome: string | null; contato_whatsapp: string | null;
    contato_email: string | null; uf_origem: string | null; prazo_postagem_dias: number; feed: string | null;
    nota_confiabilidade: string | null; produtos: string; ativos: string; sem_estoque: string;
    ultima_sync: Date | null; ultima_msg: string | null; ultimo_status: string | null;
  }>(
    `SELECT f.*, f.api_config->>'feed_url' AS feed,
            (SELECT COUNT(*) FROM produtos p WHERE p.fornecedor_id = f.id) AS produtos,
            (SELECT COUNT(*) FROM produtos p WHERE p.fornecedor_id = f.id AND p.status = 'ativo') AS ativos,
            (SELECT COUNT(*) FROM produto_variacoes v JOIN produtos p ON p.id = v.produto_id
              WHERE p.fornecedor_id = f.id AND v.ativo AND v.estoque_publicado = 0) AS sem_estoque,
            l.criado_em AS ultima_sync, l.mensagem AS ultima_msg, l.status::text AS ultimo_status
       FROM fornecedores f
       LEFT JOIN LATERAL (SELECT * FROM logs_sincronizacao s WHERE s.entidade = 'catalogo' AND s.entidade_id = f.id::text
                          ORDER BY criado_em DESC LIMIT 1) l ON true
      WHERE f.ativo ORDER BY f.nome`,
    [], [],
  );

  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Fornecedores</h1>
          <p className="adm-sutil">
            Todos os produtos são dropshipping: o fornecedor guarda o estoque e envia direto ao cliente. Importe o catálogo
            dele, a loja calcula o preço com a sua margem e mantém custo e estoque atualizados.
          </p>
        </div>
        <div className="adm-linha-acoes">
          <a href="/modelo-importacao.csv" download className="adm-botao">Baixar planilha modelo</a>
          <a href="/admin/fornecedores/buscar" className="adm-botao adm-botao-primario">🔎 Buscar fornecedores</a>
        </div>
      </header>

      <div className="adm-grade-2">
        <section className="adm-cartao">
          <h2>Importar produtos</h2>
          {fornecedores.length
            ? <FormImportar fornecedores={fornecedores.map((f) => ({ id: f.id, nome: f.nome }))} />
            : <p className="adm-vazio">Cadastre um fornecedor ao lado para importar a planilha dele.</p>}
        </section>
        <section className="adm-cartao">
          <h2>Novo fornecedor</h2>
          <FormFornecedor />
        </section>
      </div>

      {fornecedores.length > 0 && (
        <div className="adm-grade-cartoes">
          {fornecedores.map((f) => (
            <article key={f.id} className="adm-cartao adm-canal">
              <div className="adm-canal-topo">
                <h3>{f.nome}</h3>
                <span className="adm-status">{f.feed ? 'Feed automático' : 'Planilha'}</span>
              </div>
              <dl className="adm-numeros">
                <div><dt>Produtos</dt><dd>{f.produtos}</dd></div>
                <div><dt>Na loja</dt><dd>{f.ativos}</dd></div>
                <div><dt>Sem estoque</dt><dd className={Number(f.sem_estoque) ? 'negativo' : undefined}>{f.sem_estoque}</dd></div>
              </dl>
              <p className="adm-sutil">
                {[f.contato_nome, f.uf_origem, `posta em ${f.prazo_postagem_dias} dia(s) útil(eis)`].filter(Boolean).join(' · ')}
              </p>
              {f.ultima_sync && (
                <p className={`adm-faixa ${f.ultimo_status === 'erro' ? 'adm-faixa-erro' : ''}`}>
                  {dataHora(f.ultima_sync)}: {f.ultima_msg}
                </p>
              )}
              <div className="adm-acoes">
                {f.contato_whatsapp && (
                  <a href={`https://wa.me/${f.contato_whatsapp}`} target="_blank" rel="noreferrer" className="adm-link">WhatsApp ↗</a>
                )}
                {f.feed && <BotaoSincronizar id={f.id} />}
              </div>
              <details className="adm-detalhes">
                <summary>Editar dados</summary>
                <FormFornecedor fornecedor={{
                  id: f.id, nome: f.nome, cnpj: f.cnpj, contato: f.contato_nome, whatsapp: f.contato_whatsapp,
                  email: f.contato_email, uf: f.uf_origem, prazo: f.prazo_postagem_dias, feed_url: f.feed,
                }} />
              </details>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
