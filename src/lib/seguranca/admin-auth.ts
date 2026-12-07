import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

/**
 * Login do painel administrativo: senha com scrypt + código de 6 dígitos (TOTP)
 * do Google Authenticator / Authy / Microsoft Authenticator.
 * Sem dependências externas.
 */
const scrypt = promisify(scryptCb) as (s: string, sal: Buffer, n: number) => Promise<Buffer>;

export async function gerarHashSenha(senha: string): Promise<string> {
  if (senha.length < 12) throw new Error('A senha do painel precisa ter pelo menos 12 caracteres.');
  const sal = randomBytes(16);
  const hash = await scrypt(senha, sal, 64);
  return `${sal.toString('hex')}$${hash.toString('hex')}`;
}

export async function conferirSenha(senha: string, armazenado: string): Promise<boolean> {
  const [salHex, hashHex] = armazenado.split('$');
  if (!salHex || !hashHex) return false;
  const hash = await scrypt(senha, Buffer.from(salHex, 'hex'), 64);
  const esperado = Buffer.from(hashHex, 'hex');
  return hash.length === esperado.length && timingSafeEqual(hash, esperado);
}

// ---------- TOTP (RFC 6238) ----------
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function gerarSegredoTotp(): string {
  const bytes = randomBytes(20);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let saida = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) saida += BASE32[parseInt(bits.slice(i, i + 5), 2)];
  return saida;
}

function base32ParaBuffer(s: string): Buffer {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) {
    const v = BASE32.indexOf(c);
    if (v < 0) throw new Error('Segredo TOTP inválido.');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function codigoTotp(segredo: string, instante = Date.now(), passo = 30): string {
  const contador = Math.floor(instante / 1000 / passo);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(contador));
  const hmac = createHmac('sha1', base32ParaBuffer(segredo)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const num = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return num.toString().padStart(6, '0');
}

/** Aceita o código atual e o anterior/seguinte (relógio do celular adiantado/atrasado). */
export function conferirTotp(segredo: string, codigo: string, instante = Date.now()): boolean {
  const limpo = (codigo ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(limpo)) return false;
  return [-1, 0, 1].some((j) => codigoTotp(segredo, instante + j * 30_000) === limpo);
}

/** Link para cadastrar no app autenticador (gere um QR Code com ele no painel). */
export function urlCadastroTotp(email: string, segredo: string): string {
  return `otpauth://totp/Brezzo%20Shop:${encodeURIComponent(email)}?secret=${segredo}&issuer=Brezzo%20Shop`;
}

// ---------- Sessão ----------
export function novoTokenSessao(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token).digest('hex') };
}
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Regras de bloqueio por tentativas: 5 erros → 15 min bloqueado. */
export const MAX_TENTATIVAS_LOGIN = 5;
export const MINUTOS_BLOQUEIO_LOGIN = 15;
export const HORAS_SESSAO = 12;
