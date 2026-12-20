const { app, BrowserWindow, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { fork } = require('child_process');

const PORT = process.env.PORT || 3000;
const URL_BASE = `http://localhost:${PORT}`;
const TIMEOUT_INICIALIZACAO_MS = 30000;
const INTERVALO_POLLING_MS = 500;

const ROTA_DO_MODULO = { pdv: '/caixa', admin: '/admin' };
const NOME_DO_MODULO = { pdv: 'PDV Soares', admin: 'Painel Administrativo' };
const APP_ID_DO_MODULO = { pdv: 'com.supermercadosoares.pdv', admin: 'com.supermercadosoares.admin' };
const CONFIG_DA_JANELA = {
  pdv:   { width: 1280, height: 800, maximizar: true, kiosk: true, resizable: true, salvarEstado: false },
  admin: { width: 1360, height: 860, maximizar: false, resizable: true,  salvarEstado: true, minWidth: 960, minHeight: 640 },
};

function validarModulo(modulo) {
  if (!ROTA_DO_MODULO[modulo]) throw new Error(`módulo desconhecido: "${modulo}" (use pdv ou admin)`);
}

let pastaCompartilhadaConfigurada = false;
function configurarPastaCompartilhada() {
  if (pastaCompartilhadaConfigurada) return app.getPath('userData');
  const caminho = path.join(app.getPath('appData'), 'PDVSoares');
  app.setPath('userData', caminho);
  pastaCompartilhadaConfigurada = true;
  return caminho;
}

function pastaDeDadosDoBackend() { return app.isPackaged ? configurarPastaCompartilhada() : null; }

function configurarIdentidadeDoApp(modulo) {
  validarModulo(modulo);
  app.setName(NOME_DO_MODULO[modulo]);
  app.setAppUserModelId(APP_ID_DO_MODULO[modulo]);
  if (app.isPackaged) configurarPastaCompartilhada();
}

function iconeDoModulo(modulo) {
  const arquivo = process.platform === 'win32' ? `icon-${modulo}.ico` : `icon-${modulo}.png`;
  return path.join(__dirname, '..', 'assets', arquivo);
}

let processoServidor = null;
let encerrandoPorQuit = false;
function caminhoDoServidor() { return path.join(__dirname, '..', 'backend', 'server.js'); }

async function conectarOuIniciarServidor() {
  const jaExiste = await servidorJaResponde();
  if (jaExiste) return { dono: false };
  try {
    await iniciarServidorFilho();
    return { dono: true };
  } catch (erro) {
    await aguardarServidorDisponivel();
    return { dono: false };
  }
}

function servidorJaResponde() {
  return new Promise((resolve) => {
    const req = http.get(`${URL_BASE}/api/status`, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

function iniciarServidorFilho() {
  return new Promise((resolve, reject) => {
    let jaResolveu = false;
    const env = { ...process.env, PORT: String(PORT) };
    const pastaDados = pastaDeDadosDoBackend();
    if (pastaDados) env.PDV_DATA_DIR = pastaDados;
    processoServidor = fork(caminhoDoServidor(), [], { env, silent: true });
    processoServidor.stdout?.on('data', (d) => process.stdout.write(`[servidor] ${d}`));
    processoServidor.stderr?.on('data', (d) => process.stderr.write(`[servidor] ${d}`));
    processoServidor.on('error', (erro) => { if (!jaResolveu) { jaResolveu = true; reject(erro); } });
    processoServidor.on('exit', (codigo) => {
      const eraEsperado = encerrandoPorQuit;
      processoServidor = null;
      if (!jaResolveu) { jaResolveu = true; reject(new Error(`o servidor encerrou antes de ficar pronto (código ${codigo})`)); return; }
      if (!eraEsperado && codigo !== 0 && onServidorCaiuInesperadamente) onServidorCaiuInesperadamente(codigo);
    });
    aguardarServidorPronto(Date.now(), () => { jaResolveu = true; resolve(); }, (erro) => { if (!jaResolveu) { jaResolveu = true; reject(erro); } });
  });
}

function aguardarServidorDisponivel() {
  return new Promise((resolve, reject) => aguardarServidorPronto(Date.now(), resolve, reject));
}

function aguardarServidorPronto(inicioEm, resolve, reject) {
  const req = http.get(`${URL_BASE}/api/status`, (res) => { res.resume(); if (res.statusCode === 200) return resolve(); tentarNovamente(); });
  req.on('error', tentarNovamente);
  req.setTimeout(2000, () => req.destroy());
  function tentarNovamente() {
    if (Date.now() - inicioEm > TIMEOUT_INICIALIZACAO_MS) return reject(new Error('tempo limite excedido esperando /api/status'));
    setTimeout(() => aguardarServidorPronto(inicioEm, resolve, reject), INTERVALO_POLLING_MS);
  }
}

let onServidorCaiuInesperadamente = null;
function aoServidorCairInesperadamente(callback) { onServidorCaiuInesperadamente = callback; }
function pararServidorSeDono() {
  encerrandoPorQuit = true;
  if (processoServidor && !processoServidor.killed) processoServidor.kill();
  processoServidor = null;
}

function arquivoDeEstadoDeJanela(modulo) {
  const pasta = app.isPackaged ? configurarPastaCompartilhada() : path.join(__dirname, '..', '.dev-estado-janelas');
  if (!app.isPackaged && !fs.existsSync(pasta)) fs.mkdirSync(pasta, { recursive: true });
  return path.join(pasta, `janela-${modulo}.json`);
}

function carregarEstadoDeJanela(modulo) {
  try {
    const dados = JSON.parse(fs.readFileSync(arquivoDeEstadoDeJanela(modulo), 'utf-8'));
    if (typeof dados.width === 'number' && typeof dados.height === 'number') return dados;
  } catch { /* sem estado salvo ainda */ }
  return null;
}

function salvarEstadoDeJanela(modulo, janela) {
  if (janela.isDestroyed() || janela.isMaximized() || janela.isMinimized()) return;
  try { fs.writeFileSync(arquivoDeEstadoDeJanela(modulo), JSON.stringify(janela.getBounds())); } catch { /* não crítico */ }
}

function observarEsalvarEstadoDeJanela(modulo, janela) {
  let temporizador = null;
  const agendar = () => { clearTimeout(temporizador); temporizador = setTimeout(() => salvarEstadoDeJanela(modulo, janela), 400); };
  janela.on('resize', agendar);
  janela.on('move', agendar);
  janela.on('close', () => { clearTimeout(temporizador); salvarEstadoDeJanela(modulo, janela); });
}

function criarJanelaDoModulo(modulo) {
  validarModulo(modulo);
  const cfg = CONFIG_DA_JANELA[modulo];
  const estadoSalvo = cfg.salvarEstado ? carregarEstadoDeJanela(modulo) : null;
  const telaPrincipal = screen.getPrimaryDisplay().bounds;
  const janela = new BrowserWindow({
    width: cfg.kiosk ? telaPrincipal.width : (estadoSalvo?.width ?? cfg.width),
    height: cfg.kiosk ? telaPrincipal.height : (estadoSalvo?.height ?? cfg.height),
    x: cfg.kiosk ? telaPrincipal.x : estadoSalvo?.x,
    y: cfg.kiosk ? telaPrincipal.y : estadoSalvo?.y,
    minWidth: cfg.minWidth, minHeight: cfg.minHeight, resizable: cfg.resizable,
    show: false, icon: iconeDoModulo(modulo), autoHideMenuBar: true, frame: !cfg.kiosk, kiosk: !!cfg.kiosk,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  janela.setMenuBarVisibility(false);
  janela.once('ready-to-show', () => {
    if (cfg.kiosk) { janela.setBounds(screen.getPrimaryDisplay().bounds); janela.setFullScreen(true); }
    janela.show();
    if (!cfg.kiosk && cfg.maximizar) janela.maximize();
  });
  if (cfg.salvarEstado) observarEsalvarEstadoDeJanela(modulo, janela);
  janela.loadURL(URL_BASE + ROTA_DO_MODULO[modulo]);
  return janela;
}

function moduloDaUrl(urlString) {
  let alvo;
  try { alvo = new URL(urlString); } catch { return null; }
  if (alvo.origin !== URL_BASE) return null;
  for (const [modulo, rota] of Object.entries(ROTA_DO_MODULO)) {
    if (alvo.pathname === rota || alvo.pathname.startsWith(rota + '/')) return modulo;
  }
  return null;
}

function focarERestaurar(janela) {
  if (!janela || janela.isDestroyed()) return;
  if (janela.isMinimized()) janela.restore();
  if (!janela.isVisible()) janela.show();
  janela.focus();
}

module.exports = {
  PORT, URL_BASE, ROTA_DO_MODULO, NOME_DO_MODULO, APP_ID_DO_MODULO, CONFIG_DA_JANELA,
  validarModulo, configurarIdentidadeDoApp, configurarPastaCompartilhada, pastaDeDadosDoBackend,
  conectarOuIniciarServidor, aguardarServidorDisponivel, aoServidorCairInesperadamente,
  pararServidorSeDono, criarJanelaDoModulo, moduloDaUrl, focarERestaurar,
};
