const express = require('express');
const { autenticar, exigirCargo } = require('../middleware/auth');
const router = express.Router();
router.use((req, _, next) => { req.db = req.app.get('db'); next(); });

// helper: registra movimentação e atualiza estoque
function mover(db, { produto_id, codigo, nome, tipo, motivo, qtd_movimentada, operador_id, operador, observacao, origem, origem_ref }) {
  const prod = db.prepare('SELECT id, estoque FROM produtos WHERE codigo=? AND ativo=1').get(codigo);
  if (!prod) throw new Error(`Produto [${codigo}] não encontrado`);

  const qtd_anterior = prod.estoque;
  let qtd_nova;

  if (tipo === 'ajuste') {
    qtd_nova = qtd_movimentada;
    db.prepare('UPDATE produtos SET estoque=?, atualizado_em=datetime(\'now\',\'localtime\') WHERE codigo=?').run(qtd_nova, codigo);
  } else if (tipo === 'saida_manual' || tipo === 'saida_inventario') {
    qtd_nova = Math.max(0, qtd_anterior - qtd_movimentada);
    db.prepare('UPDATE produtos SET estoque=?, atualizado_em=datetime(\'now\',\'localtime\') WHERE codigo=?').run(qtd_nova, codigo);
  } else {
    qtd_nova = qtd_anterior + qtd_movimentada;
    db.prepare('UPDATE produtos SET estoque=?, atualizado_em=datetime(\'now\',\'localtime\') WHERE codigo=?').run(qtd_nova, codigo);
  }

  const diferenca = parseFloat((qtd_nova - qtd_anterior).toFixed(4));

  db.prepare(`INSERT INTO movimentacoes_estoque
    (produto_id,produto_codigo,produto_nome,tipo,motivo,qtd_anterior,qtd_movimentada,qtd_nova,diferenca,operador_id,operador,observacao,origem,origem_ref)
    VALUES (@produto_id,@produto_codigo,@produto_nome,@tipo,@motivo,@qtd_anterior,@qtd_movimentada,@qtd_nova,@diferenca,@operador_id,@operador,@observacao,@origem,@origem_ref)`)
    .run({
      produto_id: produto_id || prod.id,
      produto_codigo: codigo,
      produto_nome: nome,
      tipo,
      motivo,
      qtd_anterior,
      qtd_movimentada: tipo === 'ajuste' ? diferenca : qtd_movimentada,
      qtd_nova,
      diferenca,
      operador_id: operador_id || null,
      operador,
      observacao: observacao || null,
      origem: origem || 'manual',
      origem_ref: origem_ref || null,
    });

  return { produto_id: prod.id, codigo, nome, qtd_anterior, qtd_nova, diferenca };
}

// ── GET /api/estoque/historico ──────────────────────────
router.get('/historico', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { produto_id, codigo, tipo, data_inicio, data_fim, origem, limit = 100, offset = 0 } = req.query;
  let sql = `SELECT m.*, p.nome as produto_nome_atual FROM movimentacoes_estoque m
    LEFT JOIN produtos p ON p.codigo = m.produto_codigo WHERE 1=1`;
  const p = [];
  if (produto_id) { sql += ' AND m.produto_id=?'; p.push(produto_id); }
  if (codigo)     { sql += ' AND m.produto_codigo LIKE ?'; p.push(`%${codigo}%`); }
  if (tipo)       { sql += ' AND m.tipo=?'; p.push(tipo); }
  if (data_inicio){ sql += " AND date(m.data)>=?"; p.push(data_inicio); }
  if (data_fim)   { sql += " AND date(m.data)<=?"; p.push(data_fim); }
  if (origem)     { sql += ' AND m.origem=?'; p.push(origem); }
  sql += ' ORDER BY m.data DESC LIMIT ? OFFSET ?';
  p.push(parseInt(limit), parseInt(offset));
  const rows = req.db.prepare(sql).all(...p);
  const countParams = p.slice(0, -2);
  const total = req.db.prepare(`SELECT COUNT(*) as n FROM movimentacoes_estoque m WHERE 1=1
    ${produto_id ? ' AND m.produto_id=?' : ''}
    ${codigo     ? ' AND m.produto_codigo LIKE ?' : ''}
    ${tipo       ? ' AND m.tipo=?' : ''}
    ${data_inicio? " AND date(m.data)>=?" : ''}
    ${data_fim   ? " AND date(m.data)<=?" : ''}
    ${origem     ? ' AND m.origem=?' : ''}`).get(...countParams);
  res.json({ rows, total: total.n });
});

// ── GET /api/estoque/resumo ─────────────────────────────
router.get('/resumo', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const hoje = new Date().toISOString().slice(0, 10);
  const por_tipo = req.db.prepare(`SELECT tipo, COUNT(*) as qtd, SUM(ABS(diferenca)) as total_un FROM movimentacoes_estoque GROUP BY tipo`).all();
  const hoje_movs = req.db.prepare(`SELECT COUNT(*) as n FROM movimentacoes_estoque WHERE date(data)=?`).get(hoje);
  const baixo = req.db.prepare(`SELECT id,codigo,nome,estoque,estoque_min FROM produtos WHERE ativo=1 AND estoque<=estoque_min ORDER BY estoque ASC LIMIT 20`).all();
  const zerado = req.db.prepare(`SELECT id,codigo,nome,estoque FROM produtos WHERE ativo=1 AND estoque<=0`).all();
  res.json({ por_tipo, hoje_movs: hoje_movs.n, estoque_baixo: baixo, estoque_zerado: zerado });
});

