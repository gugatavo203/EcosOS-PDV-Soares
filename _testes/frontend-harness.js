// Harness de testes do FRONTEND — carrega a página real /caixa num BrowserWindow do
// Electron (o mesmo runtime que o PDV usa em produção) e dirige a interface de verdade.
const SENHA = { admin: process.env.SEED_SENHA_ADMIN, gerente: process.env.SEED_SENHA_GERENTE, operador1: process.env.SEED_SENHA_OPERADOR1 };
if (!SENHA.admin || !SENHA.gerente || !SENHA.operador1) { console.error('Defina SEED_SENHA_ADMIN, SEED_SENHA_GERENTE e SEED_SENHA_OPERADOR1.'); process.exit(1); }
const { app, BrowserWindow } = require('electron');
const path = require('path');

const URL_CAIXA = 'http://localhost:3000/caixa';
const resultados = [];
let pass = 0, fail = 0;
function ok(nome, cond, extra = '') {
  if (cond) { pass++; console.log(`  OK   ${nome}`); }
  else { fail++; console.log(`  FALHA ${nome} ${extra}`); }
  resultados.push({ nome, ok: !!cond, extra });
}

let win;
const js = code => win.webContents.executeJavaScript(code, true);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(expr, timeoutMs = 12000, intervalo = 150) {
  const inicio = Date.now();
  while (Date.now() - inicio < timeoutMs) {
    let v = false;
    try { v = await js(`!!(${expr})`); } catch { v = false; }
    if (v) return true;
    await sleep(intervalo);
  }
  return false;
}
// dispara uma tecla real no document (o handler global do PDV escuta keydown no document)
const tecla = k => js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true})); true`);

async function pedirPesagemServer(modo, carga) {
  const body = await fetch('http://localhost:3000/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: 'admin', senha: SENHA.admin })
  }).then(r => r.json());
  await fetch('http://localhost:3000/api/balanca/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + body.token },
    body: JSON.stringify({ modo, carga_kg: carga === undefined ? null : carga, disponivel: modo !== 'offline' })
  });
}

async function main() {
  win = new BrowserWindow({
    width: 1280, height: 800, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const errosPagina = [];
  win.webContents.on('console-message', (...args) => {
    const msg = typeof args[1] === 'object' ? args[0]?.message : args[2];
    if (msg) errosPagina.push(String(msg));
  });
  await win.loadURL(URL_CAIXA);
  await sleep(600);
  ok('página /caixa carregou', (await js('typeof lidarAtalhosTeclado')) === 'function');

  // coletor de erros de JS dentro da página (o handler de console do Electron não é
  // confiável entre versões — window.onerror é a fonte direta)
  await js(`window.__erros=[]; window.addEventListener('error',e=>window.__erros.push(String(e.message))); true`);

  // estado base limpo antes de cada bloco de teste
  const resetTela = () => js(`fecharTodosOverlays();
    vendaAtual=[]; descontoValor=0; descontoTipo='pct'; pagtoSelecionado=null; pagtoCod=null;
    _picjoyResultado=null; _senhaSimplesValor=null; _confirmCb=null;
    el("campo-codigo").value=""; atualizarDisplayVenda(); true`);
  const diag = async () => await js(`JSON.stringify({
    msg:el("msg-codigo").innerText, pix:(el("pix-status")||{}).innerText,
    pagto:pagtoSelecionado, itens:vendaAtual.length, caixa:caixaAberto,
    picjoy:_picjoyResultado&&_picjoyResultado.status, erros:window.__erros
  })`);

  // ── login real pela interface ─────────────────────────────────────────
  await js(`el("login-login").value="operador1"; el("login-senha").value="${SENHA.operador1}"; fazerLogin(); true`);
  const logado = await waitFor('el("tela-login").style.display==="none"', 8000);
  ok('login pela interface', logado);

  // ── abertura de caixa ─────────────────────────────────────────────────
  const abertura = await waitFor('el("overlay-sub").classList.contains("aberto") && !!el("sub-inp-abertura")', 8000);
  ok('abertura de caixa solicitada após login', abertura);
  await js(`el("sub-inp-abertura").value="100"; ejecutarAberturaCaixa(); true`);
  ok('caixa aberto', await waitFor('caixaAberto===true', 8000));

  console.log('\n=== ENTRADA: código normal / * / decimal / código longo / peso ===');
  ok('maxlength do campo de código permite qtd + * + código longo',
     (await js('el("campo-codigo").maxLength')) >= 19, 'maxlength=' + (await js('el("campo-codigo").maxLength')));

  // código normal
  await js(`el("campo-codigo").value="7891030002033"; adicionarProduto(); true`);
  await sleep(500);
  ok('código normal adiciona 1 item',
     (await js('vendaAtual.length')) === 1 && (await js('vendaAtual[0].qtd')) === 1,
     JSON.stringify(await js('JSON.stringify(vendaAtual)')));

  // quantidade inteira com *
  await js('vendaAtual=[]; atualizarDisplayVenda(); true');
  await js(`el("campo-codigo").value="3*7891030002033"; adicionarProduto(); true`);
  await sleep(500);
  ok('quantidade INTEIRA com * (3*CODIGO)',
     (await js('vendaAtual.length')) === 1 && (await js('vendaAtual[0].qtd')) === 3,
     JSON.stringify(await js('JSON.stringify(vendaAtual)')));

  // quantidade decimal com vírgula
  await js('vendaAtual=[]; atualizarDisplayVenda(); true');
  await js(`el("campo-codigo").value="0,784*7891030002033"; adicionarProduto(); true`);
  await sleep(500);
  ok('quantidade DECIMAL com vírgula (0,784*CODIGO)',
     (await js('vendaAtual[0] && vendaAtual[0].qtd')) === 0.784,
     JSON.stringify(await js('JSON.stringify(vendaAtual)')));

  // código longo (EAN-13) + decimal, dentro do limite
  await js('vendaAtual=[]; atualizarDisplayVenda(); true');
  const longo = await js(`el("campo-codigo").value="12,5*7896036100034"; el("campo-codigo").value.length`);
  ok('12,5*7896036100034 cabe no campo', longo <= (await js('el("campo-codigo").maxLength')), 'len=' + longo);
  await js(`adicionarProduto(); true`);
  await sleep(500);
  ok('código longo com decimal adiciona corretamente',
     (await js('vendaAtual[0] && vendaAtual[0].qtd')) === 12.5, JSON.stringify(await js('JSON.stringify(vendaAtual)')));

  // sintaxe inválida não quebra
  await js('vendaAtual=[]; atualizarDisplayVenda(); true');
  await js(`el("campo-codigo").value="abc*"; adicionarProduto(); true`);
  await sleep(300);
  ok('sintaxe inválida não adiciona item', (await js('vendaAtual.length')) === 0);
  await js(`el("campo-codigo").value="0*7891030002033"; adicionarProduto(); true`);
  await sleep(300);
  ok('quantidade zero é rejeitada', (await js('vendaAtual.length')) === 0);

  // código de barras de peso (2 PPPPP VVVVV C) → PLU 1 = Pão Francês (por_peso)
  await js('vendaAtual=[]; atualizarDisplayVenda(); true');
  const codPeso = await js(`(function(){
    const plu="00001", gramas="00500";
    const d="2"+plu+gramas;
    let soma=0; for(let i=0;i<11;i++) soma+=parseInt(d[i],10)*(i%2===0?1:3);
    return d+String((10-(soma%10))%10);
  })()`);
  await js(`el("campo-codigo").value=${JSON.stringify(codPeso)}; adicionarProduto(); true`);
  await sleep(600);
  ok('código de barras de peso (2 PPPPP VVVVV C) é decodificado',
     (await js('vendaAtual.length')) === 1 && (await js('vendaAtual[0].peso')) === true && (await js('vendaAtual[0].qtd')) === 0.5,
     `cod=${codPeso} ` + JSON.stringify(await js('JSON.stringify(vendaAtual)')));

  console.log('\n=== TECLADO: ENTER / F5 / ESC ===');
  await js('vendaAtual=[]; atualizarDisplayVenda(); true');
  await js(`el("campo-codigo").value="7891030002033"; campoAtivo=el("campo-codigo"); true`);
  await tecla('Enter');
  await sleep(600);
  ok('ENTER no campo de código adiciona o item', (await js('vendaAtual.length')) === 1);

  // F5 confirma peso na balança
  await js(`vendaAtual=[]; atualizarDisplayVenda(); true`);
  await js(`produtos["1"]={nome:"Pão Francês",preco:12,peso:true,id:1,codigo:"1",categoria:"Hortifruti"}; abrirBalancaComProduto("1"); true`);
  await sleep(400);
  await js(`el("campo-peso").value="0.750"; _balancaEdicaoManual=true; campoAtivo=el("campo-peso"); true`);
  await tecla('F5');
  await sleep(400);
  ok('F5 confirma o peso na balança (item entra na venda)',
     (await js('vendaAtual.length')) === 1 && (await js('vendaAtual[0].qtd')) === 0.75,
     JSON.stringify(await js('JSON.stringify(vendaAtual)')));

  // ESC fecha overlay
  await js('abrirOverlay("overlay-funcoes"); true');
  await tecla('Escape');
  await sleep(300);
  ok('ESC fecha a janela aberta', (await js('!el("overlay-funcoes").classList.contains("aberto")')));

  console.log('\n=== BALANÇA: leitura automática ===');
  await pedirPesagemServer('normal');
  await js(`vendaAtual=[]; atualizarDisplayVenda(); true`);
  await js('abrirBalancaComProduto("1"); true');
  const recebeuPeso = await waitFor('parseFloat(el("campo-peso").value)>0', 12000);
  ok('leitura estável da balança preenche o peso automaticamente', recebeuPeso, 'status=' + (await js('el("balanca-status").innerText')));
  ok('status da balança confirma leitura estável', /est[áa]vel/i.test(await js('el("balanca-status").innerText')), await js('el("balanca-status").innerText'));
  await js(`fecharOverlay("overlay-balanca"); true`);
  await sleep(400);

  await pedirPesagemServer('offline');
  await js('abrirBalancaComProduto("1"); true');
  await sleep(1500);
  ok('balança INDISPONÍVEL não inventa peso (campo continua vazio)', (await js('parseFloat(el("campo-peso").value)||0')) === 0,
     'valor=' + (await js('el("campo-peso").value')));
  ok('balança indisponível avisa o operador', /indispon/i.test(await js('el("balanca-status").innerText')), await js('el("balanca-status").innerText'));
  await js(`fecharOverlay("overlay-balanca"); true`);
  await sleep(300);

  await pedirPesagemServer('capacidade_excedida');
  await js('abrirBalancaComProduto("1"); true');
  await sleep(3000);
  ok('capacidade excedida não gera peso', (await js('parseFloat(el("campo-peso").value)||0')) === 0,
     'valor=' + (await js('el("campo-peso").value')) + ' status=' + (await js('el("balanca-status").innerText')));
  await js(`fecharOverlay("overlay-balanca"); true`);
  await sleep(300);
  await pedirPesagemServer('normal');

  console.log('\n=== DESCONTO ===');
  await resetTela();
  await js(`el("campo-codigo").value="10*7891030002033"; adicionarProduto(); true`); // 10 x 5.90 = 59.00
  await sleep(600);
  const bruto = await js('vendaAtual.reduce((a,i)=>a+i.preco*i.qtd,0)');
  ok('base para desconto montada', Math.abs(bruto - 59) < 0.01, 'bruto=' + bruto);

  // abre a tela de pagamento em DINHEIRO e digita o valor recebido
  await js('abrirPagamento(); selecionarPagto("dinheiro",1); true');
  await sleep(400);
  await js(`el("campo-p-dinheiro").value="100"; el("campo-p-dinheiro").dispatchEvent(new Event("input")); true`);
  const trocoAntes = await js('el("p-dinheiro-troco").innerText');
  ok('troco calculado antes do desconto (100 - 59 = 41,00)', /41,00/.test(trocoAntes), trocoAntes);

  // desconto de 1,50 (= 2,54%, abaixo do limite que exige senha do fiscal)
  await js('abrirDesconto(); true');
  await sleep(300);
  await js(`el("campo-desconto").value="1.5"; descontoTipo="val"; atualizarPreviewDesconto(); campoAtivo=el("campo-desconto"); true`);
  await tecla('Enter');
  await sleep(500);
  ok('ENTER no campo de desconto confirma o desconto', !(await js('el("overlay-desconto").classList.contains("aberto")')),
     await diag());
  ok('desconto aplicado', (await js('descontoValor')) === 1.5, 'descontoValor=' + (await js('descontoValor')));
  ok('total da venda recalculado (57,50)', /57,50/.test(await js('el("pagto-total-display").innerText')), await js('el("pagto-total-display").innerText'));
  ok('campo de dinheiro NÃO foi recriado (valor digitado preservado)', (await js('el("campo-p-dinheiro") && el("campo-p-dinheiro").value')) === '100',
     'valor=' + (await js('el("campo-p-dinheiro") && el("campo-p-dinheiro").value')));
  ok('troco recalculado para o novo total (42,50)', /42,50/.test(await js('el("p-dinheiro-troco").innerText')), await js('el("p-dinheiro-troco").innerText'));
  ok('forma de pagamento continua selecionada (não re-disparou)', (await js('pagtoSelecionado')) === 'dinheiro', 'pagto=' + (await js('pagtoSelecionado')));

  // desconto ACIMA de 3%: continua exigindo a senha do fiscal e, depois dela, também não
  // pode re-disparar o pagamento (era exatamente aqui que o fluxo antigo reabria o pagamento)
  await js('abrirDesconto(); true');
  await sleep(300);
  await js(`el("campo-desconto").value="10"; descontoTipo="val"; campoAtivo=el("campo-desconto"); true`);
  await tecla('Enter');
  await sleep(400);
  ok('desconto acima de 3% pede a senha do fiscal', (await js('el("overlay-senha-simples").classList.contains("aberto")')));
  await js(`el("inp-senha-simples").value="24566"; execSenhaSimples(); true`);
  await sleep(500);
  ok('após a senha, desconto aplicado sem re-disparar o pagamento',
     (await js('descontoValor')) === 10 && (await js('pagtoSelecionado')) === 'dinheiro',
     'desconto=' + (await js('descontoValor')) + ' pagto=' + (await js('pagtoSelecionado')));
  ok('total final recalculado (49,00)', /49,00/.test(await js('el("pagto-total-display").innerText')), await js('el("pagto-total-display").innerText'));

  console.log('\n=== DESCONTO: não re-dispara pagamento eletrônico ===');
  // O PIX finaliza sozinho em milissegundos, então a janela "aprovado mas ainda não
  // gravado" não é observável nele. No DÉBITO ela é real: o PicJoy aprova e o PDV para
  // no prompt "emitir NF?" — é exatamente aí que o operador pode aplicar um desconto.
  await resetTela();
  let autorizou = false;
  for (let tentativa = 0; tentativa < 4 && !autorizou; tentativa++) {
    await resetTela();
    await js(`el("campo-codigo").value="7891030002033"; adicionarProduto(); true`);
    await sleep(600);
    await js('abrirPagamento(); true');
    await sleep(200);
    await js('selecionarPagto("cartao",2); selecionarTipoCartao("debito"); true');
    autorizou = await waitFor('_picjoyResultado && _picjoyResultado.status==="aprovado"', 20000);
    if (!autorizou) { await sleep(300); }
  }
  ok('débito aprovado e aguardando o operador (prompt de NF)', autorizou, await diag());
  ok('prompt de nota fiscal aberto com a autorização pendente', (await js('el("overlay-emitir-nf").classList.contains("aberto")')));

  // aplica um desconto nesse estado. Obs.: com o prompt de NF aberto, ENTER responde ao
  // prompt (precedência correta do diálogo do topo), por isso confirmarDesconto() é chamado
  // direto aqui — o objetivo é exercitar a invalidação da autorização, não a tecla.
  const vendasAntesE = await js('totalVendasDia');
  await js('abrirDesconto(); true');
  await sleep(300);
  await js(`el("campo-desconto").value="0.1"; descontoTipo="val"; confirmarDesconto(); true`);
  await sleep(700);
  ok('desconto NÃO re-dispara o fluxo de pagamento (autorização antiga descartada)', (await js('_picjoyResultado')) === null,
     'picjoy=' + JSON.stringify(await js('JSON.stringify(_picjoyResultado)')));
  ok('forma de pagamento foi limpa para o operador refazer', (await js('pagtoSelecionado')) === null, 'pagto=' + (await js('pagtoSelecionado')));
  ok('nenhuma venda foi gravada com a autorização antiga', (await js('totalVendasDia')) === vendasAntesE,
     `${vendasAntesE} -> ${await js('totalVendasDia')}`);
  await js('if(el("overlay-emitir-nf").classList.contains("aberto")) fecharOverlay("overlay-emitir-nf"); true');
  await resetTela();

  console.log('\n=== PIX: aprovação automática, sem botão manual ===');
  await js(`el("campo-codigo").value="7891030002033"; adicionarProduto(); true`);
  await sleep(600);
  await js('abrirPagamento(); true');
  await sleep(200);
  const vendasAntes = await js('totalVendasDia');
  await js('selecionarPagto("pix",3); true');
  // nenhum clique é dado em btn-confirmar-pix: a venda tem que fechar sozinha
  const fechou = await waitFor('vendaAtual.length===0 && totalVendasDia>' + vendasAntes, 25000);
  ok('venda por PIX FECHOU SOZINHA, sem nenhum clique de confirmação', fechou, await diag());
  ok('PIX contabilizado nas vendas do dia', (await js('totalVendasDia')) === vendasAntes + 1,
     `${vendasAntes} -> ${await js('totalVendasDia')}`);
  ok('botão manual de confirmação do PIX não foi exibido',
     (await js('getComputedStyle(el("btn-confirmar-pix")).display')) === 'none',
     'display=' + (await js('getComputedStyle(el("btn-confirmar-pix")).display')));
  ok('pergunta de nota fiscal abriu após a venda', (await js('el("overlay-nota-fiscal").classList.contains("aberto")')));
  await js('responderNotaFiscal(false); true');
  await sleep(300);
  await resetTela();

  console.log('\n=== PIX não concluído: informa o motivo e volta ao pagamento ===');
  // Os desfechos do PicJoy são aleatórios (aprovado/negado/expirado/erro/indisponível), então
  // o handler de falha é exercitado direto com cada resultado possível — é a função real que
  // o fluxo chama em cada um desses casos.
  const casosPix = [
    { status: 'negado',   codigo: '05', mensagem: 'Transação não autorizada' },
    { status: 'expirado', codigo: '68', mensagem: 'Tempo excedido — PIX expirado' },
    { status: 'erro',     codigo: '96', mensagem: 'Erro de processamento' },
    { status: 'erro',     codigo: '91', mensagem: 'Instituição financeira indisponível' },
  ];
  for (const caso of casosPix) {
    await resetTela();
    await js(`el("campo-codigo").value="7891030002033"; adicionarProduto(); true`);
    await sleep(600);
    const vendasC = await js('totalVendasDia');
    // posição exata em que o fluxo está quando um desfecho não aprovado chega
    await js(`abrirOverlay("overlay-pix"); _picjoyResultado=null; true`);
    await js(`voltarAoPagamentoAposFalhaPix(${JSON.stringify(caso)}); true`);
    await sleep(2900);
    ok(`PIX ${caso.status}/${caso.codigo}: volta sozinho para a tela de pagamento`,
       (await js('el("overlay-pagto").classList.contains("aberto")')) && (await js('!el("overlay-pix").classList.contains("aberto")')),
       await diag());
    ok(`PIX ${caso.status}/${caso.codigo}: motivo informado ao operador`,
       (await js('el("msg-codigo").innerText')).includes(caso.codigo) && (await js('el("msg-codigo").innerText')).length > 15,
       await js('el("msg-codigo").innerText'));
    ok(`PIX ${caso.status}/${caso.codigo}: NUNCA aprovado, nenhuma venda gravada`,
       (await js('_picjoyResultado')) === null && (await js('totalVendasDia')) === vendasC, await diag());
  }
  await resetTela();

  console.log('\n=== SANGRIA / SUPRIMENTO: autorização de supervisor ===');
  await resetTela();
  const sangriasAntes = await js('caixaSangrias');
  await js('abrirFuncoes(); chamarSubOp("sangria"); true');
  await sleep(300);
  await js(`el("sub-inp-sangria").value="20"; executarSangria(); true`);
  await sleep(500);
  ok('sangria pede autorização de supervisor', (await js('el("overlay-confirm").classList.contains("aberto") && el("confirm-senha-w").style.display!=="none"')));

  // senha incorreta
  await js(`el("inp-confirm-login").value="gerente"; el("inp-confirm-senha").value="errada"; execConfirm(); true`);
  await sleep(1200);
  ok('senha INCORRETA é recusada (modal continua aberto)', (await js('el("overlay-confirm").classList.contains("aberto")')),
     'err=' + (await js('el("confirm-senha-err").innerText')));
  ok('mensagem de erro exibida', (await js('el("confirm-senha-err").innerText')).length > 0, await js('el("confirm-senha-err").innerText'));
  ok('sangria NÃO foi registrada com senha errada', (await js('caixaSangrias')) === sangriasAntes);

  // operador (não é supervisor)
  await js(`el("inp-confirm-login").value="operador1"; el("inp-confirm-senha").value="${SENHA.operador1}"; execConfirm(); true`);
  await sleep(1200);
  ok('operador sem cargo de supervisor é recusado',
     (await js('el("overlay-confirm").classList.contains("aberto")')) && (await js('caixaSangrias')) === sangriasAntes,
     'err=' + (await js('el("confirm-senha-err").innerText')));

  // supervisor válido
  await js(`el("inp-confirm-login").value="gerente"; el("inp-confirm-senha").value="${SENHA.gerente}"; execConfirm(); true`);
  await sleep(1800);
  ok('sangria autorizada por supervisor é registrada', (await js('caixaSangrias')) === sangriasAntes + 20,
     `${sangriasAntes} -> ${await js('caixaSangrias')} | ` + await diag());

  // suprimento
  await resetTela();
  const suprAntes = await js('caixaSuprimentos');
  await js('abrirFuncoes(); chamarSubOp("suprimento"); true');
  await sleep(300);
  await js(`el("sub-inp-suprimento").value="50"; executarSuprimento(); true`);
  await sleep(400);
  await js(`el("inp-confirm-login").value="admin"; el("inp-confirm-senha").value="${SENHA.admin}"; execConfirm(); true`);
  await sleep(1800);
  ok('suprimento autorizado por supervisor é registrado', (await js('caixaSuprimentos')) === suprAntes + 50,
     `${suprAntes} -> ${await js('caixaSuprimentos')} | ` + await diag());

  console.log('\n=== REGRESSÃO: venda em dinheiro, F7 e cancelamento ===');
  await resetTela();
  ok('caixa continua aberto após todas as operações', (await js('caixaAberto')) === true);
  await js(`el("campo-codigo").value="2*7896036099988"; adicionarProduto(); true`);
  await sleep(700);
  await js(`el("campo-codigo").value="7896114901738"; adicionarProduto(); true`);
  await sleep(700);
  ok('dois itens na venda', (await js('vendaAtual.length')) === 2, await diag());
  const totalDin = await js('calcularTotalVenda()');
  const vendasAntes2 = await js('totalVendasDia');
  await js('abrirPagamento(); selecionarPagto("dinheiro",1); true');
  await sleep(400);
  await js(`el("campo-p-dinheiro").value="100"; el("campo-p-dinheiro").dispatchEvent(new Event("input")); confirmarPagto(); true`);
  await sleep(1800);
  ok('venda em DINHEIRO concluída', (await js('totalVendasDia')) === vendasAntes2 + 1, `total=${totalDin} | ` + await diag());
  ok('total da venda em dinheiro correto (2×5,79 + 4,29 = 15,87)', Math.abs(totalDin - 15.87) < 0.01, 'total=' + totalDin);
  ok('troco exibido na conclusão (100,00 - 15,87 = 84,13)', /84,13/.test(await js('el("resultado-detalhe").innerText')), await js('el("resultado-detalhe").innerText'));
  await js('responderNotaFiscal(false); true');
  await sleep(300);

  // F7 — cancelar item por posição
  await resetTela();
  await js(`el("campo-codigo").value="7891030002033"; adicionarProduto(); true`);
  await sleep(600);
  await js(`el("campo-codigo").value="7896114901738"; adicionarProduto(); true`);
  await sleep(600);
  ok('dois itens para o F7', (await js('vendaAtual.length')) === 2, await diag());
  await js('abrirCancelarItemPorPosicao(); true');
  await sleep(300);
  ok('F7 abre o popup de posição', (await js('el("overlay-cancelar-pos").classList.contains("aberto")')), await diag());
  await js(`el("cancelar-pos-input").value="1"; campoAtivo=el("cancelar-pos-input"); true`);
  await tecla('F5');
  await sleep(500);
  ok('F5 confirma a posição e pede senha', (await js('el("overlay-senha-simples").classList.contains("aberto")')), await diag());
  await js(`el("inp-senha-simples").value="1515"; execSenhaSimples(); true`);
  await sleep(600);
  ok('item 1 removido e lista atualizada', (await js('vendaAtual.length')) === 1 && (await js('vendaAtual[0].cod')) === '7896114901738',
     JSON.stringify(await js('JSON.stringify(vendaAtual)')));
  ok('total recalculado após o cancelamento do item', (await js('calcularTotalVenda()')) === 4.29, await js('calcularTotalVenda()'));
  await resetTela();

  console.log('\n=== ERROS DE JS NA PÁGINA ===');
  const errosReais = await js('JSON.stringify(window.__erros)');
  ok('nenhum erro de JS na página', JSON.parse(errosReais).length === 0, errosReais);
  ok('nenhum erro capturado pelo handler de console', errosPagina.length === 0, errosPagina.slice(0, 5).join(' | '));

  console.log(`\n=== RESULTADO: ${pass} ok, ${fail} falha(s) ===`);
  if (fail) { console.log('FALHAS:'); resultados.filter(r => !r.ok).forEach(r => console.log(' - ' + r.nome + ' ' + r.extra)); }
  app.exit(fail ? 1 : 0);
}

app.disableHardwareAcceleration();
// watchdog: nunca deixa o harness pendurado sem explicação
setTimeout(() => {
  console.error('\n[WATCHDOG] tempo esgotado — encerrando o harness');
  console.error('últimos resultados:');
  resultados.slice(-8).forEach(r => console.error(` ${r.ok ? 'OK   ' : 'FALHA'} ${r.nome}`));
  app.exit(3);
}, 180000);
app.whenReady().then(() => main().catch(e => { console.error('ERRO NO HARNESS:', e); app.exit(2); }));
