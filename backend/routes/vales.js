const express = require('express');
const { autenticar, exigirCargo } = require('../middleware/auth');
const router = express.Router();
router.use((req,_,next)=>{ req.db=req.app.get('db'); next(); });

// gera o próximo código sequencial de vale-crédito, ex: V000001
function gerarCodigoVale(db) {
  const row = db.prepare("SELECT codigo FROM vales_credito ORDER BY id DESC LIMIT 1").get();
  let prox = 1;
  if (row && /^V(\d+)$/.test(row.codigo)) prox = parseInt(row.codigo.slice(1)) + 1;
  return 'V' + String(prox).padStart(6, '0');
}

// mesma lógica de clientes.js — replicada aqui pois rotas não importam funções de negócio
// umas das outras neste projeto (cada arquivo de rota é dono da sua própria SQL).
function verificarInadimplencia(db, cliente_id) {
  const c = db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(cliente_id);
  if (!c) return;
  if (c.saldo <= 0) {
    db.prepare("UPDATE clientes_crediario SET inadimplente=0,dias_atraso=0 WHERE id=?").run(cliente_id);
    return;
  }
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

// ══════════════════════════════════════════════════════
// TIPOS DE VALE (vale-benefício: VR, VA, Sodexo, Alelo...)
// ══════════════════════════════════════════════════════

router.get('/tipos', autenticar, (req, res) => {
  const { ativo } = req.query;
  let sql = 'SELECT * FROM tipos_vale WHERE 1=1', p = [];
  if (ativo !== undefined) { sql += ' AND ativo=?'; p.push(parseInt(ativo)); }
  sql += ' ORDER BY nome';
  res.json(req.db.prepare(sql).all(...p));
});

router.post('/tipos', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const { nome } = req.body;
  if (!nome?.trim()) return res.status(400).json({ erro: 'Nome obrigatório' });
  if (req.db.prepare('SELECT id FROM tipos_vale WHERE nome=?').get(nome.trim()))
    return res.status(409).json({ erro: 'Já existe um tipo de vale com esse nome' });
  const r = req.db.prepare('INSERT INTO tipos_vale(nome) VALUES(?)').run(nome.trim());
  res.status(201).json(req.db.prepare('SELECT * FROM tipos_vale WHERE id=?').get(r.lastInsertRowid));
});

router.put('/tipos/:id', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const t = req.db.prepare('SELECT * FROM tipos_vale WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ erro: 'Não encontrado' });
  const { nome=t.nome, ativo=t.ativo } = req.body;
  if (!nome?.trim()) return res.status(400).json({ erro: 'Nome obrigatório' });
  if (nome.trim()!==t.nome && req.db.prepare('SELECT id FROM tipos_vale WHERE nome=? AND id!=?').get(nome.trim(), req.params.id))
    return res.status(409).json({ erro: 'Já existe um tipo de vale com esse nome' });
  req.db.prepare('UPDATE tipos_vale SET nome=?,ativo=? WHERE id=?').run(nome.trim(), ativo?1:0, req.params.id);
  res.json(req.db.prepare('SELECT * FROM tipos_vale WHERE id=?').get(req.params.id));
});

router.delete('/tipos/:id', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const t = req.db.prepare('SELECT * FROM tipos_vale WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ erro: 'Não encontrado' });
  req.db.prepare('UPDATE tipos_vale SET ativo=0 WHERE id=?').run(req.params.id);
  res.json({ mensagem: 'Tipo de vale desativado' });
});

// ══════════════════════════════════════════════════════
// VALE-CRÉDITO (vale-compra emitido pela loja: troca, devolução, cortesia)
// ══════════════════════════════════════════════════════

// resumo pro dashboard
router.get('/credito/relatorio/resumo', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const ativos = req.db.prepare("SELECT COUNT(*) n, COALESCE(SUM(saldo),0) saldo FROM vales_credito WHERE status='ativo'").get();
  const hoje = new Date().toISOString().slice(0,10);
  const emitidos_hoje = req.db.prepare("SELECT COUNT(*) n, COALESCE(SUM(valor_original),0) total FROM vales_credito WHERE date(criado_em)=?").get(hoje);
  const usados = req.db.prepare("SELECT COUNT(*) n FROM vales_credito WHERE status='usado'").get();
  const cancelados = req.db.prepare("SELECT COUNT(*) n FROM vales_credito WHERE status='cancelado'").get();
  res.json({
    ativos_qtd: ativos.n, ativos_saldo: ativos.saldo,
    emitidos_hoje_qtd: emitidos_hoje.n, emitidos_hoje_total: emitidos_hoje.total,
    usados_qtd: usados.n, cancelados_qtd: cancelados.n,
  });
});

