const express = require('express');
const { autenticar, exigirCargo } = require('../middleware/auth');
const router  = express.Router();
router.use((req,_,next)=>{ req.db=req.app.get('db'); next(); });

// utilitário: registra transação e atualiza saldo do cliente
function registrarTransacao(db, { cliente_id, tipo, valor, descricao, referencia, venda_id, operador_id, operador }) {
  const c = db.prepare('SELECT saldo FROM clientes_crediario WHERE id=?').get(cliente_id);
  const saldo_anterior = c ? c.saldo : 0;
  const saldo_posterior = tipo === 'pagamento' ? saldo_anterior - valor : saldo_anterior + valor;
  db.prepare(`INSERT INTO transacoes_crediario
    (cliente_id,tipo,valor,descricao,referencia,venda_id,operador_id,operador,saldo_anterior,saldo_posterior)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(cliente_id, tipo, valor, descricao, referencia||null, venda_id||null, operador_id||null, operador||null, saldo_anterior, saldo_posterior);
  db.prepare("UPDATE clientes_crediario SET saldo=?,atualizado_em=datetime('now','localtime') WHERE id=?")
    .run(saldo_posterior, cliente_id);
  // verifica inadimplência após cada transação (saldo > 0 por mais de 30 dias sem pagamento)
  verificarInadimplencia(db, cliente_id);
  return saldo_posterior;
}

function verificarInadimplencia(db, cliente_id) {
  const c = db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(cliente_id);
  if (!c) return;
  if (c.saldo <= 0) {
    db.prepare("UPDATE clientes_crediario SET inadimplente=0,dias_atraso=0 WHERE id=?").run(cliente_id);
    return;
  }
  // última compra sem pagamento posterior
  const ultima_compra = db.prepare(
    "SELECT data FROM transacoes_crediario WHERE cliente_id=? AND tipo='compra' ORDER BY data DESC LIMIT 1"
  ).get(cliente_id);
  const ultimo_pagamento = db.prepare(
    "SELECT data FROM transacoes_crediario WHERE cliente_id=? AND tipo='pagamento' ORDER BY data DESC LIMIT 1"
  ).get(cliente_id);
  if (!ultima_compra) return;
  const ref = ultimo_pagamento && ultimo_pagamento.data > ultima_compra.data ? null : ultima_compra.data;
  if (!ref) return;
  const dias = Math.floor((Date.now() - new Date(ref).getTime()) / 86400000);
  const inadimplente = dias >= 30 ? 1 : 0;
  db.prepare("UPDATE clientes_crediario SET dias_atraso=?,inadimplente=? WHERE id=?").run(dias, inadimplente, cliente_id);
}

// ── LISTAGEM ────────────────────────────────────────────
router.get('/', autenticar, (req, res) => {
  const { q='', inadimplente, bloqueado } = req.query;
  let sql = 'SELECT * FROM clientes_crediario WHERE ativo=1';
  const params = [];
  if (q) { sql += " AND (nome LIKE ? OR codigo LIKE ? OR cpf LIKE ?)"; const like=`%${q}%`; params.push(like,like,like); }
  if (inadimplente !== undefined) { sql += ' AND inadimplente=?'; params.push(parseInt(inadimplente)); }
  if (bloqueado !== undefined) { sql += ' AND bloqueado=?'; params.push(parseInt(bloqueado)); }
  sql += ' ORDER BY nome';
  res.json(req.db.prepare(sql).all(...params));
});

// ── BUSCAR PARA O CAIXA ─────────────────────────────────
router.get('/buscar/:codigo', autenticar, (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE codigo=? AND ativo=1').get(req.params.codigo);
  if (!c) return res.status(404).json({ erro: 'Conta não localizada' });
  if (c.bloqueado) return res.status(403).json({ erro: 'Conta bloqueada: ' + (c.motivo_bloqueio||'Entre em contato com o gerente'), bloqueado: true });
  res.json(c);
});

// ── DETALHE ─────────────────────────────────────────────
router.get('/:id', autenticar, (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  res.json(c);
});

// vales-crédito associados a este cliente (usado no detalhe do cliente, no admin)
router.get('/:id/vales', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const vales = req.db.prepare(
    'SELECT * FROM vales_credito WHERE cliente_crediario_id=? ORDER BY criado_em DESC'
  ).all(req.params.id);
  res.json(vales);
});

// ── CRIAR ───────────────────────────────────────────────
router.post('/', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const { codigo, nome, cpf, telefone, email, endereco, limite=0 } = req.body;
  if (!codigo || !nome) return res.status(400).json({ erro: 'codigo e nome obrigatórios' });
  if (limite < 0) return res.status(400).json({ erro: 'limite não pode ser negativo' });
  if (req.db.prepare('SELECT id FROM clientes_crediario WHERE codigo=?').get(codigo))
    return res.status(409).json({ erro: 'Código já em uso' });
  const r = req.db.prepare('INSERT INTO clientes_crediario(codigo,nome,cpf,telefone,email,endereco,limite) VALUES(?,?,?,?,?,?,?)')
    .run(codigo, nome, cpf||null, telefone||null, email||null, endereco||null, limite);
  // notificação
  req.app.get('io')?.to('admins').emit('crediario:novo_cliente', { nome, codigo });
  res.status(201).json(req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(r.lastInsertRowid));
});

// ── EDITAR ──────────────────────────────────────────────
router.put('/:id', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  const { codigo=c.codigo, nome=c.nome, cpf=c.cpf, telefone=c.telefone, email=c.email, endereco=c.endereco, limite=c.limite } = req.body;
  if (limite < 0) return res.status(400).json({ erro: 'limite não pode ser negativo' });
  if (codigo !== c.codigo && req.db.prepare('SELECT id FROM clientes_crediario WHERE codigo=? AND id!=?').get(codigo, req.params.id))
    return res.status(409).json({ erro: 'Código já em uso' });
  req.db.prepare("UPDATE clientes_crediario SET codigo=?,nome=?,cpf=?,telefone=?,email=?,endereco=?,limite=?,atualizado_em=datetime('now','localtime') WHERE id=?")
    .run(codigo, nome, cpf, telefone, email, endereco, limite, req.params.id);
  res.json(req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id));
});

// ── BLOQUEAR / DESBLOQUEAR ──────────────────────────────
router.post('/:id/bloquear', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  const { motivo='' } = req.body;
  req.db.prepare("UPDATE clientes_crediario SET bloqueado=1,motivo_bloqueio=?,atualizado_em=datetime('now','localtime') WHERE id=?")
    .run(motivo||'Bloqueado pelo gerente', req.params.id);
  req.app.get('io')?.to('admins').emit('crediario:bloqueio', { nome: c.nome, codigo: c.codigo, motivo });
  res.json(req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id));
});

router.post('/:id/desbloquear', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  req.db.prepare("UPDATE clientes_crediario SET bloqueado=0,motivo_bloqueio=NULL,atualizado_em=datetime('now','localtime') WHERE id=?").run(req.params.id);
  res.json(req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id));
});

// ── PAGAMENTO ───────────────────────────────────────────
router.post('/:id/pagar', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  const { valor, descricao='Pagamento de crediário', referencia } = req.body;
  if (!valor || valor <= 0) return res.status(400).json({ erro: 'Valor inválido' });
  if (valor > c.saldo) return res.status(400).json({ erro: 'Valor maior que o saldo devedor' });
  const tx = req.db.transaction(() => {
    const saldo = registrarTransacao(req.db, {
      cliente_id: c.id, tipo: 'pagamento', valor, descricao, referencia,
      operador_id: req.usuario.id, operador: req.usuario.nome
    });
    return saldo;
  });
  const saldo = tx();
  req.app.get('io')?.to('admins').emit('crediario:pagamento', { nome: c.nome, valor, saldo });
  res.json({ mensagem: 'Pagamento registrado', saldo_atual: saldo });
});

// ── QUITAR TOTAL ────────────────────────────────────────
router.post('/:id/quitar', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  if (c.saldo <= 0) return res.json({ mensagem: 'Saldo já zerado', saldo_atual: 0 });
  const tx = req.db.transaction(() => {
    registrarTransacao(req.db, {
      cliente_id: c.id, tipo: 'pagamento', valor: c.saldo, descricao: 'Quitação total do saldo',
      operador_id: req.usuario.id, operador: req.usuario.nome
    });
  });
  tx();
  res.json(req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id));
});

// ── EXTRATO / HISTÓRICO ─────────────────────────────────
router.get('/:id/extrato', autenticar, (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  const { limit=50, offset=0 } = req.query;
  const transacoes = req.db.prepare(
    'SELECT * FROM transacoes_crediario WHERE cliente_id=? ORDER BY data DESC LIMIT ? OFFSET ?'
  ).all(req.params.id, parseInt(limit), parseInt(offset));
  const total = req.db.prepare('SELECT COUNT(*) as n FROM transacoes_crediario WHERE cliente_id=?').get(req.params.id);
  res.json({ cliente: c, transacoes, total: total.n });
});

// ── SOLICITAÇÕES DE LIMITE ──────────────────────────────
router.get('/solicitacoes/pendentes', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const rows = req.db.prepare(`
    SELECT s.*, c.nome as cliente_nome, c.codigo as cliente_codigo, c.saldo as cliente_saldo
    FROM solicitacoes_limite s
    JOIN clientes_crediario c ON c.id = s.cliente_id
    WHERE s.status='pendente' ORDER BY s.criado_em DESC
  `).all();
  res.json(rows);
});

router.post('/:id/solicitar-limite', autenticar, (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  const { limite_solicitado, motivo } = req.body;
  if (!limite_solicitado || limite_solicitado <= c.limite)
    return res.status(400).json({ erro: 'Limite solicitado deve ser maior que o atual' });
  const pendente = req.db.prepare(
    "SELECT id FROM solicitacoes_limite WHERE cliente_id=? AND status='pendente'"
  ).get(req.params.id);
  if (pendente) return res.status(409).json({ erro: 'Já existe solicitação pendente' });
  req.db.prepare('UPDATE clientes_crediario SET limite_solicitado=? WHERE id=?').run(limite_solicitado, req.params.id);
  const r = req.db.prepare('INSERT INTO solicitacoes_limite(cliente_id,limite_atual,limite_solicitado,motivo) VALUES(?,?,?,?)')
    .run(req.params.id, c.limite, limite_solicitado, motivo||null);
  req.app.get('io')?.to('admins').emit('crediario:solicitacao_limite', {
    nome: c.nome, codigo: c.codigo, limite_atual: c.limite, limite_solicitado, motivo
  });
  res.status(201).json(req.db.prepare('SELECT * FROM solicitacoes_limite WHERE id=?').get(r.lastInsertRowid));
});

router.post('/solicitacoes/:sid/aprovar', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const s = req.db.prepare('SELECT * FROM solicitacoes_limite WHERE id=?').get(req.params.sid);
  if (!s) return res.status(404).json({ erro: 'Solicitação não encontrada' });
  if (s.status !== 'pendente') return res.status(400).json({ erro: 'Solicitação já processada' });
  const tx = req.db.transaction(() => {
    req.db.prepare("UPDATE solicitacoes_limite SET status='aprovada',aprovador_id=?,aprovador_nome=?,observacao=?,resolvido_em=datetime('now','localtime') WHERE id=?")
      .run(req.usuario.id, req.usuario.nome, req.body.observacao||null, s.id);
    req.db.prepare("UPDATE clientes_crediario SET limite=?,limite_solicitado=NULL,atualizado_em=datetime('now','localtime') WHERE id=?")
      .run(s.limite_solicitado, s.cliente_id);
  });
  tx();
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(s.cliente_id);
  req.app.get('io')?.to('admins').emit('crediario:limite_aprovado', { nome: c.nome, limite: s.limite_solicitado });
  res.json({ mensagem: 'Limite aprovado', cliente: c });
});

router.post('/solicitacoes/:sid/rejeitar', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const s = req.db.prepare('SELECT * FROM solicitacoes_limite WHERE id=?').get(req.params.sid);
  if (!s) return res.status(404).json({ erro: 'Solicitação não encontrada' });
  if (s.status !== 'pendente') return res.status(400).json({ erro: 'Solicitação já processada' });
  req.db.prepare("UPDATE solicitacoes_limite SET status='rejeitada',aprovador_id=?,aprovador_nome=?,observacao=?,resolvido_em=datetime('now','localtime') WHERE id=?")
    .run(req.usuario.id, req.usuario.nome, req.body.observacao||null, s.id);
  req.db.prepare("UPDATE clientes_crediario SET limite_solicitado=NULL WHERE id=?").run(s.cliente_id);
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(s.cliente_id);
  res.json({ mensagem: 'Solicitação rejeitada' });
});

// ── RESUMO INADIMPLÊNCIA ────────────────────────────────
router.get('/relatorio/inadimplencia', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const clientes = req.db.prepare(
    "SELECT * FROM clientes_crediario WHERE ativo=1 AND saldo>0 ORDER BY dias_atraso DESC, saldo DESC"
  ).all();
  const total_devedor = clientes.reduce((a,c)=>a+c.saldo, 0);
  const inadimplentes = clientes.filter(c=>c.inadimplente);
  const bloqueados = clientes.filter(c=>c.bloqueado);
  res.json({ clientes, total_devedor, total_inadimplentes: inadimplentes.length, total_bloqueados: bloqueados.length });
});

// ── BLOQUEIO AUTOMÁTICO (chamado pelo cron interno) ─────
router.post('/sistema/verificar-bloqueios', autenticar, exigirCargo('admin'), (req, res) => {
  const clientes = req.db.prepare('SELECT * FROM clientes_crediario WHERE ativo=1 AND bloqueado=0 AND saldo>0').all();
  const bloqueados = [];
  for (const c of clientes) {
    verificarInadimplencia(req.db, c.id);
    const atualizado = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(c.id);
    if (atualizado.inadimplente && atualizado.dias_atraso >= 60) {
      req.db.prepare("UPDATE clientes_crediario SET bloqueado=1,motivo_bloqueio=? WHERE id=?")
        .run(`Bloqueio automático: ${atualizado.dias_atraso} dias sem pagamento`, c.id);
      bloqueados.push(c.nome);
      req.app.get('io')?.to('admins').emit('crediario:bloqueio_automatico', { nome: c.nome, dias: atualizado.dias_atraso });
    }
  }
  res.json({ verificados: clientes.length, bloqueados });
});

// ── EXCLUIR ─────────────────────────────────────────────
router.delete('/:id', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const c = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ erro: 'Não encontrado' });
  if (c.saldo > 0) return res.status(400).json({ erro: 'Não é possível excluir cliente com saldo devedor' });
  req.db.prepare('UPDATE clientes_crediario SET ativo=0 WHERE id=?').run(req.params.id);
  res.json({ mensagem: 'Cliente removido' });
});

module.exports = router;
