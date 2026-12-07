/**
 * Testes do módulo de segurança (sem banco):
 *   node --experimental-strip-types scripts/testar-seguranca.ts
 */
import { createHmac } from 'node:crypto';
import { avaliarRisco, type SinaisRisco } from '../src/services/antifraude.ts';
import { cpfValido, celularValido, emailDescartavel, hashSeguro, nomesCompativeis } from '../src/lib/seguranca/validacoes.ts';
import { verificarAssinaturaMercadoPago } from '../src/lib/seguranca/assinaturas.ts';
import { codigoTotp, conferirTotp, gerarHashSenha, conferirSenha, gerarSegredoTotp } from '../src/lib/seguranca/admin-auth.ts';

let falhas = 0;
const confere = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('  ✗', msg); } else console.log('  ✓', msg); };

console.log('Validações:');
confere(cpfValido('529.982.247-25'), 'CPF válido aceito');
confere(!cpfValido('111.111.111-11'), 'CPF repetido recusado');
confere(!cpfValido('529.982.247-26'), 'CPF com dígito errado recusado');
confere(celularValido('(19) 99876-5432') && celularValido('+55 11 98765-4321'), 'celulares válidos');
confere(!celularValido('19 3232-1010'), 'telefone fixo recusado como celular');
confere(emailDescartavel('teste@mailinator.com') && !emailDescartavel('maria@gmail.com'), 'e-mail descartável detectado');
confere(hashSeguro('529.982.247-25', 'cpf') === hashSeguro('52998224725', 'cpf'), 'hash de CPF normalizado');
confere(nomesCompativeis('Maria Souza Lima', 'MARIA S LIMA') && !nomesCompativeis('Maria Souza', 'JOAO PEREIRA'), 'nome no cartão');

console.log('\nAntifraude:');
const base: SinaisRisco = {
  metodo: 'cartao_credito', valorTotal: 189.9, cpf: '529.982.247-25', email: 'maria@gmail.com',
  telefone: '19998765432', nomeCliente: 'Maria Souza', nomeCartao: 'MARIA SOUZA', paisIp: 'BR', horaLocal: 14,
  maiorQuantidadeMesmoItem: 1, minutosDesdeCriacaoConta: 120, emListaBloqueio: [], emListaConfiavel: false,
  pedidosEntreguesAntes: 0, ticketMedioLoja: 150, cartoesDistintos24h: 1, recusasUltimaHora: 0,
  cpfsDistintosMesmoDispositivo7d: 1, cpfsDistintosMesmoEndereco7d: 1,
};
const normal = avaliarRisco(base);
confere(normal.decisao === 'aprovar', `compra comum → aprovar (${normal.pontuacao} pts)`);

const testeCartao = avaliarRisco({ ...base, cartoesDistintos24h: 5, recusasUltimaHora: 4 });
confere(testeCartao.decisao === 'recusar', `teste de cartão → recusar (${testeCartao.pontuacao} pts)`);

const sinaisSuspeitos = { ...base, valorTotal: 890, email: 'x@yopmail.com', nomeCartao: 'JOAO PEREIRA' };
const suspeita = avaliarRisco(sinaisSuspeitos);
confere(suspeita.decisao === 'revisar', `valor alto + e-mail temporário + outro nome → revisar (${suspeita.pontuacao} pts)`);

const bloqueado = avaliarRisco({ ...base, emListaBloqueio: ['cpf'] });
confere(bloqueado.decisao === 'recusar' && bloqueado.pontuacao === 100, 'CPF em lista de bloqueio → recusar');

const pix = avaliarRisco({ ...sinaisSuspeitos, metodo: 'pix' });
confere(pix.pontuacao < suspeita.pontuacao, `Pix reduz o risco (${pix.pontuacao} pts)`);

const recorrente = avaliarRisco({ ...base, valorTotal: 600, pedidosEntreguesAntes: 3 });
confere(recorrente.decisao === 'aprovar', 'cliente recorrente com valor alto → aprovar');

const revenda = avaliarRisco({ ...base, maiorQuantidadeMesmoItem: 10, paisIp: 'NG', horaLocal: 3 });
confere(revenda.decisao !== 'aprovar', `10 unidades + IP exterior + madrugada → ${revenda.decisao} (${revenda.pontuacao} pts)`);

console.log('\nWebhook Mercado Pago:');
const segredo = 'segredo-de-teste';
const ts = String(Math.floor(Date.now() / 1000));
const v1 = createHmac('sha256', segredo).update(`id:123456;request-id:abc-1;ts:${ts};`).digest('hex');
confere(verificarAssinaturaMercadoPago({ xSignature: `ts=${ts},v1=${v1}`, xRequestId: 'abc-1', dataId: '123456', segredo }).valida, 'assinatura correta aceita');
confere(!verificarAssinaturaMercadoPago({ xSignature: `ts=${ts},v1=${v1}`, xRequestId: 'abc-1', dataId: '999999', segredo }).valida, 'pagamento trocado recusado');
confere(!verificarAssinaturaMercadoPago({ xSignature: null, xRequestId: 'abc-1', dataId: '123456', segredo }).valida, 'sem assinatura recusado');
const tsVelho = String(Math.floor(Date.now() / 1000) - 3600);
const v1Velho = createHmac('sha256', segredo).update(`id:123456;request-id:abc-1;ts:${tsVelho};`).digest('hex');
confere(!verificarAssinaturaMercadoPago({ xSignature: `ts=${tsVelho},v1=${v1Velho}`, xRequestId: 'abc-1', dataId: '123456', segredo }).valida, 'notificação antiga (replay) recusada');

console.log('\nLogin do painel:');
// Vetor oficial da RFC 6238 (SHA-1, T=59s → 94287082; 6 dígitos = 287082)
const segredoRfc = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
confere(codigoTotp(segredoRfc, 59_000) === '287082', 'TOTP bate com o vetor da RFC 6238');
const s2 = gerarSegredoTotp();
confere(conferirTotp(s2, codigoTotp(s2)) && !conferirTotp(s2, '000000'), 'código 2FA atual aceito, errado recusado');
const hash = await gerarHashSenha('senha-forte-brezzo-2026');
confere(await conferirSenha('senha-forte-brezzo-2026', hash), 'senha correta aceita');
confere(!(await conferirSenha('senha-errada-2026', hash)), 'senha errada recusada');
let curta = false; try { await gerarHashSenha('123'); } catch { curta = true; }
confere(curta, 'senha curta recusada');

console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nTodas as verificações de segurança passaram.');
process.exit(falhas ? 1 : 0);
