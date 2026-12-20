const express = require('express');
const { autenticar, exigirCargo } = require('../middleware/auth');
const router = express.Router();
router.use((req,_,next)=>{ req.db=req.app.get('db'); next(); });

router.get('/resumo', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const hoje = new Date().toISOString().slice(0,10);
  const resumo = req.db.prepare(`SELECT COUNT(*) AS total_vendas, COALESCE(SUM(total_final),0) AS faturamento, COALESCE(AVG(total_final),0) AS ticket_medio, COALESCE(SUM(CASE WHEN status='cancelada' THEN 1 ELSE 0 END),0) AS canceladas FROM vendas WHERE date(data)=?`).get(hoje);
  const mais_vendidos = req.db.prepare(`SELECT iv.nome, SUM(iv.quantidade) AS qtd_total, SUM(iv.subtotal) AS total_vendido FROM itens_venda iv JOIN vendas v ON v.id=iv.venda_id WHERE date(v.data)=? AND v.status='concluida' GROUP BY iv.codigo ORDER BY qtd_total DESC LIMIT 10`).all(hoje);
  const ultimas = req.db.prepare('SELECT * FROM vendas ORDER BY data DESC LIMIT 15').all();
  res.json({ ...resumo, mais_vendidos, ultimas });
});

router.get('/', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const { data_inicio,data_fim,limit=100,offset=0 } = req.query;
  let sql = 'SELECT * FROM vendas WHERE 1=1', p = [];
  if (data_inicio) { sql+=' AND date(data)>=?'; p.push(data_inicio); }
  if (data_fim)    { sql+=' AND date(data)<=?'; p.push(data_fim); }
  sql += ' ORDER BY data DESC LIMIT ? OFFSET ?';
  p.push(parseInt(limit), parseInt(offset));
  res.json(req.db.prepare(sql).all(...p));
});

