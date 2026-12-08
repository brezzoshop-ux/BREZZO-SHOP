import { pool, consultar, registrarLogSync } from '@/lib/db';
import { esquecerConfig, obterConfig, salvarConfig } from '@/lib/config';

/**
 * Integração direta com o Mercado Livre (API oficial).
 *
 *  - publicarNoMercadoLivre: cria o anúncio com variações (cor/tamanho), fotos, preço do canal e estoque com trava
 *  - sincronizarAnunciosML: envia preço e estoque atualizados; pausa quando acaba e reativa quando volta
 *  - importarPedidosML / processarPedidoML: traz as vendas pagas para o painel (fila "Pedir ao fornecedor")
 *
 * Os pedidos chegam na hora pela notificação (/api/webhooks/mercado-livre) e, por segurança, também
 * são conferidos uma vez por dia pelo agendador.
 */

export const API_ML = 'https://api.mercadolibre.com';

export class ErroML extends Error {
  status: number;
  detalhes?: unknown;
  constructor(mensagem: string, status: number, detalhes?: unknown) {
    super(mensagem);
    this.status = status;
    this.detalhes = detalhes;
  }
}

// ---------------------------------------------------------------------
// Token (o refresh token do ML só vale UMA vez: cada renovação devolve outro, que precisa ser salvo)
// ---------------------------------------------------------------------

let tokenEmAndamento: Promise<string | null> | null = null;

/** Access token válido do Mercado Livre (renova sozinho quando está para vencer). */
export function tokenMercadoLivre(): Promise<string | null> {
  tokenEmAndamento ??= obterToken().finally(() => { tokenEmAndamento = null; });
  return tokenEmAndamento;
}

const tokenValido = async () => {
  const [token, expira] = await Promise.all([obterConfig('ML_ACCESS_TOKEN'), obterConfig('ML_TOKEN_EXPIRA')]);
  return token && Number(expira) > Date.now() + 5 * 60_000 ? token : null;
};

async function obterToken(): Promise<string | null> {
  const valido = await tokenValido();
  if (valido) return valido;
  const [clientId, clientSecret] = await Promise.all([obterConfig('ML_CLIENT_ID'), obterConfig('ML_CLIENT_SECRET')]);
  if (!clientId || !clientSecret) return obterConfig('ML_ACCESS_TOKEN');

  // Trava no banco: dois servidores renovando ao mesmo tempo queimariam o refresh token
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query(`SELECT pg_advisory_xact_lock(hashtext('brezzo_ml_token'))`);
    for (const k of ['ML_ACCESS_TOKEN', 'ML_TOKEN_EXPIRA', 'ML_REFRESH_TOKEN']) esquecerConfig(k);
    const renovadoPorOutro = await tokenValido();
    if (renovadoPorOutro) return renovadoPorOutro;

    const refresh = await obterConfig('ML_REFRESH_TOKEN');
    if (!refresh) return obterConfig('ML_ACCESS_TOKEN');
    const resp = await fetch(`${API_ML}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: refresh }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      access_token?: string; refresh_token?: string; expires_in?: number; user_id?: number; message?: string;
    };
    if (!resp.ok || !json.access_token) {
      console.warn('[mercado livre] Não foi possível renovar o token:', resp.status, json.message);
      await registrarLogSync({ direcao: 'saida', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'token', status: 'erro',
        mensagem: `Não foi possível renovar o acesso ao Mercado Livre (${json.message ?? `HTTP ${resp.status}`}). Clique em "Conectar conta" de novo.` });
      return null;
    }
    await salvarTokensML(json);
    return json.access_token;
  } finally {
    await cliente.query('COMMIT').catch(() => {});
    cliente.release();
  }
}

/** Guarda os tokens recebidos do ML (conexão inicial ou renovação). */
export async function salvarTokensML(json: { access_token?: string; refresh_token?: string; expires_in?: number; user_id?: number }) {
  if (!json.access_token) return;
  await salvarConfig('ML_ACCESS_TOKEN', json.access_token);
  await salvarConfig('ML_TOKEN_EXPIRA', String(Date.now() + (json.expires_in ?? 21_600) * 1000), false);
  if (json.refresh_token) await salvarConfig('ML_REFRESH_TOKEN', json.refresh_token);
  if (json.user_id) await salvarConfig('ML_USER_ID', String(json.user_id), false);
}

export async function mercadoLivreConectado(): Promise<boolean> {
  return Boolean(await obterConfig('ML_REFRESH_TOKEN'));
}

// ---------------------------------------------------------------------
// Chamadas à API
// ---------------------------------------------------------------------

interface CausaML { code?: string; message?: string; type?: string }

function mensagemErro(json: { message?: string; error?: string; cause?: CausaML[] | unknown } | null, status: number) {
  const causas = Array.isArray(json?.cause)
    ? (json.cause as CausaML[]).filter((c) => c?.type !== 'warning').map((c) => c?.message).filter(Boolean)
    : [];
  return [...new Set([json?.message, ...causas].filter(Boolean))].join(' · ') || `HTTP ${status}`;
}

export async function apiML<T>(metodo: 'GET' | 'POST' | 'PUT', caminho: string, corpo?: unknown, extras: Record<string, string> = {}): Promise<T> {
  const token = await tokenMercadoLivre();
  if (!token) throw new Error('Mercado Livre não conectado: salve as chaves e clique em "Conectar conta" em Canais e integrações.');
  const resp = await fetch(`${API_ML}${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(corpo ? { 'Content-Type': 'application/json' } : {}), ...extras },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(25_000),
  });
  const texto = await resp.text();
  let json: unknown = null;
  try { json = texto ? JSON.parse(texto) : null; } catch { /* resposta não-JSON */ }
  if (!resp.ok) throw new ErroML(mensagemErro(json as never, resp.status), resp.status, json);
  return json as T;
}

