const express = require('express');
const { autenticar, exigirCargo } = require('../middleware/auth');
const balanca = require('../services/balanca/balanca');
const router = express.Router();

// Página de verificação simples, no mesmo espírito do /picjoy — abrir no navegador e
// confirmar que o periférico está de pé. Sem CSS, sem dashboard, de propósito.
router.get('/', (req, res) => {
  const st = balanca.status();
  res.type('html').send(`<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"><title>Balança</title></head>
<body>
    <h1>Balança</h1>
    <p>Status: funcionando</p>
    <p>Equipamento: ${st.disponivel ? 'online' : 'indisponível'}</p>
    <p>Plataforma: ${st.ocupada ? 'ocupada (' + st.sessao_ativa + ')' : 'livre'}</p>
</body>
</html>`);
});

// Estado do equipamento. O PDV consulta para saber se pode pedir uma pesagem.
router.get('/status', autenticar, (req, res) => {
  res.json(balanca.status());
});

// Solicita uma pesagem. A balança processa e a leitura é acompanhada em /pesagem/:id.
router.post('/pesagem', autenticar, (req, res) => {
  const { plu, produto } = req.body || {};
  const r = balanca.solicitarPesagem({ plu, produto, operador: req.usuario?.nome || null });
  if (!r.ok) {
    // 'desconectada' e 'ocupada' são estados do equipamento, não erros de programação:
    // o PDV precisa saber exatamente qual dos dois para decidir o que mostrar.
    const codigo = r.estado === balanca.ESTADOS.DESCONECTADA ? 503
                 : r.estado === balanca.ESTADOS.OCUPADA ? 409
                 : 400;
    return res.status(codigo).json({ estado: r.estado, erro: r.erro });
  }
  res.status(202).json(r.pesagem);
});

router.get('/pesagem/:id', autenticar, (req, res) => {
  const p = balanca.buscarPesagem(req.params.id);
  if (!p) return res.status(404).json({ erro: 'Pesagem não encontrada' });
  res.json(p);
});

// PDV confirma que usou a leitura e libera a plataforma.
router.post('/pesagem/:id/consumir', autenticar, (req, res) => {
  const r = balanca.consumirPesagem(req.params.id);
  if (r.erro === 'nao_encontrada') return res.status(404).json({ erro: 'Pesagem não encontrada' });
  if (r.erro === 'nao_estavel')
    return res.status(409).json({ erro: 'A balança ainda não estabilizou uma leitura', estado: r.estado, pesagem: r.pesagem });
  res.json(r.pesagem);
});

router.post('/pesagem/:id/cancelar', autenticar, (req, res) => {
  const r = balanca.cancelarPesagem(req.params.id);
  if (r.erro === 'nao_encontrada') return res.status(404).json({ erro: 'Pesagem não encontrada' });
  res.json(r.pesagem);
});

// Configuração do periférico (modo de operação, limites da plataforma, carga fixa).
// Restrito a admin/gerente — é ajuste de equipamento, não operação de caixa.
router.post('/config', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  res.json(balanca.configurar(req.body || {}));
});

module.exports = router;
