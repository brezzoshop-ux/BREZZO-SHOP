'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Chama a rota de IA existente (gera SEO + roteiros virais como rascunho). */
export default function BotaoGerarIA({ id }: { id: string }) {
  const router = useRouter();
  const [estado, setEstado] = useState<'parado' | 'gerando' | 'erro'>('parado');
  async function gerar() {
    setEstado('gerando');
    const resp = await fetch(`/api/ia/produtos/${id}/gerar-conteudo`, { method: 'POST' }).catch(() => null);
    if (!resp?.ok) return setEstado('erro');
    setEstado('parado');
    router.refresh();
  }
  return (
    <button onClick={gerar} disabled={estado === 'gerando'} className="adm-botao adm-botao-pequeno">
      {estado === 'gerando' ? 'Gerando…' : estado === 'erro' ? 'Falhou, tentar de novo' : '✨ Gerar com IA'}
    </button>
  );
}
