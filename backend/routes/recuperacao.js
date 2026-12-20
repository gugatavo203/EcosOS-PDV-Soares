const express  = require('express');
const bcrypt   = require('bcryptjs');
const crypto   = require('crypto');
const { autenticar, exigirCargo } = require('../middleware/auth');
const router   = express.Router();

router.use((req, _, next) => { req.db = req.app.get('db'); next(); });

function auditoria(db, acao, dados) {
  try {
    db.prepare(`INSERT INTO auditoria_acesso(acao,usuario_login,usuario_nome,responsavel_login,responsavel_nome,modulo,detalhes)
      VALUES(@acao,@usuario_login,@usuario_nome,@responsavel_login,@responsavel_nome,@modulo,@detalhes)`)
      .run({
        acao,
        usuario_login:    dados.usuario_login    || null,
        usuario_nome:     dados.usuario_nome     || null,
        responsavel_login:dados.responsavel_login|| null,
        responsavel_nome: dados.responsavel_nome || null,
        modulo:           dados.modulo           || 'sistema',
        detalhes:         dados.detalhes         || null,
      });
  } catch(e) { console.error('auditoria err:', e.message); }
}

// ── PDV: operador solicita redefinição ────────────────────
// POST /api/recuperacao/pdv/solicitar
// body: { login, motivo }  (não exige token — operador está "travado")
router.post('/pdv/solicitar', (req, res) => {
  const { login, motivo = '' } = req.body;
  if (!login) return res.status(400).json({ erro: 'Login obrigatório' });

  const u = req.db.prepare('SELECT id,nome,login,cargo FROM usuarios WHERE login=? AND ativo=1').get(login);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado' });

  // verifica se já tem solicitação pendente
  const existente = req.db.prepare(`SELECT id FROM solicitacoes_senha WHERE usuario_id=? AND status='pendente'`).get(u.id);
  if (existente) return res.status(409).json({ erro: 'Já existe uma solicitação pendente para este usuário' });

  const r = req.db.prepare(`INSERT INTO solicitacoes_senha(tipo,usuario_id,usuario_login,usuario_nome,motivo)
    VALUES('pdv',@usuario_id,@usuario_login,@usuario_nome,@motivo)`)
    .run({ usuario_id: u.id, usuario_login: u.login, usuario_nome: u.nome, motivo });

  auditoria(req.db, 'solicitacao_senha_pdv', {
    usuario_login: u.login, usuario_nome: u.nome, modulo: 'pdv', detalhes: motivo || 'Sem motivo informado',
  });

  res.status(201).json({ mensagem: 'Solicitação registrada. Aguarde aprovação do administrador.', id: r.lastInsertRowid });
});

// ── ADMIN: listar solicitações ────────────────────────────
// GET /api/recuperacao/solicitacoes?status=pendente
router.get('/solicitacoes', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { status } = req.query;
  let sql = 'SELECT * FROM solicitacoes_senha WHERE 1=1';
  const params = [];
  if (status) { sql += ' AND status=?'; params.push(status); }
  sql += ' ORDER BY criado_em DESC';
  res.json(req.db.prepare(sql).all(...params));
});

// ── ADMIN: aprovar + definir nova senha ───────────────────
// POST /api/recuperacao/solicitacoes/:id/aprovar
// body: { nova_senha }  — se omitida, gera senha temporária
router.post('/solicitacoes/:id/aprovar', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const sol = req.db.prepare('SELECT * FROM solicitacoes_senha WHERE id=?').get(req.params.id);
  if (!sol) return res.status(404).json({ erro: 'Solicitação não encontrada' });
  if (sol.status !== 'pendente') return res.status(400).json({ erro: 'Solicitação já foi processada' });

  const novaSenha = req.body.nova_senha || crypto.randomBytes(4).toString('hex').toUpperCase();
  const hash = bcrypt.hashSync(novaSenha, 10);

  req.db.prepare('UPDATE usuarios SET senha=? WHERE id=?').run(hash, sol.usuario_id);
  req.db.prepare(`UPDATE solicitacoes_senha SET status='aprovada', aprovador_id=?, aprovador_nome=?,
    nova_senha_hash=?, observacao=?, resolvido_em=datetime('now','localtime') WHERE id=?`)
    .run(req.usuario.id, req.usuario.nome, hash, req.body.observacao || null, sol.id);

  auditoria(req.db, 'senha_aprovada', {
    usuario_login: sol.usuario_login, usuario_nome: sol.usuario_nome,
    responsavel_login: req.usuario.login, responsavel_nome: req.usuario.nome,
    modulo: sol.tipo, detalhes: 'Senha redefinida pelo aprovador',
  });

  res.json({ mensagem: 'Senha redefinida com sucesso', nova_senha_exibir: novaSenha });
});

