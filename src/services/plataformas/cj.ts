import { obterConfig, salvarConfig } from '@/lib/config';
import {
  calcularConfianca, cotacaoDolar, lerNumeroSolto, r2, taxaImportacao,
  type DetalheProduto, type ResultadoFornecedor, type VariacaoPlataforma,
} from './comum';

/**
 * CJ Dropshipping (API 2.0). A CJ é o próprio fornecedor: compra, guarda e envia.
 * Chave: CJ_API_KEY (painel da CJ → Authorization → API). Preços em dólar.
 *
 * Escrito conforme a API 2.0 pública da CJ; se a CJ mudar campos, o erro aparece no painel.
 */
const BASE = 'https://developers.cjdropshipping.com/api2.0/v1';

interface RespostaCJ<T> { code?: number; result?: boolean; success?: boolean; message?: string; data?: T }

// A CJ aceita 1 chamada por segundo: todas as chamadas entram numa fila com intervalo mínimo
const INTERVALO_MS = 1100;
let fila: Promise<void> = Promise.resolve();
let ultimaChamada = 0;

function aguardarVez(): Promise<void> {
  const vez = fila.then(async () => {
    const espera = ultimaChamada + INTERVALO_MS - Date.now();
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));
    ultimaChamada = Date.now();
  });
  fila = vez.catch(() => {});
  return vez;
}

const limiteExcedido = (status: number, msg?: string) => status === 429 || /too many requests|qps limit/i.test(msg ?? '');

// Pedido de token em andamento: chamadas simultâneas esperam o mesmo (a CJ limita novos tokens)
let tokenEmAndamento: Promise<string> | null = null;

function tokenCJ(forcarNovo = false): Promise<string> {
  tokenEmAndamento ??= obterTokenCJ(forcarNovo).finally(() => { tokenEmAndamento = null; });
  return tokenEmAndamento;
}

async function obterTokenCJ(forcarNovo: boolean): Promise<string> {
  const expira = Number(await obterConfig('CJ_TOKEN_EXPIRA'));
  const salvo = await obterConfig('CJ_ACCESS_TOKEN');
  if (!forcarNovo && salvo && expira > Date.now() + 3600_000) return salvo;

  const apiKey = await obterConfig('CJ_API_KEY');
  if (!apiKey) throw new Error('CJ Dropshipping não configurada: cole a CJ_API_KEY em Canais e integrações.');
  await aguardarVez();
  const resp = await fetch(`${BASE}/authentication/getAccessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await resp.json().catch(() => ({}))) as RespostaCJ<{ accessToken?: string; accessTokenExpiryDate?: string }>;
  const token = json.data?.accessToken;
  if (!resp.ok || !token) throw new Error(`CJ recusou a chave de API: ${json.message ?? `HTTP ${resp.status}`}`);
  const validade = Date.parse(json.data?.accessTokenExpiryDate ?? '') || Date.now() + 14 * 86400_000;
  await salvarConfig('CJ_ACCESS_TOKEN', token);
  await salvarConfig('CJ_TOKEN_EXPIRA', String(validade), false);
  return token;
}

async function getCJ<T>(caminho: string, params: Record<string, string>): Promise<T> {
  const url = `${BASE}${caminho}?${new URLSearchParams(params)}`;
  let renovouToken = false;
  let forcarNovo = false;
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const token = await tokenCJ(forcarNovo);
    forcarNovo = false;
    await aguardarVez();
    const resp = await fetch(url, { headers: { 'CJ-Access-Token': token }, signal: AbortSignal.timeout(20_000) });
    const json = (await resp.json().catch(() => ({}))) as RespostaCJ<T>;
    if (limiteExcedido(resp.status, json.message)) { // passou do limite: espera e tenta de novo
      await new Promise((r) => setTimeout(r, 1500 * (tentativa + 1)));
      continue;
    }
    if ((resp.status === 401 || json.code === 1600001) && !renovouToken) { // token vencido: renova uma vez
      renovouToken = forcarNovo = true;
      continue;
    }
    if (!resp.ok || (json.code !== undefined && json.code !== 200) || json.data === undefined) {
      throw new Error(`CJ ${caminho}: ${json.message ?? `HTTP ${resp.status}`}`);
    }
    return json.data;
  }
  throw new Error(`CJ ${caminho}: a CJ está recusando por excesso de chamadas. Tente de novo em 1 minuto.`);
}

interface ItemListaCJ {
  pid?: string; productNameEn?: string; productName?: string; productImage?: string; bigImage?: string;
  sellPrice?: string | number; listedNum?: number | string; categoryName?: string;
}

export async function buscarCJ(termo: string): Promise<ResultadoFornecedor[]> {
  const [dolar, taxa] = await Promise.all([cotacaoDolar(), taxaImportacao()]);
  const buscar = (extra: Record<string, string>) =>
    getCJ<{ list?: ItemListaCJ[] }>('/product/list', { productNameEn: termo, pageNum: '1', pageSize: '20', ...extra })
      .then((d) => d.list ?? []);

  // Busca 1: produtos com estoque no armazém do Brasil. Busca 2: catálogo geral.
  const [noBrasil, geral] = await Promise.all([buscar({ countryCode: 'BR' }).catch(() => []), buscar({})]);
  const idsBrasil = new Set(noBrasil.map((p) => p.pid));
  const vistos = new Set<string>();

  return [...noBrasil, ...geral].flatMap((p): ResultadoFornecedor[] => {
    if (!p.pid || vistos.has(p.pid)) return [];
    vistos.add(p.pid);
    const preco = lerNumeroSolto(p.sellPrice);
    if (!preco) return [];
    const enviaDoBrasil = idsBrasil.has(p.pid) ? true : null;
    const custoProduto = r2(preco * dolar);
    const custoImportacao = enviaDoBrasil ? 0 : r2(custoProduto * taxa);
    const base = {
      plataforma: 'cj' as const,
      produtoId: p.pid,
      titulo: p.productNameEn ?? p.productName ?? 'Produto CJ',
      imagem: p.productImage ?? p.bigImage ?? null,
      url: `https://cjdropshipping.com/product/-p-${p.pid}.html`,
      precoOriginal: preco, moeda: 'USD',
      custoProduto, custoImportacao, custoTotal: r2(custoProduto + custoImportacao),
      enviaDoBrasil, prazoDias: enviaDoBrasil ? 7 : null,
      lojaId: 'cj', lojaNome: 'CJ Dropshipping',
      notaLoja: null, avaliacaoPositivaPct: null, vendidos: null,
      lojasVendendo: lerNumeroSolto(p.listedNum),
    };
    return [{ ...base, ...calcularConfianca(base) }];
  });
}

