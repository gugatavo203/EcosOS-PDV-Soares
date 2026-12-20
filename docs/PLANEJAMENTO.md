# PDV Soares — Planejamento

Documento de planejamento do projeto. Reúne o que está **confirmado no código da v1.4.1** e o que
foi **informado pelo autor** em conversas anteriores. Onde algo não pôde ser verificado,
está marcado como **[A CONFIRMAR]**. Não há trechos de código aqui, só o que foi pensado e decidido.

> **Escopo:** o PDV Soares é uma **simulação** de caixa de supermercado, não um PDV real (sem emissão
> fiscal, sem integração com bancos, adquirentes ou Receita). Dados de exemplo são fictícios.
> A versão 2.0 será adaptada para uso por outras pessoas. Até lá, o repositório não deve conter
> credenciais, dados pessoais nem dados de operações reais.

> Este repositório contém a **v1.4.1**. Foram mencionadas versões mais novas (1.5.0 e 1.7.0) e uma
> reconstrução em Rust (PDV Soares 2.0). Nada disso está neste repositório. **[A CONFIRMAR]** qual
> versão deve ser a base oficial do repositório.

## 1. Visão do projeto

- **O que é:** simulador de sistema de ponto de venda (PDV) para supermercado, para estudo e experimentação.
- **Composição:** caixa (PDV), painel administrativo e central de comunicações, rodando sobre um
  servidor local, com opção de aplicativo desktop (Electron).
- **Princípio de evolução:** refinar e consolidar o que já existe, preservando arquitetura e
  aparência, em vez de recriar o sistema.
- **Objetivo final:** **[A CONFIRMAR]** (não está documentado de forma explícita).

## 2. Estado atual (v1.4.1)

Confirmado no código e nos testes que acompanham o projeto:

- Servidor Express com rotas de auth, produtos, vendas, caixa, estoque, clientes/crediário, vales,
  backup (inclui backup automático agendado), recuperação, cargas, balança e PicJoy.
- Caixa com: quantidade antes de `*`, F3 (pesagem), F7 (estorno de item por posição),
  pagamentos em dinheiro, PIX, débito, crédito, crediário e vale.
- Sangria e suprimento exigem login e senha de supervisor **validados no backend**, com registro de auditoria.
- PicJoy e balança existem como serviços separados.
- Electron com dois aplicativos (PDV e Painel Administrativo), cada um com seu instalador.
- Testes de regressão em `_testes/` (os logs enviados mostram 72 verificações de frontend e 11 de páginas, sem falhas).
- Funcionalidade de **Carga** (sincronização Admin → PDV) implementada, mas **desligada** por flag desde 01/09/2026.

Parado / não confirmado: impressão simulada (fora do escopo da 1.4.1); status final de cada
melhoria prevista (seção 5) **[A CONFIRMAR]**.

## 3. Decisões tomadas

| Decisão | Motivo | Descartado |
|---|---|---|
| Preservar a arquitetura e a aparência; não recriar o sistema | Evitar regressões e retrabalho; o sistema já funciona | Reescrever do zero na 1.4.x |
| Um agente de código deve ler o código real antes de alterar | Evitar mudanças que ignorem o que já existe | Alterar com base em suposições |
| Não recriar F7, PicJoy e impressão já existentes | Já implementados | Reimplementar |
| Balança como serviço/periférico independente, nos moldes do PicJoy | Desacoplar o hardware do PDV | Simular a balança dentro do HTML |
| O PDV solicita e consome a leitura da balança; nunca estima peso | Peso inventado não é peso | Peso aproximado quando falha |
| Peso do simulador determinístico, sem `Math.random()` | Uma balança real repete a mesma leitura para o mesmo item | Peso sorteado a cada leitura |
| Impressora como componente separado do PDV | Mesma lógica de desacoplamento | Misturar impressão ao PDV |
| Impressão simulada fora do escopo da 1.4.1 | Delimitar a versão | Incluir na 1.4.1 |
| Senha de supervisor de sangria/suprimento validada no backend | Checagem só no frontend seria decorativa | Validar apenas no navegador |
| Carga desativada por flag, mantendo o código | Pedido de manter o código sem acesso pelo app | Apagar o código |
| Segredo JWT vem do ambiente, com valor aleatório de fallback | Evitar segredo fixo e previsível | Segredo fixo no código |
| Dois instaladores (PDV e Admin) | Públicos e máquinas diferentes | Instalador único **[A CONFIRMAR]** |

