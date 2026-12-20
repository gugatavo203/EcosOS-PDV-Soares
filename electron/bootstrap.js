const { app, Menu, dialog, shell } = require('electron');
const path = require('path');
const nucleo = require('./nucleo');
const hub = require('./hub');
const splash = require('./splash');
const updater = require('./updater');

let moduloAtual = null;
let janelaPrincipal = null;

function infoDeRelancamento() {
  return { comando: process.execPath, args: app.isPackaged ? [] : [path.join(__dirname, 'apps', `${moduloAtual}.js`)] };
}

function iniciarApp(modulo) {
  moduloAtual = modulo;
  nucleo.validarModulo(modulo);
  const temLock = app.requestSingleInstanceLock();
  if (!temLock) { app.quit(); return; }
  app.on('second-instance', () => nucleo.focarERestaurar(janelaPrincipal));
  app.whenReady().then(() => subir(modulo));
  app.on('window-all-closed', () => { nucleo.pararServidorSeDono(); app.quit(); });
  app.on('before-quit', () => nucleo.pararServidorSeDono());
}

async function subir(modulo) {
  nucleo.configurarIdentidadeDoApp(modulo);
  Menu.setApplicationMenu(null);
  splash.abrirSplash();
  splash.atualizarStatus('Conectando ao sistema...');
  const { souHost } = await hub.iniciar(modulo, infoDeRelancamento());
  try {
    if (souHost) { splash.atualizarStatus('Iniciando servidor local...'); await nucleo.conectarOuIniciarServidor(); }
    else { splash.atualizarStatus('Aguardando o sistema ficar disponível...'); await nucleo.aguardarServidorDisponivel(); }
  } catch (erro) {
    splash.fecharSplash();
    dialog.showErrorBox(`${nucleo.NOME_DO_MODULO[modulo]} — Não foi possível iniciar`,
      'O servidor local não respondeu a tempo.\n\nFeche o aplicativo e tente novamente. Se o problema persistir, verifique se outro programa não está usando a porta ' + nucleo.PORT + '.\n\nDetalhes técnicos: ' + erro.message);
    app.quit();
    return;
  }
  nucleo.aoServidorCairInesperadamente((codigo) => {
    dialog.showErrorBox(`${nucleo.NOME_DO_MODULO[modulo]} — Conexão perdida`,
      'O servidor local foi encerrado inesperadamente (código ' + codigo + ').\n\nOs outros aplicativos abertos também vão perder a conexão. Feche e abra novamente.');
  });
  splash.atualizarStatus('Pronto.');
  splash.fecharSplash();
  janelaPrincipal = nucleo.criarJanelaDoModulo(modulo);
  hub.registrarJanelaPropria(janelaPrincipal);
  interceptarNavegacaoParaOutrosApps(janelaPrincipal);
  updater.verificarAtualizacoes(janelaPrincipal);
}

function interceptarNavegacaoParaOutrosApps(janela) {
  janela.webContents.on('will-navigate', (evento, urlDestino) => {
    const modulo = nucleo.moduloDaUrl(urlDestino);
    if (!modulo) return;
    evento.preventDefault();
    hub.pedirAbrirOuFocar(modulo);
  });
  janela.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

module.exports = { iniciarApp };
