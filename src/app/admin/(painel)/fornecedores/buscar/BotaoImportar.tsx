'use client';

import { useActionState } from 'react';
import { importarDaBusca } from '../../acoes';

export default function BotaoImportar({ plataforma, id, enviaDoBrasil }: { plataforma: string; id: string; enviaDoBrasil: boolean | null }) {
  const [estado, acao, enviando] = useActionState(importarDaBusca, null);
  if (estado?.ok) return <a href="/admin/produtos" className="adm-ok">✓ Importado — ver em Produtos</a>;
  return (
    <form action={acao}>
      <input type="hidden" name="plataforma" value={plataforma} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="envia_do_brasil" value={enviaDoBrasil === null ? '' : String(enviaDoBrasil)} />
      <button className="adm-botao adm-botao-primario" disabled={enviando}>{enviando ? 'Importando…' : 'Importar produto'}</button>
      {estado && !estado.ok && <p className="adm-erro">{estado.mensagem}</p>}
    </form>
  );
}
