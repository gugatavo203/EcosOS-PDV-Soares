// ── Preload ───────────────────────────────────────────────────────────────
// Roda em contexto isolado, antes do carregamento da página, com acesso
// limitado a APIs do Node/Electron e à página que será carregada.
//
// O frontend do PDV Soares (caixa/admin/comunicações) só usa `fetch()` e
// `localStorage` — ambas APIs padrão do navegador, disponíveis normalmente
// mesmo com contextIsolation:true e nodeIntegration:false. Por isso este
// preload não precisa expor quase nada: a recomendação de segurança do
// Electron é não expor superfície de API além do estritamente necessário.
//
// Deixamos apenas um objeto pequeno e somente-leitura (versões do runtime)
// como ponto de extensão para uso futuro (ex.: tela "Sobre"), sem abrir
// acesso a nenhuma API do sistema operacional ou do Node.

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('pdvDesktop', Object.freeze({
  versoes: Object.freeze({
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  }),
}));