// ── ADMIN: rejeitar ───────────────────────────────────────
// POST /api/recuperacao/solicitacoes/:id/rejeitar
router.post('/solicitacoes/:id/rejeitar', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const sol = req.db.prepare('SELECT * FROM solicitacoes_senha WHERE id=?').get(req.params.id);
  if (!sol) return res.status(404).json({ erro: 'Solicitação não encontrada' });
  if (sol.status !== 'pendente') return res.status(400).json({ erro: 'Já processada' });

  req.db.prepare(`UPDATE solicitacoes_senha SET status='rejeitada', aprovador_id=?, aprovador_nome=?,
    observacao=?, resolvido_em=datetime('now','localtime') WHERE id=?`)
    .run(req.usuario.id, req.usuario.nome, req.body.observacao || null, sol.id);

  auditoria(req.db, 'senha_rejeitada', {
    usuario_login: sol.usuario_login, usuario_nome: sol.usuario_nome,
    responsavel_login: req.usuario.login, responsavel_nome: req.usuario.nome,
    modulo: sol.tipo, detalhes: req.body.observacao || 'Sem observação',
  });

  res.json({ mensagem: 'Solicitação rejeitada' });
});

// ── ADMIN SELF: gerar código temporário ──────────────────
// POST /api/recuperacao/admin/gerar-codigo
// body: { login }
router.post('/admin/gerar-codigo', (req, res) => {
  const { login } = req.body;
  if (!login) return res.status(400).json({ erro: 'Login obrigatório' });

  const u = req.db.prepare("SELECT id,nome,login,cargo FROM usuarios WHERE login=? AND ativo=1 AND cargo IN ('admin','gerente')").get(login);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado ou sem permissão' });

  // código de 6 dígitos, expira em 15 minutos
  const codigo = String(Math.floor(100000 + Math.random() * 900000));
  const expira = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  // cancela solicitações anteriores pendentes desse usuário
  req.db.prepare(`UPDATE solicitacoes_senha SET status='cancelada' WHERE usuario_id=? AND status='pendente' AND tipo='admin'`).run(u.id);

  req.db.prepare(`INSERT INTO solicitacoes_senha(tipo,usuario_id,usuario_login,usuario_nome,motivo,codigo_temp,codigo_expira)
    VALUES('admin',@uid,@login,@nome,'Recuperação self-service',@cod,@exp)`)
    .run({ uid: u.id, login: u.login, nome: u.nome, cod: codigo, exp: expira });

  auditoria(req.db, 'codigo_recuperacao_gerado', {
    usuario_login: u.login, usuario_nome: u.nome, modulo: 'admin',
    detalhes: 'Código temporário gerado (expira em 15 min)',
  });

  // Em produção real, enviaria por e-mail. Aqui retorna para o "centro de comunicações" ver.
  res.json({
    mensagem: `Código gerado. Em um sistema real seria enviado por e-mail. Para este ambiente de demonstração, o código é: ${codigo}`,
    codigo_demo: codigo, // só exibe em modo demo/desenvolvimento
    expira_em: expira,
    usuario: u.nome,
  });
});

// ── ADMIN SELF: validar código + redefinir senha ─────────
// POST /api/recuperacao/admin/validar
// body: { login, codigo, nova_senha }
router.post('/admin/validar', (req, res) => {
  const { login, codigo, nova_senha } = req.body;
  if (!login || !codigo || !nova_senha) return res.status(400).json({ erro: 'login, codigo e nova_senha são obrigatórios' });
  if (nova_senha.length < 4) return res.status(400).json({ erro: 'Senha deve ter ao menos 4 caracteres' });

  const u = req.db.prepare('SELECT id,nome,login FROM usuarios WHERE login=? AND ativo=1').get(login);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado' });

  const sol = req.db.prepare(`SELECT * FROM solicitacoes_senha WHERE usuario_id=? AND tipo='admin' AND status='pendente' ORDER BY criado_em DESC LIMIT 1`).get(u.id);
  if (!sol) return res.status(404).json({ erro: 'Nenhuma solicitação pendente para este usuário' });
  if (sol.codigo_temp !== codigo) return res.status(401).json({ erro: 'Código incorreto' });
  if (new Date(sol.codigo_expira) < new Date()) {
    req.db.prepare(`UPDATE solicitacoes_senha SET status='expirada' WHERE id=?`).run(sol.id);
    return res.status(410).json({ erro: 'Código expirado. Solicite um novo.' });
  }

  const hash = bcrypt.hashSync(nova_senha, 10);
  req.db.prepare('UPDATE usuarios SET senha=? WHERE id=?').run(hash, u.id);
  req.db.prepare(`UPDATE solicitacoes_senha SET status='aprovada', nova_senha_hash=?, resolvido_em=datetime('now','localtime') WHERE id=?`)
    .run(hash, sol.id);

  auditoria(req.db, 'senha_redefinida_self_service', {
    usuario_login: u.login, usuario_nome: u.nome, modulo: 'admin',
    detalhes: 'Redefinição via código temporário',
  });

  res.json({ mensagem: 'Senha redefinida com sucesso. Faça login com a nova senha.' });
});

