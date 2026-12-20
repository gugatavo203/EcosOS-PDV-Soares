# PDV Soares — Electron

Esta pasta contém só a "moldura" desktop do sistema. Nada do backend, das
rotas, do banco ou do frontend foi alterado — o Electron sobe o mesmo
`backend/server.js` de sempre como processo filho e abre janelas nativas
apontando para as rotas que ele já serve.

## Arquivos

- **main.js** — processo principal: sobe o servidor, espera `/api/status`
  responder, abre as janelas e intercepta a navegação entre módulos.
- **preload.js** — roda em contexto isolado; hoje só expõe `window.pdvDesktop.versoes`
  (informação inofensiva, sem acesso a nada do sistema). O frontend atual
  não precisa de mais nada porque só usa `fetch`/`localStorage`.
- **splash.js** + **splash.html** — tela de espera enquanto o servidor sobe.
- **updater.js** — stub vazio, documentado, pronto para receber
  `electron-updater` quando isso for implementado.

## Rodar em desenvolvimento

```
npm install
npm run electron
```

Isso sobe o servidor automaticamente e abre o PDV maximizado. Não precisa
rodar `npm start` antes — o Electron cuida disso sozinho.

Variáveis úteis:
- `PORT` — muda a porta do servidor (padrão 3000).

## Comportamento das janelas

| Módulo        | Rota            | Ao abrir           |
|----------------|-----------------|---------------------|
| PDV            | `/caixa`        | Maximizada (`maximize()`, mantém a barra de título do Windows) |
| Admin          | `/admin`        | Tamanho normal, redimensionável |
| Comunicações   | `/comunicacoes` | Tamanho normal, redimensionável |

Os links que já existem no sistema (`window.location='/admin'` etc., em
`frontend/admin` e `frontend/caixa`) continuam funcionando sem nenhuma
alteração — o `main.js` intercepta essa navegação e abre/foca a janela
certa em vez de trocar o conteúdo da janela atual. Se o usuário fechar
uma janela e voltar a abrir aquele módulo, ela nasce de novo com a
configuração de tamanho correta para aquele módulo.

## Empacotamento (preparado, ainda não executado)

O bloco `build` do `package.json` já está configurado para o
electron-builder (Windows via NSIS, ícone em `assets/icon.ico`; Linux e
macOS também mapeados para quando forem necessários). Para gerar o
instalador do Windows quando for a hora:

```
npm run dist:win
```

Isso ainda não foi rodado — só a estrutura está pronta.

### Sobre o banco de dados quando empacotado

`backend/database/database.sqlite` e `backend/database/backups/` ficam
**fora** do pacote instalável (excluídos no `files` do `build`), porque um
`app.asar` é somente leitura e o sistema precisa gravar no banco.

Quando `app.isPackaged` é verdadeiro, o `main.js` define a variável de
ambiente `PDV_DATA_DIR` apontando para `app.getPath('userData')` (a pasta
de dados padrão do Windows para o app) antes de subir o servidor.
`backend/database/db.js` e `backend/routes/backup.js` foram ajustados para
respeitar essa variável quando ela existir — e usar exatamente o caminho de
sempre quando ela não existir, como acontece hoje rodando via
`npm start`. Ou seja: instalação nova começa com banco vazio (populado pelo
fluxo normal de seed/uso), sem tocar em nada que já esteja rodando por
fora do Electron.

### Ícone

`assets/icon.png` e `assets/icon.ico` são placeholders gerados para este
momento da migração. Troque pelos arquivos definitivos quando tiver a arte
final — os caminhos já estão referenciados em `main.js` e no bloco `build`.
