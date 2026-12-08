import { NextRequest, NextResponse } from 'next/server';
import { consultar } from '@/lib/db';
import { adminDaSessao } from '@/lib/admin/sessao';
import { etiquetaML } from '@/services/marketplaces/mercado-livre';

/** GET /api/admin/mercado-livre/etiqueta?pedido=ID — etiqueta (PDF) do Mercado Envios para mandar ao fornecedor. */
export async function GET(req: NextRequest) {
  const admin = await adminDaSessao();
  if (!admin || !['dono', 'operador'].includes(admin.papel)) {
    return NextResponse.json({ erro: 'Acesso não autorizado.' }, { status: 401 });
  }
  const pedidoId = req.nextUrl.searchParams.get('pedido') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(pedidoId)) return NextResponse.json({ erro: 'Pedido inválido.' }, { status: 400 });
  const [envio] = await consultar<{ id_externo: string; numero: string }>(
    `SELECT e.id_externo, p.numero FROM envios e JOIN pedidos p ON p.id = e.pedido_id
      WHERE e.pedido_id = $1 AND p.canal = 'mercado_livre' AND e.id_externo IS NOT NULL LIMIT 1`, [pedidoId]);
  if (!envio) return NextResponse.json({ erro: 'Este pedido não tem envio do Mercado Livre.' }, { status: 404 });
  try {
    const pdf = await etiquetaML(envio.id_externo);
    return new NextResponse(pdf, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="etiqueta-pedido-${envio.numero}.pdf"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (erro) {
    return new NextResponse(`Não foi possível baixar a etiqueta: ${(erro as Error).message}`, {
      status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}