/** ID da conta de vendedor conectada. */
export async function meuIdML(): Promise<string> {
  const salvo = await obterConfig('ML_USER_ID');
  if (salvo) return salvo;
  const eu = await apiML<{ id: number }>('GET', '/users/me');
  await salvarConfig('ML_USER_ID', String(eu.id), false);
  return String(eu.id);
}

/** Baixa a etiqueta de envio (PDF) de um envio do Mercado Envios. */
export async function etiquetaML(envioId: string): Promise<ArrayBuffer> {
  const token = await tokenMercadoLivre();
  if (!token) throw new Error('Mercado Livre não conectado.');
  const resp = await fetch(`${API_ML}/shipment_labels?shipment_ids=${encodeURIComponent(envioId)}&response_type=pdf`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25_000),
  });
  if (!resp.ok) {
    const json = await resp.json().catch(() => null);
    throw new ErroML(`Etiqueta indisponível: ${mensagemErro(json, resp.status)}`, resp.status, json);
  }
  return resp.arrayBuffer();
}

// ---------------------------------------------------------------------
// Publicação
// ---------------------------------------------------------------------

interface AtributoCategoria {
  id: string; name: string; value_type?: string;
  tags?: Record<string, boolean>;
  values?: { id: string; name: string }[];
}
interface Sugestao { category_id: string; category_name?: string; attributes?: { id: string; value_id?: string; value_name?: string }[] }
interface AtributoEnvio { id: string; value_name?: string; value_id?: string }

export interface ResultadoPublicacao { itemId: string; link: string | null; variacoes: number; avisos: string[] }

