// ── Atualizador automático (stub) ────────────────────────────────────────
// Ponto de extensão para quando o projeto adotar atualização automática.
// Hoje não faz nada — só documenta onde essa lógica deve entrar.
//
// Caminho recomendado quando for implementar de verdade:
//   1. npm install electron-updater
//   2. Publicar releases (ex.: GitHub Releases) e configurar `publish` no
//      bloco "build" do package.json (electron-builder já está preparado
//      para isso, ver README da pasta electron/).
//   3. Chamar verificarAtualizacoes(janelaPrincipal) a partir de main.js,
//      depois que a janela principal estiver visível — nunca antes disso,
//      para não atrasar a abertura do app.
//
// function verificarAtualizacoes(janela) {
//   const { autoUpdater } = require('electron-updater');
//   autoUpdater.checkForUpdatesAndNotify();
// }

function verificarAtualizacoes(_janela) {
  // Intencionalmente vazio por enquanto.
}

module.exports = { verificarAtualizacoes };
