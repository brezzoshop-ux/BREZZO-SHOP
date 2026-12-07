import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { executarRadar } from '@/services/radar-oportunidades';

/**
 * GET /api/cron/oportunidades — chamado pelo agendador da Vercel (vercel.json).
 * A Vercel envia "Authorization: Bearer <CRON_SECRET>".
 */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  const enviado = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!segredo || enviado.length !== segredo.length || !timingSafeEqual(Buffer.from(enviado), Buffer.from(segredo))) {
    return NextResponse.json({ erro: 'Acesso não autorizado.' }, { status: 401 });
  }
  const resultado = await executarRadar();
  return NextResponse.json(resultado, { status: resultado.erro ? 500 : 200 });
}
