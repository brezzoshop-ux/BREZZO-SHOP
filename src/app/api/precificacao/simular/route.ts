import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import { exigirAdmin } from '@/lib/seguranca/protecao';
import {
  calcularPrecosMulticanal,
  type CodigoCanal,
  type ConfigCanal,
  type RegraPrecificacao,
} from '@/services/precificacao';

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

  const canaisDb = await consultar<{
    codigo: CodigoCanal; nome: string; comissao_padrao: string; taxa_pagamento: string; teto_comissao: string | null;
  }>('SELECT * FROM canais_venda WHERE ativo ORDER BY codigo');
  const faixasDb = await consultar<{
    canal: CodigoCanal; preco_min: string; preco_max: string | null; tarifa_fixa: string; comissao: string | null;
  }>('SELECT * FROM canal_faixas_tarifa');
  const regrasDb = await consultar<{
    canal: CodigoCanal | null; aliquota_impostos: string; verba_ads: string; reserva_devolucao: string;
    custo_frete_medio: string; custo_embalagem: string; margem_liquida_alvo: string; arredondamento_final: string;
  }>('SELECT * FROM regras_precificacao WHERE vigente');

  const canais: ConfigCanal[] = canaisDb.map((c) => ({
    codigo: c.codigo,
    nome: c.nome,
    comissaoPadrao: Number(c.comissao_padrao),
    taxaPagamento: Number(c.taxa_pagamento),
    tetoComissao: c.teto_comissao ? Number(c.teto_comissao) : null,
    faixas: faixasDb
      .filter((f) => f.canal === c.codigo)
      .map((f) => ({
        precoMin: Number(f.preco_min),
        precoMax: f.preco_max ? Number(f.preco_max) : null,
        tarifaFixa: Number(f.tarifa_fixa),
        comissao: f.comissao ? Number(f.comissao) : null,
      })),
  }));

  const converter = (r: (typeof regrasDb)[number]): RegraPrecificacao => ({
    aliquotaImpostos: Number(r.aliquota_impostos),
    verbaAds: Number(r.verba_ads),
    reservaDevolucao: Number(r.reserva_devolucao),
    custoFreteMedio: Number(r.custo_frete_medio),
    custoEmbalagem: Number(r.custo_embalagem),
    margemLiquidaAlvo: Number(r.margem_liquida_alvo),
    arredondamentoFinal: Number(r.arredondamento_final),
  });
  const global = regrasDb.find((r) => r.canal === null);
  if (!global) return NextResponse.json({ erro: 'Regra global de precificação não cadastrada.' }, { status: 500 });
  const porCanal = Object.fromEntries(regrasDb.filter((r) => r.canal).map((r) => [r.canal, converter(r)]));

  const resultados = calcularPrecosMulticanal(custo, canais, converter(global), porCanal);

  if (corpo?.salvar && corpo?.variacaoId) {
    for (const r of resultados.filter((x) => x.viavel)) {
      await pool.query(
        `INSERT INTO precos_canal (variacao_id, canal, preco_sugerido, preco_praticado, margem_liquida_valor, margem_liquida_pct, detalhamento)
         VALUES ($1,$2,$3,$3,$4,$5,$6)
         ON CONFLICT (variacao_id, canal) DO UPDATE SET
           preco_sugerido = EXCLUDED.preco_sugerido, margem_liquida_valor = EXCLUDED.margem_liquida_valor,
           margem_liquida_pct = EXCLUDED.margem_liquida_pct, detalhamento = EXCLUDED.detalhamento, calculado_em = now()`,
        [corpo.variacaoId, r.canal, r.precoSugerido, r.margemLiquidaValor, r.margemLiquidaPct, JSON.stringify(r.detalhamento)],
      );
    }
  }

  return NextResponse.json({ custo, resultados });
}
