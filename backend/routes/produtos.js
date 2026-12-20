const express = require('express');
const { autenticar, exigirCargo } = require('../middleware/auth');
const { CARGA_HABILITADA } = require('../config/features');
const router = express.Router();
router.use((req,_,next)=>{ req.db=req.app.get('db'); next(); });

router.get('/', autenticar, (req, res) => {
  const { q='', ativo='1' } = req.query;
  let sql = 'SELECT * FROM produtos WHERE ativo=?', p = [parseInt(ativo)];
  if (q) { sql += ' AND (UPPER(nome) LIKE UPPER(?) OR codigo LIKE ? OR plu=?)'; p.push(`%${q}%`,`%${q}%`,q); }
  sql += ' ORDER BY nome';
  res.json(req.db.prepare(sql).all(...p));
});

router.get('/buscar/:cod', autenticar, (req, res) => {
  const p = req.db.prepare('SELECT * FROM produtos WHERE (codigo=? OR plu=?) AND ativo=1').get(req.params.cod, req.params.cod);
  if (!p) return res.status(404).json({ erro: 'Produto não encontrado' });
  res.json(p);
});

router.get('/:id', autenticar, (req, res) => {
  const p = req.db.prepare('SELECT * FROM produtos WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ erro: 'Não encontrado' });
  res.json(p);
});

router.post('/', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const { codigo,nome,preco=0,estoque=0,estoque_min=0,categoria='Geral',fornecedor,plu,por_peso=0 } = req.body;
  if (!codigo||!nome) return res.status(400).json({ erro: 'codigo e nome obrigatórios' });
  if (preco < 0 || estoque < 0 || estoque_min < 0)
    return res.status(400).json({ erro: 'preco, estoque e estoque_min não podem ser negativos' });
  if (req.db.prepare('SELECT id FROM produtos WHERE codigo=?').get(codigo))
    return res.status(409).json({ erro: 'Código já cadastrado' });
  const r = req.db.prepare('INSERT INTO produtos(codigo,nome,preco,estoque,estoque_min,categoria,fornecedor,plu,por_peso) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(codigo,nome,preco,estoque,estoque_min,categoria,fornecedor||null,plu||null,por_peso);
  const novo = req.db.prepare('SELECT * FROM produtos WHERE id=?').get(r.lastInsertRowid);
  req.app.get('io')?.emit('produto:atualizado', novo);
  res.status(201).json(novo);
});

// campos que impactam o checkout (preço, estoque etc.) — quando a Carga está habilitada,
// mudanças aqui não vão direto pro PDV, ficam na fila até o terminal receber (Ctrl+C ou
// verificação automática). Com a Carga desativada (ver backend/config/features.js), esses
// campos voltam a ser aplicados imediatamente, como antes da funcionalidade existir.
const CAMPOS_SINCRONIZADOS = ['preco', 'estoque', 'estoque_min', 'nome', 'categoria', 'ativo'];

router.put('/:id', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const p = req.db.prepare('SELECT * FROM produtos WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ erro: 'Não encontrado' });
  const { codigo=p.codigo,nome=p.nome,preco=p.preco,estoque=p.estoque,estoque_min=p.estoque_min,
          categoria=p.categoria,fornecedor=p.fornecedor,plu=p.plu,por_peso=p.por_peso,ativo=p.ativo } = req.body;
  if (preco < 0 || estoque < 0 || estoque_min < 0)
    return res.status(400).json({ erro: 'preco, estoque e estoque_min não podem ser negativos' });

  if (!CARGA_HABILITADA) {
    // Carga desativada: aplica tudo direto, sem passar pela fila.
    req.db.prepare('UPDATE produtos SET codigo=?,nome=?,preco=?,estoque=?,estoque_min=?,categoria=?,fornecedor=?,plu=?,por_peso=?,ativo=?,atualizado_em=datetime(\'now\',\'localtime\') WHERE id=?')
      .run(codigo,nome,preco,estoque,estoque_min,categoria,fornecedor,plu,por_peso,ativo,req.params.id);
    const att = req.db.prepare('SELECT * FROM produtos WHERE id=?').get(req.params.id);
    req.app.get('io')?.emit('produto:atualizado', att);
    return res.json(att);
  }

  const valoresNovos = { nome, preco, estoque, estoque_min, categoria, ativo };
  const enfileirados = [];
  const enfileirar = req.db.prepare(
    `INSERT INTO cargas_pendentes (produto_id, produto_codigo, produto_nome, campo, valor_novo, valor_anterior, criado_por_id, criado_por)
     VALUES (?,?,?,?,?,?,?,?)`
  );
  for (const campo of CAMPOS_SINCRONIZADOS) {
    const valorNovo = valoresNovos[campo];
    if (String(valorNovo) !== String(p[campo])) {
      enfileirar.run(p.id, p.codigo, p.nome, campo, String(valorNovo), String(p[campo]), req.usuario.id, req.usuario.nome);
      enfileirados.push(campo);
    }
  }

  // apenas campos estruturais (não ligados a preço/checkout) são aplicados imediatamente
  req.db.prepare('UPDATE produtos SET codigo=?,fornecedor=?,plu=?,por_peso=?,atualizado_em=datetime(\'now\',\'localtime\') WHERE id=?')
    .run(codigo,fornecedor,plu,por_peso,req.params.id);

  const att = req.db.prepare('SELECT * FROM produtos WHERE id=?').get(req.params.id);
  req.app.get('io')?.emit('produto:atualizado', att);
  res.json({ ...att, _campos_enfileirados: enfileirados });
});

router.delete('/:id', autenticar, exigirCargo('admin'), (req, res) => {
  req.db.prepare('UPDATE produtos SET ativo=0 WHERE id=?').run(req.params.id);
  req.app.get('io')?.emit('produto:removido', { id: req.params.id });
  res.json({ mensagem: 'Produto desativado' });
});

module.exports = router;
