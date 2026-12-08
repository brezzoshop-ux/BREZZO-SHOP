import { obterConfig, salvarConfig } from '@/lib/config';

/**
 * Tipos e regras comuns da busca de fornecedores em plataformas de dropshipping.
 */

export type Plataforma = 'cj' | 'aliexpress';

export interface ResultadoFornecedor {
  plataforma: Plataforma;
  produtoId: string;
  titulo: string;
  imagem: string | null;
  url: string | null;
  precoOriginal: number;          // na moeda da plataforma
  moeda: string;                  // BRL, USD…
  custoProduto: number;           // em reais
  custoImportacao: number;        // estimativa de impostos quando vem do exterior
  custoTotal: number;             // custo que entra na precificação
  enviaDoBrasil: boolean | null;  // null = plataforma não informou
  prazoDias: number | null;
  lojaId: string | null;
  lojaNome: string | null;
  notaLoja: number | null;        // 0–5
  avaliacaoPositivaPct: number | null; // 0–100
  vendidos: number | null;
  lojasVendendo: number | null;   // CJ: quantas lojas já listaram
  confianca: number;              // 0–100
  motivos: string[];
}

export interface VariacaoPlataforma {
  sku: string;
  cor: string | null;
  tamanho: string | null;
  precoOriginal: number;
  estoque: number | null;
  imagem: string | null;
}

export interface DetalheProduto {
  titulo: string;
  descricao: string | null;
  imagens: string[];
  enviaDoBrasil: boolean | null;
  moeda: string;
  variacoes: VariacaoPlataforma[];
  lojaId: string | null;
  lojaNome: string | null;
}

let cotacaoEmCache: { valor: number; ate: number } | null = null;

const valida = (v: unknown) => { const n = Number(v); return n > 1 && n < 50 ? n : null; };

