import { consultar, registrarLogSync } from '@/lib/db';
import { gerarFeedGoogle, type ItemFeed } from '@/services/feed-google';

/**
 * GET /feed/google-shopping.xml
 * Feed dinâmico para o Google Merchant Center (Performance Max + listagens gratuitas).
 * Cache de 15 min na CDN: o Merchant Center busca o feed agendado, e preço/estoque
 * refletem a trava de segurança e o preço da loja própria no momento da busca.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  const inicio = Date.now();
  try {
    const linhas = await consultar<{
      variacao_id: string; sku: string; sku_pai: string; gtin: string | null; slug: string;
      titulo: string; descricao_html: string | null; marca: string; cor: string | null;
      tamanho: string | null; genero: string | null; faixa_etaria: string | null;
      material: string | null; google_product_category: string | null; categoria_nome: string | null;
      preco_praticado: string; preco_promocional: string | null; estoque_publicado: number;
      imagens: string[] | null;
    }>('SELECT * FROM vw_variacoes_feed ORDER BY sku_pai, sku');

    const config = await consultar<{ chave: string; valor: string | null }>(
      `SELECT chave, valor FROM configuracoes WHERE chave IN ('frete_gratis_acima_de','frete_valor_padrao')`,
    );
    const cfg = Object.fromEntries(config.map((c) => [c.chave, c.valor]));

    const itens: ItemFeed[] = linhas.map((l) => ({
      variacaoId: l.variacao_id,
      sku: l.sku,
      skuPai: l.sku_pai,
      gtin: l.gtin,
      slug: l.slug,
      titulo: l.titulo,
      descricaoHtml: l.descricao_html,
      marca: l.marca,
      cor: l.cor,
      tamanho: l.tamanho,
      genero: l.genero,
      faixaEtaria: l.faixa_etaria,
      material: l.material,
      categoriaGoogle: l.google_product_category,
      categoriaLoja: l.categoria_nome,
      preco: Number(l.preco_praticado),
      precoPromocional: l.preco_promocional ? Number(l.preco_promocional) : null,
      estoquePublicado: l.estoque_publicado,
      imagens: l.imagens ?? [],
    }));

    const xml = gerarFeedGoogle(itens, {
      urlLoja: process.env.URL_LOJA ?? 'https://brezzoshop.com.br',
      nomeLoja: 'Brezzo Shop',
      freteGratisAcimaDe: cfg.frete_gratis_acima_de ? Number(cfg.frete_gratis_acima_de) : undefined,
      freteValorPadrao: cfg.frete_valor_padrao ? Number(cfg.frete_valor_padrao) : undefined,
    });

    await registrarLogSync({
      direcao: 'saida', origem: 'feed', entidade: 'feed_google', status: 'sucesso',
      mensagem: `Feed Google gerado com ${itens.length} variações.`, duracaoMs: Date.now() - inicio,
    });

    return new Response(xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600',
      },
    });
  } catch (erro) {
    await registrarLogSync({
      direcao: 'saida', origem: 'feed', entidade: 'feed_google', status: 'erro',
      mensagem: `Falha ao gerar feed Google: ${(erro as Error).message}`,
    });
    return new Response('<?xml version="1.0"?><erro>Feed temporariamente indisponível</erro>', {
      status: 503,
      headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Retry-After': '300' },
    });
  }
}
