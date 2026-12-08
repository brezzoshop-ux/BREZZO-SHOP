import FormInstalar from './FormInstalar';

export const metadata = { title: 'Instalação' };

export default function PaginaInstalar() {
  return (
    <main className="adm-auth">
      <div className="adm-auth-cartao adm-instalar">
        <a href="/" className="adm-logo">BREZZO<span>®</span></a>
        <h1>Instalação</h1>
        <p className="adm-sutil">
          Confere as configurações da Vercel e cria as tabelas do banco de dados, sem precisar abrir o Neon.
          Use a <strong>chave de instalação</strong> (variável <code>ADMIN_TOKEN</code>). Pode rodar quantas vezes quiser:
          só o que falta é aplicado.
        </p>
        <FormInstalar />
      </div>
    </main>
  );
}
