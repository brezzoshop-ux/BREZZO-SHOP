import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';

/** A Vercel chama os agendamentos com "Authorization: Bearer <CRON_SECRET>". */
export function cronAutorizado(req: NextRequest): boolean {
  const segredo = process.env.CRON_SECRET;
  const enviado = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  return Boolean(segredo) && enviado.length === segredo!.length && timingSafeEqual(Buffer.from(enviado), Buffer.from(segredo!));
}
