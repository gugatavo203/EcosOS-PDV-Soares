// PicJoy — lógica de débito.
//
// Estrutura pensada para futuramente suportar cartões fictícios com saldo
// próprio; por enquanto usa um saldo aleatório gerado na criação da
// transação (suficiente para a esmagadora maioria das compras), o que já
// permite o caminho de "saldo insuficiente" acontecer de forma consistente
// dentro de uma mesma transação, em vez de um sorteio isolado.

function iniciar({ valor }) {
  // saldo fictício do cartão: quase sempre confortavelmente acima da compra
  const saldoFicticio = valor * (1.5 + Math.random() * 8);
  return {
    status: 'solicitado',
    ultimos_quatro: String(Math.floor(1000 + Math.random() * 9000)),
    nsu: String(Math.floor(100000 + Math.random() * 900000)),
    _saldoFicticio: Number(saldoFicticio.toFixed(2)),
  };
}

function avancar(transacao, { estaOnline, chanceDeHiccup, CODIGOS, latenciaAtual }) {
  if (!estaOnline) {
    return { status: 'erro', codigo: '91', mensagem: CODIGOS['91'], delayMs: 0 };
  }

  switch (transacao.status) {
    case 'solicitado':
      return { status: 'autorizando', delayMs: latenciaAtual(120, 250) };

    case 'autorizando': {
      if (transacao.valor > transacao._saldoFicticio) {
        return { status: 'negado', codigo: '51', mensagem: CODIGOS['51'] };
      }
      // recusa ocasional independente de saldo (ex: cartão bloqueado no fictício)
      if (Math.random() < 0.02) {
        return { status: 'negado', codigo: '05', mensagem: CODIGOS['05'] };
      }
      return { status: 'processando', delayMs: latenciaAtual(150, 300) };
    }

    case 'processando': {
      if (chanceDeHiccup()) {
        return { status: 'falha_comunicacao', delayMs: latenciaAtual(200, 350) };
      }
      return {
        status: 'aprovado',
        codigo: '00',
        mensagem: CODIGOS['00'],
        codigo_autorizacao: String(Math.floor(100000 + Math.random() * 900000)),
      };
    }

    case 'falha_comunicacao':
      // comunicação se restabelece na grande maioria dos casos
      if (Math.random() < 0.15) {
        return { status: 'erro', codigo: '96', mensagem: CODIGOS['96'] };
      }
      return {
        status: 'aprovado',
        codigo: '00',
        mensagem: CODIGOS['00'],
        codigo_autorizacao: String(Math.floor(100000 + Math.random() * 900000)),
      };

    default:
      return { status: 'erro', codigo: '96', mensagem: CODIGOS['96'] };
  }
}

module.exports = { iniciar, avancar };
