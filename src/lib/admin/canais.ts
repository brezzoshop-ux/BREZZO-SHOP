/**
 * Catálogo de canais e integrações exibido em /admin/canais.
 * "Conectado" significa que as variáveis de ambiente do canal estão preenchidas na Vercel.
 */

import { chavesPreenchidas } from '@/lib/config';

export type TipoCanal = 'marketplace' | 'hub' | 'infoproduto' | 'afiliado' | 'fornecedor' | 'sistema';

export interface CanalIntegracao {
  codigo: string;
  nome: string;
  tipo: TipoCanal;
  como: string;          // como a integração funciona
  requisitos: string;    // o que o dono precisa providenciar
  variaveis: string[];   // variáveis de ambiente que ativam o canal
  viaHub: boolean;       // pode ser ligado pelo hub (Bling/Tiny/Magis5) sem integração própria
  rotulos?: Record<string, string>; // nome amigável de cada chave no formulário
  publicas?: string[];   // chaves que não são segredo (ficam visíveis)
  oauth?: 'mercado_livre' | 'aliexpress'; // precisa do botão "Conectar conta"
  chaveConexao?: string; // chave que só existe depois de conectar a conta
  ondeConseguir?: string; // link para criar as chaves
}

export const CANAIS: CanalIntegracao[] = [
  {
    codigo: 'ia', nome: 'Inteligência artificial', tipo: 'sistema',
    como: 'Gera títulos, descrições e roteiros e avalia oportunidades. Basta uma das duas chaves (a Groq é mais barata).',
    requisitos: 'Chave em console.groq.com (ou platform.openai.com).',
    variaveis: ['GROQ_API_KEY', 'OPENAI_API_KEY'], viaHub: false,
    rotulos: { GROQ_API_KEY: 'Chave da Groq', OPENAI_API_KEY: 'Chave da OpenAI (opcional)' },
    ondeConseguir: 'https://console.groq.com/keys',
  },
  {
    codigo: 'ajustes_custo', nome: 'Ajustes de custo (dropshipping)', tipo: 'sistema',
    como: 'Usados para calcular o custo real dos produtos das plataformas. Em branco = valores padrão.',
    requisitos: 'Opcional. Padrões: dólar do dia, 45% de impostos de importação e 10 unidades quando a plataforma não informa estoque.',
    variaveis: ['COTACAO_USD', 'TAXA_IMPORTACAO_ESTIMADA', 'ESTOQUE_PADRAO_PLATAFORMA'], viaHub: false,
    rotulos: { COTACAO_USD: 'Dólar fixo (ex.: 5.60)', TAXA_IMPORTACAO_ESTIMADA: 'Impostos de importação (ex.: 0.45 = 45%)', ESTOQUE_PADRAO_PLATAFORMA: 'Estoque padrão' },
    publicas: ['COTACAO_USD', 'TAXA_IMPORTACAO_ESTIMADA', 'ESTOQUE_PADRAO_PLATAFORMA'],
  },
  {
    codigo: 'hub', nome: 'Hub de marketplaces (Bling, Tiny ou Magis5)', tipo: 'hub',
    como: 'Uma conexão só publica produtos, sincroniza estoque e preço e recebe pedidos de vários marketplaces ao mesmo tempo.',
    requisitos: 'Conta no hub escolhido e aplicativo de API criado no painel dele.',
    variaveis: ['HUB_PROVEDOR', 'HUB_CLIENT_ID', 'HUB_CLIENT_SECRET'], viaHub: false,
  },
  {
    codigo: 'mercado_livre', nome: 'Mercado Livre', tipo: 'marketplace',
    como: 'Integração direta: publica anúncios com variações, mantém preço e estoque em dia e traz as vendas para Pedidos (com a etiqueta do Mercado Envios).',
    requisitos: 'Conta de vendedor + aplicativo em developers.mercadolivre.com.br. No app: URL de retorno /api/integracoes/mercado_livre/retorno e notificações em /api/webhooks/mercado-livre (tópico orders_v2).',
    variaveis: ['ML_CLIENT_ID', 'ML_CLIENT_SECRET'], viaHub: true,
    rotulos: { ML_CLIENT_ID: 'Client ID (App ID)', ML_CLIENT_SECRET: 'Client Secret' }, publicas: ['ML_CLIENT_ID'],
    oauth: 'mercado_livre', chaveConexao: 'ML_REFRESH_TOKEN', ondeConseguir: 'https://developers.mercadolivre.com.br/devcenter',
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
    codigo: 'cj', nome: 'CJ Dropshipping', tipo: 'fornecedor',
    como: 'Fornecedor de dropshipping com armazém no Brasil e na China: você busca produtos no painel, importa com um clique e a CJ envia direto ao cliente.',
    requisitos: 'Cadastro grátis em cjdropshipping.com → Authorization → API → gerar a API Key.',
    variaveis: ['CJ_API_KEY'], viaHub: false, rotulos: { CJ_API_KEY: 'API Key' },
    ondeConseguir: 'https://cjdropshipping.com',
  },
  {
    codigo: 'aliexpress', nome: 'AliExpress', tipo: 'fornecedor',
    como: 'Busca produtos e lojas avaliadas do AliExpress (inclusive com envio do Brasil) e importa com um clique.',
    requisitos: 'Conta no AliExpress Open Platform (perfil Dropshipping) → criar app → App Key e App Secret → depois clicar em Conectar.',
    variaveis: ['ALIEXPRESS_APP_KEY', 'ALIEXPRESS_APP_SECRET'], viaHub: false,
    rotulos: { ALIEXPRESS_APP_KEY: 'App Key', ALIEXPRESS_APP_SECRET: 'App Secret' }, publicas: ['ALIEXPRESS_APP_KEY'],
    oauth: 'aliexpress', chaveConexao: 'ALIEXPRESS_REFRESH_TOKEN', ondeConseguir: 'https://openservice.aliexpress.com',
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
  sistema: 'Sistema',
};

export type StatusCanal = 'conectado' | 'parcial' | 'pendente' | 'manual' | 'falta_conectar';

/** Status de todos os canais de uma vez (chaves salvas no painel ou na Vercel). */
export async function statusCanais(): Promise<Record<string, StatusCanal>> {
  const todas = CANAIS.flatMap((c) => [...c.variaveis, ...(c.chaveConexao ? [c.chaveConexao] : [])]);
  const preenchidas = await chavesPreenchidas(todas);
  return Object.fromEntries(CANAIS.map((c) => {
    if (!c.variaveis.length) return [c.codigo, 'manual'];
    const n = c.variaveis.filter((v) => preenchidas.has(v)).length;
    // IA: basta uma chave; ajustes: opcionais
    if (c.codigo === 'ia') return [c.codigo, n ? 'conectado' : 'pendente'];
    if (c.codigo === 'ajustes_custo') return [c.codigo, n ? 'conectado' : 'manual'];
    if (n < c.variaveis.length) return [c.codigo, n ? 'parcial' : 'pendente'];
    if (c.chaveConexao && !preenchidas.has(c.chaveConexao)) return [c.codigo, 'falta_conectar'];
    return [c.codigo, 'conectado'];
  }));
}