// listagem com filtros
router.get('/credito', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const { q='', status } = req.query;
  let sql = `SELECT vc.*, cc.nome AS cliente_crediario_nome, cc.codigo AS cliente_crediario_codigo
             FROM vales_credito vc LEFT JOIN clientes_crediario cc ON cc.id=vc.cliente_crediario_id
             WHERE 1=1`, p = [];
  if (q) { sql += ' AND (vc.codigo LIKE ? OR vc.cliente_nome LIKE ? OR vc.cliente_documento LIKE ? OR cc.nome LIKE ? OR cc.codigo LIKE ?)'; const like=`%${q}%`; p.push(like,like,like,like,like); }
  if (status) { sql += ' AND vc.status=?'; p.push(status); }
  sql += ' ORDER BY vc.criado_em DESC';
  res.json(req.db.prepare(sql).all(...p));
});

// busca por código — usado pelo caixa para consultar/validar antes de resgatar
router.get('/credito/buscar/:codigo', autenticar, (req, res) => {
  const v = req.db.prepare('SELECT * FROM vales_credito WHERE codigo=?').get(req.params.codigo.trim().toUpperCase());
  if (!v) return res.status(404).json({ erro: 'Vale não encontrado' });
  if (v.status==='cancelado') return res.status(400).json({ erro: 'Este vale foi cancelado', status: v.status });
  if (v.status==='usado') return res.status(400).json({ erro: 'Este vale já foi utilizado integralmente', status: v.status });
  if (v.validade && v.validade < new Date().toISOString().slice(0,10))
    return res.status(400).json({ erro: 'Vale fora da validade (expirou em ' + v.validade.split('-').reverse().join('/') + ')', status: 'expirado' });
  res.json(v);
});

router.get('/credito/:id', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const v = req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ erro: 'Não encontrado' });
  const transacoes = req.db.prepare('SELECT * FROM transacoes_vale WHERE vale_id=? ORDER BY data DESC').all(req.params.id);
  const cliente_crediario = v.cliente_crediario_id
    ? req.db.prepare('SELECT id, codigo, nome, saldo, limite, bloqueado FROM clientes_crediario WHERE id=?').get(v.cliente_crediario_id)
    : null;
  res.json({ ...v, transacoes, cliente_crediario });
});

// emissão de novo vale-crédito
router.post('/credito', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const { valor, motivo, cliente_nome, cliente_documento, validade, observacoes, cliente_crediario_id } = req.body;
  if (!valor || valor <= 0) return res.status(400).json({ erro: 'Valor deve ser maior que zero' });
  let cliCredId = null;
  if (cliente_crediario_id) {
    const cli = req.db.prepare('SELECT id FROM clientes_crediario WHERE id=?').get(cliente_crediario_id);
    if (!cli) return res.status(404).json({ erro: 'Cliente de crediário não encontrado' });
    cliCredId = cli.id;
  }
  const codigo = gerarCodigoVale(req.db);
  const r = req.db.prepare(`INSERT INTO vales_credito
    (codigo,valor_original,saldo,motivo,cliente_nome,cliente_documento,cliente_crediario_id,validade,observacoes,criado_por_id,criado_por)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(codigo, valor, valor, motivo||null, cliente_nome||null, cliente_documento||null, cliCredId, validade||null, observacoes||null,
         req.usuario.id, req.usuario.nome);
  const vale = req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(r.lastInsertRowid);
  req.db.prepare(`INSERT INTO transacoes_vale (vale_id,tipo,valor,descricao,operador_id,operador,saldo_anterior,saldo_posterior)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(vale.id, 'emissao', valor, motivo||'Emissão de vale-crédito', req.usuario.id, req.usuario.nome, 0, valor);
  req.app.get('io')?.to('admins').emit('vale:emitido', { codigo, valor });
  res.status(201).json(vale);
});

// associa (ou desassocia, se cliente_crediario_id vier vazio/nulo) uma conta de crediário ao vale
router.post('/credito/:id/associar-crediario', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const v = req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ erro: 'Não encontrado' });
  const { cliente_crediario_id } = req.body;
  if (!cliente_crediario_id) {
    req.db.prepare("UPDATE vales_credito SET cliente_crediario_id=NULL,atualizado_em=datetime('now','localtime') WHERE id=?").run(v.id);
    return res.json(req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(v.id));
  }
  const cli = req.db.prepare('SELECT id FROM clientes_crediario WHERE id=?').get(cliente_crediario_id);
  if (!cli) return res.status(404).json({ erro: 'Cliente de crediário não encontrado' });
  req.db.prepare("UPDATE vales_credito SET cliente_crediario_id=?,atualizado_em=datetime('now','localtime') WHERE id=?").run(cli.id, v.id);
  res.json(req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(v.id));
});

