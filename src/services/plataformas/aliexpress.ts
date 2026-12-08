import { createHmac } from 'node:crypto';
import { obterConfig, salvarConfig } from '@/lib/config';
import {
  calcularConfianca, lerNumeroSolto, lerPercentual, r2, taxaImportacao,
  type DetalheProduto, type ResultadoFornecedor, type VariacaoPlataforma,
} from './comum';

/**
 * AliExpress Open Platform — API de dropshipping (DS).
 * Precisa de app_key/app_secret (ALIEXPRESS_APP_KEY / ALIEXPRESS_APP_SECRET) e de autorizar a sua conta
 * (botão "Conectar" em Canais e integrações), que gera o access token.
 *
 * Escrito conforme a documentação pública da API DS; se o AliExpress mudar campos, o erro aparece no painel.
 */
const GATEWAY = 'https://api-sg.aliexpress.com';

/** Assinatura: parâmetros em ordem alfabética, chave+valor concatenados, HMAC-SHA256 com o app secret. */
export function assinarAliExpress(params: Record<string, string>, segredo: string, caminhoApi = ''): string {
  const base = caminhoApi + Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('');
  return createHmac('sha256', segredo).update(base, 'utf8').digest('hex').toUpperCase();
}

async function credenciais() {
  const [appKey, segredo] = await Promise.all([obterConfig('ALIEXPRESS_APP_KEY'), obterConfig('ALIEXPRESS_APP_SECRET')]);
  if (!appKey || !segredo) throw new Error('AliExpress não configurado: cole App Key e App Secret em Canais e integrações.');
  return { appKey, segredo };
}

