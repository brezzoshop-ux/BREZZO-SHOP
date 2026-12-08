import { NextRequest, NextResponse } from 'next/server';
import { cronAutorizado } from '@/lib/cron';
import { importarPedidosML, mercadoLivreConectado, sincronizarAnunciosML } from '@/services/marketplaces/mercado-livre';

/**
 * GET /api/cron/mercado-livre — roda depois da atualização dos fornecedores:
 * envia preço e estoque novos aos anúncios e confere as vendas dos últimos 3 dias
 * (as vendas chegam na hora pela notificação; isto é a rede de segurança).
 */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAutorizado(req)) return NextResponse.json({ erro: 'Acesso não autorizado.' }, { status: 401 });
  if (!(await mercadoLivreConectado())) return NextResponse.json({ ignorado: 'Mercado Livre não conectado.' });
  const anuncios = await sincronizarAnunciosML().catch((e) => ({ erro: (e as Error).message }));
  const pedidos = await importarPedidosML().catch((e) => ({ erro: (e as Error).message }));
  return NextResponse.json({ anuncios, pedidos });
}
