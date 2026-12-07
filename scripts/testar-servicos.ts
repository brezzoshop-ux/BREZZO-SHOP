/**
 * Teste rápido dos serviços puros (sem banco):
 *   node --experimental-strip-types scripts/testar-servicos.ts
 */
import { calcularPrecosMulticanal, type ConfigCanal, type RegraPrecificacao } from '../src/services/precificacao.ts';
import { aplicarTravaEstoque } from '../src/services/trava-estoque.ts';
import { gerarFeedGoogle } from '../src/services/feed-google.ts';

const canais: ConfigCanal[] = [
  { codigo: 'loja_propria', nome: 'Loja Própria', comissaoPadrao: 0, taxaPagamento: 0.0499, faixas: [] },
  { codigo: 'tiktok_shop', nome: 'TikTok Shop', comissaoPadrao: 0.06, taxaPagamento: 0, faixas: [{ precoMin: 0, precoMax: null, tarifaFixa: 4 }] },
  { codigo: 'shopee', nome: 'Shopee', comissaoPadrao: 0.14, taxaPagamento: 0, faixas: [{ precoMin: 0, precoMax: null, tarifaFixa: 4 }] },
  { codigo: 'amazon', nome: 'Amazon', comissaoPadrao: 0.14, taxaPagamento: 0, faixas: [{ precoMin: 0, precoMax: 79, tarifaFixa: 5.5 }, { precoMin: 79, precoMax: null, tarifaFixa: 0 }] },
  { codigo: 'mercado_livre', nome: 'Mercado Livre', comissaoPadrao: 0.13, taxaPagamento: 0, faixas: [{ precoMin: 0, precoMax: 79, tarifaFixa: 6.5 }, { precoMin: 79, precoMax: null, tarifaFixa: 0 }] },
];
const global: RegraPrecificacao = {
  aliquotaImpostos: 0.06, verbaAds: 0.1, reservaDevolucao: 0.03, custoFreteMedio: 0,
  custoEmbalagem: 1.5, margemLiquidaAlvo: 0.15, arredondamentoFinal: 0.9,
};
const porCanal = {
  loja_propria: { verbaAds: 0.15, custoFreteMedio: 12 },
  mercado_livre: { verbaAds: 0.05, custoFreteMedio: 10, margemLiquidaAlvo: 0.12 },
  shopee: { verbaAds: 0.05, margemLiquidaAlvo: 0.12 },
  tiktok_shop: { verbaAds: 0.08, margemLiquidaAlvo: 0.12 },
  amazon: { verbaAds: 0.05, custoFreteMedio: 8, margemLiquidaAlvo: 0.12 },
};

let falhas = 0;
const confere = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('  ✗', msg); } else console.log('  ✓', msg); };

for (const custo of [29.9, 42.9, 89]) {
  console.log(`\nCusto no fornecedor: R$ ${custo.toFixed(2)}`);
  const res = calcularPrecosMulticanal(custo, canais, global, porCanal);
  console.table(res.map((r) => ({
    canal: r.nomeCanal, preco: r.precoSugerido, minimo: r.precoMinimoSemPrejuizo,
    'margem R$': r.margemLiquidaValor, 'margem %': (r.margemLiquidaPct * 100).toFixed(1),
    tarifa: r.detalhamento.tarifaFixa, alertas: r.alertas.length,
  })));
  for (const r of res) {
    const alvo = { ...global, ...(porCanal as any)[r.canal] }.margemLiquidaAlvo;
    confere(r.viavel && r.margemLiquidaPct >= alvo - 0.005, `${r.nomeCanal}: margem ${(r.margemLiquidaPct * 100).toFixed(1)}% ≥ alvo ${(alvo * 100).toFixed(0)}%`);
    confere(Math.round((r.precoSugerido % 1) * 100) === 90, `${r.nomeCanal}: preço termina em ,90`);
  }
}

console.log('\nTrava de estoque (60%, pausa < 3):');
const regra = { percentualPublicado: 0.6, estoqueMinimoPausa: 3, estoqueMaximoPublicado: 50 };
confere(aplicarTravaEstoque(100, regra).estoquePublicado === 50, '100 reais → 50 (teto)');
confere(aplicarTravaEstoque(10, regra).estoquePublicado === 6, '10 reais → 6');
confere(aplicarTravaEstoque(2, regra).pausar === true, '2 reais → pausa');
confere(aplicarTravaEstoque(3, regra).estoquePublicado === 1, '3 reais → 1');

console.log('\nFeed Google:');
const xml = gerarFeedGoogle([{
  variacaoId: '1', sku: 'BRZ-CROP-PTO-M', skuPai: 'BRZ-CROP', slug: 'cropped-canelado',
  titulo: 'Cropped Canelado Manga Longa Feminino', descricaoHtml: '<p>Tecido canelado & macio</p>',
  marca: 'Brezzo', cor: 'Preto', tamanho: 'M', genero: 'female', preco: 89.9, precoPromocional: 79.9,
  estoquePublicado: 6, imagens: ['https://cdn.brezzoshop.com.br/a.jpg', 'https://cdn.brezzoshop.com.br/b.jpg'],
}], { urlLoja: 'https://brezzoshop.com.br', nomeLoja: 'Brezzo Shop', freteGratisAcimaDe: 199, freteValorPadrao: 14.9 });
confere(xml.includes('<g:price>89.90 BRL</g:price>'), 'preço no formato do Google');
confere(xml.includes('<g:sale_price>79.90 BRL</g:sale_price>'), 'preço promocional');
confere(xml.includes('&amp; macio'), 'caracteres escapados');
confere(xml.includes('<g:availability>in_stock</g:availability>'), 'disponibilidade');
confere(xml.includes('<g:identifier_exists>no</g:identifier_exists>'), 'sem GTIN → identifier_exists=no');

console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nTodas as verificações passaram.');
process.exit(falhas ? 1 : 0);
