const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const nucleo = require('./nucleo');
const splash = require('./splash');
const updater = require('./updater');

const janelas = { pdv: null, admin: null };
const obtevesLock = app.requestSingleInstanceLock();
if (!obtevesLock) {
  app.quit();
} else {
  app.on('second-instance', () => nucleo.focarERestaurar(janelas.pdv || janelas.admin));
  app.whenReady().then(iniciarAplicativo);
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') { nucleo.pararServidorSeDono(); app.quit(); } });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) abrirJanela('pdv'); });
  app.on('before-quit', () => nucleo.pararServidorSeDono());
}

async function iniciarAplicativo() {
  Menu.setApplicationMenu(null);
  splash.abrirSplash();
  splash.atualizarStatus('Iniciando servidor local...');
  try {
    await nucleo.conectarOuIniciarServidor();
  } catch (erro) {
    splash.fecharSplash();
    dialog.showErrorBox('PDV Soares — Não foi possível iniciar',
      'O servidor local não respondeu a tempo.\n\nFeche o aplicativo e tente novamente. Se o problema persistir, verifique se outro programa não está usando a porta ' + nucleo.PORT + '.\n\nDetalhes técnicos: ' + erro.message);
    app.quit();
    return;
  }
  nucleo.aoServidorCairInesperadamente((codigo) => {
    dialog.showErrorBox('PDV Soares — Conexão perdida', 'O servidor local foi encerrado inesperadamente (código ' + codigo + ').\n\nFeche e abra o aplicativo novamente.');
  });
  splash.atualizarStatus('Pronto.');
  splash.fecharSplash();
  const janelaPdv = abrirJanela('pdv');
  updater.verificarAtualizacoes(janelaPdv);
}

function abrirJanela(modulo) {
  const existente = janelas[modulo];
  if (existente && !existente.isDestroyed()) { nucleo.focarERestaurar(existente); return existente; }
  const janela = nucleo.criarJanelaDoModulo(modulo);
  interceptarNavegacaoEntreModulos(janela);
  janela.on('closed', () => { janelas[modulo] = null; });
  janelas[modulo] = janela;
  return janela;
}

function interceptarNavegacaoEntreModulos(janela) {
  janela.webContents.on('will-navigate', (evento, urlDestino) => {
    const modulo = nucleo.moduloDaUrl(urlDestino);
    if (!modulo) return;
    evento.preventDefault();
    abrirJanela(modulo);
  });
  janela.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