// ── POST /api/estoque/entrada ───────────────────────────
router.post('/entrada', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { itens, motivo = 'Entrada de mercadoria', observacao, fornecedor } = req.body;
  if (!itens?.length) return res.status(400).json({ erro: 'itens obrigatórios' });
  const resultado = [];
  const tx = req.db.transaction(() => {
    for (const it of itens) {
      if (!it.codigo || !it.nome || it.quantidade <= 0) throw new Error(`Item inválido: ${JSON.stringify(it)}`);
      resultado.push(mover(req.db, {
        codigo: it.codigo, nome: it.nome, tipo: 'entrada',
        motivo: motivo + (fornecedor ? ` — ${fornecedor}` : ''),
        qtd_movimentada: it.quantidade,
        operador_id: req.usuario.id, operador: req.usuario.nome,
        observacao, origem: 'entrada_manual',
      }));
    }
  });
  try { tx(); res.status(201).json({ mensagem: `${resultado.length} produto(s) atualizados`, resultado }); }
  catch(e) { res.status(400).json({ erro: e.message }); }
});

// ── POST /api/estoque/saida ─────────────────────────────
router.post('/saida', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { itens, motivo = 'Saída manual', observacao } = req.body;
  if (!itens?.length) return res.status(400).json({ erro: 'itens obrigatórios' });
  const resultado = [];
  const tx = req.db.transaction(() => {
    for (const it of itens) {
      if (!it.codigo || !it.nome || !(it.quantidade > 0)) throw new Error(`Item inválido: ${JSON.stringify(it)}`);
      resultado.push(mover(req.db, {
        codigo: it.codigo, nome: it.nome, tipo: 'saida_manual',
        motivo, qtd_movimentada: it.quantidade,
        operador_id: req.usuario.id, operador: req.usuario.nome,
        observacao, origem: 'saida_manual',
      }));
    }
  });
  try { tx(); res.status(201).json({ mensagem: `${resultado.length} produto(s) atualizados`, resultado }); }
  catch(e) { res.status(400).json({ erro: e.message }); }
});

// ── POST /api/estoque/ajuste ────────────────────────────
router.post('/ajuste', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { itens, motivo = 'Ajuste de estoque', observacao } = req.body;
  if (!itens?.length) return res.status(400).json({ erro: 'itens obrigatórios' });
  const resultado = [];
  const tx = req.db.transaction(() => {
    for (const it of itens) {
      if (it.quantidade_nova === undefined || it.quantidade_nova === null)
        throw new Error(`quantidade_nova obrigatória para ${it.codigo}`);
      resultado.push(mover(req.db, {
        codigo: it.codigo, nome: it.nome, tipo: 'ajuste',
        motivo, qtd_movimentada: it.quantidade_nova,
        operador_id: req.usuario.id, operador: req.usuario.nome,
        observacao, origem: 'ajuste_manual',
      }));
    }
  });
  try { tx(); res.status(201).json({ mensagem: `${resultado.length} produto(s) ajustados`, resultado }); }
  catch(e) { res.status(400).json({ erro: e.message }); }
});

// ── POST /api/estoque/inventario ────────────────────────
router.post('/inventario', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { itens, observacao = 'Inventário físico' } = req.body;
  if (!itens?.length) return res.status(400).json({ erro: 'itens obrigatórios' });
  const resultado = [];
  const tx = req.db.transaction(() => {
    for (const it of itens) {
      resultado.push(mover(req.db, {
        codigo: it.codigo, nome: it.nome, tipo: 'ajuste',
        motivo: 'Inventário físico',
        qtd_movimentada: it.quantidade_contada,
        operador_id: req.usuario.id, operador: req.usuario.nome,
        observacao, origem: 'inventario',
      }));
    }
  });
  try { tx(); res.status(201).json({ mensagem: `Inventário registrado: ${resultado.length} produto(s)`, resultado }); }
  catch(e) { res.status(400).json({ erro: e.message }); }
});

// ── GET /api/estoque/exportar ───────────────────────────
router.get('/exportar', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { data_inicio, data_fim } = req.query;
  let sql = 'SELECT * FROM movimentacoes_estoque WHERE 1=1';
  const p = [];
  if (data_inicio) { sql += " AND date(data)>=?"; p.push(data_inicio); }
  if (data_fim)    { sql += " AND date(data)<=?"; p.push(data_fim); }
  sql += ' ORDER BY data DESC';
  const rows = req.db.prepare(sql).all(...p);
  const header = 'id,data,produto_codigo,produto_nome,tipo,motivo,qtd_anterior,qtd_movimentada,qtd_nova,diferenca,operador,observacao,origem';
  const lines = rows.map(r =>
    [r.id, r.data, `"${r.produto_codigo}"`, `"${r.produto_nome}"`, r.tipo,
     `"${r.motivo}"`, r.qtd_anterior, r.qtd_movimentada, r.qtd_nova, r.diferenca,
     `"${r.operador}"`, `"${r.observacao || ''}"`, r.origem].join(',')
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="estoque_${Date.now()}.csv"`);
  res.send('\uFEFF' + header + '\n' + lines.join('\n'));
});

module.exports = router;
module.exports.mover = mover;
