import { CANAIS, ROTULO_TIPO, statusCanais, type StatusCanal, type TipoCanal } from '@/lib/admin/canais';
import { adminDaSessao } from '@/lib/admin/sessao';
import { finalDaChave } from '@/lib/config';
import FormChaves from './FormChaves';

export const metadata = { title: 'Canais e integrações' };

const ROTULO_STATUS: Record<StatusCanal, string> = {
  conectado: 'Conectado', parcial: 'Configuração incompleta', pendente: 'Não conectado',
  manual: 'Sem API', falta_conectar: 'Falta conectar a conta',
};
const ORDEM: TipoCanal[] = ['sistema', 'fornecedor', 'marketplace', 'hub', 'infoproduto', 'afiliado'];

export default async function Canais({ searchParams }: { searchParams: Promise<{ conectado?: string; erro?: string }> }) {
  const [{ conectado, erro }, status, admin] = await Promise.all([searchParams, statusCanais(), adminDaSessao()]);
  const ehDono = admin?.papel === 'dono';
  const canais = [...CANAIS].sort((a, b) => ORDEM.indexOf(a.tipo) - ORDEM.indexOf(b.tipo));
  const finais = Object.fromEntries(await Promise.all(
    canais.flatMap((c) => c.variaveis).map(async (v) => [v, await finalDaChave(v)] as const)));

  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Canais e integrações</h1>
          <p className="adm-sutil">
            Cole aqui as chaves de API de cada plataforma. Elas ficam guardadas criptografadas no banco e nunca aparecem
            inteiras de novo. Só o dono pode alterar.
          </p>
        </div>
      </header>
      {conectado && <p className="adm-faixa">✓ {conectado} conectado com sucesso.</p>}
      {erro && <p className="adm-erro">{erro}</p>}

      <div className="adm-grade-cartoes">
        {canais.map((c) => {
          const st = status[c.codigo];
          return (
            <article key={c.codigo} className="adm-cartao adm-canal">
              <div className="adm-canal-topo">
                <h3>{c.nome}</h3>
                <span className={`adm-status adm-canal-${st}`}>{ROTULO_STATUS[st]}</span>
              </div>
              <span className="adm-tipo">{ROTULO_TIPO[c.tipo]}{c.viaHub ? ' · também pelo hub' : ''}</span>
              <p>{c.como}</p>
              <p className="adm-sutil">
                <strong>Você precisa:</strong> {c.requisitos}
                {c.ondeConseguir && <> <a className="adm-link" href={c.ondeConseguir} target="_blank" rel="noreferrer">Abrir site ↗</a></>}
              </p>
              {c.oauth && ehDono && (st === 'falta_conectar' || st === 'conectado') && (
                <a className="adm-botao adm-botao-primario" href={`/api/integracoes/${c.oauth}/conectar`}>
                  {st === 'conectado' ? 'Reconectar conta' : 'Conectar conta'}
                </a>
              )}
              {c.variaveis.length > 0 && ehDono && (
                <details className="adm-detalhes" open={st === 'parcial'}>
                  <summary>{st === 'pendente' || st === 'manual' ? 'Configurar' : 'Alterar chaves'}</summary>
                  <FormChaves
                    codigo={c.codigo}
                    campos={c.variaveis.map((v) => ({
                      chave: v, rotulo: c.rotulos?.[v] ?? v, atual: finais[v] ?? null, publica: (c.publicas ?? []).includes(v),
                    }))}
                  />
                </details>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
