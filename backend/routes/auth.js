const express = require('express');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const { autenticar, JWT_SECRET } = require('../middleware/auth');
const router  = express.Router();
router.use((req,_,next)=>{ req.db=req.app.get('db'); next(); });

router.post('/login', (req, res) => {
  const { login, senha } = req.body;
  if (!login || !senha) return res.status(400).json({ erro: 'Login e senha obrigatórios' });
  const u = req.db.prepare('SELECT * FROM usuarios WHERE login=? AND ativo=1').get(login);
  if (!u || !bcrypt.compareSync(senha, u.senha))
    return res.status(401).json({ erro: 'Login ou senha incorretos' });
  const token = jwt.sign({ id:u.id, nome:u.nome, login:u.login, cargo:u.cargo }, JWT_SECRET, { expiresIn:'12h' });
  res.json({ token, usuario:{ id:u.id, nome:u.nome, login:u.login, cargo:u.cargo } });
});

router.get('/me', autenticar, (req, res) => {
  const u = req.db.prepare('SELECT id,nome,login,cargo FROM usuarios WHERE id=?').get(req.usuario.id);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado' });
  res.json(u);
});

// ── Autorização de supervisor (substitui senha fixa hardcoded no PDV) ──
// Usada para liberar ações sensíveis no caixa: cancelamento de venda, estorno de item.
// Exige login+senha de um usuário com cargo admin/gerente; não gera token novo,
// é só uma checagem pontual. Requer que o operador já esteja autenticado.
router.post('/validar-supervisor', autenticar, (req, res) => {
  const { login, senha } = req.body;
  if (!login || !senha) return res.status(400).json({ erro: 'Login e senha do supervisor são obrigatórios' });
  const u = req.db.prepare("SELECT * FROM usuarios WHERE login=? AND ativo=1 AND cargo IN ('admin','gerente')").get(login);
  if (!u || !bcrypt.compareSync(senha, u.senha))
    return res.status(401).json({ erro: 'Login ou senha do supervisor incorretos' });
  res.json({ autorizado: true, supervisor: { id: u.id, nome: u.nome, cargo: u.cargo } });
});

module.exports = router;
