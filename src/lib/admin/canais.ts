/**
 * Catálogo de canais e integrações exibido em /admin/canais.
 * "Conectado" significa que as variáveis de ambiente do canal estão preenchidas na Vercel.
 */

export type TipoCanal = 'marketplace' | 'hub' | 'infoproduto' | 'afiliado' | 'fornecedor';

export interface CanalIntegracao {
  codigo: string;
  nome: string;
  tipo: TipoCanal;
  como: string;          // como a integração funciona
  requisitos: string;    // o que o dono precisa providenciar
  variaveis: string[];   // variáveis de ambiente que ativam o canal
  viaHub: boolean;       // pode ser ligado pelo hub (Bling/Tiny/Magis5) sem integração própria
}

export const CANAIS: CanalIntegracao[] = [
  {
    codigo: 'hub', nome: 'Hub de marketplaces (Bling, Tiny ou Magis5)', tipo: 'hub',
    como: 'Uma conexão só publica produtos, sincroniza estoque e preço e recebe pedidos de vários marketplaces ao mesmo tempo.',
    requisitos: 'Conta no hub escolhido e aplicativo de API criado no painel dele.',
    variaveis: ['HUB_PROVEDOR', 'HUB_CLIENT_ID', 'HUB_CLIENT_SECRET'], viaHub: false,
  },
  {
    codigo: 'mercado_livre', nome: 'Mercado Livre', tipo: 'marketplace',
    como: 'API oficial (OAuth): anúncios, estoque, preço, perguntas e pedidos.',
    requisitos: 'Conta de vendedor + aplicativo em developers.mercadolivre.com.br.',
    variaveis: ['ML_CLIENT_ID', 'ML_CLIENT_SECRET'], viaHub: true,
  },
  {
    codigo: 'shopee', nome: 'Shopee', tipo: 'marketplace',
    como: 'Shopee Open Platform: produtos, estoque e pedidos.',
    requisitos: 'Conta de vendedor + cadastro aprovado como parceiro na Open Platform.',
    variaveis: ['SHOPEE_PARTNER_ID', 'SHOPEE_PARTNER_KEY'], viaHub: true,
  },
  {
    codigo: 'amazon', nome: 'Amazon', tipo: 'marketplace',
    como: 'Selling Partner API (SP-API): catálogo, estoque e pedidos.',
    requisitos: 'Plano de vendedor Profissional + registro de desenvolvedor no Seller Central.',
    variaveis: ['AMAZON_SP_CLIENT_ID', 'AMAZON_SP_CLIENT_SECRET', 'AMAZON_SP_REFRESH_TOKEN'], viaHub: true,
  },
  {
    codigo: 'magalu', nome: 'Magazine Luiza', tipo: 'marketplace',
    como: 'API do Magalu Marketplace (ou pelo hub, que é o caminho mais comum).',
    requisitos: 'Cadastro aprovado como parceiro Magalu.',
    variaveis: ['MAGALU_CLIENT_ID', 'MAGALU_CLIENT_SECRET'], viaHub: true,
  },
  {
    codigo: 'tiktok_shop', nome: 'TikTok Shop', tipo: 'marketplace',
    como: 'TikTok Shop Partner API: produtos, estoque e pedidos + vitrine nos vídeos.',
    requisitos: 'Conta no TikTok Shop Seller Center (Brasil) + app no Partner Center.',
    variaveis: ['TIKTOK_SHOP_APP_KEY', 'TIKTOK_SHOP_APP_SECRET'], viaHub: true,
  },
  {
    codigo: 'aliexpress', nome: 'AliExpress', tipo: 'fornecedor',
    como: 'Usado como fornecedor (importar produtos e fazer pedidos) ou como afiliado. Vender dentro dele exige o programa de vendedores locais.',
    requisitos: 'Conta no AliExpress Open Platform (dropshipping) ou no programa de afiliados.',
    variaveis: ['ALIEXPRESS_APP_KEY', 'ALIEXPRESS_APP_SECRET'], viaHub: false,
  },
  {
    codigo: 'temu', nome: 'Temu', tipo: 'marketplace',
    como: 'Não há API aberta para vendedores brasileiros; a entrada é por convite do programa de vendedores locais, com cadastro pelo painel da própria Temu.',
    requisitos: 'Aprovação no programa de vendedores da Temu.',
    variaveis: [], viaHub: false,
  },
  {
    codigo: 'hotmart', nome: 'Hotmart', tipo: 'infoproduto',
    como: 'Para produtos digitais (cursos, e-books). Webhook de vendas e links de afiliado.',
    requisitos: 'Conta Hotmart como produtor ou afiliado.',
    variaveis: ['HOTMART_CLIENT_ID', 'HOTMART_CLIENT_SECRET'], viaHub: false,
  },
  {
    codigo: 'monetizze', nome: 'Monetizze', tipo: 'infoproduto',
    como: 'Produtos digitais e físicos como produtor ou afiliado; postback de vendas.',
    requisitos: 'Conta Monetizze.',
    variaveis: ['MONETIZZE_TOKEN'], viaHub: false,
  },
  {
    codigo: 'kiwify', nome: 'Kiwify', tipo: 'infoproduto',
    como: 'Produtos digitais; webhook de vendas e área de afiliados.',
    requisitos: 'Conta Kiwify.',
    variaveis: ['KIWIFY_TOKEN'], viaHub: false,
  },
  {
    codigo: 'eduzz', nome: 'Eduzz', tipo: 'infoproduto',
    como: 'Produtos digitais; API e webhook de vendas.',
    requisitos: 'Conta Eduzz.',
    variaveis: ['EDUZZ_API_KEY'], viaHub: false,
  },
  {
    codigo: 'booking', nome: 'Booking.com', tipo: 'afiliado',
    como: 'Programa de afiliados de hospedagem: você ganha comissão por reservas feitas pelos seus links. Não vende produtos da loja.',
    requisitos: 'Aprovação no Booking.com Affiliate Partner Programme.',
    variaveis: ['BOOKING_AFFILIATE_ID'], viaHub: false,
  },
  {
    codigo: 'lomadee', nome: 'Lomadee', tipo: 'afiliado',
    como: 'Rede de afiliados brasileira: comissão por vendas de lojas parceiras pelos seus links.',
    requisitos: 'Cadastro aprovado na Lomadee.',
    variaveis: ['LOMADEE_SOURCE_ID', 'LOMADEE_TOKEN'], viaHub: false,
  },
  {
    codigo: 'awin', nome: 'Awin', tipo: 'afiliado',
    como: 'Rede de afiliados internacional com lojas brasileiras; comissão por venda.',
    requisitos: 'Cadastro de publisher aprovado na Awin.',
    variaveis: ['AWIN_PUBLISHER_ID', 'AWIN_API_TOKEN'], viaHub: false,
  },
];

export const ROTULO_TIPO: Record<TipoCanal, string> = {
  marketplace: 'Marketplace',
  hub: 'Hub',
  infoproduto: 'Produto digital',
  afiliado: 'Afiliado',
  fornecedor: 'Fornecedor',
};

export function statusCanal(c: CanalIntegracao): 'conectado' | 'parcial' | 'pendente' | 'manual' {
  if (!c.variaveis.length) return 'manual';
  const preenchidas = c.variaveis.filter((v) => Boolean(process.env[v])).length;
  if (preenchidas === c.variaveis.length) return 'conectado';
  return preenchidas ? 'parcial' : 'pendente';
}
