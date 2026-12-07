import { consultarOuPadrao } from '@/lib/admin/sessao';
import { dataHora, reais, ROTULO_CANAL, ROTULO_STATUS_PEDIDO } from '@/lib/admin/formato';

export const metadata = { title: 'Pedidos' };

export default async function Pedidos() {
  const pedidos = await consultarOuPadrao<{
    id: string; numero: string; canal: string; status: string; total: string; margem_liquida_real: string | null;
    criado_em: Date; nome: string | null; risco: string | null; decisao: string | null;
  }>(
    `SELECT p.id, p.numero, p.canal, p.status, p.total, p.margem_liquida_real, p.criado_em, c.nome,
            r.pontuacao AS risco, COALESCE(r.decisao_final, r.decisao)::text AS decisao
       FROM pedidos p
       LEFT JOIN clientes c ON c.id = p.cliente_id
       LEFT JOIN LATERAL (SELECT * FROM avaliacoes_risco a WHERE a.pedido_id = p.id ORDER BY criado_em DESC LIMIT 1) r ON true
      ORDER BY p.criado_em DESC LIMIT 200`,
    [], [],
  );
  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Pedidos</h1>
          <p className="adm-sutil">Pedidos de todos os canais, com o lucro real e a análise antifraude.</p>
        </div>
      </header>
      <section className="adm-cartao">
        {pedidos.length ? (
          <table className="adm-tabela">
            <thead><tr><th>Pedido</th><th>Cliente</th><th>Canal</th><th>Status</th><th>Antifraude</th><th>Total</th><th>Lucro</th><th>Data</th></tr></thead>
            <tbody>
              {pedidos.map((p) => (
                <tr key={p.id}>
                  <td>#{p.numero}</td>
                  <td>{p.nome ?? '—'}</td>
                  <td>{ROTULO_CANAL[p.canal] ?? p.canal}</td>
                  <td><span className={`adm-status adm-status-${p.status}`}>{ROTULO_STATUS_PEDIDO[p.status] ?? p.status}</span></td>
                  <td>{p.decisao ? <span className={`adm-status adm-risco-${p.decisao}`}>{p.decisao} · {p.risco}</span> : '—'}</td>
                  <td>{reais(p.total)}</td>
                  <td className={Number(p.margem_liquida_real) > 0 ? 'positivo' : undefined}>{reais(p.margem_liquida_real)}</td>
                  <td>{dataHora(p.criado_em)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="adm-vazio">Nenhum pedido ainda.</p>}
      </section>
    </>
  );
}
