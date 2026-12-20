// Testes de invariante do PicJoy — rodam EM PROCESSO, contra o serviço real.
// Objetivo: provar que o PicJoy nunca aprova quando está indisponível, para os três meios
// de pagamento. Em HTTP isso não é determinístico (a indisponibilidade é sorteada a cada
// ciclo do processador, ~0,15%), então aqui o estado é forçado diretamente.
const picjoy = require('../backend/services/picjoy/picjoy');

let pass = 0, fail = 0;
const ok = (nome, cond, extra = '') => {
  if (cond) { pass++; console.log(`  OK   ${nome}`); }
  else { fail++; console.log(`  FALHA ${nome} ${extra}`); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log('\n=== PicJoy INDISPONÍVEL: nenhum meio de pagamento pode aprovar ===');
  // a indisponibilidade real é representada por online=false + _voltaOnlineEm no futuro;
  // só online=false seria revertido no ciclo seguinte do processador.
  picjoy.iniciarProcessador();

  const ids = {};
  for (const tipo of ['pix', 'debito', 'credito']) {
    const t = picjoy.criarPagamento({ tipo, valor: 10, parcelas: 1, titular: 'teste-offline-' + tipo });
    ids[tipo] = t.id;
  }

  // mantém offline durante toda a janela do teste
  for (let i = 0; i < 25; i++) {
    picjoy._estado.online = false;
    picjoy._estado._voltaOnlineEm = Date.now() + 60000;
    await sleep(60);
  }

  for (const tipo of ['pix', 'debito', 'credito']) {
    const t = picjoy.buscarTransacao(ids[tipo]);
    ok(`${tipo} com PicJoy offline → erro/91, nunca aprovado`, t.status === 'erro' && t.codigo === '91',
       `status=${t.status} codigo=${t.codigo}`);
  }

  console.log('\n=== recuperação: voltando online, o processamento normaliza ===');
  picjoy._estado.online = true;
  const t2 = picjoy.criarPagamento({ tipo: 'pix', valor: 10 });
  const inicio = Date.now();
  let atual = null;
  while (Date.now() - inicio < 15000) {
    atual = picjoy.buscarTransacao(t2.id);
    if (['aprovado', 'negado', 'erro', 'expirado'].includes(atual.status)) break;
    picjoy._estado.online = true; // impede uma nova indisponibilidade aleatória no meio do teste
    await sleep(120);
  }
  ok('PIX volta a processar normalmente depois da indisponibilidade', atual.status === 'aprovado',
     `status=${atual.status} codigo=${atual.codigo}`);

  picjoy.pararProcessador();

  console.log('\n=== códigos de resposta preservados ===');
  ok('código 00 = aprovado', picjoy.CODIGOS['00'] === 'Aprovado', picjoy.CODIGOS['00']);
  ok('código 05 = não autorizado', picjoy.CODIGOS['05'] === 'Transação não autorizada', picjoy.CODIGOS['05']);
  ok('código 51 = saldo/limite insuficiente', picjoy.CODIGOS['51'] === 'Saldo ou limite insuficiente', picjoy.CODIGOS['51']);
  ok('código 68 = PIX expirado', picjoy.CODIGOS['68'] === 'Tempo excedido — PIX expirado', picjoy.CODIGOS['68']);
  ok('código 91 = instituição indisponível', picjoy.CODIGOS['91'] === 'Instituição financeira indisponível', picjoy.CODIGOS['91']);
  ok('código 96 = erro de processamento', picjoy.CODIGOS['96'] === 'Erro de processamento', picjoy.CODIGOS['96']);

  console.log(`\n=== RESULTADO: ${pass} ok, ${fail} falha(s) ===`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERRO:', e); process.exit(2); });
