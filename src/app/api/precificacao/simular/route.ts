import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { exigirAdmin } from '@/lib/seguranca/protecao';
import { calcularComConfig, carregarConfigPrecificacao, salvarPrecosVariacao } from '@/services/precificacao-db';

/**
 * POST /api/precificacao/simular
 * Corpo: { "custo": 42.90, "variacaoId"?: "uuid", "salvar"?: true }
 *
 * Retorna o preço sugerido e a margem líquida real (R$ e %) em cada canal.
 * Com "salvar": true e "variacaoId", grava em precos_canal (preço praticado = sugerido).
 */
export async function POST(req: NextRequest) {
  const admin = await exigirAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const corpo = await req.json().catch(() => null);
  const custo = Number(corpo?.custo);
  if (!(custo > 0)) return NextResponse.json({ erro: 'Informe o custo do produto (maior que zero).' }, { status: 400 });

  let cfg;
  try {
    cfg = await carregarConfigPrecificacao();
  } catch (erro) {
    return NextResponse.json({ erro: (erro as Error).message }, { status: 500 });
  }
  const resultados = calcularComConfig(custo, cfg);

  if (corpo?.salvar && corpo?.variacaoId) {
    const cliente = await pool.connect();
    try {
      await salvarPrecosVariacao(cliente, String(corpo.variacaoId), resultados);
    } finally {
      cliente.release();
    }
  }

  return NextResponse.json({ custo, resultados });
}
