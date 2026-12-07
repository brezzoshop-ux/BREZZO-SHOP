import { Pool, type QueryResultRow } from 'pg';

/**
 * Pool único de conexões PostgreSQL.
 * Render e AWS RDS exigem SSL: DATABASE_SSL=true (padrão em produção).
 */
const globalParaPool = globalThis as unknown as { __brezzoPool?: Pool };

export const pool =
  globalParaPool.__brezzoPool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    ssl:
      process.env.DATABASE_SSL === 'false' || process.env.NODE_ENV !== 'production'
        ? undefined
        : { rejectUnauthorized: false },
  });

if (process.env.NODE_ENV !== 'production') globalParaPool.__brezzoPool = pool;

export async function consultar<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  parametros: unknown[] = [],
): Promise<T[]> {
  try {
    const { rows } = await pool.query<T>(sql, parametros);
    return rows;
  } catch (erro) {
    console.error('[banco] Falha na consulta:', (erro as Error).message);
    throw new Error('Erro ao acessar o banco de dados.');
  }
}

export async function registrarLogSync(log: {
  direcao: 'entrada' | 'saida';
  origem: string;
  canal?: string | null;
  entidade: string;
  entidadeId?: string | null;
  status: 'sucesso' | 'erro' | 'parcial' | 'ignorado';
  mensagem: string;
  detalhes?: unknown;
  duracaoMs?: number;
}) {
  await pool
    .query(
      `INSERT INTO logs_sincronizacao (direcao, origem, canal, entidade, entidade_id, status, mensagem, detalhes, duracao_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        log.direcao, log.origem, log.canal ?? null, log.entidade, log.entidadeId ?? null,
        log.status, log.mensagem, log.detalhes ? JSON.stringify(log.detalhes) : null, log.duracaoMs ?? null,
      ],
    )
    .catch((e) => console.error('[logs] Não foi possível gravar o log de sincronização:', e.message));
}
