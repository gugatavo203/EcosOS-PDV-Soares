// Testes da BALANÇA (periférico) — v1.4.1
const SENHA = { admin: process.env.SEED_SENHA_ADMIN, gerente: process.env.SEED_SENHA_GERENTE, operador1: process.env.SEED_SENHA_OPERADOR1 };
if (!SENHA.admin || !SENHA.gerente || !SENHA.operador1) { console.error('Defina SEED_SENHA_ADMIN, SEED_SENHA_GERENTE e SEED_SENHA_OPERADOR1 (as mesmas usadas no npm run seed).'); process.exit(1); }
const BASE = 'http://localhost:3000/api';
let pass = 0, fail = 0;
const falhas = [];
const ok = (nome, cond, extra = '') => {
  if (cond) { pass++; console.log(`  OK   ${nome}`); }
  else { fail++; falhas.push(nome + (extra ? ' — ' + extra : '')); console.log(`  FALHA ${nome} ${extra}`); }
};
async function req(method, ep, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(BASE + ep, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = {}; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// acompanha uma pesagem até estado terminal ou estável
async function aguardar(id, token, timeoutMs = 8000) {
  const inicio = Date.now();
  let s = null;
  while (Date.now() - inicio < timeoutMs) {
    s = (await req('GET', '/balanca/pesagem/' + id, undefined, token)).data;
    if (['estavel', 'leitura_enviada', 'erro'].includes(s.estado)) return s;
    await sleep(200);
  }
  return s;
}
const reset = (tok, extra = {}) => req('POST', '/balanca/config', { modo: 'normal', carga_kg: null, disponivel: true, ...extra }, tok);

(async () => {
  const tokenOp = (await req('POST', '/auth/login', { login: 'operador1', senha: SENHA.operador1 })).data.token;
  const tokenAdm = (await req('POST', '/auth/login', { login: 'admin', senha: SENHA.admin })).data.token;
  ok('login', !!tokenOp && !!tokenAdm);

  console.log('\n=== STATUS / CONFIG ===');
  let r = await req('GET', '/balanca/status', undefined, tokenOp);
  ok('GET /balanca/status responde', r.status === 200 && r.data.disponivel === true, JSON.stringify(r.data));
  r = await req('POST', '/balanca/config', { modo: 'normal' }, tokenOp);
  ok('config é negada para OPERADOR', r.status === 403, `status=${r.status}`);
  r = await req('POST', '/balanca/config', { modo: 'normal' }, tokenAdm);
  ok('config é aceita para ADMIN', r.status === 200, `status=${r.status}`);

  console.log('\n=== PESAGEM NORMAL (estados + estabilização) ===');
  await reset(tokenAdm);
  r = await req('POST', '/balanca/pesagem', { plu: '1', produto: 'Pão Francês' }, tokenOp);
  ok('solicitação aceita (202)', r.status === 202 && r.data.estado === 'aguardando', `status=${r.status} ${JSON.stringify(r.data)}`);
  const id1 = r.data.id;

  r = await req('POST', '/balanca/pesagem', { plu: '2' }, tokenOp);
  ok('segunda solicitação concorrente → OCUPADA (409)', r.status === 409 && r.data.estado === 'ocupada', `status=${r.status} ${JSON.stringify(r.data)}`);

  const fases = new Set();
  const inicio = Date.now();
  let s1 = null;
  while (Date.now() - inicio < 6000) {
    s1 = (await req('GET', '/balanca/pesagem/' + id1, undefined, tokenOp)).data;
    fases.add(s1.estado);
    if (s1.estado === 'estavel') break;
    await sleep(120);
  }
  ok('passou por aguardando', fases.has('aguardando'), [...fases].join(','));
  ok('passou por pesando', fases.has('pesando'), [...fases].join(','));
  ok('passou por estabilizando', fases.has('estabilizando'), [...fases].join(','));
  ok('chegou a ESTÁVEL com peso', s1.estado === 'estavel' && typeof s1.peso === 'number' && s1.peso > 0, JSON.stringify(s1));

  // consistência do equipamento: mesma PLU -> mesma leitura
  const pesoA = s1.peso;
  r = await req('POST', '/balanca/pesagem/' + id1 + '/consumir', {}, tokenOp);
  ok('consumir leitura estável → leitura_enviada', r.status === 200 && r.data.estado === 'leitura_enviada', JSON.stringify(r.data));
  await sleep(150);
  r = await req('POST', '/balanca/pesagem', { plu: '1' }, tokenOp);
  const id2 = r.data.id;
  const s2 = await aguardar(id2, tokenOp);
  ok('mesma PLU devolve a MESMA leitura (equipamento consistente)', s2.peso === pesoA, `${pesoA} vs ${s2.peso}`);
  await req('POST', '/balanca/pesagem/' + id2 + '/consumir', {}, tokenOp);

  console.log('\n=== CONSUMIR ANTES DE ESTABILIZAR ===');
  await reset(tokenAdm);
  r = await req('POST', '/balanca/pesagem', { plu: '3' }, tokenOp);
  const id3 = r.data.id;
  r = await req('POST', '/balanca/pesagem/' + id3 + '/consumir', {}, tokenOp);
  ok('consumir leitura instável é recusado (409)', r.status === 409, `status=${r.status} ${JSON.stringify(r.data)}`);
  await req('POST', '/balanca/pesagem/' + id3 + '/cancelar', {}, tokenOp);

  console.log('\n=== CANCELAMENTO ===');
  await reset(tokenAdm);
  r = await req('POST', '/balanca/pesagem', { plu: '4' }, tokenOp);
  const id4 = r.data.id;
  r = await req('POST', '/balanca/pesagem/' + id4 + '/cancelar', {}, tokenOp);
  ok('cancelar encerra a pesagem', r.status === 200 && r.data.estado === 'erro' && r.data.motivo === 'cancelada', JSON.stringify(r.data));
  ok('cancelar NÃO devolve peso', r.data.peso === null, JSON.stringify(r.data));
  r = await req('POST', '/balanca/pesagem', { plu: '4' }, tokenOp);
  ok('após cancelar a plataforma volta a aceitar pesagem', r.status === 202, `status=${r.status}`);
  await req('POST', '/balanca/pesagem/' + r.data.id + '/cancelar', {}, tokenOp);

  console.log('\n=== PESO ABAIXO DO MÍNIMO ===');
  await reset(tokenAdm, { modo: 'peso_abaixo_minimo' });
  r = await req('POST', '/balanca/pesagem', { plu: '5' }, tokenOp);
  let s5 = await aguardar(r.data.id, tokenOp);
  ok('peso abaixo do mínimo → erro peso_minimo', s5.estado === 'erro' && s5.motivo === 'peso_minimo', JSON.stringify(s5));
  ok('erro de peso NÃO devolve peso', s5.peso === null, JSON.stringify(s5));

  console.log('\n=== CAPACIDADE EXCEDIDA ===');
  await reset(tokenAdm, { modo: 'capacidade_excedida' });
  r = await req('POST', '/balanca/pesagem', { plu: '6' }, tokenOp);
  let s6 = await aguardar(r.data.id, tokenOp);
  ok('capacidade excedida → erro capacidade_excedida', s6.estado === 'erro' && s6.motivo === 'capacidade_excedida', JSON.stringify(s6));
  ok('capacidade excedida NÃO devolve peso', s6.peso === null, JSON.stringify(s6));

  console.log('\n=== CARGA ACIMA DO LIMITE (validado após estabilizar) ===');
  await reset(tokenAdm, { carga_kg: 99.5 });
  r = await req('POST', '/balanca/pesagem', { plu: '7' }, tokenOp);
  let s7 = await aguardar(r.data.id, tokenOp);
  ok('carga acima da capacidade é recusada após estabilizar', s7.estado === 'erro' && s7.motivo === 'capacidade_excedida', JSON.stringify(s7));

  console.log('\n=== LEITURA INVÁLIDA ===');
  await reset(tokenAdm, { modo: 'leitura_invalida' });
  r = await req('POST', '/balanca/pesagem', { plu: '8' }, tokenOp);
  let s8 = await aguardar(r.data.id, tokenOp);
  ok('leitura inválida → erro leitura_invalida', s8.estado === 'erro' && s8.motivo === 'leitura_invalida', JSON.stringify(s8));
  ok('leitura inválida NÃO devolve peso', s8.peso === null, JSON.stringify(s8));

  console.log('\n=== PERDA DE COMUNICAÇÃO E RECUPERAÇÃO ===');
  await reset(tokenAdm, { modo: 'perda_comunicacao' });
  r = await req('POST', '/balanca/pesagem', { plu: '9' }, tokenOp);
  let s9 = await aguardar(r.data.id, tokenOp);
  ok('perda de comunicação → erro perda_comunicacao', s9.estado === 'erro' && s9.motivo === 'perda_comunicacao', JSON.stringify(s9));
  await sleep(150);
  r = await req('POST', '/balanca/pesagem', { plu: '9' }, tokenOp);
  ok('equipamento se RECUPERA na tentativa seguinte', r.status === 202, `status=${r.status} ${JSON.stringify(r.data)}`);
  const s9b = await aguardar(r.data.id, tokenOp);
  ok('após recuperar, devolve leitura estável', s9b.estado === 'estavel' && s9b.peso > 0, JSON.stringify(s9b));
  await req('POST', '/balanca/pesagem/' + r.data.id + '/consumir', {}, tokenOp);

  console.log('\n=== INDISPONÍVEL / DESCONECTADA ===');
  await reset(tokenAdm, { modo: 'offline' });
  r = await req('GET', '/balanca/status', undefined, tokenOp);
  ok('status reporta indisponível', r.data.disponivel === false, JSON.stringify(r.data));
  r = await req('POST', '/balanca/pesagem', { plu: '10' }, tokenOp);
  ok('solicitação com balança offline → 503 desconectada', r.status === 503 && r.data.estado === 'desconectada', `status=${r.status} ${JSON.stringify(r.data)}`);
  ok('offline NÃO devolve peso nenhum', r.data.peso === undefined, JSON.stringify(r.data));

  await reset(tokenAdm);
  r = await req('POST', '/balanca/pesagem', { plu: '10' }, tokenOp);
  ok('voltando online, pesagem é aceita', r.status === 202, `status=${r.status}`);
  await req('POST', '/balanca/pesagem/' + r.data.id + '/cancelar', {}, tokenOp);

  console.log('\n=== PESAGEM INEXISTENTE ===');
  r = await req('GET', '/balanca/pesagem/BL-NAO-EXISTE', undefined, tokenOp);
  ok('pesagem inexistente → 404', r.status === 404, `status=${r.status}`);

  console.log('\n=== AUTENTICAÇÃO ===');
  r = await req('POST', '/balanca/pesagem', { plu: '1' });
  ok('sem token → 401', r.status === 401, `status=${r.status}`);

  console.log(`\n=== RESULTADO: ${pass} ok, ${fail} falha(s) ===`);
  if (falhas.length) { console.log('FALHAS:'); falhas.forEach(f => console.log(' - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERRO NO HARNESS:', e); process.exit(2); });