router.get('/:id', autenticar, (req, res) => {
  const v = req.db.prepare('SELECT * FROM vendas WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ erro: 'Não encontrada' });
  const itens = req.db.prepare('SELECT * FROM itens_venda WHERE venda_id=?').all(req.params.id);
  res.json({ ...v, itens });
});

router.post('/', autenticar, (req, res) => {
  const { itens, pagamento, desconto=0, desconto_tipo='valor', cpf_nota, caixa='01' } = req.body;
  if (!itens?.length || !pagamento) return res.status(400).json({ erro: 'itens e pagamento obrigatórios' });

  // Pagamentos eletrônicos: o PicJoy é a fonte de verdade da transação. Sem esta checagem,
  // a única barreira era `_picjoyResultado.status==='aprovado'` no frontend — um POST direto
  // à API gravava a venda como paga sem nenhuma transação aprovada. A aprovação vem do
  // processamento real do PicJoy, nunca de animação/barra de progresso do PDV.
  if (['pix','debito','credito'].includes(pagamento.tipo)) {
    const picjoy = require('../services/picjoy/picjoy');
    const t = pagamento.picjoy_id ? picjoy.buscarTransacao(pagamento.picjoy_id) : null;
    if (!t) return res.status(400).json({ erro: 'Pagamento eletrônico sem transação aprovada no PicJoy' });
    if (t.status !== 'aprovado')
      return res.status(400).json({ erro: `Transação PicJoy não aprovada (status: ${t.status})` });
    if (t.tipo !== pagamento.tipo)
      return res.status(400).json({ erro: 'Transação PicJoy não corresponde à forma de pagamento informada' });
  }

  for (const it of itens) {
    if (!it.codigo || !it.nome) return res.status(400).json({ erro: 'Item inválido: codigo e nome obrigatórios' });
    if (typeof it.quantidade !== 'number' || !(it.quantidade > 0))
      return res.status(400).json({ erro: `Quantidade inválida para o item [${it.codigo}]` });
    if (typeof it.preco_unit !== 'number' || it.preco_unit < 0)
      return res.status(400).json({ erro: `Preço unitário inválido para o item [${it.codigo}]` });
  }
  if (desconto < 0) return res.status(400).json({ erro: 'Desconto não pode ser negativo' });

  const registrar = req.db.transaction(() => {
    const nRow = req.db.prepare('SELECT COALESCE(MAX(numero),0) AS n FROM vendas').get();
    const numero = parseInt(nRow.n) + 1;
    const subtotal = itens.reduce((a,i) => a + i.preco_unit * i.quantidade, 0);
    const desc_val = desconto > 0 ? (desconto_tipo==='pct' ? subtotal*desconto/100 : desconto) : 0;
    const total_final = Math.max(0, subtotal - desc_val);

    // A transação do PicJoy precisa cobrir exatamente o valor desta venda: um desconto aplicado
    // depois da aprovação, ou um valor adulterado no cliente, invalidam a autorização existente.
    if (['pix','debito','credito'].includes(pagamento.tipo)) {
      const t = require('../services/picjoy/picjoy').buscarTransacao(pagamento.picjoy_id);
      if (!t || Math.abs(Number(t.valor) - total_final) > 0.01)
        throw new Error('Valor da transação PicJoy não confere com o total da venda');
    }

    // crediário: revalida limite no servidor (fonte da verdade) dentro da própria transação,
    // evitando condição de corrida entre a checagem do client e a gravação da venda.
    let clienteCred = null;
    if (pagamento?.tipo === 'crediario') {
      if (!pagamento.cliente_codigo) throw new Error('Código do cliente é obrigatório para venda a crediário');
      clienteCred = req.db.prepare('SELECT * FROM clientes_crediario WHERE codigo=? AND ativo=1').get(pagamento.cliente_codigo);
      if (!clienteCred) throw new Error('Cliente de crediário não encontrado');
      if (clienteCred.bloqueado) throw new Error('Conta bloqueada: ' + (clienteCred.motivo_bloqueio||'Entre em contato com o gerente'));
      if ((clienteCred.saldo + total_final) > clienteCred.limite) throw new Error('Limite de crédito excedido para este cliente');
    }

    // vale-crédito: revalida saldo/validade no servidor dentro da própria transação, mesmo
    // motivo do crediário acima. Sem suporte a pagamento dividido, o vale precisa cobrir o total.
    let valeCred = null;
    if (pagamento?.tipo === 'vale_credito') {
      if (!pagamento.vale_codigo) throw new Error('Código do vale é obrigatório');
      valeCred = req.db.prepare('SELECT * FROM vales_credito WHERE codigo=?').get(pagamento.vale_codigo.trim().toUpperCase());
      if (!valeCred) throw new Error('Vale-crédito não encontrado');
      if (valeCred.status === 'cancelado') throw new Error('Este vale foi cancelado');
      if (valeCred.status === 'usado') throw new Error('Este vale já foi utilizado integralmente');
      if (valeCred.validade && valeCred.validade < new Date().toISOString().slice(0,10)) throw new Error('Vale fora da validade');
      if (valeCred.saldo < total_final) throw new Error('Saldo do vale insuficiente para cobrir o total da venda');
    }

    const r = req.db.prepare(`INSERT INTO vendas(numero,operador_id,operador,caixa,total,desconto,total_final,pagamento,cpf_nota) VALUES(@numero,@operador_id,@operador,@caixa,@total,@desconto,@total_final,@pagamento,@cpf_nota)`)
      .run({ numero, operador_id:req.usuario.id, operador:req.usuario.nome, caixa, total:subtotal, desconto:desc_val, total_final, pagamento:JSON.stringify(pagamento), cpf_nota:cpf_nota||null });

    const vid = r.lastInsertRowid;
    for (const it of itens) {
      // resolve o produto real: por produto_id explícito (mais confiável) OU por código OU PLU —
      // itens de balança podem chegar identificados pelo PLU, que fica em coluna separada de codigo.
      const prodAntes = it.produto_id
        ? req.db.prepare('SELECT id, estoque FROM produtos WHERE id=?').get(it.produto_id)
        : req.db.prepare('SELECT id, estoque FROM produtos WHERE codigo=? OR plu=?').get(it.codigo, it.codigo);
      const produtoIdResolvido = prodAntes ? prodAntes.id : null;

      req.db.prepare('INSERT INTO itens_venda(venda_id,produto_id,codigo,nome,quantidade,preco_unit,subtotal) VALUES(@venda_id,@produto_id,@codigo,@nome,@quantidade,@preco_unit,@subtotal)')
        .run({ venda_id:vid, produto_id:produtoIdResolvido, codigo:it.codigo, nome:it.nome, quantidade:it.quantidade, preco_unit:it.preco_unit, subtotal:it.quantidade*it.preco_unit });

      const qtdAnt = prodAntes ? prodAntes.estoque : 0;
      let estoqueNovo = qtdAnt;
      if (prodAntes) {
        req.db.prepare('UPDATE produtos SET estoque=MAX(0,estoque-?) WHERE id=?').run(it.quantidade, prodAntes.id);
        estoqueNovo = req.db.prepare('SELECT estoque FROM produtos WHERE id=?').get(prodAntes.id).estoque;

        // só registra movimentação de estoque quando o produto foi de fato localizado no
        // catálogo — sem isso não há produto_id válido (coluna é NOT NULL) e não haveria
        // estoque real para movimentar de qualquer forma.
        req.db.prepare(`INSERT INTO movimentacoes_estoque
          (produto_id,produto_codigo,produto_nome,tipo,motivo,qtd_anterior,qtd_movimentada,qtd_nova,diferenca,operador_id,operador,origem,origem_ref)
          VALUES (@produto_id,@produto_codigo,@produto_nome,@tipo,@motivo,@qtd_anterior,@qtd_movimentada,@qtd_nova,@diferenca,@operador_id,@operador,@origem,@origem_ref)`)
          .run({
            produto_id: produtoIdResolvido,
            produto_codigo: it.codigo,
            produto_nome: it.nome,
            tipo: 'saida_venda',
            motivo: 'Venda #' + numero,
            qtd_anterior: qtdAnt,
            qtd_movimentada: it.quantidade,
            qtd_nova: estoqueNovo,
            diferenca: -(it.quantidade),
            operador_id: req.usuario.id,
            operador: req.usuario.nome,
            origem: 'venda',
            origem_ref: String(numero),
          });
      }
    }

    if (clienteCred) {
      const saldo_ant = clienteCred.saldo;
      const saldo_novo = saldo_ant + total_final;
      req.db.prepare(`INSERT INTO transacoes_crediario
        (cliente_id,tipo,valor,descricao,referencia,venda_id,operador_id,operador,saldo_anterior,saldo_posterior)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(clienteCred.id, 'compra', total_final, `Compra #${numero}`, String(numero), vid,
             req.usuario.id, req.usuario.nome, saldo_ant, saldo_novo);
      req.db.prepare("UPDATE clientes_crediario SET saldo=?,atualizado_em=datetime('now','localtime') WHERE id=?")
        .run(saldo_novo, clienteCred.id);
    }

    if (valeCred) {
      const saldo_ant = valeCred.saldo;
      const saldo_novo = saldo_ant - total_final;
      req.db.prepare(`INSERT INTO transacoes_vale
        (vale_id,tipo,valor,descricao,venda_id,operador_id,operador,saldo_anterior,saldo_posterior)
        VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(valeCred.id, 'uso', total_final, `Uso na venda #${numero}`, vid, req.usuario.id, req.usuario.nome, saldo_ant, saldo_novo);
      req.db.prepare("UPDATE vales_credito SET saldo=?,status=?,atualizado_em=datetime('now','localtime') WHERE id=?")
        .run(saldo_novo, saldo_novo <= 0 ? 'usado' : 'ativo', valeCred.id);
    }

    return req.db.prepare('SELECT * FROM vendas WHERE id=?').get(vid);
  });

  try {
    const venda = registrar();
    const itens_resp = req.db.prepare('SELECT * FROM itens_venda WHERE venda_id=?').all(venda.id);
    req.app.get('io')?.emit('venda:nova', { ...venda, itens: itens_resp });
    res.status(201).json({ ...venda, itens: itens_resp });
  } catch(e) {
    // erros de validação de negócio lançados propositalmente dentro da transação
    // (crediário inválido/sem limite) são erro do cliente, não falha de servidor.
    const ERROS_NEGOCIO = [
      'Código do cliente é obrigatório para venda a crediário',
      'Cliente de crediário não encontrado',
      'Limite de crédito excedido para este cliente',
      'Código do vale é obrigatório',
      'Vale-crédito não encontrado',
      'Este vale foi cancelado',
      'Este vale já foi utilizado integralmente',
      'Vale fora da validade',
      'Saldo do vale insuficiente para cobrir o total da venda',
      'Valor da transação PicJoy não confere com o total da venda',
    ];
    const status = (ERROS_NEGOCIO.includes(e.message) || e.message.startsWith('Conta bloqueada:')) ? 400 : 500;
    res.status(status).json({ erro: e.message });
  }
});

router.patch('/:id/cancelar', autenticar, exigirCargo('admin','gerente'), (req, res) => {
  const v = req.db.prepare('SELECT * FROM vendas WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ erro: 'Não encontrada' });
  if (v.status==='cancelada') return res.status(400).json({ erro: 'Já cancelada' });
  const cancelar = req.db.transaction(() => {
    req.db.prepare("UPDATE vendas SET status='cancelada' WHERE id=?").run(req.params.id);
    const itens = req.db.prepare('SELECT * FROM itens_venda WHERE venda_id=?').all(req.params.id);
    for (const it of itens) {
      // resolve o produto real: por produto_id já gravado no item (mais confiável) OU por código OU PLU —
      // itens de balança podem ter sido identificados pelo PLU, que fica em coluna separada de codigo.
      const prodAntes = it.produto_id
        ? req.db.prepare('SELECT id, estoque FROM produtos WHERE id=?').get(it.produto_id)
        : req.db.prepare('SELECT id, estoque FROM produtos WHERE codigo=? OR plu=?').get(it.codigo, it.codigo);
      const qtdAnt = prodAntes ? prodAntes.estoque : 0;
      let estoqueNovo = qtdAnt;
      if (prodAntes) {
        req.db.prepare('UPDATE produtos SET estoque=estoque+? WHERE id=?').run(it.quantidade, prodAntes.id);
        estoqueNovo = req.db.prepare('SELECT estoque FROM produtos WHERE id=?').get(prodAntes.id).estoque;

        req.db.prepare(`INSERT INTO movimentacoes_estoque
          (produto_id,produto_codigo,produto_nome,tipo,motivo,qtd_anterior,qtd_movimentada,qtd_nova,diferenca,operador_id,operador,origem,origem_ref)
          VALUES (@produto_id,@produto_codigo,@produto_nome,@tipo,@motivo,@qtd_anterior,@qtd_movimentada,@qtd_nova,@diferenca,@operador_id,@operador,@origem,@origem_ref)`)
          .run({
            produto_id: prodAntes.id,
            produto_codigo: it.codigo,
            produto_nome: it.nome,
            tipo: 'entrada_estorno',
            motivo: 'Cancelamento venda #' + v.numero,
            qtd_anterior: qtdAnt,
            qtd_movimentada: it.quantidade,
            qtd_nova: estoqueNovo,
            diferenca: it.quantidade,
            operador_id: req.usuario.id,
            operador: req.usuario.nome,
            origem: 'cancelamento',
            origem_ref: String(v.numero),
          });
      }
    }

    // se a venda foi paga via crediário, registra estorno como transação
    try {
      const pg = JSON.parse(v.pagamento || '{}');
      if (pg.tipo === 'crediario' && pg.cliente_codigo) {
        const cli = req.db.prepare('SELECT * FROM clientes_crediario WHERE codigo=?').get(pg.cliente_codigo);
        if (cli) {
          const saldo_ant = cli.saldo;
          const saldo_novo = Math.max(0, saldo_ant - v.total_final);
          req.db.prepare(`INSERT INTO transacoes_crediario
            (cliente_id,tipo,valor,descricao,referencia,venda_id,operador_id,operador,saldo_anterior,saldo_posterior)
            VALUES (?,?,?,?,?,?,?,?,?,?)`)
            .run(cli.id, 'estorno', v.total_final, `Estorno venda #${v.numero}`, String(v.numero),
                 parseInt(req.params.id), req.usuario.id, req.usuario.nome, saldo_ant, saldo_novo);
          req.db.prepare("UPDATE clientes_crediario SET saldo=?,atualizado_em=datetime('now','localtime') WHERE id=?")
            .run(saldo_novo, cli.id);
        }
      }
      // se a venda foi paga com vale-crédito, devolve o saldo usado ao vale
      if (pg.tipo === 'vale_credito' && pg.vale_codigo) {
        const vc = req.db.prepare('SELECT * FROM vales_credito WHERE codigo=?').get(pg.vale_codigo.trim().toUpperCase());
        if (vc && vc.status !== 'cancelado') {
          const saldo_ant = vc.saldo;
          const saldo_novo = saldo_ant + v.total_final;
          req.db.prepare(`INSERT INTO transacoes_vale
            (vale_id,tipo,valor,descricao,venda_id,operador_id,operador,saldo_anterior,saldo_posterior)
            VALUES (?,?,?,?,?,?,?,?,?)`)
            .run(vc.id, 'estorno', v.total_final, `Estorno venda #${v.numero}`, parseInt(req.params.id),
                 req.usuario.id, req.usuario.nome, saldo_ant, saldo_novo);
          req.db.prepare("UPDATE vales_credito SET saldo=?,status='ativo',atualizado_em=datetime('now','localtime') WHERE id=?")
            .run(saldo_novo, vc.id);
        }
      }
    } catch { /* pagamento não era JSON válido; nada a estornar */ }
  });
  try {
    cancelar();
  } catch (e) {
    return res.status(500).json({ erro: 'Falha ao cancelar venda: ' + e.message });
  }
  req.app.get('io')?.emit('venda:cancelada', { id: req.params.id });
  res.json({ mensagem: 'Cancelada' });
});

module.exports = router;
