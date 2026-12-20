// Testes de API da v1.4.1 — roda contra o backend real em localhost:3000
const SENHA = { admin: process.env.SEED_SENHA_ADMIN, gerente: process.env.SEED_SENHA_GERENTE, operador1: process.env.SEED_SENHA_OPERADOR1 };
if (!SENHA.admin || !SENHA.gerente || !SENHA.operador1) { console.error('Defina SEED_SENHA_ADMIN, SEED_SENHA_GERENTE e SEED_SENHA_OPERADOR1 (as mesmas usadas no npm run seed).'); process.exit(1); }
const BASE = 'http://localhost:3000/api';
let pass = 0, fail = 0;
const falhas = [];

function ok(nome, cond, extra = '') {
  if (cond) { pass++; console.log(`  OK   ${nome}`); }
  else { fail++; falhas.push(nome + (extra ? ' — ' + extra : '')); console.log(`  FALHA ${nome} ${extra}`); }
}

async function req(method, ep, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(BASE + ep, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = {}; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// espera a transação do PicJoy chegar a um estado terminal
async function esperarTransacao(id, token, timeoutMs = 20000) {
  const inicio = Date.now();
  let t = null;
  while (Date.now() - inicio < timeoutMs) {
    t = (await req('GET', '/picjoy/transacao/' + id, undefined, token)).data;
    if (['aprovado', 'negado', 'erro', 'expirado'].includes(t.status)) return t;
    await sleep(200);
  }
  return t;
}

// O PicJoy fica indisponível de verdade de vez em quando (código 91, alguns segundos).
// Isso é o comportamento correto do serviço simulado, então o teste tenta de novo em vez
// de tratar como falha — mas só nesse caso.
async function criarPagamentoComRetentativa(token, corpo, tentativas = 6) {
  let ultimo = null;
  for (let i = 0; i < tentativas; i++) {
    const criada = (await req('POST', '/picjoy/pagamento', corpo, token)).data;
    ultimo = await esperarTransacao(criada.id, token);
    if (!(ultimo.status === 'erro' && ultimo.codigo === '91')) return ultimo;
    await sleep(1500);
  }
  return ultimo;
}

(async () => {
  // ── login ──────────────────────────────────────────────────────────────
  const loginOp = (await req('POST', '/auth/login', { login: 'operador1', senha: SENHA.operador1 })).data;
  const tokenOp = loginOp.token;
  ok('login operador', !!tokenOp);

  console.log('\n=== SANGRIA / SUPRIMENTO (autorização de supervisor) ===');

  let r = await req('POST', '/caixa/sangria', { caixa: '01', valor: 10 }, tokenOp);
  ok('sangria SEM supervisor é recusada', r.status === 401, `status=${r.status} ${JSON.stringify(r.data)}`);

  r = await req('POST', '/caixa/sangria', { caixa: '01', valor: 10, supervisor: { login: 'gerente', senha: 'errada' } }, tokenOp);
  ok('sangria com senha INCORRETA é recusada', r.status === 401, `status=${r.status}`);

  r = await req('POST', '/caixa/sangria', { caixa: '01', valor: 10, supervisor: { login: 'operador1', senha: SENHA.operador1 } }, tokenOp);
  ok('sangria com OPERADOR (sem cargo de supervisor) é recusada', r.status === 401, `status=${r.status}`);

  r = await req('POST', '/caixa/sangria', { caixa: '01', valor: 10, supervisor: { login: 'gerente', senha: SENHA.gerente } }, tokenOp);
  ok('sangria com GERENTE é autorizada', r.status === 201, `status=${r.status} ${JSON.stringify(r.data)}`);

  r = await req('POST', '/caixa/suprimento', { caixa: '01', valor: 50, supervisor: { login: 'admin', senha: SENHA.admin } }, tokenOp);
  ok('suprimento com ADMIN é autorizado', r.status === 201, `status=${r.status} ${JSON.stringify(r.data)}`);

  r = await req('POST', '/caixa/suprimento', { caixa: '01', valor: 50 }, tokenOp);
  ok('suprimento SEM supervisor é recusado', r.status === 401, `status=${r.status}`);

  r = await req('POST', '/caixa/sangria', { caixa: '01', valor: 0, supervisor: { login: 'admin', senha: SENHA.admin } }, tokenOp);
  ok('valor inválido continua recusado', r.status === 400, `status=${r.status}`);

  // ── vendas + PicJoy ────────────────────────────────────────────────────
  console.log('\n=== VENDAS: PicJoy como fonte de verdade ===');
  const item = { codigo: '7891030002033', nome: 'Mococa Leite Condensado 395g', quantidade: 1, preco_unit: 5.90 };

  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'pix', picjoy_id: 'PJ-INEXISTENTE-999' }, caixa: '01'
  }, tokenOp);
  ok('venda PIX com transação INEXISTENTE é recusada', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);

  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'pix' }, caixa: '01'
  }, tokenOp);
  ok('venda PIX SEM picjoy_id é recusada', r.status === 400, `status=${r.status}`);

  // transação real do PicJoy
  const criada = (await req('POST', '/picjoy/pagamento', { tipo: 'pix', valor: 5.90 }, tokenOp)).data;
  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'pix', picjoy_id: criada.id }, caixa: '01'
  }, tokenOp);
  ok('venda PIX com transação AINDA NÃO APROVADA é recusada', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);

  const aprovada = await esperarTransacao(criada.id, tokenOp);
  ok('transação PIX do PicJoy aprovou', aprovada.status === 'aprovado', `status=${aprovada.status}`);

  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'pix', picjoy_id: criada.id }, caixa: '01',
    desconto: 6.00, desconto_tipo: 'valor'
  }, tokenOp);
  ok('venda PIX com VALOR DIVERGENTE do aprovado é recusada', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);

  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'pix', picjoy_id: criada.id }, caixa: '01'
  }, tokenOp);
  ok('venda PIX com transação APROVADA e valor correto é gravada', r.status === 201, `status=${r.status} ${JSON.stringify(r.data)}`);

  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'debito', picjoy_id: criada.id }, caixa: '01'
  }, tokenOp);
  ok('transação PIX usada como DÉBITO é recusada', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);

  // débito real
  const deb = (await req('POST', '/picjoy/pagamento', { tipo: 'debito', valor: 5.90 }, tokenOp)).data;
  const debOk = await esperarTransacao(deb.id, tokenOp);
  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'debito', picjoy_id: deb.id }, caixa: '01'
  }, tokenOp);
  if (debOk.status === 'aprovado') ok('venda DÉBITO aprovada é gravada', r.status === 201, `status=${r.status} ${JSON.stringify(r.data)}`);
  else ok('venda DÉBITO recusada pelo PicJoy é recusada', r.status === 400, `picjoy=${debOk.status} status=${r.status}`);

  // crédito recusado: o limite fictício máximo é 5000, então um valor absurdo é sempre negado
  const cr = (await req('POST', '/picjoy/pagamento', { tipo: 'credito', valor: 999999, parcelas: 1, titular: 'teste-limite' }, tokenOp)).data;
  const crOk = await esperarTransacao(cr.id, tokenOp);
  ok('crédito acima do limite é NEGADO pelo PicJoy (código 51)', crOk.status === 'negado' && crOk.codigo === '51',
     `status=${crOk.status} codigo=${crOk.codigo}`);
  r = await req('POST', '/vendas', {
    itens: [item], pagamento: { tipo: 'credito', picjoy_id: cr.id }, caixa: '01'
  }, tokenOp);
  ok('venda com crédito NEGADO é recusada', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);

  // venda em dinheiro (regressão — não passa pelo PicJoy)
  const p2 = (await req('GET', '/produtos/buscar/7896036099988', undefined, tokenOp)).data;
  r = await req('POST', '/vendas', {
    itens: [{ codigo: p2.codigo, nome: p2.nome, quantidade: 2, preco_unit: p2.preco }],
    pagamento: { tipo: 'dinheiro' }, caixa: '01'
  }, tokenOp);
  ok('venda em DINHEIRO continua funcionando', r.status === 201, `status=${r.status} ${JSON.stringify(r.data)}`);

  console.log(`\n=== RESULTADO: ${pass} ok, ${fail} falha(s) ===`);
  if (falhas.length) { console.log('FALHAS:'); falhas.forEach(f => console.log(' - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERRO NO HARNESS:', e); process.exit(2); });