const semHtml = (html: string | null) =>
  (html ?? '').replace(/<\s*(br|\/p|\/li|\/h\d)\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

/** Título do ML: até 60 caracteres, sem cortar palavra no meio. */
export function tituloML(titulo: string): string {
  const limpo = titulo.replace(/\s+/g, ' ').trim();
  if (limpo.length <= 60) return limpo;
  const corte = limpo.slice(0, 61);
  return corte.slice(0, corte.lastIndexOf(' ') > 30 ? corte.lastIndexOf(' ') : 60).trim();
}

const GENERO: Record<string, string[]> = {
  male: ['masculino', 'homem'], female: ['feminino', 'mulher'], unisex: ['sem gênero', 'unissex', 'unisex'],
};

/** Escolhe o valor da lista do ML pelo nome (sem acento/maiúsculas), ou devolve o texto livre. */
function valorDaLista(attr: AtributoCategoria, nomes: string[]): AtributoEnvio | null {
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const alvo = nomes.map(norm);
  const achado = attr.values?.find((v) => alvo.includes(norm(v.name)));
  if (achado) return { id: attr.id, value_id: achado.id };
  if (attr.values?.length && attr.value_type === 'list') return null;
  return nomes[0] ? { id: attr.id, value_name: nomes[0] } : null;
}

interface LinhaPublicacao {
  produto_id: string; titulo: string; descricao_html: string | null; descricao_fornecedor: string | null;
  marca: string; genero: string | null; sku_pai: string; status: string; ml_categoria_id: string | null;
  categoria_ml: string | null; ml_atributos: Record<string, string>; envia_do_brasil: boolean | null; prazo_postagem: number;
  variacao_id: string; sku: string; gtin: string | null; cor: string | null; tamanho: string | null;
  estoque: number; ativo: boolean; preco: string | null; item_ml: string | null;
}

export async function publicarNoMercadoLivre(produtoId: string): Promise<ResultadoPublicacao> {
  const linhas = await consultar<LinhaPublicacao>(
    `SELECT p.id AS produto_id, p.titulo, p.descricao_html, p.descricao_fornecedor, p.marca, p.genero, p.sku_pai, p.status::text,
            p.ml_categoria_id, c.ml_categoria_id AS categoria_ml, p.ml_atributos, p.envia_do_brasil,
            f.prazo_postagem_dias AS prazo_postagem,
            v.id AS variacao_id, v.sku, v.gtin, v.cor, v.tamanho, v.estoque_publicado AS estoque, v.ativo,
            pc.preco_praticado AS preco, a.id_externo_pai AS item_ml
       FROM produtos p
       JOIN fornecedores f ON f.id = p.fornecedor_id
       JOIN produto_variacoes v ON v.produto_id = p.id
       LEFT JOIN categorias c ON c.id = p.categoria_id
       LEFT JOIN precos_canal pc ON pc.variacao_id = v.id AND pc.canal = 'mercado_livre'
       LEFT JOIN anuncios_canal a ON a.variacao_id = v.id AND a.canal = 'mercado_livre' AND a.id_externo_pai IS NOT NULL
      WHERE p.id = $1
      ORDER BY v.cor NULLS FIRST, v.tamanho NULLS FIRST`,
    [produtoId],
  );
  if (!linhas.length) throw new Error('Produto sem variações.');
  const p = linhas[0];

  // Já publicado: só atualiza preço e estoque
  const itemExistente = linhas.find((l) => l.item_ml)?.item_ml;
  if (itemExistente) {
    const r = await sincronizarAnunciosML(produtoId);
    if (r.erros.length) throw new Error(r.erros.join(' · '));
    return { itemId: itemExistente, link: null, variacoes: linhas.length, avisos: ['O anúncio já existia: preço e estoque foram atualizados.'] };
  }

  if (p.status !== 'ativo') throw new Error('Ative o produto na loja antes de publicar no Mercado Livre.');
  if (p.envia_do_brasil === false) {
    throw new Error('Este produto sai do exterior. O Mercado Livre exige postagem em 1–2 dias úteis com a etiqueta dele; '
      + 'use só fornecedores que enviam do Brasil.');
  }
  const vendaveis = linhas.filter((l) => l.ativo && l.estoque > 0);
  if (!vendaveis.length) throw new Error('Sem estoque publicado (o fornecedor está abaixo do mínimo de segurança).');
  const semPreco = vendaveis.filter((l) => !l.preco);
  if (semPreco.length) {
    throw new Error('Sem preço calculado para o Mercado Livre. Confira se o canal está ativo em canais_venda e reimporte o produto.');
  }

  const imagens = (await consultar<{ url: string; variacao_id: string | null }>(
    `SELECT url, variacao_id FROM produto_imagens WHERE produto_id = $1 ORDER BY ordem LIMIT 10`, [produtoId],
  )).filter((i) => i.url.startsWith('https://'));
  if (!imagens.length) throw new Error('O Mercado Livre exige pelo menos uma foto (https).');

  const avisos: string[] = [];
  const titulo = tituloML(p.titulo);

  // Categoria: a que você escolheu, a da categoria da loja ou a sugestão do próprio ML pelo título
  // (a sugestão também traz atributos que o ML deduz do título, como gênero)
  let categoria = p.ml_categoria_id ?? p.categoria_ml;
  const sugestoes = await apiML<Sugestao[]>('GET', `/sites/MLB/domain_discovery/search?limit=1&q=${encodeURIComponent(titulo)}`)
    .catch(() => [] as Sugestao[]);
  let sugestao: Sugestao | undefined = sugestoes[0]?.category_id === categoria ? sugestoes[0] : undefined;
  if (!categoria) {
    sugestao = sugestoes[0];
    if (!sugestao?.category_id) throw new Error('O Mercado Livre não sugeriu categoria. Informe o ID da categoria em "Ajustes ML".');
    categoria = sugestao.category_id;
    avisos.push(`Categoria escolhida pelo ML: ${sugestao.category_name ?? categoria} (${categoria}).`);
    await pool.query(`UPDATE produtos SET ml_categoria_id = $2 WHERE id = $1`, [produtoId, categoria]);
  }

  // Atributos obrigatórios da categoria
  const attrsCategoria = await apiML<AtributoCategoria[]>('GET', `/categories/${encodeURIComponent(categoria)}/attributes`);
  const porId = new Map(attrsCategoria.map((a) => [a.id, a]));
  const atributos = new Map<string, AtributoEnvio>();
  const definir = (id: string, nomes: (string | null | undefined)[]) => {
    const attr = porId.get(id);
    const validos = nomes.filter((n): n is string => Boolean(n && n.trim()));
    if (!attr || !validos.length || atributos.has(id)) return;
    const v = valorDaLista(attr, validos);
    if (v) atributos.set(id, v);
  };
  // 1º o que você preencheu, depois os padrões
  for (const [id, valor] of Object.entries(p.ml_atributos ?? {})) {
    if (porId.has(id)) definir(id, [String(valor)]);
    else atributos.set(id, { id, value_name: String(valor) });
  }
  definir('BRAND', [p.marca || 'Genérica']);
  definir('MODEL', [p.sku_pai]);
  if (p.genero) definir('GENDER', GENERO[p.genero] ?? []);
  for (const a of sugestao?.attributes ?? []) {
    if (!atributos.has(a.id) && porId.has(a.id)) atributos.set(a.id, a.value_id ? { id: a.id, value_id: a.value_id } : { id: a.id, value_name: a.value_name });
  }
  const temGtin = vendaveis.some((v) => v.gtin);
  if (!temGtin && porId.has('EMPTY_GTIN_REASON')) definir('EMPTY_GTIN_REASON', ['O produto não tem código cadastrado']);

  const usaVariacoes = vendaveis.length > 1 || Boolean(vendaveis[0].cor || vendaveis[0].tamanho);
  const ehVariacao = (a: AtributoCategoria) => a.tags?.allow_variations || a.tags?.variation_attribute;
  const faltando = attrsCategoria
    .filter((a) => a.tags?.required && !atributos.has(a.id) && !(usaVariacoes && ehVariacao(a)) && !['GTIN', 'SELLER_SKU'].includes(a.id))
    .map((a) => `${a.name} (${a.id})`);

  // Variações: o ML exige o MESMO preço em todas → usa o maior (protege a margem)
  const preco = Math.max(...vendaveis.map((v) => Number(v.preco)));
  const fotos = imagens.map((i) => ({ source: i.url }));
  const fotosDa = (variacaoId: string) => {
    const proprias = imagens.filter((i) => i.variacao_id === variacaoId).map((i) => i.url);
    return proprias.length ? proprias : imagens.filter((i) => !i.variacao_id).map((i) => i.url).slice(0, 6);
  };
  const variacoes = usaVariacoes ? vendaveis.map((v) => ({
    attribute_combinations: [
      ...(v.cor ? [{ id: 'COLOR', value_name: v.cor }] : []),
      ...(v.tamanho ? [{ id: 'SIZE', value_name: v.tamanho }] : []),
    ],
    price: preco,
    available_quantity: v.estoque,
    picture_ids: fotosDa(v.variacao_id),
    attributes: [{ id: 'SELLER_SKU', value_name: v.sku }, ...(v.gtin ? [{ id: 'GTIN', value_name: v.gtin }] : [])],
  })) : undefined;
  if (!usaVariacoes) {
    atributos.set('SELLER_SKU', { id: 'SELLER_SKU', value_name: vendaveis[0].sku });
    if (vendaveis[0].gtin) atributos.set('GTIN', { id: 'GTIN', value_name: vendaveis[0].gtin });
  }

  const corpo: Record<string, unknown> = {
    title: titulo,
    category_id: categoria,
    price: preco,
    currency_id: 'BRL',
    available_quantity: vendaveis.reduce((t, v) => t + v.estoque, 0),
    buying_mode: 'buy_it_now',
    condition: 'new',
    listing_type_id: (await obterConfig('ML_TIPO_ANUNCIO')) || 'gold_special', // gold_special = Clássico, gold_pro = Premium
    pictures: fotos,
    attributes: [...atributos.values()],
    shipping: { mode: 'me2', local_pick_up: false },
    // Prazo de postagem do fornecedor (dias úteis) vira "prazo de disponibilidade" no anúncio
    ...(p.prazo_postagem > 1 ? { sale_terms: [{ id: 'MANUFACTURING_TIME', value_name: `${Math.min(p.prazo_postagem, 45)} dias` }] } : {}),
    ...(variacoes ? { variations: variacoes } : {}),
  };

  let item: { id: string; permalink?: string; status?: string; variations?: { id: number; attribute_combinations?: { id: string; value_name?: string }[] }[] };
  try {
    try {
      item = await apiML('POST', '/items', corpo);
    } catch (erro) {
      // Contas no modelo novo ("produto do vendedor") exigem family_name
      if (erro instanceof ErroML && /family_name/i.test(erro.message)) item = await apiML('POST', '/items', { ...corpo, family_name: titulo });
      else throw erro;
    }
  } catch (erro) {
    const msg = (erro as Error).message + (faltando.length ? ` — Campos que a categoria exige: ${faltando.join(', ')}. Preencha em "Ajustes ML".` : '');
    await marcarErro(vendaveis.map((v) => v.variacao_id), msg);
    await registrarLogSync({ direcao: 'saida', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'anuncio', entidadeId: produtoId,
      status: 'erro', mensagem: msg.slice(0, 900), detalhes: erro instanceof ErroML ? erro.detalhes : undefined });
    throw new Error(msg);
  }

  // Descrição (texto simples; o ML não aceita HTML)
  const descricao = semHtml(p.descricao_html) || semHtml(p.descricao_fornecedor) || p.titulo;
  await apiML('POST', `/items/${item.id}/description`, { plain_text: descricao.slice(0, 49_000) })
    .catch((e) => avisos.push(`Descrição não enviada: ${(e as Error).message}`));

  // Liga cada variação da loja à variação do anúncio
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    for (const [i, v] of vendaveis.entries()) {
      const mlVar = usaVariacoes
        ? item.variations?.find((x) => {
            const nomes = (x.attribute_combinations ?? []).map((c) => (c.value_name ?? '').toLowerCase());
            return [v.cor, v.tamanho].filter(Boolean).every((n) => nomes.includes(String(n).toLowerCase()));
          }) ?? item.variations?.[i]
        : undefined;
      await cliente.query(
        `INSERT INTO anuncios_canal (variacao_id, canal, id_externo, id_externo_pai, status, estoque_enviado, preco_enviado, ultimo_sync_em, ultimo_erro)
         VALUES ($1, 'mercado_livre', $2, $3, 'ativo', $4, $5, now(), NULL)
         ON CONFLICT (variacao_id, canal) DO UPDATE SET id_externo = EXCLUDED.id_externo, id_externo_pai = EXCLUDED.id_externo_pai,
           status = 'ativo', estoque_enviado = EXCLUDED.estoque_enviado, preco_enviado = EXCLUDED.preco_enviado,
           ultimo_sync_em = now(), ultimo_erro = NULL`,
        [v.variacao_id, mlVar ? String(mlVar.id) : null, item.id, v.estoque, preco],
      );
    }
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    cliente.release();
  }

  if (vendaveis.length < linhas.length) avisos.push(`${linhas.length - vendaveis.length} variação(ões) sem estoque ficaram de fora.`);
  await registrarLogSync({ direcao: 'saida', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'anuncio', entidadeId: produtoId,
    status: 'sucesso', mensagem: `Anúncio ${item.id} criado com ${vendaveis.length} variação(ões) a ${preco.toFixed(2)}.` });
  return { itemId: item.id, link: item.permalink ?? null, variacoes: vendaveis.length, avisos };
}

