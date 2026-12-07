import { consultar, pool, registrarLogSync } from '@/lib/db';
import { gerarJson } from '@/lib/ia/cliente';
import { obterConfig, salvarConfig } from '@/lib/config';

/**
 * Radar de oportunidades
 * 1. Busca os termos em alta no Mercado Livre (categorias de moda por padrão).
 * 2. Mede o preço praticado de cada termo (mediana dos primeiros anúncios).
 * 3. A IA avalia: encaixe na loja, risco de marca/réplica, custo provável no fornecedor e nota 0–100.
 * 4. Calcula a margem estimada e grava na fila /admin/oportunidades para você aprovar.
 *
 * Roda pelo agendador (/api/cron/oportunidades). Nada é publicado sem aprovação.
 */

const API_ML = 'https://api.mercadolibre.com';

interface Tendencia { termo: string; url: string | null; categoria: string }
interface AvaliacaoIA {
  termo: string;
  titulo_sugerido: string;
  categoria: string;
  custo_estimado: number;
  pontuacao: number;
  risco_marca: boolean;
  justificativa: string;
}

/**
 * Access token do Mercado Livre. O refresh token do ML só vale uma vez: a cada renovação
 * vem um novo, que precisa ser guardado (senão a próxima renovação falha).
 */
export async function tokenMercadoLivre(): Promise<string | null> {
  const [clientId, clientSecret, refresh] = await Promise.all([
    obterConfig('ML_CLIENT_ID'), obterConfig('ML_CLIENT_SECRET'), obterConfig('ML_REFRESH_TOKEN'),
  ]);
  if (clientId && clientSecret && refresh) {
    const resp = await fetch(`${API_ML}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: refresh }),
      signal: AbortSignal.timeout(15_000),
    });
    if (resp.ok) {
      const json = (await resp.json()) as { access_token: string; refresh_token?: string };
      if (json.refresh_token && json.refresh_token !== refresh) await salvarConfig('ML_REFRESH_TOKEN', json.refresh_token);
      return json.access_token;
    }
    console.warn('[radar] Não foi possível renovar o token do Mercado Livre:', resp.status);
  }
  return obterConfig('ML_ACCESS_TOKEN');
}

async function getML<T>(caminho: string, token: string | null): Promise<T> {
  const resp = await fetch(`${API_ML}${caminho}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) throw new Error(`Mercado Livre ${caminho} → HTTP ${resp.status}`);
  return resp.json() as Promise<T>;
}

async function buscarTendencias(token: string | null): Promise<Tendencia[]> {
  const categorias = (process.env.RADAR_CATEGORIAS_ML ?? 'MLB1430').split(',').map((c) => c.trim()).filter(Boolean);
  const lista: Tendencia[] = [];
  for (const cat of categorias) {
    const dados = await getML<{ keyword: string; url?: string }[]>(`/trends/MLB/${cat}`, token);
    for (const t of dados) lista.push({ termo: t.keyword.toLowerCase(), url: t.url ?? null, categoria: cat });
  }
  // Remove repetidos e limita o lote (custo de IA e limites da API)
  const vistos = new Set<string>();
  return lista.filter((t) => !vistos.has(t.termo) && vistos.add(t.termo)).slice(0, Number(process.env.RADAR_MAX_TERMOS ?? 20));
}

async function precoMediano(termo: string, token: string | null): Promise<number | null> {
  try {
    const dados = await getML<{ results: { price: number }[] }>(
      `/sites/MLB/search?q=${encodeURIComponent(termo)}&limit=20`, token,
    );
    const precos = dados.results.map((r) => r.price).filter((p) => p > 0).sort((a, b) => a - b);
    if (!precos.length) return null;
    const meio = Math.floor(precos.length / 2);
    return precos.length % 2 ? precos[meio] : (precos[meio - 1] + precos[meio]) / 2;
  } catch {
    return null;
  }
}

const PROMPT_RADAR = `Você é o comprador-chefe da Brezzo Shop, e-commerce brasileiro de moda e produtos virais em dropshipping nacional.
Recebe termos em alta no Mercado Livre com o preço mediano praticado. Para cada termo, responda em JSON:
{"itens":[{"termo":"...","titulo_sugerido":"título comercial curto","categoria":"categoria da loja",
"custo_estimado":0.00,"pontuacao":0,"risco_marca":false,"justificativa":"1 frase"}]}
Regras:
- custo_estimado: custo provável em fornecedor nacional de atacado/dropshipping, em reais. Seja conservador (prefira estimar alto).
- pontuacao (0–100): demanda × margem × encaixe com moda/virais × facilidade de envio. Itens frágeis, pesados, regulados (medicamentos, eletrônicos que exigem Anatel, cosméticos com Anvisa) ou fora do nicho ficam abaixo de 40.
- risco_marca = true se o termo envolver marca registrada, personagem licenciado, time oficial ou réplica ("inspired", "primeira linha", "réplica").
- Não invente dados de venda; avalie só com base no termo e no preço.`;

export async function executarRadar(): Promise<{ avaliados: number; novos: number; erro?: string }> {
  const inicio = Date.now();
  try {
    const token = await tokenMercadoLivre();
    const tendencias = await buscarTendencias(token);
    if (!tendencias.length) return { avaliados: 0, novos: 0 };

    // Ignora termos já avaliados
    const existentes = new Set(
      (await consultar<{ termo: string }>(
        `SELECT termo FROM oportunidades_produto WHERE fonte = 'mercado_livre_tendencias' AND termo = ANY($1)`,
        [tendencias.map((t) => t.termo)],
      )).map((e) => e.termo),
    );
    const novos = tendencias.filter((t) => !existentes.has(t.termo));
    if (!novos.length) return { avaliados: 0, novos: 0 };

    const comPreco = await Promise.all(novos.map(async (t) => ({ ...t, preco: await precoMediano(t.termo, token) })));

    const r = await gerarJson<{ itens: AvaliacaoIA[] }>(
      [
        { role: 'system', content: PROMPT_RADAR },
        { role: 'user', content: JSON.stringify(comPreco.map((t) => ({ termo: t.termo, preco_mediano: t.preco }))) },
      ],
      { temperatura: 0.3, maxTokens: 3000 },
    );
    const avaliacoes = new Map((r.dados.itens ?? []).map((a) => [a.termo?.toLowerCase(), a]));

    // Taxas médias do canal (comissão + pagamento + impostos + anúncios) e frete médio
    const taxas = Number(process.env.RADAR_TAXAS_MEDIAS ?? 0.3);
    const frete = Number(process.env.RADAR_FRETE_MEDIO ?? 12);

    let gravados = 0;
    for (const t of comPreco) {
      const a = avaliacoes.get(t.termo);
      if (!a) continue;
      const custo = Number(a.custo_estimado) > 0 ? Number(a.custo_estimado) : null;
      const margem = t.preco && custo ? (t.preco * (1 - taxas) - custo - frete) / t.preco : null;
      const res = await pool.query(
        `INSERT INTO oportunidades_produto
           (fonte, termo, titulo_sugerido, categoria_sugerida, url_referencia, preco_mercado, custo_estimado,
            margem_estimada, pontuacao, risco_marca, justificativa, dados)
         VALUES ('mercado_livre_tendencias',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (fonte, termo) DO NOTHING`,
        [
          t.termo, a.titulo_sugerido?.slice(0, 120) ?? null, a.categoria?.slice(0, 60) ?? null, t.url,
          t.preco, custo, margem !== null ? Math.max(-9.99, Math.min(0.9999, margem)) : null,
          Math.max(0, Math.min(100, Math.round(Number(a.pontuacao) || 0))), Boolean(a.risco_marca),
          a.justificativa?.slice(0, 400) ?? null, JSON.stringify({ categoria_ml: t.categoria, provedor_ia: r.provedor }),
        ],
      );
      gravados += res.rowCount ?? 0;
    }

    await registrarLogSync({
      direcao: 'entrada', origem: 'radar', entidade: 'oportunidade', status: 'sucesso',
      mensagem: `${gravados} novas oportunidades de ${comPreco.length} termos avaliados.`, duracaoMs: Date.now() - inicio,
    });
    return { avaliados: comPreco.length, novos: gravados };
  } catch (erro) {
    const mensagem = (erro as Error).message;
    await registrarLogSync({
      direcao: 'entrada', origem: 'radar', entidade: 'oportunidade', status: 'erro', mensagem, duracaoMs: Date.now() - inicio,
    });
    return { avaliados: 0, novos: 0, erro: mensagem };
  }
}
