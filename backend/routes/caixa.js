const express = require('express');
const bcrypt  = require('bcryptjs');
const { autenticar, exigirCargo } = require('../middleware/auth');
const router = express.Router();
router.use((req,_,next)=>{ req.db=req.app.get('db'); next(); });

// ── Autorização de supervisor (sangria e suprimento) ──────────────────────
// Mesma regra de /api/auth/validar-supervisor: login+senha de um usuário ativo com
// cargo admin/gerente, conferido com bcrypt AQUI no servidor. É a única barreira que
// vale: sem isso, um POST direto à API movimentaria a gaveta sem nenhuma autorização,
// e uma senha checada só no frontend seria apenas decorativa.
// Retorna o supervisor autorizado, ou responde o erro e retorna null.
function autorizarSupervisor(req, res) {
  const sup = req.body?.supervisor;
  if (!sup?.login || !sup?.senha)
    { res.status(401).json({ erro: 'Esta operação exige autorização de supervisor (login e senha)' }); return null; }
  const u = req.db.prepare("SELECT * FROM usuarios WHERE login=? AND ativo=1 AND cargo IN ('admin','gerente')").get(sup.login);
  if (!u || !bcrypt.compareSync(sup.senha, u.senha))
    { res.status(401).json({ erro: 'Login ou senha do supervisor incorretos' }); return null; }
  return u;
}

// registra quem autorizou a movimentação (o operador do caixa continua em movimentacoes_caixa)
function registrarAutorizacao(req, tipo, valor, supervisor, caixa, observacao) {
  try {
    req.db.prepare(`INSERT INTO auditoria_acesso(acao,usuario_login,usuario_nome,responsavel_login,responsavel_nome,modulo,detalhes,ip)
      VALUES(?,?,?,?,?,?,?,?)`).run(
      tipo === 'sangria' ? 'sangria_autorizada' : 'suprimento_autorizado',
      req.usuario?.login || null, req.usuario?.nome || null,
      supervisor.login, supervisor.nome, 'caixa',
      JSON.stringify({ caixa, valor, observacao: observacao || null }),
      req.ip || null
    );
  } catch (e) { console.error('[CAIXA] falha ao registrar auditoria:', e.message); }
}

router.post('/sangria', autenticar, (req, res) => {
  const { caixa='01', valor, observacao } = req.body;
  if (!valor||valor<=0) return res.status(400).json({ erro: 'Valor inválido' });
  const supervisor = autorizarSupervisor(req, res);
  if (!supervisor) return;
  const r = req.db.prepare("INSERT INTO movimentacoes_caixa(caixa,tipo,valor,operador_id,operador,observacao) VALUES(?,?,?,?,?,?)")
    .run(caixa,'sangria',valor,req.usuario.id,req.usuario.nome,observacao||null);
  registrarAutorizacao(req, 'sangria', valor, supervisor, caixa, observacao);
  res.status(201).json({ ...req.db.prepare('SELECT * FROM movimentacoes_caixa WHERE id=?').get(r.lastInsertRowid),
                         supervisor: { nome: supervisor.nome, login: supervisor.login } });
});

router.post('/suprimento', autenticar, (req, res) => {
  const { caixa='01', valor, observacao } = req.body;
  if (!valor||valor<=0) return res.status(400).json({ erro: 'Valor inválido' });
  const supervisor = autorizarSupervisor(req, res);
  if (!supervisor) return;
  const r = req.db.prepare("INSERT INTO movimentacoes_caixa(caixa,tipo,valor,operador_id,operador,observacao) VALUES(?,?,?,?,?,?)")
    .run(caixa,'suprimento',valor,req.usuario.id,req.usuario.nome,observacao||null);
  registrarAutorizacao(req, 'suprimento', valor, supervisor, caixa, observacao);
  res.status(201).json({ ...req.db.prepare('SELECT * FROM movimentacoes_caixa WHERE id=?').get(r.lastInsertRowid),
                         supervisor: { nome: supervisor.nome, login: supervisor.login } });
});

router.post('/abrir', autenticar, (req, res) => {
  const { caixa='01', saldo_inicio=0 } = req.body;
  const existente = req.db.prepare("SELECT id FROM sessoes_caixa WHERE caixa=? AND status='aberto'").get(caixa);
  if (existente) return res.status(409).json({ erro: `Já existe uma sessão aberta para o caixa ${caixa}`, sessao_id: existente.id });
  const r = req.db.prepare('INSERT INTO sessoes_caixa(caixa,operador_id,operador,saldo_inicio) VALUES(?,?,?,?)')
    .run(caixa, req.usuario.id, req.usuario.nome, saldo_inicio);
  req.app.get('io')?.emit('caixa:aberto', { caixa, operador: req.usuario.nome });
  res.status(201).json(req.db.prepare('SELECT * FROM sessoes_caixa WHERE id=?').get(r.lastInsertRowid));
});

router.post('/fechar', autenticar, (req, res) => {
  const { caixa='01', id, saldo_fim } = req.body;
  const sessao = id
    ? req.db.prepare("SELECT * FROM sessoes_caixa WHERE id=? AND status='aberto'").get(id)
    : req.db.prepare("SELECT * FROM sessoes_caixa WHERE caixa=? AND status='aberto' ORDER BY aberto_em DESC LIMIT 1").get(caixa);
  if (!sessao) return res.status(404).json({ erro: 'Nenhuma sessão de caixa aberta encontrada' });
  req.db.prepare("UPDATE sessoes_caixa SET status='fechado',saldo_fim=?,fechado_em=datetime('now','localtime') WHERE id=?")
    .run(saldo_fim ?? null, sessao.id);
  req.app.get('io')?.emit('caixa:fechado', { caixa: sessao.caixa, sessao_id: sessao.id });
  res.json({ mensagem: 'Caixa fechado', sessao: req.db.prepare('SELECT * FROM sessoes_caixa WHERE id=?').get(sessao.id) });
});

module.exports = router;
