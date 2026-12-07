/**
 * Cria o primeiro usuário do painel (dono) com senha + 2FA.
 *   node --experimental-strip-types scripts/criar-admin.ts "Seu Nome" email@dominio.com "senha-com-12+-caracteres"
 * Mostra o link otpauth:// — cole num gerador de QR Code ou digite o segredo no app autenticador.
 */
import pg from 'pg';
import { gerarHashSenha, gerarSegredoTotp, urlCadastroTotp } from '../src/lib/seguranca/admin-auth.ts';

const [nome, email, senha] = process.argv.slice(2);
if (!nome || !email || !senha) {
  console.error('Uso: criar-admin.ts "Nome" email senha');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? undefined : { rejectUnauthorized: false } });
const segredo = gerarSegredoTotp();
await pool.query(
  `INSERT INTO usuarios_admin (nome, email, senha_hash, totp_segredo, papel) VALUES ($1,$2,$3,$4,'dono')`,
  [nome, email, await gerarHashSenha(senha), segredo],
);
console.log('Usuário criado.');
console.log('Segredo 2FA (guarde em local seguro):', segredo);
console.log('Link para o app autenticador:', urlCadastroTotp(email, segredo));
await pool.end();
