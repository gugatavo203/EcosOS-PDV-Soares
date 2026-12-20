const express = require('express');
const bcrypt  = require('bcryptjs');
const { autenticar, exigirCargo } = require('../middleware/auth');
const router  = express.Router();
router.use((req,_,next)=>{ req.db=req.app.get('db'); next(); });

const CARGOS_VALIDOS = ['admin', 'gerente', 'operador'];

router.get('/', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  res.json(req.db.prepare('SELECT id,nome,login,cargo,ativo,criado_em FROM usuarios ORDER BY nome').all());
});

router.get('/:id', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const u = req.db.prepare('SELECT id,nome,login,cargo,ativo FROM usuarios WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ erro: 'Não encontrado' });
  res.json(u);
});

router.post('/', autenticar, exigirCargo('admin'), (req, res) => {
  const { nome, login, senha, cargo='operador' } = req.body;
  if (!nome||!login||!senha) return res.status(400).json({ erro: 'nome, login e senha obrigatórios' });
  if (!CARGOS_VALIDOS.includes(cargo))
    return res.status(400).json({ erro: `cargo inválido. Use um de: ${CARGOS_VALIDOS.join(', ')}` });
  if (req.db.prepare('SELECT id FROM usuarios WHERE login=?').get(login))
    return res.status(409).json({ erro: 'Login já em uso' });
  const r = req.db.prepare('INSERT INTO usuarios(nome,login,senha,cargo) VALUES(?,?,?,?)')
    .run(nome, login, bcrypt.hashSync(senha,10), cargo);
  res.status(201).json(req.db.prepare('SELECT id,nome,login,cargo,ativo FROM usuarios WHERE id=?').get(r.lastInsertRowid));
});

router.put('/:id', autenticar, exigirCargo('admin'), (req, res) => {
  const u = req.db.prepare('SELECT * FROM usuarios WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ erro: 'Não encontrado' });
  const { nome=u.nome, login=u.login, cargo=u.cargo, ativo=u.ativo, senha } = req.body;
  if (!CARGOS_VALIDOS.includes(cargo))
    return res.status(400).json({ erro: `cargo inválido. Use um de: ${CARGOS_VALIDOS.join(', ')}` });
  if (login !== u.login && req.db.prepare('SELECT id FROM usuarios WHERE login=? AND id!=?').get(login, req.params.id))
    return res.status(409).json({ erro: 'Login já em uso' });
  req.db.prepare('UPDATE usuarios SET nome=?,login=?,cargo=?,ativo=?,senha=? WHERE id=?')
    .run(nome, login, cargo, ativo, senha ? bcrypt.hashSync(senha,10) : u.senha, req.params.id);
  res.json(req.db.prepare('SELECT id,nome,login,cargo,ativo FROM usuarios WHERE id=?').get(req.params.id));
});

router.delete('/:id', autenticar, exigirCargo('admin'), (req, res) => {
  if (parseInt(req.params.id)===req.usuario.id) return res.status(400).json({ erro: 'Não pode desativar a si mesmo' });
  req.db.prepare('UPDATE usuarios SET ativo=0 WHERE id=?').run(req.params.id);
  res.json({ mensagem: 'Desativado' });
});

module.exports = router;
