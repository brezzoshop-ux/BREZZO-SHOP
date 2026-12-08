import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { consultar, pool } from '@/lib/db';

/**
 * Chaves de API e configurações salvas pelo painel (tabela `configuracoes`).
 *
 * - Segredos ficam criptografados (AES-256-GCM). A chave mestra vem de CHAVE_CRIPTOGRAFIA
 *   ou, se não existir, é derivada do ADMIN_TOKEN. Trocar essas variáveis torna os segredos ilegíveis.
 * - Se a chave não estiver no banco, usa a variável de ambiente de mesmo nome (compatível com a Vercel).
 */

function chaveMestra(): Buffer {
  const base = process.env.CHAVE_CRIPTOGRAFIA || process.env.ADMIN_TOKEN;
  if (!base) throw new Error('Configure CHAVE_CRIPTOGRAFIA (ou ADMIN_TOKEN) na Vercel para salvar chaves de API.');
  return createHash('sha256').update(`brezzo-config:${base}`).digest();
}

export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chaveMestra(), iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${dados.toString('base64')}`;
}

export function decifrar(valor: string): string {
  const [versao, iv, tag, dados] = valor.split(':');
  if (versao !== 'v1' || !iv || !tag || !dados) throw new Error('Valor criptografado inválido.');
  const d = createDecipheriv('aes-256-gcm', chaveMestra(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(dados, 'base64')), d.final()]).toString('utf8');
}

const cache = new Map<string, { valor: string | null; ate: number }>();

/** Lê uma configuração: banco primeiro, depois variável de ambiente. */
export async function obterConfig(chave: string): Promise<string | null> {
  const emCache = cache.get(chave);
  if (emCache && emCache.ate > Date.now()) return emCache.valor;
  let valor: string | null = null;
  if (process.env.DATABASE_URL) {
    try {
      const [linha] = await consultar<{ valor: string | null; secreto: boolean }>(
        'SELECT valor, secreto FROM configuracoes WHERE chave = $1', [chave]);
      if (linha?.valor) valor = linha.secreto ? decifrar(linha.valor) : linha.valor;
    } catch (erro) {
      console.error(`[config] Não foi possível ler ${chave}:`, (erro as Error).message);
    }
  }
  valor ??= process.env[chave] ?? null;
  cache.set(chave, { valor, ate: Date.now() + 30_000 });
  return valor;
}

/** Descarta o valor em cache (para reler do banco algo que outro servidor pode ter mudado). */
export function esquecerConfig(chave: string) {
  cache.delete(chave);
}

export async function salvarConfig(chave: string, valor: string | null, secreto = true) {
  cache.delete(chave);
  if (valor === null || valor === '') {
    await pool.query('DELETE FROM configuracoes WHERE chave = $1', [chave]);
    return;
  }
  await pool.query(
    `INSERT INTO configuracoes (chave, valor, secreto, atualizado_em) VALUES ($1, $2, $3, now())
     ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, secreto = EXCLUDED.secreto, atualizado_em = now()`,
    [chave, secreto ? cifrar(valor) : valor, secreto],
  );
}

/** Quais chaves estão preenchidas (banco ou ambiente), sem revelar valores. */
export async function chavesPreenchidas(chaves: string[]): Promise<Set<string>> {
  const preenchidas = new Set(chaves.filter((c) => Boolean(process.env[c])));
  if (process.env.DATABASE_URL && chaves.length) {
    try {
      const linhas = await consultar<{ chave: string }>(
        `SELECT chave FROM configuracoes WHERE chave = ANY($1) AND valor IS NOT NULL AND valor <> ''`, [chaves]);
      for (const l of linhas) preenchidas.add(l.chave);
    } catch { /* tabela ausente: só ambiente */ }
  }
  return preenchidas;
}

/** Final da chave para conferência ("••••a1b2"), nunca o valor inteiro. */
export async function finalDaChave(chave: string): Promise<string | null> {
  const v = await obterConfig(chave);
  return v ? `••••${v.slice(-4)}` : null;
}