async function buscarJson(url: string): Promise<unknown> {
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

/** Dólar PTAX do Banco Central (últimos dias úteis). */
async function dolarBancoCentral(): Promise<number | null> {
  const fmt = (d: Date) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${d.getFullYear()}`;
  const fim = new Date();
  const inicio = new Date(Date.now() - 10 * 86_400_000);
  const url = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)'
    + `?@dataInicial='${fmt(inicio)}'&@dataFinalCotacao='${fmt(fim)}'&$format=json`;
  const json = (await buscarJson(url)) as { value?: { cotacaoVenda?: number }[] };
  return valida(json.value?.at(-1)?.cotacaoVenda);
}

/**
 * Cotação do dólar em reais. Ordem: valor fixo salvo em COTACAO_USD → AwesomeAPI → Banco Central (PTAX)
 * → open.er-api.com → última cotação que deu certo. Guarda por 6 horas.
 */
export async function cotacaoDolar(): Promise<number> {
  const fixa = valida(String(await obterConfig('COTACAO_USD') ?? '').replace(',', '.'));
  if (fixa) return fixa;
  if (cotacaoEmCache && cotacaoEmCache.ate > Date.now()) return cotacaoEmCache.valor;

  const fontes: (() => Promise<number | null>)[] = [
    async () => valida(((await buscarJson('https://economia.awesomeapi.com.br/json/last/USD-BRL')) as { USDBRL?: { ask?: string } }).USDBRL?.ask),
    dolarBancoCentral,
    async () => valida(((await buscarJson('https://open.er-api.com/v6/latest/USD')) as { rates?: { BRL?: number } }).rates?.BRL),
  ];
  for (const fonte of fontes) {
    try {
      const valor = await fonte();
      if (valor) {
        cotacaoEmCache = { valor, ate: Date.now() + 6 * 3600_000 };
        await salvarConfig('COTACAO_USD_ULTIMA', String(valor), false).catch(() => {});
        return valor;
      }
    } catch { /* tenta a próxima fonte */ }
  }
  const ultima = valida(await obterConfig('COTACAO_USD_ULTIMA'));
  if (ultima) return ultima;
  throw new Error('Não foi possível obter a cotação do dólar. Salve o "Dólar fixo" em Canais e integrações → Ajustes de custo.');
}

/**
 * Impostos de importação estimados quando o produto sai do exterior (Remessa Conforme:
 * imposto de importação + ICMS). Padrão 45% sobre o valor; ajuste TAXA_IMPORTACAO_ESTIMADA em Integrações.
 */
export async function taxaImportacao(): Promise<number> {
  const bruto = await obterConfig('TAXA_IMPORTACAO_ESTIMADA');
  const v = Number(bruto?.replace(',', '.'));
  return bruto !== null && Number.isFinite(v) && v >= 0 && v < 3 ? v : 0.45;
}

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** "96.5%" / "96,5" / 0.965 → 96.5 */
export function lerPercentual(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace('%', '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return n <= 1 ? n * 100 : n;
}

export function lerNumeroSolto(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).split('-')[0].replace(/[^\d.,]/g, '');
  const n = Number(s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * Nota de confiança (0–100) com os motivos. Regras simples e explicáveis:
 * quem já vende muito, tem loja bem avaliada e envia do Brasil, pontua mais.
 */
export function calcularConfianca(r: Omit<ResultadoFornecedor, 'confianca' | 'motivos'>): { confianca: number; motivos: string[] } {
  let pontos = r.plataforma === 'cj' ? 25 : 15; // CJ é o próprio fornecedor (verificado pela plataforma)
  const motivos: string[] = [];

  if (r.enviaDoBrasil === true) { pontos += 30; motivos.push('+ Envia de armazém no Brasil (entrega rápida, sem imposto de importação)'); }
  else if (r.enviaDoBrasil === false) { pontos -= 10; motivos.push('− Envio internacional: prazo longo e imposto de importação'); }
  else motivos.push('? A plataforma não informou de onde sai o envio');

  if (r.notaLoja !== null) {
    if (r.notaLoja >= 4.7) { pontos += 25; motivos.push(`+ Loja muito bem avaliada (${r.notaLoja.toFixed(1)}/5)`); }
    else if (r.notaLoja >= 4.5) { pontos += 15; motivos.push(`+ Loja bem avaliada (${r.notaLoja.toFixed(1)}/5)`); }
    else if (r.notaLoja >= 4.0) { pontos += 5; motivos.push(`~ Loja com avaliação mediana (${r.notaLoja.toFixed(1)}/5)`); }
    else { pontos -= 15; motivos.push(`− Loja mal avaliada (${r.notaLoja.toFixed(1)}/5)`); }
  }
  if (r.avaliacaoPositivaPct !== null) {
    if (r.avaliacaoPositivaPct >= 95) { pontos += 10; motivos.push(`+ ${r.avaliacaoPositivaPct.toFixed(0)}% de avaliações positivas`); }
    else if (r.avaliacaoPositivaPct < 88) { pontos -= 10; motivos.push(`− Só ${r.avaliacaoPositivaPct.toFixed(0)}% de avaliações positivas`); }
  }
  if (r.vendidos !== null) {
    if (r.vendidos >= 1000) { pontos += 15; motivos.push(`+ Mais de ${r.vendidos.toLocaleString('pt-BR')} vendidos`); }
    else if (r.vendidos >= 100) { pontos += 8; motivos.push(`+ ${r.vendidos.toLocaleString('pt-BR')} vendidos`); }
    else { motivos.push(`~ Poucas vendas (${r.vendidos})`); }
  }
  if (r.lojasVendendo !== null) {
    if (r.lojasVendendo >= 100) { pontos += 15; motivos.push(`+ ${r.lojasVendendo} lojas já vendem este produto`); }
    else if (r.lojasVendendo >= 20) { pontos += 8; motivos.push(`+ ${r.lojasVendendo} lojas já vendem este produto`); }
  }
  if (r.prazoDias !== null) {
    if (r.prazoDias <= 10) { pontos += 10; motivos.push(`+ Entrega estimada em ${r.prazoDias} dias`); }
    else if (r.prazoDias > 25) { pontos -= 10; motivos.push(`− Entrega estimada em ${r.prazoDias} dias`); }
  }
  return { confianca: Math.max(0, Math.min(100, Math.round(pontos))), motivos };
}