async function marcarErro(variacoes: string[], mensagem: string) {
  await pool.query(
    `INSERT INTO anuncios_canal (variacao_id, canal, status, ultimo_erro, ultimo_sync_em)
     SELECT unnest($1::uuid[]), 'mercado_livre', 'erro', $2, now()
     ON CONFLICT (variacao_id, canal) DO UPDATE SET ultimo_erro = EXCLUDED.ultimo_erro, ultimo_sync_em = now(),
       status = CASE WHEN anuncios_canal.id_externo_pai IS NULL THEN 'erro'::status_anuncio ELSE anuncios_canal.status END`,
    [variacoes, mensagem.slice(0, 1000)],
  );
}

// ---------------------------------------------------------------------
// Sincronização de preço e estoque
// ---------------------------------------------------------------------

interface LinhaSync {
  item: string; variacao_id: string; id_externo: string | null; status: string; estoque_enviado: number | null;
  preco_enviado: string | null; estoque: number; ativo: boolean; produto_ativo: boolean; preco: string | null;
}

export async function sincronizarAnunciosML(produtoId?: string): Promise<{ anuncios: number; atualizados: number; pausados: number; erros: string[] }> {
  const linhas = await consultar<LinhaSync>(
    `SELECT a.id_externo_pai AS item, a.variacao_id, a.id_externo, a.status::text, a.estoque_enviado, a.preco_enviado,
            v.estoque_publicado AS estoque, v.ativo, (p.status = 'ativo') AS produto_ativo, pc.preco_praticado AS preco
       FROM anuncios_canal a
       JOIN produto_variacoes v ON v.id = a.variacao_id
       JOIN produtos p ON p.id = v.produto_id
       LEFT JOIN precos_canal pc ON pc.variacao_id = v.id AND pc.canal = 'mercado_livre'
      WHERE a.canal = 'mercado_livre' AND a.id_externo_pai IS NOT NULL ${produtoId ? 'AND p.id = $1' : ''}`,
    produtoId ? [produtoId] : [],
  );
  const itens = new Map<string, LinhaSync[]>();
  for (const l of linhas) itens.set(l.item, [...(itens.get(l.item) ?? []), l]);

  const r = { anuncios: itens.size, atualizados: 0, pausados: 0, erros: [] as string[] };
  for (const [item, vars] of itens) {
    const quantidade = (l: LinhaSync) => (l.produto_ativo && l.ativo ? Math.max(0, l.estoque) : 0);
    const precos = vars.map((l) => Number(l.preco)).filter((n) => n > 0);
    const preco = precos.length ? Math.max(...precos) : null;
    const total = vars.reduce((t, l) => t + quantidade(l), 0);
    const pausado = vars.every((l) => l.status === 'pausado_estoque' || l.status === 'pausado_manual');
    const mudou = vars.some((l) => quantidade(l) !== l.estoque_enviado || (preco !== null && Number(l.preco_enviado) !== preco))
      || (total === 0) !== pausado;
    if (!mudou) continue;

    try {
      const comVariacoes = vars.some((l) => l.id_externo);
      if (total > 0) {
        await apiML('PUT', `/items/${item}`, comVariacoes
          ? { variations: vars.filter((l) => l.id_externo).map((l) => ({ id: Number(l.id_externo), available_quantity: quantidade(l), ...(preco ? { price: preco } : {}) })) }
          : { available_quantity: total, ...(preco ? { price: preco } : {}) });
        if (pausado) await apiML('PUT', `/items/${item}`, { status: 'active' });
      } else {
        // Sem estoque ou produto pausado na loja: pausa o anúncio (não zera, para não perder posição)
        await apiML('PUT', `/items/${item}`, { status: 'paused' });
        r.pausados++;
      }
      const novoStatus = total > 0 ? 'ativo' : vars.some((l) => l.produto_ativo) ? 'pausado_estoque' : 'pausado_manual';
      await pool.query(
        `UPDATE anuncios_canal a SET status = $2::status_anuncio, ultimo_sync_em = now(), ultimo_erro = NULL,
                preco_enviado = COALESCE($3, a.preco_enviado),
                estoque_enviado = CASE WHEN $4 THEN v.estoque_publicado ELSE 0 END
           FROM produto_variacoes v JOIN produtos p ON p.id = v.produto_id
          WHERE a.variacao_id = v.id AND a.canal = 'mercado_livre' AND a.id_externo_pai = $1`,
        [item, novoStatus, preco, total > 0],
      );
      r.atualizados++;
    } catch (erro) {
      const msg = `Anúncio ${item}: ${(erro as Error).message}`;
      r.erros.push(msg);
      await pool.query(`UPDATE anuncios_canal SET ultimo_erro = $2, ultimo_sync_em = now() WHERE canal = 'mercado_livre' AND id_externo_pai = $1`,
        [item, msg.slice(0, 1000)]);
    }
  }
  if (r.atualizados || r.erros.length) {
    await registrarLogSync({ direcao: 'saida', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'estoque',
      status: r.erros.length ? (r.atualizados ? 'parcial' : 'erro') : 'sucesso',
      mensagem: `${r.atualizados} anúncios atualizados (${r.pausados} pausados), ${r.erros.length} erros.`,
      detalhes: r.erros.length ? { erros: r.erros.slice(0, 30) } : undefined });
  }
  return r;
}

