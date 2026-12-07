import { CANAIS, ROTULO_TIPO, statusCanal } from '@/lib/admin/canais';

export const metadata = { title: 'Canais e integrações' };

const ROTULO_STATUS = { conectado: 'Conectado', parcial: 'Configuração incompleta', pendente: 'Não conectado', manual: 'Sem API' } as const;

export default function Canais() {
  return (
    <>
      <header className="adm-cabecalho">
        <div>
          <h1>Canais e integrações</h1>
          <p className="adm-sutil">
            Onde a Brezzo vende ou ganha comissão. Um canal fica “Conectado” quando as chaves dele estão salvas nas
            variáveis de ambiente da Vercel.
          </p>
        </div>
      </header>
      <div className="adm-grade-cartoes">
        {CANAIS.map((c) => {
          const status = statusCanal(c);
          return (
            <article key={c.codigo} className="adm-cartao adm-canal">
              <div className="adm-canal-topo">
                <h3>{c.nome}</h3>
                <span className={`adm-status adm-canal-${status}`}>{ROTULO_STATUS[status]}</span>
              </div>
              <span className="adm-tipo">{ROTULO_TIPO[c.tipo]}{c.viaHub ? ' · também pelo hub' : ''}</span>
              <p>{c.como}</p>
              <p className="adm-sutil"><strong>Você precisa:</strong> {c.requisitos}</p>
              {c.variaveis.length > 0 && (
                <p className="adm-variaveis">{c.variaveis.map((v) => <code key={v} className={process.env[v] ? 'ok' : undefined}>{v}</code>)}</p>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
