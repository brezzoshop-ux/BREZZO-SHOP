import { NextRequest, NextResponse } from 'next/server';
import { cronAutorizado } from '@/lib/cron';
import { executarRadar } from '@/services/radar-oportunidades';

/** GET /api/cron/oportunidades — radar diário, chamado pelo agendador da Vercel (vercel.json). */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAutorizado(req)) return NextResponse.json({ erro: 'Acesso não autorizado.' }, { status: 401 });
  const resultado = await executarRadar();
  return NextResponse.json(resultado, { status: resultado.erro ? 500 : 200 });
}