// usa o saldo do vale para abater a conta de crediário do cliente já associado a ele
router.post('/credito/:id/pagar-crediario', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const v = req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ erro: 'Vale não encontrado' });
  if (v.status !== 'ativo') return res.status(400).json({ erro: 'Vale não está ativo' });
  if (!v.cliente_crediario_id) return res.status(400).json({ erro: 'Associe uma conta de crediário a este vale antes de pagar' });
  const cli = req.db.prepare('SELECT * FROM clientes_crediario WHERE id=?').get(v.cliente_crediario_id);
  if (!cli) return res.status(404).json({ erro: 'Cliente de crediário associado não foi encontrado' });
  if (cli.saldo <= 0) return res.status(400).json({ erro: 'Este cliente não possui saldo devedor' });
  const valor = req.body.valor ?? Math.min(v.saldo, cli.saldo);
  if (!valor || valor <= 0) return res.status(400).json({ erro: 'Valor deve ser maior que zero' });
  if (valor > v.saldo) return res.status(400).json({ erro: 'Valor maior que o saldo disponível no vale' });
  if (valor > cli.saldo) return res.status(400).json({ erro: 'Valor maior que o saldo devedor do cliente' });

  const tx = req.db.transaction(() => {
    const saldoValeAnt = v.saldo, saldoValeNovo = saldoValeAnt - valor;
    req.db.prepare(`INSERT INTO transacoes_vale (vale_id,tipo,valor,descricao,operador_id,operador,saldo_anterior,saldo_posterior)
      VALUES (?,?,?,?,?,?,?,?)`)
      .run(v.id, 'uso', valor, `Pagamento de crediário — ${cli.nome} [${cli.codigo}]`, req.usuario.id, req.usuario.nome, saldoValeAnt, saldoValeNovo);
    req.db.prepare("UPDATE vales_credito SET saldo=?,status=?,atualizado_em=datetime('now','localtime') WHERE id=?")
      .run(saldoValeNovo, saldoValeNovo<=0?'usado':'ativo', v.id);

    const saldoCliAnt = cli.saldo, saldoCliNovo = saldoCliAnt - valor;
    req.db.prepare(`INSERT INTO transacoes_crediario
      (cliente_id,tipo,valor,descricao,referencia,operador_id,operador,saldo_anterior,saldo_posterior)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(cli.id, 'pagamento', valor, `Pago com vale-crédito ${v.codigo}`, v.codigo, req.usuario.id, req.usuario.nome, saldoCliAnt, saldoCliNovo);
    req.db.prepare("UPDATE clientes_crediario SET saldo=?,atualizado_em=datetime('now','localtime') WHERE id=?").run(saldoCliNovo, cli.id);
    verificarInadimplencia(req.db, cli.id);
  });
  tx();
  req.app.get('io')?.to('admins').emit('crediario:pagamento', { nome: cli.nome, valor, saldo: cli.saldo-valor });
  res.json({
    mensagem: 'Pagamento registrado',
    vale: req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(v.id),
    cliente_saldo_atual: cli.saldo - valor,
  });
});

// cancelamento
router.post('/credito/:id/cancelar', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const v = req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ erro: 'Não encontrado' });
  if (v.status==='cancelado') return res.status(400).json({ erro: 'Já está cancelado' });
  if (v.status==='usado') return res.status(400).json({ erro: 'Vale já utilizado integralmente, não é possível cancelar' });
  const tx = req.db.transaction(() => {
    req.db.prepare(`INSERT INTO transacoes_vale (vale_id,tipo,valor,descricao,operador_id,operador,saldo_anterior,saldo_posterior)
      VALUES (?,?,?,?,?,?,?,?)`)
      .run(v.id, 'cancelamento', v.saldo, req.body.motivo||'Cancelado pelo gerente', req.usuario.id, req.usuario.nome, v.saldo, 0);
    req.db.prepare("UPDATE vales_credito SET status='cancelado',saldo=0,atualizado_em=datetime('now','localtime') WHERE id=?").run(v.id);
  });
  tx();
  res.json(req.db.prepare('SELECT * FROM vales_credito WHERE id=?').get(v.id));
});

module.exports = router;
