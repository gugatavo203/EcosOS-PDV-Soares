const net = require('net');
const fs = require('fs');
const path = require('path');
const { app, dialog } = require('electron');
const nucleo = require('./nucleo');

const HUB_PORT = 39413;
const HOST = '127.0.0.1';
let clientesConectados = {};
let registroPersistente = {};
let socketCliente = null;
let souHost = false;
let meuModulo = null;
let minhaJanela = null;
let infoDeRelancamentoLocal = null;

function arquivoDeRegistro() {
  const pasta = app.isPackaged ? path.join(app.getPath('appData'), 'PDVSoares') : path.join(__dirname, '..', '.dev-estado-janelas');
  if (!fs.existsSync(pasta)) fs.mkdirSync(pasta, { recursive: true });
  return path.join(pasta, 'apps-registro.json');
}
function carregarRegistroPersistente() { try { return JSON.parse(fs.readFileSync(arquivoDeRegistro(), 'utf-8')); } catch { return {}; } }
function salvarRegistroPersistente() { try { fs.writeFileSync(arquivoDeRegistro(), JSON.stringify(registroPersistente, null, 2)); } catch {} }

function iniciar(modulo, infoDeRelancamento) {
  meuModulo = modulo;
  infoDeRelancamentoLocal = infoDeRelancamento;
  return new Promise((resolve) => tentarSerHost(resolve));
}

function tentarSerHost(resolve) {
  const servidor = net.createServer((socket) => tratarConexaoDeCliente(socket));
  servidor.once('error', () => { servidor.close(); conectarComoCliente(resolve); });
  servidor.listen(HUB_PORT, HOST, () => {
    souHost = true;
    registroPersistente = carregarRegistroPersistente();
    registroPersistente[meuModulo] = infoDeRelancamentoLocal;
    salvarRegistroPersistente();
    resolve({ souHost: true });
  });
}

function tratarConexaoDeCliente(socket) {
  let buffer = '';
  socket.on('data', (pedaco) => {
    buffer += pedaco.toString();
    let indice;
    while ((indice = buffer.indexOf('\n')) >= 0) {
      const linha = buffer.slice(0, indice); buffer = buffer.slice(indice + 1);
      if (linha.trim()) processarMensagemNoHost(JSON.parse(linha), socket);
    }
  });
  socket.on('close', () => { for (const [m, s] of Object.entries(clientesConectados)) if (s === socket) delete clientesConectados[m]; });
  socket.on('error', () => {});
}

function processarMensagemNoHost(msg, socket) {
  if (msg.tipo === 'registrar') {
    clientesConectados[msg.modulo] = socket;
    registroPersistente[msg.modulo] = msg.infoDeRelancamento;
    salvarRegistroPersistente();
    return;
  }
  if (msg.tipo === 'abrir-ou-focar') abrirOuFocarComoHost(msg.modulo);
}

function conectarComoCliente(resolve) {
  const socket = net.connect(HUB_PORT, HOST, () => {
    socketCliente = socket;
    enviar(socket, { tipo: 'registrar', modulo: meuModulo, infoDeRelancamento: infoDeRelancamentoLocal });
    resolve({ souHost: false });
  });
  let buffer = '';
  socket.on('data', (pedaco) => {
    buffer += pedaco.toString();
    let indice;
    while ((indice = buffer.indexOf('\n')) >= 0) {
      const linha = buffer.slice(0, indice); buffer = buffer.slice(indice + 1);
      if (linha.trim()) processarMensagemNoCliente(JSON.parse(linha));
    }
  });
  socket.on('close', () => { socketCliente = null; setTimeout(() => tentarSerHost(() => {}), 300 + Math.random() * 300); });
  socket.on('error', () => {});
}

function processarMensagemNoCliente(msg) { if (msg.tipo === 'focar' && minhaJanela) nucleo.focarERestaurar(minhaJanela); }
function enviar(socket, objeto) { try { socket.write(JSON.stringify(objeto) + '\n'); } catch {} }
function registrarJanelaPropria(janela) { minhaJanela = janela; }

function pedirAbrirOuFocar(moduloAlvo) {
  if (moduloAlvo === meuModulo) { if (minhaJanela) nucleo.focarERestaurar(minhaJanela); return; }
  if (souHost) abrirOuFocarComoHost(moduloAlvo);
  else if (socketCliente) enviar(socketCliente, { tipo: 'abrir-ou-focar', modulo: moduloAlvo });
}

function abrirOuFocarComoHost(moduloAlvo) {
  if (moduloAlvo === meuModulo) { if (minhaJanela) nucleo.focarERestaurar(minhaJanela); return; }
  const socketDoAlvo = clientesConectados[moduloAlvo];
  if (socketDoAlvo) { enviar(socketDoAlvo, { tipo: 'focar' }); return; }
  lancarModulo(moduloAlvo);
}

function lancarModulo(modulo) {
  const info = registroPersistente[modulo];
  const { NOME_DO_MODULO } = nucleo;
  if (!info || !info.comando) {
    dialog.showMessageBox({ type: 'info', title: 'PDV Soares', message: `Abra "${NOME_DO_MODULO[modulo]}" pelo menos uma vez pelo atalho do Windows para habilitar a navegação direta a partir daqui.` });
    return;
  }
  const { spawn } = require('child_process');
  try { spawn(info.comando, info.args || [], { detached: true, stdio: 'ignore' }).unref(); }
  catch (erro) { dialog.showErrorBox('PDV Soares', `Não foi possível abrir "${NOME_DO_MODULO[modulo]}".\n\n${erro.message}`); }
}

module.exports = { iniciar, registrarJanelaPropria, pedirAbrirOuFocar };
