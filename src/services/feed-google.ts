/**
 * Gerador do feed Google Merchant Center (RSS 2.0 + namespace g:)
 * Cada VARIAÇÃO (cor × tamanho) vira um item, agrupado por item_group_id,
 * como o Google exige para vestuário.
 */

export interface ItemFeed {
  variacaoId: string;
  sku: string;
  skuPai: string;
  gtin?: string | null;
  slug: string;
  titulo: string;
  descricaoHtml?: string | null;
  marca: string;
  cor?: string | null;
  tamanho?: string | null;
  genero?: string | null;      // male | female | unisex
  faixaEtaria?: string | null; // adult | kids…
  material?: string | null;
  categoriaGoogle?: string | null;
  categoriaLoja?: string | null;
  preco: number;
  precoPromocional?: number | null;
  estoquePublicado: number;
  imagens: string[];
}

export interface OpcoesFeed {
  urlLoja: string;              // https://brezzoshop.com.br
  nomeLoja: string;
  freteGratisAcimaDe?: number;  // regra de frete exibida no Shopping
  freteValorPadrao?: number;
}

const escaparXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // remove caracteres de controle inválidos em XML
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const textoPuro = (html?: string | null) =>
  (html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const precoGoogle = (v: number) => `${v.toFixed(2)} BRL`;

const tag = (nome: string, valor: string | number | null | undefined) =>
  valor === null || valor === undefined || valor === '' ? '' : `      <${nome}>${escaparXml(String(valor))}</${nome}>\n`;

export function montarTituloFeed(item: ItemFeed): string {
  // Google recomenda: Marca + Produto + Atributos (cor, tamanho). Máx. 150 caracteres.
  const partes = [item.titulo];
  if (item.cor && !item.titulo.toLowerCase().includes(item.cor.toLowerCase())) partes.push(item.cor);
  if (item.tamanho) partes.push(`Tam. ${item.tamanho}`);
  return partes.join(' - ').slice(0, 150);
}

export function gerarItemXml(item: ItemFeed, opcoes: OpcoesFeed): string {
  const link = `${opcoes.urlLoja}/produto/${item.slug}?variante=${encodeURIComponent(item.sku)}`;
  const descricao = textoPuro(item.descricaoHtml).slice(0, 5000) || item.titulo;
  const [imagemPrincipal, ...adicionais] = item.imagens;
  const disponivel = item.estoquePublicado > 0;
  const temPromo = item.precoPromocional && item.precoPromocional < item.preco;

  let xml = '    <item>\n';
  xml += tag('g:id', item.sku);
  xml += tag('g:item_group_id', item.skuPai);
  xml += tag('g:title', montarTituloFeed(item));
  xml += tag('g:description', descricao);
  xml += tag('g:link', link);
  xml += tag('g:image_link', imagemPrincipal);
  for (const img of adicionais.slice(0, 10)) xml += tag('g:additional_image_link', img);
  xml += tag('g:availability', disponivel ? 'in_stock' : 'out_of_stock');
  xml += tag('g:price', precoGoogle(item.preco));
  if (temPromo) xml += tag('g:sale_price', precoGoogle(item.precoPromocional!));
  xml += tag('g:condition', 'new');
  xml += tag('g:brand', item.marca);
  if (item.gtin) xml += tag('g:gtin', item.gtin);
  else xml += tag('g:identifier_exists', 'no');
  xml += tag('g:mpn', item.sku);
  xml += tag('g:color', item.cor);
  xml += tag('g:size', item.tamanho);
  xml += tag('g:size_system', 'BR');
  xml += tag('g:gender', item.genero);
  xml += tag('g:age_group', item.faixaEtaria ?? 'adult');
  xml += tag('g:material', item.material);
  xml += tag('g:google_product_category', item.categoriaGoogle);
  xml += tag('g:product_type', item.categoriaLoja);

  // Frete: grátis acima do limite (preço final), senão valor padrão
  if (opcoes.freteValorPadrao !== undefined) {
    const precoFinal = temPromo ? item.precoPromocional! : item.preco;
    const gratis = opcoes.freteGratisAcimaDe !== undefined && precoFinal >= opcoes.freteGratisAcimaDe;
    xml += '      <g:shipping>\n';
    xml += '        <g:country>BR</g:country>\n';
    xml += `        <g:price>${precoGoogle(gratis ? 0 : opcoes.freteValorPadrao)}</g:price>\n`;
    xml += '      </g:shipping>\n';
  }
  xml += '    </item>\n';
  return xml;
}

export function gerarFeedGoogle(itens: ItemFeed[], opcoes: OpcoesFeed): string {
  const validos = itens.filter((i) => i.imagens.length > 0 && i.preco > 0);
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n' +
    '  <channel>\n' +
    `    <title>${escaparXml(opcoes.nomeLoja)}</title>\n` +
    `    <link>${escaparXml(opcoes.urlLoja)}</link>\n` +
    `    <description>Catálogo ${escaparXml(opcoes.nomeLoja)} — atualizado em ${new Date().toISOString()}</description>\n` +
    validos.map((i) => gerarItemXml(i, opcoes)).join('') +
    '  </channel>\n' +
    '</rss>\n'
  );
}
