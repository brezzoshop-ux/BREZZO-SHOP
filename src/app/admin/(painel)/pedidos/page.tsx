import { consultarOuPadrao } from '@/lib/admin/sessao';
import { dataHora, reais, ROTULO_CANAL, ROTULO_STATUS_PEDIDO } from '@/lib/admin/formato';
import { registrarPedidoFornecedor } from '../acoes';

interface Endereco { cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string }

function mensagemFornecedor(p: { numero: string; cliente: string | null; cpf: string | null; whatsapp: string | null; endereco: Endereco; itens: { sku: string; titulo: string; quantidade: number }[]; etiqueta_ml: boolean }) {
  const e = p.endereco;
  const cep = (e.cep ?? '').replace(/^(\d{5})(\d{3})$/, '$1-$2');
  return [
    `Olá! Novo pedido Brezzo #${p.numero} para envio:`,
    '',
    ...p.itens.map((i) => `• ${i.quantidade}x ${i.titulo} (SKU ${i.sku})`),
    '',
    `Destinatário: ${p.cliente ?? ''}`,
    p.cpf ? `CPF: ${p.cpf}` : null,
    p.whatsapp ? `Telefone: ${p.whatsapp}` : null,
    `Endereço: ${e.logradouro ?? ''}, ${e.numero ?? ''}${e.complemento ? ` - ${e.complemento}` : ''} - ${e.bairro ?? ''}`,
    `${e.cidade ?? ''}/${e.uf ?? ''} - CEP ${cep}`,
    '',
    p.etiqueta_ml ? 'IMPORTANTE: venda do Mercado Livre. Use a ETIQUETA EM ANEXO (PDF) no pacote e poste em até 1 dia útil.' : null,
    p.etiqueta_ml ? '' : null,
    'Por favor, me envie o número do pedido e o código de rastreio. Obrigado!',
  ].filter((l) => l !== null).join('\n');
}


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
  // Pedidos pagos, liberados pelo antifraude, com itens ainda não pedidos ao fornecedor
  const fila = await consultarOuPadrao<{
    pedido_id: string; numero: string; criado_em: Date; cliente: string | null; cpf: string | null; whatsapp: string | null;
    endereco: Endereco; fornecedor_id: string; fornecedor: string; fornecedor_whats: string | null; prazo: number;
    itens: { sku: string; titulo: string; quantidade: number }[]; custo: string | null; canal: string; etiqueta_ml: boolean;
  }>(
    `SELECT p.id AS pedido_id, p.numero, p.criado_em, c.nome AS cliente, c.cpf, c.whatsapp, p.endereco_entrega AS endereco,
            f.id AS fornecedor_id, f.nome AS fornecedor, f.contato_whatsapp AS fornecedor_whats, f.prazo_postagem_dias AS prazo,
            json_agg(json_build_object('sku', COALESCE(v.sku_fornecedor, i.sku), 'titulo', i.titulo, 'quantidade', i.quantidade)) AS itens,
            SUM(i.custo_unitario * i.quantidade) AS custo, p.canal,
            EXISTS (SELECT 1 FROM envios e WHERE e.pedido_id = p.id AND e.id_externo IS NOT NULL) AS etiqueta_ml
       FROM pedidos p
       JOIN pedido_itens i ON i.pedido_id = p.id AND i.pedido_fornecedor IS NULL
       JOIN fornecedores f ON f.id = i.fornecedor_id
       LEFT JOIN produto_variacoes v ON v.id = i.variacao_id
       LEFT JOIN clientes c ON c.id = p.cliente_id
      WHERE p.status = 'pago'
        AND NOT EXISTS (SELECT 1 FROM avaliacoes_risco r WHERE r.pedido_id = p.id
                         AND (r.decisao_final = 'recusar' OR (r.decisao = 'revisar' AND r.decisao_final IS NULL)))
      GROUP BY p.id, c.id, f.id
      ORDER BY p.criado_em`,
    [], [],
  );

  return (
    <>
      {fila.length > 0 && (
        <section className="adm-cartao adm-fila">
          <h2>Pedir ao fornecedor <span className="adm-contador">{fila.length}</span></h2>
          <p className="adm-sutil">
            Pedidos pagos e aprovados pelo antifraude. Envie ao fornecedor, faça o pagamento a ele e anote o número do pedido
            (e o rastreio, quando chegar).
          </p>
          <div className="adm-fila-lista">
            {fila.map((f) => {
              const texto = mensagemFornecedor({ ...f, endereco: f.endereco ?? {} });
              return (
                <article key={`${f.pedido_id}-${f.fornecedor_id}`} className="adm-fila-item">
                  <div className="adm-fila-topo">
                    <strong>#{f.numero} · {f.fornecedor}{f.canal !== 'loja_propria' && ` · ${ROTULO_CANAL[f.canal] ?? f.canal}`}</strong>
                    <span className="adm-sutil">{dataHora(f.criado_em)} · custo {reais(f.custo)}</span>
                  </div>
                  <pre className="adm-mensagem">{texto}</pre>
                  <div className="adm-linha-acoes">
                    {f.etiqueta_ml && (
                      <a className="adm-botao adm-botao-pequeno" target="_blank" rel="noreferrer"
                         href={`/api/admin/mercado-livre/etiqueta?pedido=${f.pedido_id}`}>Baixar etiqueta ML</a>
                    )}
                    {f.fornecedor_whats && (
                      <a className="adm-botao adm-botao-pequeno adm-botao-whats" target="_blank" rel="noreferrer"
                         href={`https://wa.me/${f.fornecedor_whats}?text=${encodeURIComponent(texto)}`}>Enviar ao fornecedor</a>
                    )}
                    <form action={registrarPedidoFornecedor} className="adm-form-linha">
                      <input type="hidden" name="pedido_id" value={f.pedido_id} />
                      <input type="hidden" name="fornecedor_id" value={f.fornecedor_id} />
                      <input name="numero" placeholder="Nº do pedido no fornecedor" required />
                      <input name="rastreio" placeholder="Rastreio (opcional)" />
                      <button className="adm-botao adm-botao-pequeno adm-botao-primario">Salvar</button>
                    </form>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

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
