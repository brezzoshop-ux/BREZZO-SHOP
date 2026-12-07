/**
 * Serviço de Precificação Multicanal — Brezzo Shop
 *
 * Calcula o preço sugerido de uma variação em cada canal (Loja Própria,
 * TikTok Shop, Shopee, Amazon, Mercado Livre) a partir do custo no
 * fornecedor, garantindo a margem líquida alvo DEPOIS de:
 *   comissão do canal + tarifa fixa (por faixa de preço) + taxa de pagamento
 *   + impostos + verba de anúncios (CAC) + reserva p/ devolução
 *   + frete subsidiado + embalagem.
 *
 * Fórmula (margem sobre o preço de venda):
 *   lucro = P·(1 − c − t − i − a − d) − K          onde K = custo + frete + embalagem + tarifa fixa
 *   lucro = m·P   ⇒   P = K / (1 − c − t − i − a − d − m)
 *
 * Como a tarifa fixa e a comissão podem depender do próprio preço (faixas),
 * o cálculo testa cada faixa e aceita a primeira cujo preço resultante cai
 * dentro dela. Funções puras: sem banco, fáceis de testar.
 */

export type CodigoCanal = 'loja_propria' | 'tiktok_shop' | 'shopee' | 'amazon' | 'mercado_livre';

export interface FaixaTarifa {
  precoMin: number;
  precoMax: number | null; // null = sem limite
  tarifaFixa: number;
  comissao?: number | null; // sobrescreve a comissão padrão nesta faixa
}

export interface ConfigCanal {
  codigo: CodigoCanal;
  nome: string;
  comissaoPadrao: number;     // fração (0.14 = 14%)
  taxaPagamento: number;      // fração
  tetoComissao?: number | null; // R$ por item
  faixas: FaixaTarifa[];
}

export interface RegraPrecificacao {
  aliquotaImpostos: number;   // fração
  verbaAds: number;           // fração do preço reservada para anúncios
  reservaDevolucao: number;   // fração
  custoFreteMedio: number;    // R$
  custoEmbalagem: number;     // R$
  margemLiquidaAlvo: number;  // fração
  arredondamentoFinal: number; // centavos finais, ex.: 0.90
}

