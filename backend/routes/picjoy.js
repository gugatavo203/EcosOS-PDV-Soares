const express = require('express');
const { autenticar } = require('../middleware/auth');
const picjoy = require('../services/picjoy/picjoy');
const router = express.Router();

// Página de verificação simples — só pra abrir no navegador e confirmar que
// o serviço está de pé. Sem CSS, sem dashboard, sem login, de propósito.
router.get('/', (req, res) => {
  res.type('html').send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8">
    <title>PicJoy</title>
</head>
<body>
    <h1>PicJoy</h1>
    <p>Status: funcionando</p>
    <p>Serviço financeiro: ${picjoy.estaOnline() ? 'online' : 'indisponível'}</p>
    <p>API: online</p>
    <p>Processador: online</p>
</body>
</html>`);
});

router.get('/status', (req, res) => {
  res.json({
    status: 'online',
    service: 'picjoy',
    processor: picjoy.estaOnline() ? 'online' : 'indisponivel',
  });
});

router.post('/pagamento', autenticar, (req, res) => {
  try {
    const { tipo, valor, parcelas, titular } = req.body;

    if (!['pix', 'debito', 'credito'].includes(tipo)) {
      return res.status(400).json({ erro: 'Tipo de pagamento inválido' });
    }
    const valorNumerico = Number(valor);
    if (!Number.isFinite(valorNumerico) || valorNumerico <= 0) {
      return res.status(400).json({ erro: 'Valor inválido' });
    }

    const transacao = picjoy.criarPagamento({ tipo, valor: valorNumerico, parcelas, titular });
    res.status(202).json(transacao);
  } catch (erro) {
    console.error('[PicJoy]', erro.message);
    res.status(500).json({ erro: 'Erro interno do PicJoy' });
  }
});

router.get('/transacao/:id', autenticar, (req, res) => {
  const transacao = picjoy.buscarTransacao(req.params.id);
  if (!transacao) return res.status(404).json({ erro: 'Transação não encontrada' });
  res.json(transacao);
});

router.post('/estorno/:id', autenticar, (req, res) => {
  const resultado = picjoy.estornar(req.params.id);
  if (resultado.erro === 'nao_encontrada') {
    return res.status(404).json({ erro: 'Transação não encontrada' });
  }
  if (resultado.erro === 'nao_aprovada') {
    return res.status(409).json({ erro: `Transação não pode ser estornada (status atual: ${resultado.status_atual})` });
  }
  res.status(202).json(resultado.transacao);
});

module.exports = router;
