import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { obterConfig } from '@/lib/config';
import { salvarTokensML } from '@/services/marketplaces/mercado-livre';
import { trocarCodigoAliExpress, urlAutorizacaoAliExpress } from '@/services/plataformas/aliexpress';

/** Autorização OAuth das plataformas que exigem "Conectar conta" (Mercado Livre e AliExpress). */
export type PlataformaOAuth = 'mercado_livre' | 'aliexpress';
export const PLATAFORMAS_OAUTH: PlataformaOAuth[] = ['mercado_livre', 'aliexpress'];

export const novoEstado = () => randomBytes(24).toString('base64url');

export function urlRetorno(req: NextRequest, plataforma: PlataformaOAuth) {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? req.nextUrl.origin).replace(/\/$/, '');
  return `${base}/api/integracoes/${plataforma}/retorno`;
}

export async function urlAutorizacao(plataforma: PlataformaOAuth, retorno: string, estado: string): Promise<string> {
  if (plataforma === 'aliexpress') return urlAutorizacaoAliExpress(retorno, estado);
  const clientId = await obterConfig('ML_CLIENT_ID');
  if (!clientId) throw new Error('Cole o Client ID e o Client Secret do Mercado Livre antes de conectar.');
  return `https://auth.mercadolivre.com.br/authorization?${new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: retorno, state: estado,
  })}`;
}

export async function trocarCodigo(plataforma: PlataformaOAuth, codigo: string, retorno: string) {
  if (plataforma === 'aliexpress') return trocarCodigoAliExpress(codigo);
  const [clientId, clientSecret] = await Promise.all([obterConfig('ML_CLIENT_ID'), obterConfig('ML_CLIENT_SECRET')]);
  if (!clientId || !clientSecret) throw new Error('Client ID e Client Secret do Mercado Livre não configurados.');
  const resp = await fetch('https://api.mercadolibre.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code: codigo, redirect_uri: retorno }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    access_token?: string; refresh_token?: string; expires_in?: number; user_id?: number; message?: string;
  };
  if (!json.access_token || !json.refresh_token) throw new Error(`Mercado Livre recusou: ${json.message ?? `HTTP ${resp.status}`}`);
  await salvarTokensML(json);
}
