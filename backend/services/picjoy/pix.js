// PicJoy — lógica de cobrança PIX.
//
// O PDV é responsável por gerar e exibir o QR Code; este módulo só cuida da
// transação em si (o "banco" do outro lado). Como é uma simulação, não existe
// um cliente real escaneando o código — o próprio módulo avança o relógio da
// cobrança de forma que a maioria aprova em poucos segundos, ocasionalmente
// com uma recuperação de erro temporário no meio do caminho, e raramente
// expira (como se o cliente tivesse demorado demais para pagar).

function iniciar({ valor }, { latenciaAtual }) {
  return {
    status: 'aguardando_pagamento',
    identificador_cobranca: `PIX-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
    _proximoPasso: Date.now() + latenciaAtual(150, 300),
  };
}

function avancar(transacao, { estaOnline, chanceDeHiccup, CODIGOS, latenciaAtual }) {
  if (!estaOnline) {
    return { status: 'erro', codigo: '91', mensagem: CODIGOS['91'], delayMs: 0 };
  }

  switch (transacao.status) {
    case 'aguardando_pagamento': {
      // pequena chance do cliente fictício "não pagar a tempo"
      if (Math.random() < 0.03) {
        return { status: 'expirado', codigo: '68', mensagem: CODIGOS['68'] };
      }
      return { status: 'pagamento_identificado', delayMs: latenciaAtual(120, 250) };
    }

    case 'pagamento_identificado':
      return { status: 'confirmando', delayMs: latenciaAtual(120, 280) };

    case 'confirmando': {
      if (chanceDeHiccup()) {
        return { status: 'erro_temporario', delayMs: latenciaAtual(200, 350) };
      }
      return { status: 'aprovado', codigo: '00', mensagem: CODIGOS['00'] };
    }

    case 'erro_temporario':
      return { status: 'recuperacao', delayMs: latenciaAtual(250, 450) };

    case 'recuperacao':
      // depois de se recuperar, a esmagadora maioria conclui normalmente
      if (Math.random() < 0.1) {
        return { status: 'erro', codigo: '96', mensagem: CODIGOS['96'] };
      }
      return { status: 'aprovado', codigo: '00', mensagem: CODIGOS['00'] };

    default:
      return { status: 'erro', codigo: '96', mensagem: CODIGOS['96'] };
  }
}

module.exports = { iniciar, avancar };