/** Chamada de autenticação (/rest/auth/token/...). */
async function chamarAuth(caminho: '/auth/token/create' | '/auth/token/refresh', extra: Record<string, string>) {
  const { appKey, segredo } = await credenciais();
  const params: Record<string, string> = { app_key: appKey, timestamp: String(Date.now()), sign_method: 'sha256', ...extra };
  params.sign = assinarAliExpress(params, segredo, caminho);
  const resp = await fetch(`${GATEWAY}/rest${caminho}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    access_token?: string; refresh_token?: string; expire_time?: number | string; expires_in?: number | string;
    code?: string; message?: string;
  };
  if (!json.access_token) throw new Error(`AliExpress recusou a autorização: ${json.message ?? json.code ?? `HTTP ${resp.status}`}`);
  const expira = Number(json.expire_time) > 1e12 ? Number(json.expire_time) : Date.now() + (Number(json.expires_in) || 86400) * 1000;
  await salvarConfig('ALIEXPRESS_ACCESS_TOKEN', json.access_token);
  if (json.refresh_token) await salvarConfig('ALIEXPRESS_REFRESH_TOKEN', json.refresh_token);
  await salvarConfig('ALIEXPRESS_TOKEN_EXPIRA', String(expira), false);
  return json.access_token;
}

export const trocarCodigoAliExpress = (codigo: string) => chamarAuth('/auth/token/create', { code: codigo });

export async function urlAutorizacaoAliExpress(retorno: string, estado: string) {
  const { appKey } = await credenciais();
  return `${GATEWAY}/oauth/authorize?${new URLSearchParams({
    response_type: 'code', force_auth: 'true', redirect_uri: retorno, client_id: appKey, state: estado,
  })}`;
}

async function tokenAliExpress(): Promise<string> {
  const [token, expira, refresh] = await Promise.all([
    obterConfig('ALIEXPRESS_ACCESS_TOKEN'), obterConfig('ALIEXPRESS_TOKEN_EXPIRA'), obterConfig('ALIEXPRESS_REFRESH_TOKEN'),
  ]);
  if (token && Number(expira) > Date.now() + 600_000) return token;
  if (refresh) return chamarAuth('/auth/token/refresh', { refresh_token: refresh });
  if (token) return token;
  throw new Error('Conta do AliExpress não autorizada: clique em "Conectar" no AliExpress em Canais e integrações.');
}

/** Chamada de negócio pelo gateway /sync. Devolve o JSON inteiro da resposta. */
async function chamar(metodo: string, extra: Record<string, string>): Promise<Record<string, unknown>> {
  const { appKey, segredo } = await credenciais();
  const params: Record<string, string> = {
    app_key: appKey, method: metodo, timestamp: String(Date.now()), sign_method: 'sha256',
    access_token: await tokenAliExpress(), ...extra,
  };
  params.sign = assinarAliExpress(params, segredo);
  const resp = await fetch(`${GATEWAY}/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  const erro = json.error_response as { msg?: string; sub_msg?: string; code?: string } | undefined;
  if (!resp.ok || erro) throw new Error(`AliExpress ${metodo}: ${erro?.sub_msg ?? erro?.msg ?? erro?.code ?? `HTTP ${resp.status}`}`);
  return json;
}

/** Acha a primeira lista de objetos dentro da resposta (o AliExpress aninha bastante). */
function acharLista(obj: unknown, profundidade = 0): Record<string, unknown>[] {
  if (profundidade > 8 || obj === null || typeof obj !== 'object') return [];
  if (Array.isArray(obj)) return obj.length && typeof obj[0] === 'object' ? (obj as Record<string, unknown>[]) : [];
  for (const v of Object.values(obj)) {
    const lista = acharLista(v, profundidade + 1);
    if (lista.length) return lista;
  }
  return [];
}

function acharObjeto(obj: unknown, chave: string, profundidade = 0): Record<string, unknown> | null {
  if (profundidade > 8 || obj === null || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  if (o[chave] && typeof o[chave] === 'object') return o[chave] as Record<string, unknown>;
  for (const v of Object.values(o)) {
    const achado = acharObjeto(v, chave, profundidade + 1);
    if (achado) return achado;
  }
  return null;
}

const primeiro = (o: Record<string, unknown>, ...chaves: string[]) => {
  for (const c of chaves) if (o[c] !== undefined && o[c] !== null && o[c] !== '') return o[c];
  return undefined;
};

export async function buscarAliExpress(termo: string): Promise<ResultadoFornecedor[]> {
  const taxa = await taxaImportacao();
  const json = await chamar('aliexpress.ds.text.search', {
    keyWord: termo, local: 'pt_BR', countryCode: 'BR', currency: 'BRL', pageSize: '20', pageIndex: '1', sortBy: 'orders,desc',
  });
  const itens = acharLista(json).slice(0, 20);

  // Detalhe dos 6 primeiros: nota da loja, de onde sai o envio e prazo
  const detalhes = await Promise.all(itens.slice(0, 6).map((i) =>
    infoLoja(String(primeiro(i, 'itemId', 'productId', 'product_id') ?? '')).catch(() => null)));

  return itens.flatMap((i, n): ResultadoFornecedor[] => {
    const id = String(primeiro(i, 'itemId', 'productId', 'product_id') ?? '');
    const preco = lerNumeroSolto(primeiro(i, 'targetSalePrice', 'target_sale_price', 'salePrice', 'sale_price'));
    if (!id || !preco) return [];
    const det = detalhes[n] ?? null;
    const enviaDoBrasil = det?.enviaDoBrasil ?? null;
    const custoImportacao = enviaDoBrasil ? 0 : r2(preco * taxa);
    const base = {
      plataforma: 'aliexpress' as const,
      produtoId: id,
      titulo: String(primeiro(i, 'title', 'subject', 'product_title') ?? 'Produto AliExpress'),
      imagem: (primeiro(i, 'itemMainPic', 'product_main_image_url', 'imageUrl') as string | undefined) ?? null,
      url: `https://pt.aliexpress.com/item/${id}.html`,
      precoOriginal: preco, moeda: 'BRL',
      custoProduto: r2(preco), custoImportacao, custoTotal: r2(preco + custoImportacao),
      enviaDoBrasil, prazoDias: det?.prazoDias ?? null,
      lojaId: det?.lojaId ?? null, lojaNome: det?.lojaNome ?? null, notaLoja: det?.notaLoja ?? null,
      avaliacaoPositivaPct: lerPercentual(primeiro(i, 'evaluateRate', 'evaluate_rate')),
      vendidos: lerNumeroSolto(primeiro(i, 'orders', 'lastest_volume', 'volume', 'sales')),
      lojasVendendo: null,
    };
    return [{ ...base, ...calcularConfianca(base) }];
  });
}

async function produtoGet(id: string) {
  return chamar('aliexpress.ds.product.get', {
    product_id: id, ship_to_country: 'BR', target_currency: 'BRL', target_language: 'pt',
  });
}

function enviaDoBrasilPorSkus(skus: Record<string, unknown>[]): boolean | null {
  const origens = skus.flatMap((s) => acharLista(s).filter((p) =>
    /ships?\s*from|enviado|envio/i.test(String(primeiro(p, 'sku_property_name', 'skuPropertyName') ?? '')))
    .map((p) => String(primeiro(p, 'sku_property_value', 'property_value_definition_name', 'skuPropertyValue') ?? '')));
  if (!origens.length) return null;
  return origens.some((o) => /brazil|brasil/i.test(o));
}

async function infoLoja(id: string) {
  const json = await produtoGet(id);
  const loja = acharObjeto(json, 'ae_store_info');
  const logistica = acharObjeto(json, 'logistics_info_dto');
  const notas = ['item_as_described_rating', 'communication_rating', 'shipping_speed_rating']
    .map((c) => Number(loja?.[c])).filter((n) => n > 0);
  const skus = acharLista(acharObjeto(json, 'ae_item_sku_info_dtos'));
  return {
    lojaId: loja?.store_id ? String(loja.store_id) : null,
    lojaNome: loja?.store_name ? String(loja.store_name) : null,
    notaLoja: notas.length ? notas.reduce((a, b) => a + b, 0) / notas.length : null,
    prazoDias: lerNumeroSolto(logistica?.delivery_time),
    enviaDoBrasil: enviaDoBrasilPorSkus(skus),
  };
}

export async function detalheAliExpress(id: string): Promise<DetalheProduto> {
  const json = await produtoGet(id);
  const base = acharObjeto(json, 'ae_item_base_info_dto') ?? {};
  const midia = acharObjeto(json, 'ae_multimedia_info_dto') ?? {};
  const loja = acharObjeto(json, 'ae_store_info');
  const skus = acharLista(acharObjeto(json, 'ae_item_sku_info_dtos'));
  const enviaDoBrasil = enviaDoBrasilPorSkus(skus);

  const variacoes: VariacaoPlataforma[] = skus.slice(0, 30).flatMap((s) => {
    const props = acharLista(s);
    const valor = (re: RegExp) => {
      const p = props.find((x) => re.test(String(primeiro(x, 'sku_property_name', 'skuPropertyName') ?? '')));
      return p ? String(primeiro(p, 'property_value_definition_name', 'sku_property_value') ?? '') || null : null;
    };
    // Se o produto sai de vários países, fica só com a versão que envia do Brasil
    const origem = valor(/ships?\s*from|enviado|envio/i);
    if (enviaDoBrasil && origem && !/brazil|brasil/i.test(origem)) return [];
    const preco = lerNumeroSolto(primeiro(s, 'offer_sale_price', 'sku_price'));
    const skuId = String(primeiro(s, 'sku_id', 'id') ?? '');
    if (!preco || !skuId) return [];
    return [{
      sku: `AE-${skuId}`,
      cor: valor(/cor|colou?r/i),
      tamanho: valor(/tamanho|size/i),
      precoOriginal: preco,
      estoque: lerNumeroSolto(primeiro(s, 'sku_available_stock', 'ipm_sku_stock')),
      imagem: (props.map((p) => primeiro(p, 'sku_image')).find(Boolean) as string | undefined) ?? null,
    }];
  });

  return {
    titulo: String(primeiro(base, 'subject') ?? 'Produto AliExpress'),
    descricao: String(primeiro(base, 'detail', 'mobile_detail') ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000) || null,
    imagens: String(primeiro(midia, 'image_urls') ?? '').split(';').filter((u) => u.startsWith('https://')).slice(0, 10),
    enviaDoBrasil,
    moeda: 'BRL',
    variacoes,
    lojaId: loja?.store_id ? String(loja.store_id) : null,
    lojaNome: loja?.store_name ? String(loja.store_name) : null,
  };
}
