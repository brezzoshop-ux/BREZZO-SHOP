import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { consultar } from '@/lib/db';
import { limitarRequisicoes } from '@/lib/seguranca/protecao';
import { instalarPendentes, statusInstalacao, VARIAVEIS } from '@/lib/instalacao';

/**
 * POST /api/admin/instalar { chave, aplicar } — confere o que falta para o site funcionar e,
 * com aplicar=true, cria/atualiza as tabelas do banco. Exige a chave ADMIN_TOKEN.
 */
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const limite = await limitarRequisicoes(req, 'instalar', 10, 15 * 60).catch(() => null);
  if (limite) return limite;

  const { chave, aplicar } = (await req.json().catch(() => ({}))) as { chave?: string; aplicar?: boolean };
  const token = process.env.ADMIN_TOKEN;
  if (!token) return NextResponse.json({ erro: 'Cadastre ADMIN_TOKEN nas variáveis da Vercel e faça Redeploy.' }, { status: 400 });
  if (!chave || chave.length !== token.length || !timingSafeEqual(Buffer.from(chave), Buffer.from(token))) {
    return NextResponse.json({ erro: 'Chave de instalação incorreta.' }, { status: 401 });
  }

  const variaveis = VARIAVEIS.map((v) => ({ ...v, ok: Boolean(process.env[v.nome]) }));
  if (!process.env.DATABASE_URL) return NextResponse.json({ variaveis, etapas: [], dono: false });

  try {
    const etapas = aplicar ? await instalarPendentes() : await statusInstalacao();
    const dono = await consultar<{ n: string }>('SELECT COUNT(*) AS n FROM usuarios_admin')
      .then((r) => Number(r[0].n) > 0).catch(() => false);
    return NextResponse.json({ variaveis, etapas, dono });
  } catch (erro) {
    return NextResponse.json({ variaveis, etapas: [], dono: false, erro: `Não consegui acessar o banco: ${(erro as Error).message}` });
  }
}
