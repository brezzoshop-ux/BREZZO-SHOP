/**
 * Cliente de IA compatível com a API OpenAI (Groq e OpenAI usam o mesmo formato).
 * Estratégia de custo: Groq como provedor principal (rápido e barato);
 * OpenAI como reserva automática se o Groq falhar.
 */

import { obterConfig } from '@/lib/config';

export interface MensagemIA {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface RespostaIA<T> {
  dados: T;
  provedor: string;
  modelo: string;
  tokensEntrada: number;
  tokensSaida: number;
  duracaoMs: number;
}

interface Provedor {
  nome: 'groq' | 'openai';
  baseUrl: string;
  chave: string | null;
  modelo: string;
}

async function provedoresConfigurados(): Promise<Provedor[]> {
  const lista: Provedor[] = [
    {
      nome: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      chave: await obterConfig('GROQ_API_KEY'),
      modelo: process.env.GROQ_MODELO ?? 'llama-3.3-70b-versatile',
    },
    {
      nome: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      chave: await obterConfig('OPENAI_API_KEY'),
      modelo: process.env.OPENAI_MODELO ?? 'gpt-4o-mini',
    },
  ];
  const principal = process.env.IA_PROVEDOR_PRINCIPAL ?? 'groq';
  return lista
    .filter((p) => p.chave)
    .sort((a, b) => (a.nome === principal ? -1 : b.nome === principal ? 1 : 0));
}

/** Chama a IA pedindo JSON e devolve o objeto já interpretado. */
export async function gerarJson<T>(
  mensagens: MensagemIA[],
  opcoes: { temperatura?: number; maxTokens?: number } = {},
): Promise<RespostaIA<T>> {
  const provedores = await provedoresConfigurados();
  if (!provedores.length) {
    throw new Error('Nenhuma chave de IA configurada. Defina GROQ_API_KEY ou OPENAI_API_KEY.');
  }

  const erros: string[] = [];
  for (const p of provedores) {
    const inicio = Date.now();
    try {
      const resp = await fetch(`${p.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${p.chave}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: p.modelo,
          messages: mensagens,
          temperature: opcoes.temperatura ?? 0.7,
          max_tokens: opcoes.maxTokens ?? 2500,
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (!resp.ok) {
        const corpo = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${corpo.slice(0, 300)}`);
      }

      const json = await resp.json();
      const texto: string = json.choices?.[0]?.message?.content ?? '';
      const dados = JSON.parse(texto) as T;

      return {
        dados,
        provedor: p.nome,
        modelo: p.modelo,
        tokensEntrada: json.usage?.prompt_tokens ?? 0,
        tokensSaida: json.usage?.completion_tokens ?? 0,
        duracaoMs: Date.now() - inicio,
      };
    } catch (erro) {
      erros.push(`${p.nome}: ${(erro as Error).message}`);
      console.warn(`[IA] Provedor ${p.nome} falhou, tentando o próximo…`);
    }
  }
  throw new Error(`Todos os provedores de IA falharam. ${erros.join(' | ')}`);
}
