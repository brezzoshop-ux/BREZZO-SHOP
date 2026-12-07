'use client';

import { useActionState, useState } from 'react';
import {
  importarPlanilha, salvarFornecedor, sincronizarFornecedorAgora, type EstadoImportacao,
} from '../acoes';

function Resultado({ estado }: { estado: EstadoImportacao | null }) {
  if (!estado) return null;
  const r = estado.relatorio;
  return (
    <div className={estado.ok ? 'adm-faixa' : 'adm-erro'} role="status">
      <strong>{estado.mensagem}</strong>
      {r && (
        <>
          <p>
            {r.linhasLidas} linhas lidas · {r.produtosNovos} produtos novos · {r.produtosAtualizados} atualizados ·{' '}
            {r.variacoes} variações · {r.custoAlterado} com custo novo (preço recalculado) · {r.semEstoque} sem estoque
          </p>
          {r.erros.length > 0 && (
            <details>
              <summary>{r.erros.length} linha(s) com problema</summary>
              <ul>{r.erros.slice(0, 30).map((e) => <li key={e}>{e}</li>)}</ul>
            </details>
          )}
          {r.produtosNovos > 0 && (
            <p>Os produtos novos entram como <strong>rascunho</strong>. Vá em <a href="/admin/produtos">Produtos</a> para gerar o texto com IA e ativar.</p>
          )}
        </>
      )}
    </div>
  );
}

export function FormImportar({ fornecedores }: { fornecedores: { id: string; nome: string }[] }) {
  const [estado, acao, enviando] = useActionState(importarPlanilha, null);
  // Controlado: o React limpa o formulário depois de cada envio, e o fornecedor escolhido deve continuar
  const [fornecedorId, setFornecedorId] = useState(fornecedores.length === 1 ? fornecedores[0].id : '');
  return (
    <form action={acao} className="adm-form">
      <label>
        Fornecedor
        <select name="fornecedor_id" required value={fornecedorId} onChange={(e) => setFornecedorId(e.target.value)}>
          <option value="" disabled>Escolha…</option>
          {fornecedores.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </select>
      </label>
      <label>
        Planilha do fornecedor (.csv)
        <input type="file" name="arquivo" accept=".csv,text/csv,.txt" required />
      </label>
      <p className="adm-sutil">
        No Excel ou Google Planilhas: Arquivo → Salvar como / Fazer download → CSV. Colunas mínimas: <code>nome</code> e{' '}
        <code>custo</code>. Recomendadas: <code>sku</code>, <code>cor</code>, <code>tamanho</code>, <code>estoque</code>,{' '}
        <code>categoria</code>, <code>imagens</code>.
      </p>
      <button className="adm-botao adm-botao-primario" disabled={enviando}>{enviando ? 'Importando…' : 'Importar e calcular preços'}</button>
      <Resultado estado={estado} />
    </form>
  );
}

interface DadosFornecedor {
  id: string; nome: string; cnpj: string | null; contato: string | null; whatsapp: string | null;
  email: string | null; uf: string | null; prazo: number; feed_url: string | null;
}

export function FormFornecedor({ fornecedor }: { fornecedor?: DadosFornecedor }) {
  const [estado, acao, enviando] = useActionState(salvarFornecedor, null);
  const f = fornecedor;
  return (
    <form action={acao} className="adm-form adm-form-grade">
      {f && <input type="hidden" name="id" value={f.id} />}
      <label className="largo">Nome<input name="nome" required defaultValue={f?.nome} /></label>
      <label>CNPJ<input name="cnpj" defaultValue={f?.cnpj ?? ''} /></label>
      <label>Contato<input name="contato" defaultValue={f?.contato ?? ''} /></label>
      <label>WhatsApp<input name="whatsapp" inputMode="tel" defaultValue={f?.whatsapp ?? ''} placeholder="(11) 99999-9999" /></label>
      <label>E-mail<input name="email" type="email" defaultValue={f?.email ?? ''} /></label>
      <label>UF de envio<input name="uf" maxLength={2} defaultValue={f?.uf ?? ''} placeholder="SP" /></label>
      <label>Dias para postar<input name="prazo" type="number" min={0} max={30} defaultValue={f?.prazo ?? 2} /></label>
      <label className="largo">
        Link do feed/catálogo CSV (opcional)
        <input name="feed_url" type="url" defaultValue={f?.feed_url ?? ''} placeholder="https://fornecedor.com.br/catalogo.csv" />
        <small className="adm-sutil">Com o link, custo e estoque são atualizados sozinhos todo dia.</small>
      </label>
      <button className="adm-botao adm-botao-primario largo" disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar fornecedor'}</button>
      {estado && <p className={`largo ${estado.ok ? 'adm-faixa' : 'adm-erro'}`}>{estado.mensagem}</p>}
    </form>
  );
}

export function BotaoSincronizar({ id }: { id: string }) {
  const [estado, acao, enviando] = useActionState(sincronizarFornecedorAgora, null);
  return (
    <form action={acao}>
      <input type="hidden" name="id" value={id} />
      <button className="adm-botao adm-botao-pequeno" disabled={enviando}>{enviando ? 'Sincronizando…' : 'Sincronizar agora'}</button>
      <Resultado estado={estado} />
    </form>
  );
}
