// Armazenamento em memória das transações do PicJoy.
//
// Propositalmente NÃO usa o banco sql.js do PDV: o PicJoy representa uma
// instituição financeira externa fictícia, e transações de pagamento são
// efêmeras por natureza (resolvem em segundos). Perder esse histórico ao
// reiniciar o servidor não tem consequência real — o que importa (a venda
// em si) já fica registrado em `vendas` pelo PDV normalmente.

const transacoes = new Map();

let _sequencia = 0;
function gerarId() {
  _sequencia = (_sequencia + 1) % 1000000;
  return `PJ-${Date.now()}-${_sequencia}`;
}

function criar({ tipo, valor, ...extra }) {
  const id = gerarId();
  const transacao = {
    id,
    tipo,
    valor: Number(valor),
    status: 'processando',
    criada_em: new Date().toISOString(),
    processada_em: null,
    codigo: null,
    mensagem: null,
    ...extra,
  };
  transacoes.set(id, transacao);
  return transacao;
}

function buscar(id) {
  return transacoes.get(id) || null;
}

function atualizar(id, dados) {
  const transacao = transacoes.get(id);
  if (!transacao) return null;
  Object.assign(transacao, dados);
  return transacao;
}

function listar() {
  return Array.from(transacoes.values());
}

module.exports = { criar, buscar, atualizar, listar };
