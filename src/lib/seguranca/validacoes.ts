import { createHash } from 'node:crypto';

/** Validações de dados do comprador (sem dependências externas). */

export const somenteDigitos = (s: string) => (s ?? '').replace(/\D/g, '');

export function cpfValido(cpf: string): boolean {
  const d = somenteDigitos(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (base: string, pesoInicial: number) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (pesoInicial - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return calc(d.slice(0, 9), 10) === Number(d[9]) && calc(d.slice(0, 10), 11) === Number(d[10]);
}

/** Celular BR: DDD válido (11–99) + 9 dígitos começando com 9. */
export function celularValido(tel: string): boolean {
  let d = somenteDigitos(tel);
  if (d.startsWith('55') && d.length === 13) d = d.slice(2);
  return /^[1-9][1-9]9\d{8}$/.test(d);
}

export function emailValido(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test((email ?? '').trim());
}

// Domínios de e-mail temporário mais usados em fraude (ampliar com o tempo)
const DOMINIOS_DESCARTAVEIS = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org',
  'yopmail.com', 'trashmail.com', 'getnada.com', 'sharklasers.com', 'dispostable.com',
  'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'emailondeck.com', 'mohmal.com',
]);
export function emailDescartavel(email: string): boolean {
  const dominio = (email ?? '').split('@')[1]?.toLowerCase().trim();
  return !!dominio && DOMINIOS_DESCARTAVEIS.has(dominio);
}

/** Normaliza e gera SHA-256 (usado em listas de bloqueio e no Meta CAPI/TikTok). */
export function hashSeguro(valor: string, tipo: 'cpf' | 'email' | 'telefone' | 'outro' = 'outro'): string {
  let v = (valor ?? '').trim().toLowerCase();
  if (tipo === 'cpf') v = somenteDigitos(v);
  if (tipo === 'telefone') {
    v = somenteDigitos(v);
    if (!v.startsWith('55')) v = '55' + v;
  }
  return createHash('sha256').update(v).digest('hex');
}

/** Primeiro nome do comprador bate com o nome impresso no cartão? (comparação tolerante) */
export function nomesCompativeis(nomeCliente: string, nomeCartao: string): boolean {
  const limpar = (s: string) =>
    (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/).filter((p) => p.length > 2);
  const a = new Set(limpar(nomeCliente));
  return limpar(nomeCartao).some((p) => a.has(p));
}
