import type { PoolClient } from 'pg';
import { consultar } from '@/lib/db';
import {
  calcularPrecosMulticanal,
  type CodigoCanal,
  type ConfigCanal,
  type RegraPrecificacao,
  type ResultadoCanal,
} from '@/services/precificacao';

/** Carrega do banco os canais, faixas de tarifa e regras de precificação vigentes. */
export interface ConfigPrecificacao {
  canais: ConfigCanal[];
  global: RegraPrecificacao;
  porCanal: Partial<Record<CodigoCanal, RegraPrecificacao>>;
}

export async function carregarConfigPrecificacao(): Promise<ConfigPrecificacao> {
  const [canaisDb, faixasDb, regrasDb] = await Promise.all([
    consultar<{ codigo: CodigoCanal; nome: string; comissao_padrao: string; taxa_pagamento: string; teto_comissao: string | null }>(
      'SELECT * FROM canais_venda WHERE ativo ORDER BY codigo'),
    consultar<{ canal: CodigoCanal; preco_min: string; preco_max: string | null; tarifa_fixa: string; comissao: string | null }>(
      'SELECT * FROM canal_faixas_tarifa'),
    consultar<{
      canal: CodigoCanal | null; aliquota_impostos: string; verba_ads: string; reserva_devolucao: string;
      custo_frete_medio: string; custo_embalagem: string; margem_liquida_alvo: string; arredondamento_final: string;
    }>('SELECT * FROM regras_precificacao WHERE vigente'),
  ]);

  const canais: ConfigCanal[] = canaisDb.map((c) => ({
    codigo: c.codigo,
    nome: c.nome,
    comissaoPadrao: Number(c.comissao_padrao),
    taxaPagamento: Number(c.taxa_pagamento),
    tetoComissao: c.teto_comissao ? Number(c.teto_comissao) : null,
    faixas: faixasDb.filter((f) => f.canal === c.codigo).map((f) => ({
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
  if (!global) throw new Error('Regra global de precificação não cadastrada (rode db/seed.sql).');
  return {
    canais,
    global: converter(global),
    porCanal: Object.fromEntries(regrasDb.filter((r) => r.canal).map((r) => [r.canal, converter(r)])),
  };
}

export function calcularComConfig(custo: number, cfg: ConfigPrecificacao): ResultadoCanal[] {
  return calcularPrecosMulticanal(custo, cfg.canais, cfg.global, cfg.porCanal);
}

/**
 * Grava os preços de uma variação em todos os canais.
 * Se você não mexeu no preço à mão (praticado = sugerido antigo), o praticado acompanha o novo sugerido.
 */
export async function salvarPrecosVariacao(cliente: PoolClient, variacaoId: string, resultados: ResultadoCanal[]) {
  for (const r of resultados.filter((x) => x.viavel)) {
    await cliente.query(
      `INSERT INTO precos_canal (variacao_id, canal, preco_sugerido, preco_praticado, margem_liquida_valor, margem_liquida_pct, detalhamento)
       VALUES ($1,$2,$3,$3,$4,$5,$6)
       ON CONFLICT (variacao_id, canal) DO UPDATE SET
         preco_praticado = CASE WHEN precos_canal.preco_praticado = precos_canal.preco_sugerido
                                THEN EXCLUDED.preco_sugerido ELSE precos_canal.preco_praticado END,
         preco_sugerido = EXCLUDED.preco_sugerido, margem_liquida_valor = EXCLUDED.margem_liquida_valor,
         margem_liquida_pct = EXCLUDED.margem_liquida_pct, detalhamento = EXCLUDED.detalhamento, calculado_em = now()`,
      [variacaoId, r.canal, r.precoSugerido, r.margemLiquidaValor, r.margemLiquidaPct, JSON.stringify(r.detalhamento)],
    );
  }
}
