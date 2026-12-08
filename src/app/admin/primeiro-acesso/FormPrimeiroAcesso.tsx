'use client';

import { useState } from 'react';

export default function FormPrimeiroAcesso({ recuperar = false }: { recuperar?: boolean }) {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ segredo: string; link: string } | null>(null);

  async function criar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(null);
    const dados = Object.fromEntries(new FormData(e.currentTarget));
    if (dados.senha !== dados.confirmar) return setErro('As senhas não conferem.');
    setEnviando(true);
    try {
      const resp = await fetch(recuperar ? '/api/admin/recuperar-acesso' : '/api/admin/primeiro-acesso', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dados),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) return setErro(json.erro ?? 'Não foi possível criar o acesso. Abra /admin/instalar para conferir o banco de dados.');
      setResultado({ segredo: json.segredo, link: json.link });
    } catch {
      setErro('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setEnviando(false);
    }
  }

  if (resultado) {
    const grupos = resultado.segredo.match(/.{1,4}/g)?.join(' ');
    return (
      <div className="adm-sucesso">
        <p><strong>{recuperar ? 'Acesso recuperado!' : 'Acesso criado!'}</strong> Agora configure o código de 6 dígitos:</p>
        <ol>
          <li>Instale o <strong>Google Authenticator</strong> (ou Microsoft Authenticator) no celular.</li>
          <li>Toque em <strong>+</strong> → <strong>Inserir chave de configuração</strong>.</li>
          <li>Nome da conta: <em>Brezzo Shop</em>. Chave:</li>
        </ol>
        <code className="adm-segredo">{grupos}</code>
        <p className="adm-sutil">
          Guarde essa chave num lugar seguro: ela não será mostrada de novo. No celular, você também pode abrir
          este <a href={resultado.link}>link de cadastro</a>.
        </p>
        <a href="/admin/login" className="adm-botao adm-botao-primario adm-botao-largo">Ir para o login</a>
      </div>
    );
  }

  return (
    <form className="adm-form" onSubmit={criar}>
      <label>Chave de instalação (ADMIN_TOKEN)<input name="chave" type="password" required /></label>
      {!recuperar && <label>Seu nome<input name="nome" required autoComplete="name" /></label>}
      <label>E-mail<input name="email" type="email" required autoComplete="username" /></label>
      <label>{recuperar ? 'Nova senha' : 'Senha'} (mínimo 12 caracteres)<input name="senha" type="password" required minLength={12} autoComplete="new-password" /></label>
      <label>Confirmar senha<input name="confirmar" type="password" required minLength={12} autoComplete="new-password" /></label>
      {erro && <p className="adm-erro" role="alert">{erro}</p>}
      <button className="adm-botao adm-botao-primario adm-botao-largo" disabled={enviando}>
        {enviando ? 'Enviando…' : recuperar ? 'Gerar novo código' : 'Criar acesso'}
      </button>
    </form>
  );
}
