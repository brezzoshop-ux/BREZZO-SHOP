import { consultarOuPadrao } from '@/lib/admin/sessao';
import { reais, porcentagem, dataHora } from '@/lib/admin/formato';
import { decidirOportunidade, rodarRadarAgora } from '../acoes';

export const metadata = { title: 'Radar de oportunidades' };

type Filtro = 'pendente' | 'aprovada' | 'descartada';

export default async function Oportunidades({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const filtro: Filtro = status === 'aprovada' || status === 'descartada' ? status : 'pendente';

  const itens = await consultarOuPadrao<{
    id: string; termo: string; titulo_sugerido: string | null; categoria_sugerida: string | null; url_referencia: string | null;
    preco_mercado: string | null; custo_estimado: string | null; margem_estimada: string | null; pontuacao: number | null;
    risco_marca: boolean; justificativa: string | null; criado_em: Date;
  }>(
    `SELECT * FROM oportunidades_produto WHERE status = $1 ORDER BY pontuacao DESC NULLS LAST, criado_em DESC LIMIT 100`,
    [filtro], [],
  );
  const [ultima] = await consultarOuPadrao<{ criado_em: Date; status: string; mensagem: string }>(
    `SELECT criado_em, status, mensagem FROM logs_sincronizacao WHERE origem = 'radar' ORDER BY criado_em DESC LIMIT 1`, [], [],
  );

  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Radar de oportunidades</h1>
          <p className="adm-sutil">
            A IA vasculha os termos em alta no Mercado Livre, mede o preço praticado e estima custo e margem.
            Você só aprova o que vale a pena.
          </p>
        </div>
        <form action={rodarRadarAgora}>
          <button className="adm-botao adm-botao-primario">Buscar agora</button>
        </form>
      </header>

      {ultima && (
        <p className={`adm-faixa ${ultima.status === 'erro' ? 'adm-faixa-erro' : ''}`}>
          Última busca: {dataHora(ultima.criado_em)} — {ultima.mensagem}
        </p>
      )}

      <nav className="adm-abas">
        {(['pendente', 'aprovada', 'descartada'] as const).map((s) => (
          <a key={s} href={`?status=${s}`} className={s === filtro ? 'ativo' : undefined}>
            {s === 'pendente' ? 'Para aprovar' : s === 'aprovada' ? 'Aprovadas' : 'Descartadas'}
          </a>
        ))}
      </nav>

      {itens.length ? (
        <div className="adm-grade-cartoes">
          {itens.map((o) => {
            const margem = o.margem_estimada !== null ? Number(o.margem_estimada) : null;
            return (
              <article key={o.id} className="adm-cartao adm-oportunidade">
                <div className="adm-oportunidade-topo">
                  <span className={`adm-nota ${Number(o.pontuacao) >= 70 ? 'alta' : Number(o.pontuacao) >= 40 ? 'media' : 'baixa'}`}>
                    {o.pontuacao ?? '—'}
                  </span>
                  <div>
                    <h3>{o.titulo_sugerido ?? o.termo}</h3>
                    <span className="adm-sutil">“{o.termo}”{o.categoria_sugerida ? ` · ${o.categoria_sugerida}` : ''}</span>
                  </div>
                </div>
                {o.risco_marca && <p className="adm-alerta-marca">⚠ Possível marca registrada ou réplica: risco de bloqueio nos marketplaces.</p>}
                <dl className="adm-numeros">
                  <div><dt>Preço no mercado</dt><dd>{reais(o.preco_mercado)}</dd></div>
                  <div><dt>Custo estimado</dt><dd>{reais(o.custo_estimado)}</dd></div>
                  <div><dt>Margem estimada</dt><dd className={margem !== null && margem >= 0.2 ? 'positivo' : 'negativo'}>{porcentagem(margem)}</dd></div>
                </dl>
                {o.justificativa && <p className="adm-justificativa">{o.justificativa}</p>}
                <div className="adm-acoes">
                  {o.url_referencia && <a href={o.url_referencia} target="_blank" rel="noreferrer" className="adm-link">Ver no Mercado Livre ↗</a>}
                  {filtro === 'pendente' && (
                    <>
                      <form action={decidirOportunidade}>
                        <input type="hidden" name="id" value={o.id} /><input type="hidden" name="status" value="descartada" />
                        <button className="adm-botao">Descartar</button>
                      </form>
                      <form action={decidirOportunidade}>
                        <input type="hidden" name="id" value={o.id} /><input type="hidden" name="status" value="aprovada" />
                        <button className="adm-botao adm-botao-primario">Aprovar</button>
                      </form>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="adm-cartao adm-vazio">
          {filtro === 'pendente'
            ? 'Nenhuma oportunidade esperando aprovação. O radar roda todo dia; clique em "Buscar agora" para rodar já.'
            : 'Nada por aqui ainda.'}
        </div>
      )}
      <p className="adm-nota-rodape">
        Custo e margem são <strong>estimativas</strong>: confirme o custo real com o fornecedor antes de cadastrar o produto.
        A margem considera {porcentagem(Number(process.env.RADAR_TAXAS_MEDIAS ?? 0.3))} de taxas e {reais(Number(process.env.RADAR_FRETE_MEDIO ?? 12))} de frete.
      </p>
    </>
  );
}