// ---------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------

export interface PedidoML {
  id: number; status: string; date_created?: string; total_amount: number; paid_amount?: number; pack_id?: number | null;
  buyer?: { id?: number; nickname?: string; first_name?: string; last_name?: string };
  order_items: { item: { id: string; title: string; variation_id?: number | null; seller_sku?: string | null };
                 quantity: number; unit_price: number; sale_fee?: number }[];
  shipping?: { id?: number | null };
}

interface EnvioML {
  id: number;
  receiver_address?: {
    receiver_name?: string; receiver_phone?: string; street_name?: string; street_number?: string; comment?: string;
    zip_code?: string; neighborhood?: { name?: string }; city?: { name?: string }; state?: { id?: string; name?: string };
  };
  destination?: { receiver_name?: string; receiver_phone?: string; shipping_address?: EnvioML['receiver_address'] };
}

/** Busca as vendas recentes (rede de segurança caso alguma notificação tenha falhado). */
export async function importarPedidosML(dias = 3): Promise<{ lidos: number; novos: number; cancelados: number; erros: string[] }> {
  const vendedor = await meuIdML();
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString().replace(/\.\d+Z$/, '.000-00:00');
  const r = { lidos: 0, novos: 0, cancelados: 0, erros: [] as string[] };
  for (let offset = 0; offset < 500; offset += 50) {
    const pagina = await apiML<{ results: PedidoML[]; paging?: { total?: number } }>(
      'GET', `/orders/search?seller=${vendedor}&sort=date_desc&limit=50&offset=${offset}&order.date_created.from=${encodeURIComponent(desde)}`);
    for (const pedido of pagina.results) {
      r.lidos++;
      try {
        const res = await processarPedidoML(pedido);
        if (res === 'novo') r.novos++;
        if (res === 'cancelado') r.cancelados++;
      } catch (erro) {
        r.erros.push(`Pedido ML ${pedido.id}: ${(erro as Error).message}`);
      }
    }
    if (pagina.results.length < 50 || offset + 50 >= (pagina.paging?.total ?? 0)) break;
  }
  await registrarLogSync({ direcao: 'entrada', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'pedido',
    status: r.erros.length ? 'parcial' : 'sucesso',
    mensagem: `${r.lidos} vendas lidas: ${r.novos} novas, ${r.cancelados} canceladas, ${r.erros.length} erros.`,
    detalhes: r.erros.length ? { erros: r.erros.slice(0, 30) } : undefined });
  return r;
}

