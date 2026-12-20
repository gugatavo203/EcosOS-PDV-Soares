// Verificação das três páginas do sistema dentro do Electron: nenhuma pode ter erro de
// JS ao carregar (o admin foi alterado nesta versão: número de versão + changelog).
const { app, BrowserWindow } = require('electron');

const paginas = [
  { nome: '/caixa',         url: 'http://localhost:3000/caixa' },
  { nome: '/admin',         url: 'http://localhost:3000/admin' },
  { nome: '/comunicacoes',  url: 'http://localhost:3000/comunicacoes' },
];
let pass = 0, fail = 0;
const ok = (nome, cond, extra = '') => {
  if (cond) { pass++; console.log(`  OK   ${nome}`); }
  else { fail++; console.log(`  FALHA ${nome} ${extra}`); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function checar(pagina) {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  const erros = [];
  win.webContents.on('console-message', (...args) => {
    const nivel = typeof args[1] === 'object' ? args[0]?.level : args[1];
    const msg = typeof args[1] === 'object' ? args[0]?.message : args[2];
    if (nivel === 'error' || nivel === 3) erros.push(String(msg));
  });
  let carregou = true;
  try { await win.loadURL(pagina.url); } catch (e) { carregou = false; }
  await sleep(800);
  const js = c => win.webContents.executeJavaScript(c, true);
  ok(`${pagina.nome} carregou`, carregou);
  const info = await js(`JSON.stringify({
    titulo: document.title,
    scripts: document.scripts.length,
    erros: (window.__erros||[]).length,
    bodyLen: document.body ? document.body.innerHTML.length : 0
  })`).catch(e => 'ERRO:' + e.message);
  const d = typeof info === 'string' && info.startsWith('{') ? JSON.parse(info) : { bodyLen: 0 };
  ok(`${pagina.nome} renderizou conteúdo`, d.bodyLen > 1000, JSON.stringify(d));
  ok(`${pagina.nome} sem erro de JS`, erros.length === 0, erros.slice(0, 3).join(' | '));
  if (pagina.nome === '/admin') {
    const versao = await js('(function(){ try{ carregarSobre(); return el("sobre-versao").textContent; }catch(e){ return "ERRO:"+e.message; } })()');
    ok('/admin mostra a versão 1.4.1', versao === '1.4.1', 'versao=' + versao);
    const changelog = await js('document.body.innerHTML.includes("v1.4.1")');
    ok('/admin tem a entrada v1.4.1 no histórico', changelog === true);
  }
  win.destroy();
  return d;
}

app.disableHardwareAcceleration();
// sem isso o Electron encerra o app assim que a primeira janela é destruída
app.on('window-all-closed', () => {});
setTimeout(() => { console.error('[WATCHDOG]'); app.exit(3); }, 90000);

app.whenReady().then(async () => {
  try {
    const admin = await checar(paginas[1]);
    await checar(paginas[0]);
    await checar(paginas[2]);
    console.log(`\n=== RESULTADO: ${pass} ok, ${fail} falha(s) ===`);
    app.exit(fail ? 1 : 0);
  } catch (e) { console.error('ERRO:', e); app.exit(2); }
});