export interface ResultadoCanal {
  canal: CodigoCanal;
  nomeCanal: string;
  precoSugerido: number;
  precoMinimoSemPrejuizo: number; // margem 0 e sem verba de ads
  margemLiquidaValor: number;
  margemLiquidaPct: number;
  viavel: boolean;
  alertas: string[];
  detalhamento: {
    custoProduto: number;
    comissao: number;
    comissaoPct: number;
    tarifaFixa: number;
    taxaPagamento: number;
    impostos: number;
    verbaAds: number;
    reservaDevolucao: number;
    frete: number;
    embalagem: number;
    totalDeducoes: number;
  };
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Arredonda para cima até terminar nos centavos desejados (ex.: 89,90). */
export function arredondarPrecoPsicologico(preco: number, centavos = 0.9): number {
  const base = Math.floor(preco);
  const candidato = base + centavos;
  return r2(candidato >= preco - 0.001 ? candidato : base + 1 + centavos);
}

function faixaDoPreco(canal: ConfigCanal, preco: number): FaixaTarifa {
  const faixa = canal.faixas.find(
    (f) => preco >= f.precoMin && (f.precoMax === null || preco < f.precoMax),
  );
  return faixa ?? { precoMin: 0, precoMax: null, tarifaFixa: 0 };
}

/** Resolve P para uma faixa específica; retorna null se o preço não pertence à faixa. */
function resolverPrecoNaFaixa(
  custo: number,
  canal: ConfigCanal,
  regra: RegraPrecificacao,
  faixa: FaixaTarifa,
  margem: number,
  ads: number,
): number | null {
  const comissao = faixa.comissao ?? canal.comissaoPadrao;
  const K = custo + regra.custoFreteMedio + regra.custoEmbalagem + faixa.tarifaFixa;
  const percentuaisSemComissao =
    canal.taxaPagamento + regra.aliquotaImpostos + ads + regra.reservaDevolucao + margem;

  let denominador = 1 - comissao - percentuaisSemComissao;
  if (denominador <= 0) return null;
  let preco = K / denominador;

  // Teto de comissão em R$: se a comissão passar do teto, ela vira valor fixo
  if (canal.tetoComissao && comissao * preco > canal.tetoComissao) {
    denominador = 1 - percentuaisSemComissao;
    if (denominador <= 0) return null;
    preco = (K + canal.tetoComissao) / denominador;
  }

  const dentro = preco >= faixa.precoMin && (faixa.precoMax === null || preco < faixa.precoMax);
  return dentro ? preco : null;
}

function resolverPreco(
  custo: number,
  canal: ConfigCanal,
  regra: RegraPrecificacao,
  margem: number,
  ads: number,
): number | null {
  const faixas = canal.faixas.length
    ? [...canal.faixas].sort((a, b) => a.precoMin - b.precoMin)
    : [{ precoMin: 0, precoMax: null, tarifaFixa: 0 }];

  for (const faixa of faixas) {
    const p = resolverPrecoNaFaixa(custo, canal, regra, faixa, margem, ads);
    if (p !== null) return p;
  }
  // Caso de fronteira (ex.: preço "pula" a faixa): usa o início da faixa seguinte
  for (const faixa of faixas) {
    if (faixa.precoMin > 0) {
      const d = detalhar(custo, faixa.precoMin, canal, regra);
      if (d.margemLiquidaPct >= margem) return faixa.precoMin;
    }
  }
  return null;
}

/** Memória de cálculo para um preço já definido (sugerido ou praticado). */
export function detalhar(
  custo: number,
  preco: number,
  canal: ConfigCanal,
  regra: RegraPrecificacao,
): Omit<ResultadoCanal, 'canal' | 'nomeCanal' | 'precoSugerido' | 'precoMinimoSemPrejuizo' | 'viavel' | 'alertas'> {
  const faixa = faixaDoPreco(canal, preco);
  const comissaoPct = faixa.comissao ?? canal.comissaoPadrao;
  let comissao = preco * comissaoPct;
  if (canal.tetoComissao) comissao = Math.min(comissao, canal.tetoComissao);

  const d = {
    custoProduto: r2(custo),
    comissao: r2(comissao),
    comissaoPct,
    tarifaFixa: r2(faixa.tarifaFixa),
    taxaPagamento: r2(preco * canal.taxaPagamento),
    impostos: r2(preco * regra.aliquotaImpostos),
    verbaAds: r2(preco * regra.verbaAds),
    reservaDevolucao: r2(preco * regra.reservaDevolucao),
    frete: r2(regra.custoFreteMedio),
    embalagem: r2(regra.custoEmbalagem),
    totalDeducoes: 0,
  };
  d.totalDeducoes = r2(
    d.comissao + d.tarifaFixa + d.taxaPagamento + d.impostos + d.verbaAds +
    d.reservaDevolucao + d.frete + d.embalagem,
  );
  const margemValor = r2(preco - custo - d.totalDeducoes);
  return {
    margemLiquidaValor: margemValor,
    margemLiquidaPct: preco > 0 ? Math.round((margemValor / preco) * 10000) / 10000 : 0,
    detalhamento: d,
  };
}

export function calcularPrecoCanal(
  custo: number,
  canal: ConfigCanal,
  regra: RegraPrecificacao,
): ResultadoCanal {
  if (!(custo > 0)) throw new Error('Custo do produto deve ser maior que zero.');
  const alertas: string[] = [];

  const bruto = resolverPreco(custo, canal, regra, regra.margemLiquidaAlvo, regra.verbaAds);
  const minimo = resolverPreco(custo, canal, { ...regra, margemLiquidaAlvo: 0 }, 0, 0);

  if (bruto === null) {
    return {
      canal: canal.codigo,
      nomeCanal: canal.nome,
      precoSugerido: 0,
      precoMinimoSemPrejuizo: minimo ? r2(minimo) : 0,
      margemLiquidaValor: 0,
      margemLiquidaPct: 0,
      viavel: false,
      alertas: [
        'Parâmetros inviáveis: a soma de comissão, taxas, impostos, anúncios, devolução e margem alvo chega a 100% ou mais do preço.',
      ],
      detalhamento: detalhar(custo, 0, canal, regra).detalhamento,
    };
  }

  const precoSugerido = arredondarPrecoPsicologico(bruto, regra.arredondamentoFinal);
  const calc = detalhar(custo, precoSugerido, canal, regra);

  if (calc.margemLiquidaPct < regra.margemLiquidaAlvo - 0.005) {
    alertas.push('Após o arredondamento o preço mudou de faixa de tarifa; revise manualmente.');
  }
  const markup = precoSugerido / custo;
  if (markup > 4) alertas.push(`Markup alto (${markup.toFixed(1)}x o custo): risco de baixa conversão frente à concorrência.`);
  if (calc.detalhamento.tarifaFixa > 0 && precoSugerido < 100) {
    alertas.push(`Tarifa fixa de R$ ${calc.detalhamento.tarifaFixa.toFixed(2)} pesa em produto barato: considere vender em kit.`);
  }

  return {
    canal: canal.codigo,
    nomeCanal: canal.nome,
    precoSugerido,
    precoMinimoSemPrejuizo: minimo ? r2(minimo) : 0,
    margemLiquidaValor: calc.margemLiquidaValor,
    margemLiquidaPct: calc.margemLiquidaPct,
    viavel: true,
    alertas,
    detalhamento: calc.detalhamento,
  };
}

/** Calcula todos os canais de uma vez (regra do canal sobrescreve a global). */
export function calcularPrecosMulticanal(
  custo: number,
  canais: ConfigCanal[],
  regraGlobal: RegraPrecificacao,
  regrasPorCanal: Partial<Record<CodigoCanal, Partial<RegraPrecificacao>>> = {},
): ResultadoCanal[] {
  return canais.map((canal) =>
    calcularPrecoCanal(custo, canal, { ...regraGlobal, ...(regrasPorCanal[canal.codigo] ?? {}) }),
  );
}