## 4. Arquitetura e módulos

**PicJoy**
- Faz: processa PIX, débito e crédito (fictício), com API assíncrona, transações em memória, códigos de resposta e processador interno.
- Definido: dependência arquitetural dos pagamentos; deve ser preservado; tem página mínima de verificação em `/picjoy`.
- Pendência: estado em produção **[A CONFIRMAR]**; PIX automático baseado no PicJoy era melhoria prevista.

**Balança (serviço independente)**
- Faz: recebe pedido de pesagem, controla estados (aguardando, pesando, estabilizando, estável, leitura enviada, erro, desconectada, ocupada), uma plataforma por item, e expira sessão esquecida.
- Definido: limites configuráveis, só admin/gerente configuram, erro claro se desconectada ou ocupada.
- Pendência: integração com equipamento real **[A CONFIRMAR]**; hoje há simulador.

**Impressora**
- Existe e deve ser preservada. É componente separado do PDV. Não há emissão de documento fiscal no código da 1.4.1 (é simulação). **[A CONFIRMAR]** detalhes da impressão.

**Electron**
- Moldura desktop que sobe o mesmo servidor como processo filho. Atualizador automático ainda é um esboço vazio.

**Demais módulos:** crediário, vales, estoque, backup, recuperação de acesso, comunicações, carga (desligada).

## 5. Roadmap e backlog

Melhorias previstas para a 1.4.1 (status de cada uma **[A CONFIRMAR]**):

1. Entrada rápida com `*` (quantidade) — presente no código.
2. Senha de backend para sangria e suprimento — presente no código.
3. Integração com a balança como serviço separado — presente no código.
4. PIX automático baseado no PicJoy.
5. Permitir Enter no campo de desconto.
6. Testes de regressão — existem em `_testes/`.

Depois da 1.4.1 (ordem de prioridade **[A CONFIRMAR]**): publicar no GitHub e versionar; definir a versão-base;
empacotar o PDV (o instalador do Painel já foi gerado em uma versão posterior); atualizador automático;
adaptar o sistema para uso por outras pessoas (versão 2.0).

## 6. Ideias em aberto

- Reativar a Carga (basta mudar a flag, o código está pronto).
- Impressora como componente separado, incluindo impressão simulada.
- PDV Soares 2.0 em Rust: relação com a linha Node/Electron **[A CONFIRMAR]**.

## 7. Problemas e riscos levantados

- **Senhas do seed:** agora são geradas aleatoriamente (ou vêm de variáveis de ambiente). Antes, eram fixas no código; o histórico do Git só tem a versão atual.
- **Segredo JWT:** sem `JWT_SECRET`, os logins caem a cada reinício.
- **Teste do PicJoy:** tinha um caminho errado para o módulo; corrigido.
- **Documentação do Electron desatualizada:** `electron/README.md` cita `npm run dist:win` e `assets/icon.ico`, que não existem mais; os comandos atuais são `dist:pdv` e `dist:admin`.
- **Estado em memória do PicJoy:** as transações somem ao reiniciar.
- **Limite do corpo das requisições:** 50 MB, usado para restauração de backup.

## 8. Histórico da evolução

Só o que se pode datar com segurança (datas de arquivos e do código):

- 06/2026: base do sistema, com autenticação, usuários, recuperação e estoque.
- 07/2026: clientes/crediário e vales.
- 08/2026: backup, moldura Electron e empacotamento.
- 01/09/2026: Carga desativada por flag; configurações de build separadas para PDV e Admin (datas dos arquivos).
- 09/2026: PicJoy dividido por meio de pagamento, serviço da balança e v1.4.1.
- 12/2026: limpeza para publicação: limpeza de material fora do escopo, senhas fora do código, dados de exemplo genéricos e aviso de simulação.
- Depois (informado pelo autor, não está neste repositório): v1.5.0, v1.7.0 e PDV Soares 2.0 em Rust. **[A CONFIRMAR]** datas.

As conversas anteriores completas **não** foram reconstruídas aqui: este histórico vem do código e
das anotações disponíveis.

## 9. Onde paramos

- **Último assunto:** publicar o projeto no GitHub e organizar o repositório.
- **Próximo passo:** subir este repositório, decidir se a base oficial é a 1.4.1 ou uma versão mais nova,
  e então revisar o backlog da seção 5.
