import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool } from '@/lib/db';

/**
 * Instalação do banco pelo próprio site (/admin/instalar), sem precisar do SQL Editor do Neon.
 * Cada etapa tem um "sinal" que mostra se ela já foi aplicada; só as pendentes rodam, na ordem.
 */
export interface Etapa { arquivo: string; nome: string; sinal: string }

export const ETAPAS: Etapa[] = [
  { arquivo: 'schema.sql', nome: 'Estrutura da loja', sinal: `SELECT to_regclass('public.produtos') IS NOT NULL` },
  { arquivo: 'seed.sql', nome: 'Canais, taxas e regras iniciais', sinal: `SELECT EXISTS (SELECT 1 FROM canais_venda)` },
  { arquivo: '002_seguranca.sql', nome: 'Segurança e usuários do painel', sinal: `SELECT to_regclass('public.usuarios_admin') IS NOT NULL` },
  { arquivo: '003_painel.sql', nome: 'Radar de oportunidades e clientes', sinal: `SELECT to_regclass('public.oportunidades_produto') IS NOT NULL` },
  { arquivo: '004_plataformas.sql', nome: 'Busca de fornecedores (CJ/AliExpress)', sinal: `SELECT to_regclass('public.oauth_estados') IS NOT NULL` },
  { arquivo: '005_mercado_livre.sql', nome: 'Mercado Livre', sinal:
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'produtos' AND column_name = 'ml_atributos')` },
];

export const VARIAVEIS = [
  { nome: 'DATABASE_URL', para: 'banco de dados', obrigatoria: true },
  { nome: 'ADMIN_TOKEN', para: 'chave de instalação', obrigatoria: true },
  { nome: 'TURNSTILE_SECRET', para: 'anti-robô (obrigatória para vender no checkout da loja)', obrigatoria: false },
  { nome: 'NEXT_PUBLIC_TURNSTILE_SITE_KEY', para: 'anti-robô (obrigatória para vender no checkout da loja)', obrigatoria: false },
  { nome: 'CRON_SECRET', para: 'tarefas automáticas diárias (radar, fornecedores, Mercado Livre)', obrigatoria: false },
  { nome: 'NEXT_PUBLIC_SITE_URL', para: 'endereço do site nos links e no Mercado Livre', obrigatoria: false },
  { nome: 'CHAVE_CRIPTOGRAFIA', para: 'criptografia das chaves de API (se faltar, usa o ADMIN_TOKEN)', obrigatoria: false },
];

export interface StatusEtapa { arquivo: string; nome: string; aplicada: boolean; agora?: boolean; erro?: string }

async function aplicada(sinal: string): Promise<boolean> {
  try {
    const { rows } = await pool.query<{ r: boolean }>(`${sinal} AS r`);
    return Boolean(rows[0]?.r);
  } catch {
    return false; // tabela da etapa anterior ainda não existe
  }
}

export async function statusInstalacao(): Promise<StatusEtapa[]> {
  const r: StatusEtapa[] = [];
  for (const e of ETAPAS) r.push({ arquivo: e.arquivo, nome: e.nome, aplicada: await aplicada(e.sinal) });
  return r;
}

/** Aplica as etapas pendentes, cada uma numa transação. Para na primeira que falhar. */
export async function instalarPendentes(): Promise<StatusEtapa[]> {
  const r: StatusEtapa[] = [];
  let falhou = false;
  for (const e of ETAPAS) {
    if (await aplicada(e.sinal)) { r.push({ arquivo: e.arquivo, nome: e.nome, aplicada: true }); continue; }
    if (falhou) { r.push({ arquivo: e.arquivo, nome: e.nome, aplicada: false }); continue; }
    const sql = await readFile(path.join(process.cwd(), 'db', e.arquivo), 'utf8');
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query(sql);
      await cliente.query('COMMIT');
      r.push({ arquivo: e.arquivo, nome: e.nome, aplicada: true, agora: true });
    } catch (erro) {
      await cliente.query('ROLLBACK').catch(() => {});
      falhou = true;
      r.push({ arquivo: e.arquivo, nome: e.nome, aplicada: false, erro: (erro as Error).message });
    } finally {
      cliente.release();
    }
  }
  return r;
}