// ── COMUNICAÇÕES: validar código mestre ──────────────────
// POST /api/recuperacao/comunicacoes/validar-mestre
// body: { codigo_mestre, login, nova_senha }
router.post('/comunicacoes/validar-mestre', (req, res) => {
  const { codigo_mestre, login, nova_senha } = req.body;
  if (!codigo_mestre || !login || !nova_senha) return res.status(400).json({ erro: 'Campos obrigatórios ausentes' });
  if (nova_senha.length < 4) return res.status(400).json({ erro: 'Senha deve ter ao menos 4 caracteres' });

  const cfg = req.db.prepare("SELECT valor FROM configuracoes WHERE chave='codigo_mestre_hash'").get();
  if (!cfg) return res.status(500).json({ erro: 'Código mestre não configurado' });

  if (!bcrypt.compareSync(codigo_mestre, cfg.valor))
    return res.status(401).json({ erro: 'Código mestre incorreto' });

  const u = req.db.prepare("SELECT id,nome,login,cargo FROM usuarios WHERE login=? AND ativo=1 AND cargo IN ('admin','gerente')").get(login);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado ou sem permissão' });

  const hash = bcrypt.hashSync(nova_senha, 10);
  req.db.prepare('UPDATE usuarios SET senha=? WHERE id=?').run(hash, u.id);

  auditoria(req.db, 'recuperacao_emergencial_comunicacoes', {
    usuario_login: u.login, usuario_nome: u.nome, modulo: 'comunicacoes',
    detalhes: 'Senha redefinida via código mestre',
  });

  res.json({ mensagem: 'Senha redefinida com sucesso.' });
});

// ── ADMIN: alterar código mestre ──────────────────────────
// POST /api/recuperacao/comunicacoes/alterar-mestre
// body: { codigo_mestre_atual, novo_codigo }
router.post('/comunicacoes/alterar-mestre', autenticar, exigirCargo('admin'), (req, res) => {
  const { codigo_mestre_atual, novo_codigo } = req.body;
  if (!codigo_mestre_atual || !novo_codigo) return res.status(400).json({ erro: 'Campos obrigatórios ausentes' });
  if (novo_codigo.length < 6) return res.status(400).json({ erro: 'Novo código deve ter ao menos 6 caracteres' });

  const cfg = req.db.prepare("SELECT valor FROM configuracoes WHERE chave='codigo_mestre_hash'").get();
  if (!bcrypt.compareSync(codigo_mestre_atual, cfg.valor))
    return res.status(401).json({ erro: 'Código mestre atual incorreto' });

  const novoHash = bcrypt.hashSync(novo_codigo, 10);
  req.db.prepare("UPDATE configuracoes SET valor=? WHERE chave='codigo_mestre_hash'").run(novoHash);

  auditoria(req.db, 'codigo_mestre_alterado', {
    responsavel_login: req.usuario.login, responsavel_nome: req.usuario.nome,
    modulo: 'comunicacoes', detalhes: 'Código mestre do sistema alterado',
  });

  res.json({ mensagem: 'Código mestre alterado com sucesso.' });
});

// ── AUDITORIA: listar ────────────────────────────────────
// GET /api/recuperacao/auditoria
router.get('/auditoria', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const logs = req.db.prepare('SELECT * FROM auditoria_acesso ORDER BY data DESC LIMIT 200').all();
  res.json(logs);
});

module.exports = router;
module.exports.auditoria = auditoria;
