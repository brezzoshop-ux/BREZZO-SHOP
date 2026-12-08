import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { hashToken } from '@/lib/seguranca/admin-auth';

/** POST /api/admin/logout — encerra a sessão no banco e apaga o cookie. */
export async function POST(req: NextRequest) {
  const token = req.cookies.get('brezzo_sessao')?.value;
  if (token) await pool.query('DELETE FROM sessoes_admin WHERE token_hash = $1', [hashToken(token)]).catch(() => {});
  const resp = NextResponse.redirect(new URL('/admin/login', req.url), 303);
  resp.cookies.set('brezzo_sessao', '', { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return resp;
}
