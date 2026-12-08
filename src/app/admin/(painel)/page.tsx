import { consultarOuPadrao } from '@/lib/admin/sessao';
import { dataHora, reais, porcentagem, ROTULO_CANAL, ROTULO_STATUS_PEDIDO } from '@/lib/admin/formato';

export const metadata = { title: 'Visão geral' };

export default async function VisaoGeral() {
  const [resumo] = await consultarOuPadrao<{
    faturamento: string | null; pedidos: string; margem: string | null; ticket: string | null;
  }>(
    `SELECT SUM(total) AS faturamento, COUNT(*) AS pedidos, SUM(margem_liquida_real) AS margem, AVG(total) AS ticket
       FROM pedidos
      WHERE criado_em > now() - interval '30 days' AND status NOT IN ('aguardando_pagamento','cancelado','devolvido')`,
    [], [{ faturamento: null, pedidos: '0', margem: null, ticket: null }],
  );
  const contadores = await Promise.all([
    consultarOuPadrao<{ n: string }>(`SELECT COUNT(*) AS n FROM produtos WHERE status = 'ativo'`, [], [{ n: '0' }]),
    consultarOuPadrao<{ n: string }>(`SELECT COUNT(*) AS n FROM oportunidades_produto WHERE status = 'pendente'`, [], [{ n: '0' }]),
    consultarOuPadrao<{ n: string }>(`SELECT COUNT(*) AS n FROM clientes WHERE aceita_marketing AND criado_em > now() - interval '7 days'`, [], [{ n: '0' }]),
    consultarOuPadrao<{ n: string }>(`SELECT COUNT(*) AS n FROM avaliacoes_risco WHERE decisao = 'revisar' AND decisao_final IS NULL`, [], [{ n: '0' }]),
  ]);
  const [ativos, oportunidades, leads, revisar] = contadores.map((c) => Number(c[0]?.n ?? 0));

  const ultimos = await consultarOuPadrao<{
    numero: string; canal: string; status: string; total: string; criado_em: Date; nome: string | null;
  }>(
    `SELECT p.numero, p.canal, p.status, p.total, p.criado_em, c.nome
       FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id
      ORDER BY p.criado_em DESC LIMIT 8`,
    [], [],
  );

  const margemPct = resumo.faturamento && resumo.margem ? Number(resumo.margem) / Number(resumo.faturamento) : null;

  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Visão geral</h1>
          <p className="adm-sutil">Últimos 30 dias, todos os canais.</p>
        </div>
      </header>

      <section className="adm-kpis">
        <div className="adm-kpi adm-kpi-destaque"><span>Faturamento</span><strong>{reais(resumo.faturamento ?? 0)}</strong></div>
        <div className="adm-kpi"><span>Lucro líquido</span><strong>{reais(resumo.margem ?? 0)}</strong><small>{margemPct !== null ? `${porcentagem(margemPct)} do faturamento` : 'sem vendas ainda'}</small></div>
        <div className="adm-kpi"><span>Pedidos</span><strong>{resumo.pedidos}</strong><small>ticket médio {reais(resumo.ticket ?? 0)}</small></div>
        <div className="adm-kpi"><span>Produtos ativos</span><strong>{ativos}</strong></div>
      </section>

      <section className="adm-atalhos">
        <a href="/admin/oportunidades" className="adm-atalho">
          <strong>{oportunidades}</strong>
          <span>oportunidades esperando sua aprovação</span>
        </a>
        <a href="/admin/clientes" className="adm-atalho">
          <strong>{leads}</strong>
          <span>clientes novos no WhatsApp (7 dias)</span>
        </a>
        <a href="/admin/pedidos" className={`adm-atalho${revisar ? ' adm-atalho-alerta' : ''}`}>
          <strong>{revisar}</strong>
          <span>pedidos em revisão antifraude</span>
        </a>
      </section>

      <section className="adm-cartao">
        <h2>Últimos pedidos</h2>
        {ultimos.length ? (
          <table className="adm-tabela">
            <thead><tr><th>Pedido</th><th>Cliente</th><th>Canal</th><th>Status</th><th>Total</th><th>Data</th></tr></thead>
            <tbody>
              {ultimos.map((p) => (
                <tr key={p.numero}>
                  <td>#{p.numero}</td><td>{p.nome ?? '—'}</td><td>{ROTULO_CANAL[p.canal] ?? p.canal}</td>
                  <td><span className={`adm-status adm-status-${p.status}`}>{ROTULO_STATUS_PEDIDO[p.status] ?? p.status}</span></td>
                  <td>{reais(p.total)}</td><td>{dataHora(p.criado_em)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="adm-vazio">Nenhum pedido ainda. Assim que a primeira venda entrar, ela aparece aqui.</p>}
      </section>
    </>
  );
}
