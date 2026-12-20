const initSqlJs = require('sql.js');
const path = require('path');
const fs   = require('fs');
// PDV_DATA_DIR permite ao Electron (quando empacotado) apontar o banco para uma pasta
// gravável fora do app.asar. Sem essa variável, comportamento idêntico ao de sempre.
const DATA_DIR = process.env.PDV_DATA_DIR || __dirname;
const DB_PATH = path.join(DATA_DIR, 'database.sqlite');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS configuracoes (chave TEXT PRIMARY KEY, valor TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, login TEXT NOT NULL UNIQUE, senha TEXT NOT NULL, cargo TEXT NOT NULL DEFAULT 'operador', ativo INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')))`,
  `CREATE TABLE IF NOT EXISTS produtos (id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT NOT NULL UNIQUE, nome TEXT NOT NULL, preco REAL NOT NULL DEFAULT 0, estoque REAL NOT NULL DEFAULT 0, estoque_min REAL NOT NULL DEFAULT 0, categoria TEXT NOT NULL DEFAULT 'Geral', fornecedor TEXT, plu TEXT UNIQUE, por_peso INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')), atualizado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')))`,
  `CREATE TABLE IF NOT EXISTS vendas (id INTEGER PRIMARY KEY AUTOINCREMENT, numero INTEGER NOT NULL UNIQUE, operador_id INTEGER NOT NULL, operador TEXT NOT NULL, caixa TEXT NOT NULL DEFAULT '01', total REAL NOT NULL DEFAULT 0, desconto REAL NOT NULL DEFAULT 0, total_final REAL NOT NULL DEFAULT 0, pagamento TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'concluida', cpf_nota TEXT, data TEXT NOT NULL DEFAULT (datetime('now','localtime')))`,
  `CREATE TABLE IF NOT EXISTS itens_venda (id INTEGER PRIMARY KEY AUTOINCREMENT, venda_id INTEGER NOT NULL, produto_id INTEGER, codigo TEXT NOT NULL, nome TEXT NOT NULL, quantidade REAL NOT NULL DEFAULT 1, preco_unit REAL NOT NULL, subtotal REAL NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS movimentacoes_caixa (id INTEGER PRIMARY KEY AUTOINCREMENT, caixa TEXT NOT NULL DEFAULT '01', tipo TEXT NOT NULL, valor REAL NOT NULL, operador_id INTEGER, operador TEXT NOT NULL, observacao TEXT, data TEXT NOT NULL DEFAULT (datetime('now','localtime')))`,
  `CREATE TABLE IF NOT EXISTS sessoes_caixa (id INTEGER PRIMARY KEY AUTOINCREMENT, caixa TEXT NOT NULL, operador_id INTEGER NOT NULL, operador TEXT NOT NULL, saldo_inicio REAL NOT NULL DEFAULT 0, saldo_fim REAL, status TEXT NOT NULL DEFAULT 'aberto', aberto_em TEXT NOT NULL DEFAULT (datetime('now','localtime')), fechado_em TEXT)`,
  `CREATE TABLE IF NOT EXISTS movimentacoes_estoque (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    produto_id INTEGER NOT NULL,
    produto_codigo TEXT NOT NULL,
    produto_nome TEXT NOT NULL,
    tipo TEXT NOT NULL,
    motivo TEXT NOT NULL,
    qtd_anterior REAL NOT NULL,
    qtd_movimentada REAL NOT NULL,
    qtd_nova REAL NOT NULL,
    diferenca REAL NOT NULL,
    operador_id INTEGER,
    operador TEXT NOT NULL,
    observacao TEXT,
    origem TEXT NOT NULL DEFAULT 'manual',
    origem_ref TEXT,
    data TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  // Tabelas de recuperação de credenciais
  `CREATE TABLE IF NOT EXISTS solicitacoes_senha (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT NOT NULL DEFAULT 'pdv',
    usuario_id INTEGER NOT NULL,
    usuario_login TEXT NOT NULL,
    usuario_nome TEXT NOT NULL,
    motivo TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    codigo_temp TEXT,
    codigo_expira TEXT,
    aprovador_id INTEGER,
    aprovador_nome TEXT,
    nova_senha_hash TEXT,
    observacao TEXT,
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    resolvido_em TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS auditoria_acesso (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    acao TEXT NOT NULL,
    usuario_login TEXT,
    usuario_nome TEXT,
    responsavel_login TEXT,
    responsavel_nome TEXT,
    modulo TEXT NOT NULL DEFAULT 'sistema',
    detalhes TEXT,
    ip TEXT,
    data TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS clientes_crediario (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    nome TEXT NOT NULL,
    cpf TEXT,
    telefone TEXT,
    email TEXT,
    endereco TEXT,
    saldo REAL NOT NULL DEFAULT 0,
    limite REAL NOT NULL DEFAULT 0,
    limite_solicitado REAL,
    dias_atraso INTEGER NOT NULL DEFAULT 0,
    inadimplente INTEGER NOT NULL DEFAULT 0,
    bloqueado INTEGER NOT NULL DEFAULT 0,
    motivo_bloqueio TEXT,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    atualizado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS transacoes_crediario (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL,
    tipo TEXT NOT NULL,
    valor REAL NOT NULL,
    descricao TEXT NOT NULL,
    referencia TEXT,
    venda_id INTEGER,
    operador_id INTEGER,
    operador TEXT,
    saldo_anterior REAL NOT NULL DEFAULT 0,
    saldo_posterior REAL NOT NULL DEFAULT 0,
    data TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS solicitacoes_limite (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL,
    limite_atual REAL NOT NULL DEFAULT 0,
    limite_solicitado REAL NOT NULL,
    motivo TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    aprovador_id INTEGER,
    aprovador_nome TEXT,
    observacao TEXT,
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    resolvido_em TEXT
  )`,
  // tipos de vale-benefício aceitos no caixa (VR, VA, Sodexo, Alelo, etc.)
  `CREATE TABLE IF NOT EXISTS tipos_vale (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL UNIQUE,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  // vale-compra/crédito emitido pela própria loja (troca, devolução, cortesia) — resgatável no caixa
  `CREATE TABLE IF NOT EXISTS vales_credito (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    valor_original REAL NOT NULL,
    saldo REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'ativo',
    motivo TEXT,
    cliente_nome TEXT,
    cliente_documento TEXT,
    cliente_crediario_id INTEGER,
    validade TEXT,
    observacoes TEXT,
    criado_por_id INTEGER,
    criado_por TEXT,
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    atualizado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS transacoes_vale (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vale_id INTEGER NOT NULL,
    tipo TEXT NOT NULL,
    valor REAL NOT NULL,
    descricao TEXT,
    venda_id INTEGER,
    operador_id INTEGER,
    operador TEXT,
    saldo_anterior REAL NOT NULL DEFAULT 0,
    saldo_posterior REAL NOT NULL DEFAULT 0,
    data TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  // fila de atualizações enviadas pelo Admin (preço, estoque, etc.) para os terminais de PDV
  // aplicarem — recebida manualmente (Ctrl+C) ou automaticamente em segundo plano
  `CREATE TABLE IF NOT EXISTS cargas_pendentes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    produto_id INTEGER,
    produto_codigo TEXT NOT NULL,
    produto_nome TEXT NOT NULL,
    campo TEXT NOT NULL,
    valor_novo TEXT NOT NULL,
    valor_anterior TEXT,
    criado_por_id INTEGER,
    criado_por TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    aplicado_em TEXT
  )`,
];

class Db {
  constructor(sqlDb, SQL) { this._sql = sqlDb; this._inTx = false; this._SQL = SQL; }

  save() {
    if (this._inTx) return;
    fs.writeFileSync(DB_PATH, Buffer.from(this._sql.export()));
  }

  // ── usado pela Central de Backup ──────────────────────
  // Retorna uma cópia binária completa do banco atual (mesmo formato do arquivo .sqlite em disco).
  exportarBytes() {
    return Buffer.from(this._sql.export());
  }
  // Substitui os dados em memória pelos bytes de um backup válido e persiste no disco.
  // Lança erro sem alterar o estado atual se os bytes não forem um SQLite válido.
  restaurarDeBytes(buffer) {
    const novoSql = new this._SQL.Database(buffer);
    this._sql = novoSql;
    this.save();
  }

  _norm(args) {
    if (!args || args.length === 0) return undefined;
    if (args.length === 1 && args[0] !== null && typeof args[0] === 'object' && !Array.isArray(args[0])) {
      const out = {};
      for (const [k, v] of Object.entries(args[0])) {
        out[(k[0] === '@' || k[0] === ':' || k[0] === '$' ? '' : '@') + k.replace(/^[@:$]/, '')] = v ?? null;
      }
      return out;
    }
    return Array.from(args).map(v => v ?? null);
  }

  prepare(sql) {
    const self = this;
    return {
      get(...a)  {
        const s = self._sql.prepare(sql); const p = self._norm(a); if (p) s.bind(p);
        const r = s.step() ? s.getAsObject() : undefined; s.free(); return r;
      },
      all(...a)  {
        const s = self._sql.prepare(sql); const p = self._norm(a); if (p) s.bind(p);
        const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r;
      },
      run(...a)  {
        const s = self._sql.prepare(sql); const p = self._norm(a); if (p) s.bind(p);
        s.step(); s.free();
        const ri = self._sql.prepare('SELECT last_insert_rowid()'); ri.step();
        const id = Object.values(ri.getAsObject())[0]; ri.free();
        self.save();
        return { lastInsertRowid: id, changes: 1 };
      },
    };
  }

  exec(sql) { this._sql.run(sql); this.save(); return this; }
  pragma()   { return this; }

  transaction(fn) {
    const self = this;
    return function(...a) {
      self._sql.run('BEGIN'); self._inTx = true;
      try { const r = fn(...a); self._sql.run('COMMIT'); self._inTx = false; self.save(); return r; }
      catch(e) { self._sql.run('ROLLBACK'); self._inTx = false; throw e; }
    };
  }
}

let _inst = null;

// migração leve: adiciona colunas novas a tabelas que já existiam em bancos antigos
// (CREATE TABLE IF NOT EXISTS não altera tabelas já criadas em versões anteriores)
const MIGRACOES_COLUNAS = {
  clientes_crediario: [
    ['cpf', "ALTER TABLE clientes_crediario ADD COLUMN cpf TEXT"],
    ['email', "ALTER TABLE clientes_crediario ADD COLUMN email TEXT"],
    ['endereco', "ALTER TABLE clientes_crediario ADD COLUMN endereco TEXT"],
    ['limite_solicitado', "ALTER TABLE clientes_crediario ADD COLUMN limite_solicitado REAL"],
    ['dias_atraso', "ALTER TABLE clientes_crediario ADD COLUMN dias_atraso INTEGER NOT NULL DEFAULT 0"],
    ['inadimplente', "ALTER TABLE clientes_crediario ADD COLUMN inadimplente INTEGER NOT NULL DEFAULT 0"],
    ['bloqueado', "ALTER TABLE clientes_crediario ADD COLUMN bloqueado INTEGER NOT NULL DEFAULT 0"],
    ['motivo_bloqueio', "ALTER TABLE clientes_crediario ADD COLUMN motivo_bloqueio TEXT"],
  ],
  vales_credito: [
    ['cliente_crediario_id', "ALTER TABLE vales_credito ADD COLUMN cliente_crediario_id INTEGER"],
  ],
};
function aplicarMigracoes(sqlDb) {
  for (const [tabela, colunas] of Object.entries(MIGRACOES_COLUNAS)) {
    let existentes;
    try { existentes = sqlDb.exec(`PRAGMA table_info(${tabela})`); }
    catch { continue; } // tabela ainda não existe (banco novo) — SCHEMA já cria com todas as colunas
    if (!existentes.length) continue;
    const nomesExistentes = new Set(existentes[0].values.map(row => row[1]));
    for (const [nomeColuna, ddl] of colunas) {
      if (!nomesExistentes.has(nomeColuna)) {
        try { sqlDb.run(ddl); } catch (e) { /* coluna já existe ou outro erro não crítico */ }
      }
    }
  }
}

async function initDb() {
  if (_inst) return _inst;
  const SQL = await initSqlJs();
  const sqlDb = fs.existsSync(DB_PATH)
    ? new SQL.Database(fs.readFileSync(DB_PATH))
    : new SQL.Database();
  console.log('[DB]', fs.existsSync(DB_PATH) ? 'Carregado:' : 'Criado:', DB_PATH);
  const db = new Db(sqlDb, SQL);
  for (const s of SCHEMA) sqlDb.run(s);
  aplicarMigracoes(sqlDb);
  for (const [k,v] of [
    ['nome_loja','Supermercado Soares'],
    ['versao','1.0.0'],
    ['max_desconto','30'],
    // hash bcrypt de 'SOARES2024' — código mestre inicial (pode ser alterado pelo admin)
    ['codigo_mestre_hash','$2a$10$QVSmxEawFsaINNPGlS2j6eCk.jju6ky.81DX.LPU1oVBgGxdqcCSi'],
  ])
    sqlDb.run(`INSERT OR IGNORE INTO configuracoes(chave,valor) VALUES(?,?)`, [k,v]);
  db.save();
  _inst = db;
  return db;
}
module.exports = { initDb };
