// PicJoy — lógica de crédito.
//
// Mantém limite e disponível fictícios por cartão (persistidos apenas em
// memória, junto com a transação). Não é um sistema financeiro real — é o
// suficiente para o PDV poder consultar "disponível" antes/depois da compra
// e para negar por limite insuficiente de forma consistente com o próprio
// cartão, não com um sorteio solto.

const cartoesFicticios = new Map();

function cartaoDoTitular(chave) {
  if (!cartoesFicticios.has(chave)) {
    const limite = [800, 1500, 2000, 3000, 5000][Math.floor(Math.random() * 5)];
    cartoesFicticios.set(chave, { limite, disponivel: limite });
  }
  return cartoesFicticios.get(chave);
}

function iniciar({ valor, parcelas = 1, titular = 'padrao' }) {
  const cartao = cartaoDoTitular(titular);
  return {
    status: 'solicitado',
    parcelas: Number(parcelas) || 1,
    ultimos_quatro: String(Math.floor(1000 + Math.random() * 9000)),
    nsu: String(Math.floor(100000 + Math.random() * 900000)),
    limite: cartao.limite,
    disponivel_antes: cartao.disponivel,
    _titular: titular,
  };
}

function avancar(transacao, { estaOnline, chanceDeHiccup, CODIGOS, latenciaAtual }) {
  if (!estaOnline) {
    return { status: 'erro', codigo: '91', mensagem: CODIGOS['91'], delayMs: 0 };
  }

  switch (transacao.status) {
    case 'solicitado':
      return { status: 'autorizando', delayMs: latenciaAtual(120, 280) };

    case 'autorizando': {
      const cartao = cartaoDoTitular(transacao._titular);
      if (transacao.valor > cartao.disponivel) {
        return { status: 'negado', codigo: '51', mensagem: CODIGOS['51'], disponivel_depois: cartao.disponivel };
      }
      return { status: 'aprovacao', delayMs: latenciaAtual(150, 300) };
    }

    case 'aprovacao': {
      if (chanceDeHiccup()) {
        return { status: 'erro_temporario', delayMs: latenciaAtual(200, 350) };
      }
      const cartao = cartaoDoTitular(transacao._titular);
      cartao.disponivel = Number((cartao.disponivel - transacao.valor).toFixed(2));
      return {
        status: 'aprovado',
        codigo: '00',
        mensagem: CODIGOS['00'],
        codigo_autorizacao: String(Math.floor(100000 + Math.random() * 900000)),
        disponivel_depois: cartao.disponivel,
      };
    }

    case 'erro_temporario':
      if (Math.random() < 0.12) {
        return { status: 'erro', codigo: '96', mensagem: CODIGOS['96'] };
      }
      {
        const cartao = cartaoDoTitular(transacao._titular);
        cartao.disponivel = Number((cartao.disponivel - transacao.valor).toFixed(2));
        return {
          status: 'aprovado',
          codigo: '00',
          mensagem: CODIGOS['00'],
          codigo_autorizacao: String(Math.floor(100000 + Math.random() * 900000)),
          disponivel_depois: cartao.disponivel,
        };
      }

    default:
      return { status: 'erro', codigo: '96', mensagem: CODIGOS['96'] };
  }
}

module.exports = { iniciar, avancar };