interface DetalheCJ {
  productNameEn?: string; description?: string; productImage?: string; productImageSet?: string[] | string;
  variants?: { vid?: string; variantSku?: string; variantSellPrice?: number | string; variantImage?: string;
               variantKey?: string; variantNameEn?: string }[];
}

export async function detalheCJ(pid: string, enviaDoBrasil: boolean | null): Promise<DetalheProduto> {
  const d = await getCJ<DetalheCJ>('/product/query', { pid });
  const imagens = (Array.isArray(d.productImageSet) ? d.productImageSet : String(d.productImageSet ?? '').split(/[,;]/))
    .map((u) => u.trim()).filter((u) => u.startsWith('https://'));
  if (d.productImage?.startsWith('https://')) imagens.unshift(d.productImage);

  const variacoes: VariacaoPlataforma[] = [];
  // Estoque: 1 consulta por variação (máx. 12, por causa do limite de 1 chamada/s); as demais usam o estoque padrão
  let consultas = 0;
  for (const v of (d.variants ?? []).slice(0, 30)) {
    const preco = lerNumeroSolto(v.variantSellPrice);
    if (!v.vid || !preco) continue;
    // variantKey costuma vir como "Black-M" (cor-tamanho)
    const partes = (v.variantKey ?? '').split('-').map((x) => x.trim()).filter(Boolean);
    let estoque: number | null = null;
    if (consultas++ < 12) try {
      const est = await getCJ<{ countryCode?: string; storageNum?: number; totalInventoryNum?: number }[]>(
        '/product/stock/queryByVid', { vid: v.vid });
      const linhas = enviaDoBrasil ? est.filter((e) => e.countryCode === 'BR') : est;
      estoque = linhas.reduce((t, e) => t + (Number(e.storageNum ?? e.totalInventoryNum) || 0), 0);
    } catch { /* estoque desconhecido */ }
    variacoes.push({
      sku: (v.variantSku ?? v.vid).toUpperCase(),
      cor: partes[0] ?? null,
      tamanho: partes[1] ?? null,
      precoOriginal: preco,
      estoque,
      imagem: v.variantImage ?? null,
    });
  }
  return {
    titulo: d.productNameEn ?? 'Produto CJ',
    descricao: d.description?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000) ?? null,
    imagens: [...new Set(imagens)].slice(0, 10),
    enviaDoBrasil, moeda: 'USD', variacoes, lojaId: 'cj', lojaNome: 'CJ Dropshipping',
  };
}
