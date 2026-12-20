# PDV Soares

> ## ⚠️ Isto é uma simulação
> O PDV Soares **simula** um caixa de supermercado. **Não é um PDV de verdade** e não deve ser usado
> em operação comercial: não emite nota fiscal, não se comunica com bancos, adquirentes nem com a
> Receita, e não movimenta dinheiro real. O PicJoy (pagamentos) é uma instituição **fictícia**, a
> balança é um **simulador** e todos os produtos, clientes, nomes e e-mails de exemplo são inventados.
>
> O projeto está em evolução. A versão 2.0 será adaptada para que outras pessoas possam usá-lo.

Simulador de sistema de ponto de venda (PDV) para estudo e experimentação.
Versão deste repositório: **1.4.1**.

Roda como servidor local (Node.js + Express) com frontends web servidos por ele, e pode ser
empacotado como aplicativo desktop com Electron.

## Módulos

| Módulo | Rota | O que faz |
|---|---|---|
| Caixa (PDV) | `/caixa` | Operação de venda: leitura de código, quantidade com `*`, pesagem (F3), pagamentos, estorno de item (F7), sangria e suprimento |
| Painel Administrativo | `/admin` | Cadastros, estoque, usuários, clientes/crediário, vales, backup, histórico de versões |
| Central de Comunicações | `/comunicacoes` | Central de comunicações do supermercado |
| PicJoy | `/picjoy` e `/api/picjoy` | Serviço de pagamentos (PIX, débito, crédito), ver abaixo |
| Balança | `/api/balanca` | Periférico de pesagem como serviço independente, ver abaixo |

## Stack

Node.js, Express, sql.js (SQLite), Socket.IO, JWT (`jsonwebtoken`), bcryptjs, JavaScript vanilla
no frontend e Electron para o desktop.

## Como rodar

```bash
npm install
npm run seed     # cria o banco com usuários e produtos fictícios (as senhas são geradas e mostradas uma vez)
npm start        # sobe o servidor em http://localhost:3000
```

- PDV: http://localhost:3000/caixa
- Admin: http://localhost:3000/admin

Para abrir como aplicativo desktop (o Electron sobe o servidor sozinho):

```bash
npm run electron         # PDV + Admin
npm run electron:pdv     # só o PDV
npm run electron:admin   # só o Painel Administrativo
```

### Configuração

Veja `.env.example`. Variáveis: `PORT`, `JWT_SECRET` e `PDV_DATA_DIR`.

**Usuários de exemplo** criados pelo seed: `admin`, `gerente`, `operador1` e `operador2`.
As senhas são geradas aleatoriamente e aparecem **uma única vez** no terminal. Para escolher as suas,
defina antes `SEED_SENHA_ADMIN`, `SEED_SENHA_GERENTE`, `SEED_SENHA_OPERADOR1` e `SEED_SENHA_OPERADOR2`.
Nenhuma senha fica salva no repositório.

## Arquitetura (resumo)

```
backend/
  server.js            servidor HTTP + Socket.IO, monta as rotas
  database/            db.js (esquema SQLite/sql.js) e seed.js
  routes/              auth, produtos, vendas, caixa, estoque, clientes, vales, backup, cargas, balanca, picjoy...
  services/
    picjoy/            serviço de pagamentos (pix, débito, crédito, transações)
    balanca/           serviço da balança + simulador do equipamento
  config/features.js   feature flags
frontend/              caixa, admin, comunicacoes, shared
electron/              moldura desktop (main, splash, builds do PDV e do Admin)
_testes/               testes de API, balança, PicJoy e harness de frontend
docs/                  documentação e planejamento
```

### PicJoy

Instituição financeira **fictícia** que processa PIX, débito e crédito para o PDV. É um
componente separado do PDV, com API assíncrona (`POST /api/picjoy/pagamento`, consulta de
transação e estorno) e um processador interno. O PDV só fecha a venda com pagamento eletrônico
se existir uma transação PicJoy aprovada correspondente à forma de pagamento. Deve ser preservado.

### Balança

Serviço independente, na mesma linha do PicJoy. O PDV **solicita** a pesagem
(`POST /api/balanca/pesagem`), acompanha a leitura e **confirma o consumo**; preço, desconto,
estoque e venda continuam sendo responsabilidade do PDV. Se o equipamento estiver
indisponível ou falhar, o PDV recebe erro: o serviço nunca devolve peso estimado.
O comportamento físico fica em `services/balanca/simulador.js`.

### Feature flags

`backend/config/features.js` controla funcionalidades desligadas mas ainda implementadas.
Hoje: `CARGA_HABILITADA: false` (sincronização Admin → PDV, desativada em 01/09/2026).

## Testes

Os testes em `_testes/` rodam contra o backend real e precisam das mesmas senhas do seed.
Exemplo (PowerShell: use `$env:NOME="valor"`; no Linux/macOS: `export NOME=valor`):

```bash
# defina as 3 variáveis antes do seed e dos testes:
#   SEED_SENHA_ADMIN, SEED_SENHA_GERENTE, SEED_SENHA_OPERADOR1
npm run seed
npm start                          # em outro terminal
node _testes/api-test.js
node _testes/balanca-test.js
node _testes/picjoy-offline-test.js   # roda em processo, sem servidor
```

## Empacotamento

```bash
npm run dist:pdv     # instalador do PDV em dist/pdv
npm run dist:admin   # instalador do Painel Administrativo em dist/admin
npm run dist:all
```

Quando empacotado, o banco fica fora do pacote (na pasta de dados do usuário, via `PDV_DATA_DIR`).
Instaladores não são versionados: publique-os na aba **Releases** do GitHub.

## Documentação

- [`docs/PLANEJAMENTO.md`](docs/PLANEJAMENTO.md): visão, decisões, roadmap e pendências do projeto
- [`electron/README.md`](electron/README.md): detalhes da moldura Electron
