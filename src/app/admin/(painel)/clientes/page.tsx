import { consultarOuPadrao } from '@/lib/admin/sessao';
import { dataHora, reais } from '@/lib/admin/formato';
import { registrarContato, removerConsentimento } from '../acoes';

export const metadata = { title: 'Clientes' };

export default async function Clientes() {
  const clientes = await consultarOuPadrao<{
    id: string; nome: string | null; whatsapp: string; origem: string | null; criado_em: Date;
    ultimo_contato_em: Date | null; interesses: string[] | null; pedidos: string; gasto: string | null;
  }>(
    `SELECT c.id, c.nome, c.whatsapp, c.origem, c.criado_em, c.ultimo_contato_em,
            (SELECT array_agg(valor ORDER BY criado_em DESC) FROM interesses_cliente i WHERE i.cliente_id = c.id) AS interesses,
            (SELECT COUNT(*) FROM pedidos p WHERE p.cliente_id = c.id AND p.status NOT IN ('aguardando_pagamento','cancelado')) AS pedidos,
            (SELECT SUM(total) FROM pedidos p WHERE p.cliente_id = c.id AND p.status NOT IN ('aguardando_pagamento','cancelado')) AS gasto
       FROM clientes c
      WHERE c.aceita_marketing AND c.whatsapp IS NOT NULL
      ORDER BY c.criado_em DESC LIMIT 200`,
    [], [],
  );

  // Produto ativo mais recente de cada categoria, para sugerir na oferta
  const destaques = await consultarOuPadrao<{ categoria: string; titulo: string; preco: string | null }>(
    `SELECT DISTINCT ON (c.nome) c.nome AS categoria, p.titulo, MIN(pc.preco_praticado) AS preco
       FROM produtos p
       JOIN categorias c ON c.id = p.categoria_id
       JOIN produto_variacoes v ON v.produto_id = p.id AND v.ativo AND v.estoque_publicado > 0
       LEFT JOIN precos_canal pc ON pc.variacao_id = v.id AND pc.canal = 'loja_propria'
      WHERE p.status = 'ativo'
      GROUP BY c.nome, p.id
      ORDER BY c.nome, p.criado_em DESC`,
    [], [],
  );
  const porCategoria = new Map(destaques.map((d) => [d.categoria.toLowerCase(), d]));
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://brezzoshop.com.br';

  function mensagem(nome: string | null, interesses: string[]) {
    const primeiro = (nome ?? '').split(' ')[0] || 'tudo bem';
    const produto = interesses.map((i) => porCategoria.get(i.toLowerCase())).find(Boolean);
    const corpo = produto
      ? `Oi ${primeiro}! Separei uma novidade de ${produto.categoria} que tem a sua cara: ${produto.titulo}${produto.preco ? ` por ${reais(produto.preco)}` : ''}. Dá uma olhada: ${site}`
      : `Oi ${primeiro}! Chegaram novidades${interesses.length ? ` de ${interesses.slice(0, 2).join(' e ')}` : ''} na Brezzo Shop. Dá uma olhada: ${site}`;
    return `${corpo}\n\nSe não quiser mais receber, é só responder SAIR.`;
  }

  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Clientes</h1>
          <p className="adm-sutil">
            Pessoas que autorizaram receber ofertas no WhatsApp e o que elas procuram. O botão “Enviar oferta” abre o
            WhatsApp com a mensagem pronta, já com o produto da categoria de interesse.
          </p>
        </div>
      </header>
      <section className="adm-cartao">
        {clientes.length ? (
          <table className="adm-tabela">
            <thead><tr><th>Cliente</th><th>WhatsApp</th><th>Interesses</th><th>Compras</th><th>Cadastro</th><th>Último contato</th><th></th></tr></thead>
            <tbody>
              {clientes.map((c) => {
                const interesses = c.interesses ?? [];
                const link = `https://wa.me/${c.whatsapp}?text=${encodeURIComponent(mensagem(c.nome, interesses))}`;
                const tel = c.whatsapp.replace(/^55(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3');
                return (
                  <tr key={c.id}>
                    <td><strong>{c.nome ?? '—'}</strong></td>
                    <td>{tel}</td>
                    <td><div className="adm-etiquetas">{interesses.length ? interesses.map((i) => <span key={i}>{i}</span>) : '—'}</div></td>
                    <td>{Number(c.pedidos) ? `${c.pedidos} · ${reais(c.gasto)}` : '—'}</td>
                    <td>{dataHora(c.criado_em)}</td>
                    <td>{dataHora(c.ultimo_contato_em)}</td>
                    <td>
                      <div className="adm-linha-acoes">
                        <form action={registrarContato}>
                          <input type="hidden" name="id" value={c.id} />
                          <a href={link} target="_blank" rel="noreferrer" className="adm-botao adm-botao-pequeno adm-botao-whats">Enviar oferta</a>
                          <button className="adm-botao adm-botao-pequeno" title="Marcar que a oferta foi enviada hoje">✓ Enviada</button>
                        </form>
                        <form action={removerConsentimento}>
                          <input type="hidden" name="id" value={c.id} />
                          <button className="adm-botao adm-botao-pequeno adm-botao-perigo" title="O cliente pediu para sair">Pediu SAIR</button>
                        </form>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="adm-vazio">
            Nenhum cliente cadastrado ainda. O formulário “Receba ofertas no WhatsApp” da página inicial capta nome,
            WhatsApp e interesses, sempre com a autorização do cliente.
          </p>
        )}
      </section>
    </>
  );
}
