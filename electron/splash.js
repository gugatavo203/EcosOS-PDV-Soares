// ── Janela de splash ──────────────────────────────────────────────────────
// Tela leve, sem moldura, mostrada enquanto o servidor local sobe.
// Não carrega nenhum conteúdo remoto nem depende da API — é só HTML estático.

const { BrowserWindow } = require('electron');
const path = require('path');

let janelaSplash = null;

function abrirSplash() {
  janelaSplash = new BrowserWindow({
    width: 380,
    height: 260,
    frame: false,
    resizable: false,
    movable: true,
    center: true,
    show: false,
    skipTaskbar: true,
    backgroundColor: '#0d0d0b',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  janelaSplash.setMenuBarVisibility(false);
  janelaSplash.loadFile(path.join(__dirname, 'splash.html'));
  janelaSplash.once('ready-to-show', () => janelaSplash?.show());
  janelaSplash.on('closed', () => { janelaSplash = null; });
  return janelaSplash;
}

// atualiza o texto de status exibido no splash (ex.: "Iniciando servidor...",
// "Servidor não respondeu, tentando novamente..."). Puramente cosmético —
// não recebe entrada do usuário, por isso não precisa de preload/IPC dedicado.
function atualizarStatus(texto) {
  if (!janelaSplash || janelaSplash.isDestroyed()) return;
  const seguro = JSON.stringify(String(texto));
  janelaSplash.webContents.executeJavaScript(
    `document.getElementById('status') && (document.getElementById('status').textContent = ${seguro});`
  ).catch(() => {});
}

function fecharSplash() {
  if (janelaSplash && !janelaSplash.isDestroyed()) janelaSplash.close();
  janelaSplash = null;
}

module.exports = { abrirSplash, atualizarStatus, fecharSplash };
