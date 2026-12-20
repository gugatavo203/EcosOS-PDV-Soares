const express = require('express');
const { autenticar, exigirCargo } = require('../middleware/auth');
const { CARGA_HABILITADA } = require('../config/features');
const router = express.Router();
router.use((req, _, next) => { req.db = req.app.get('db'); next(); });

// Funcionalidade desativada (ver backend/config/features.js). Todo o código abaixo
// permanece implementado e funcional — só fica inacessível enquanto a flag estiver desligada.
router.use((req, res, next) => {
  if (!CARGA_HABILITADA) return res.status(503).json({ erro: 'Funcionalidade de Carga temporariamente desativada.' });
  next();
});

// campos de produto que podem ser atualizados via carga (evita edição arbitrária de colunas)
const CAMPOS_PERMITIDOS = new Set(['preco', 'estoque', 'estoque_min', 'nome', 'categoria', 'ativo']);

// ── PDV: verifica se há atualizações pendentes para receber ──
router.get('/pendentes', autenticar, (req, res) => {
  const itens = req.db.prepare(
    `SELECT id, produto_codigo, produto_nome, campo, valor_novo, valor_anterior, criado_em
     FROM cargas_pendentes WHERE status='pendente' ORDER BY id ASC`
  ).all();
  res.json({ pendentes: itens.length, itens });
});

// ── PDV: aplica as atualizações pendentes nos produtos locais ──
router.post('/aplicar', autenticar, (req, res) => {
  const pendentes = req.db.prepare(
    `SELECT * FROM cargas_pendentes WHERE status='pendente' ORDER BY id ASC`
  ).all();

  if (pendentes.length === 0) return res.json({ aplicados: 0, itens: [] });

  const aplicarTudo = req.db.transaction(() => {
    const aplicados = [];
    for (const item of pendentes) {
      if (!CAMPOS_PERMITIDOS.has(item.campo)) continue;
      req.db.prepare(
        `UPDATE produtos SET ${item.campo}=?, atualizado_em=datetime('now','localtime') WHERE codigo=?`
      ).run(item.valor_novo, item.produto_codigo);
      req.db.prepare(
        `UPDATE cargas_pendentes SET status='aplicado', aplicado_em=datetime('now','localtime') WHERE id=?`
      ).run(item.id);
      aplicados.push({ produto_codigo: item.produto_codigo, produto_nome: item.produto_nome, campo: item.campo });
    }
    return aplicados;
  });

  const aplicados = aplicarTudo();
  res.json({ aplicados: aplicados.length, itens: aplicados });
});

// ── ADMIN: enfileira uma atualização para os terminais de PDV buscarem ──
router.post('/enfileirar', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const { produto_id, produto_codigo, produto_nome, campo, valor_novo, valor_anterior } = req.body;
  if (!produto_codigo || !campo || valor_novo === undefined) {
    return res.status(400).json({ erro: 'produto_codigo, campo e valor_novo são obrigatórios.' });
  }
  if (!CAMPOS_PERMITIDOS.has(campo)) {
    return res.status(400).json({ erro: `Campo "${campo}" não pode ser sincronizado via carga.` });
  }
  const r = req.db.prepare(
    `INSERT INTO cargas_pendentes (produto_id, produto_codigo, produto_nome, campo, valor_novo, valor_anterior, criado_por_id, criado_por)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(produto_id || null, produto_codigo, produto_nome || produto_codigo, campo, String(valor_novo), valor_anterior != null ? String(valor_anterior) : null, req.usuario.id, req.usuario.nome);
  res.json({ id: r.lastInsertRowid });
});

// ── ADMIN: lista o histórico/fila de cargas (visão administrativa) ──
router.get('/', autenticar, exigirCargo('admin', 'gerente'), (req, res) => {
  const itens = req.db.prepare(
    `SELECT * FROM cargas_pendentes ORDER BY id DESC LIMIT 200`
  ).all();
  res.json(itens);
});

module.exports = router;