/**
 * Grava uma venda do ML como pedido da loja. Idempotente: a mesma venda nunca entra duas vezes.
 * Recebe o ID (notificação) ou o pedido já carregado (busca).
 */
export async function processarPedidoML(pedidoOuId: PedidoML | string): Promise<'novo' | 'existente' | 'cancelado' | 'ignorado'> {
  const pedido = typeof pedidoOuId === 'string'
    ? await apiML<PedidoML>('GET', `/orders/${encodeURIComponent(pedidoOuId)}`)
    : pedidoOuId;
  const idExterno = String(pedido.id);

  if (pedido.status === 'cancelled') {
    const { rows } = await pool.query<{ numero: string }>(
      `UPDATE pedidos SET status = 'cancelado' WHERE canal = 'mercado_livre' AND id_externo = $1
          AND status NOT IN ('cancelado','devolvido','entregue')
       RETURNING numero`,
      [idExterno]);
    if (rows[0]) {
      await registrarLogSync({ direcao: 'entrada', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'pedido', entidadeId: idExterno,
        status: 'sucesso', mensagem: `Venda ML ${idExterno} cancelada (pedido #${rows[0].numero}). Se já pediu ao fornecedor, cancele lá também.` });
      return 'cancelado';
    }
    return 'ignorado';
  }
  if (pedido.status !== 'paid') return 'ignorado';

  const existe = await consultar<{ id: string }>(`SELECT id FROM pedidos WHERE canal = 'mercado_livre' AND id_externo = $1`, [idExterno]);
  if (existe.length) return 'existente';

  // Itens → variações da loja (pelo anúncio ou pelo SKU)
  const itens = [];
  for (const oi of pedido.order_items) {
    const [v] = await consultar<{ id: string; sku: string; custo: string; fornecedor_id: string }>(
      `SELECT v.id, v.sku, v.custo_fornecedor AS custo, p.fornecedor_id
         FROM produto_variacoes v JOIN produtos p ON p.id = v.produto_id
        WHERE v.id = (SELECT a.variacao_id FROM anuncios_canal a
                       WHERE a.canal = 'mercado_livre' AND a.id_externo_pai = $1
                         AND ($2::text IS NULL OR a.id_externo = $2 OR a.id_externo IS NULL) LIMIT 1)
           OR ($3::text IS NOT NULL AND v.sku = $3)
        LIMIT 1`,
      [oi.item.id, oi.item.variation_id ? String(oi.item.variation_id) : null, oi.item.seller_sku ?? null],
    );
    itens.push({ oi, v });
  }

  // Endereço de entrega (o ML só libera depois do pagamento)
  let envio: EnvioML | null = null;
  if (pedido.shipping?.id) {
    envio = await apiML<EnvioML>('GET', `/shipments/${pedido.shipping.id}`, undefined, { 'x-format-new': 'true' }).catch(() => null);
  }
  const end = envio?.receiver_address ?? envio?.destination?.shipping_address ?? {};
  const nome = envio?.receiver_address?.receiver_name ?? envio?.destination?.receiver_name
    ?? ([pedido.buyer?.first_name, pedido.buyer?.last_name].filter(Boolean).join(' ') || pedido.buyer?.nickname || 'Cliente Mercado Livre');
  let telefone = (envio?.receiver_address?.receiver_phone ?? envio?.destination?.receiver_phone ?? '').replace(/\D/g, '') || null;
  if (telefone?.length === 11) telefone = `55${telefone}`; // mesmo formato da captação de WhatsApp
  const endereco = {
    cep: (end.zip_code ?? '').replace(/\D/g, ''), logradouro: end.street_name ?? '', numero: end.street_number ?? '',
    complemento: end.comment ?? '', bairro: end.neighborhood?.name ?? '', cidade: end.city?.name ?? '',
    uf: (end.state?.id ?? '').replace(/^BR-/, ''),
  };
  // CPF do comprador (dados de faturamento), quando o ML libera
  let cpf: string | null = null;
  try {
    const fat = await apiML<{ billing_info?: { doc_number?: string }; buyer?: { billing_info?: { identification?: { number?: string } } } }>(
      'GET', `/orders/${idExterno}/billing_info`);
    cpf = (fat.billing_info?.doc_number ?? fat.buyer?.billing_info?.identification?.number ?? '').replace(/\D/g, '') || null;
  } catch { /* sem CPF: o fornecedor usa a etiqueta do ML */ }

  const subtotal = pedido.order_items.reduce((t, i) => t + i.unit_price * i.quantity, 0);
  const tarifas = pedido.order_items.reduce((t, i) => t + (i.sale_fee ?? 0) * i.quantity, 0);
  const custo = itens.every((i) => i.v) ? itens.reduce((t, i) => t + Number(i.v!.custo) * i.oi.quantity, 0) : null;
  const total = pedido.total_amount ?? subtotal;

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    // Cliente que já comprou (ou deixou o WhatsApp na loja) é reaproveitado pelo telefone
    const cpfFormatado = cpf ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4').slice(0, 14) : null;
    const { rows: [existente] } = telefone
      ? await cliente.query<{ id: string }>(`SELECT id FROM clientes WHERE whatsapp = $1`, [telefone.slice(0, 20)])
      : { rows: [] as { id: string }[] };
    const c = existente ?? (await cliente.query<{ id: string }>(
      `INSERT INTO clientes (nome, whatsapp, cpf) VALUES ($1, $2, $3) RETURNING id`,
      [nome.slice(0, 120), telefone?.slice(0, 20) ?? null, cpfFormatado])).rows[0];
    if (existente) await cliente.query(`UPDATE clientes SET cpf = COALESCE(cpf, $2), nome = COALESCE(nome, $3) WHERE id = $1`,
      [existente.id, cpfFormatado, nome.slice(0, 120)]);
    const { rows: [novo] } = await cliente.query<{ id: string; numero: string }>(
      `INSERT INTO pedidos (canal, id_externo, cliente_id, status, subtotal, total, custo_total_produtos, tarifas_canal, margem_liquida_real, endereco_entrega)
       VALUES ('mercado_livre', $1, $2, 'pago', $3, $4, $5, $6, $7, $8)
       ON CONFLICT (canal, id_externo) DO NOTHING RETURNING id, numero`,
      [idExterno, c.id, subtotal.toFixed(2), Number(total).toFixed(2), custo?.toFixed(2) ?? null, tarifas.toFixed(2),
       custo !== null ? (subtotal - tarifas - custo).toFixed(2) : null, JSON.stringify(endereco)]);
    if (!novo) { await cliente.query('ROLLBACK'); return 'existente'; }

    for (const { oi, v } of itens) {
      await cliente.query(
        `INSERT INTO pedido_itens (pedido_id, variacao_id, sku, titulo, quantidade, preco_unitario, custo_unitario, fornecedor_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [novo.id, v?.id ?? null, (v?.sku ?? oi.item.seller_sku ?? oi.item.id).slice(0, 80), oi.item.title.slice(0, 300),
         oi.quantity, oi.unit_price, v?.custo ?? null, v?.fornecedor_id ?? null]);
      if (v) {
        // Desconta já, para a próxima sincronização não devolver ao ML o estoque que acabou de ser vendido
        await cliente.query(
          `UPDATE produto_variacoes SET estoque_publicado = GREATEST(estoque_publicado - $2, 0),
                  estoque_fornecedor = GREATEST(estoque_fornecedor - $2, 0) WHERE id = $1`, [v.id, oi.quantity]);
        await cliente.query(
          `UPDATE anuncios_canal SET estoque_enviado = GREATEST(COALESCE(estoque_enviado, 0) - $2, 0)
            WHERE variacao_id = $1 AND canal = 'mercado_livre'`, [v.id, oi.quantity]);
      }
    }
    if (pedido.shipping?.id) {
      await cliente.query(
        `INSERT INTO envios (pedido_id, id_externo, transportadora, status) VALUES ($1, $2, 'Mercado Envios', 'aguardando_postagem')
         ON CONFLICT (id_externo) WHERE id_externo IS NOT NULL DO NOTHING`,
        [novo.id, String(pedido.shipping.id)]);
    }
    await cliente.query('COMMIT');

    const naoVinculados = itens.filter((i) => !i.v).map((i) => i.oi.item.title);
    await registrarLogSync({ direcao: 'entrada', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'pedido', entidadeId: idExterno,
      status: naoVinculados.length ? 'parcial' : 'sucesso',
      mensagem: naoVinculados.length
        ? `Venda ML ${idExterno} → pedido #${novo.numero}, mas sem produto da loja para: ${naoVinculados.join(', ')}.`
        : `Venda ML ${idExterno} → pedido #${novo.numero}.` });
    return 'novo';
  } catch (erro) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    cliente.release();
  }
}
