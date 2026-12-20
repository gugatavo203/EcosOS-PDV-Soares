const express = require('express');
const fs = require('fs');
const path = require('path');
const { autenticar, exigirCargo } = require('../middleware/auth');

const router = express.Router();
router.use((req, _, next) => { req.db = req.app.get('db'); next(); });
// upload de arquivo de backup vem em base64 no body; aumenta o limite só nesta rota
router.use(express.json({ limit: '80mb' }));

// mesma variável usada em db.js — mantém database.sqlite e backups/ na mesma pasta
const DATA_DIR = process.env.PDV_DATA_DIR || path.join(__dirname, '../database');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const INDEX_PATH = path.join(BACKUP_DIR, 'index.json');
const NOME_VALIDO = /^backup_(manual|automatico|seguranca)_[\w\-]+\.sqlite$/;

if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

function lerIndice() {
  if (!fs.existsSync(INDEX_PATH)) {
    return { config: { auto_ativado: false, intervalo_horas: 24, manter_qtd: 10, ultima_execucao: null }, historico: [] };
  }
  try { return JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8')); }
  catch { return { config: { auto_ativado: false, intervalo_horas: 24, manter_qtd: 10, ultima_execucao: null }, historico: [] }; }
}
function salvarIndice(idx) {
  fs.writeFileSync(INDEX_PATH, JSON.stringify(idx, null, 2));
}
function timestampArquivo() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

// cria um backup físico (usado por manual, automático e pré-restauração) e registra no índice
function criarBackup(db, { tipo, descricao, criado_por }) {
  const nome = `backup_${tipo}_${timestampArquivo()}.sqlite`;
  const bytes = db.exportarBytes();
  fs.writeFileSync(path.join(BACKUP_DIR, nome), bytes);
  const idx = lerIndice();
  const registro = {
    arquivo: nome,
    tipo,
    descricao: descricao || null,
    tamanho: bytes.length,
    criado_em: new Date().toISOString(),
    criado_por: criado_por || 'sistema',
  };
  idx.historico.unshift(registro);

  // retenção: só poda backups automáticos além do limite configurado; manuais e de segurança ficam
  // até serem excluídos manualmente pelo admin.
  if (tipo === 'automatico') {
    const automaticos = idx.historico.filter(b => b.tipo === 'automatico');
    const excedentes = automaticos.slice(idx.config.manter_qtd || 10);
    for (const b of excedentes) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, b.arquivo)); } catch { /* já removido */ }
    }
    const nomesExcedentes = new Set(excedentes.map(b => b.arquivo));
    idx.historico = idx.historico.filter(b => !nomesExcedentes.has(b.arquivo));
  }

  salvarIndice(idx);
  return registro;
}

// chamada periodicamente pelo scheduler em server.js
function verificarEExecutarBackupAutomatico(db) {
  const idx = lerIndice();
  const cfg = idx.config;
  if (!cfg.auto_ativado) return null;
  const agora = Date.now();
  const ultimaMs = cfg.ultima_execucao ? new Date(cfg.ultima_execucao).getTime() : 0;
  const intervaloMs = (cfg.intervalo_horas || 24) * 60 * 60 * 1000;
  if (agora - ultimaMs < intervaloMs) return null;
  const registro = criarBackup(db, { tipo: 'automatico', descricao: 'Backup automático agendado', criado_por: 'sistema' });
  const idx2 = lerIndice();
  idx2.config.ultima_execucao = new Date().toISOString();
  salvarIndice(idx2);
  return registro;
}

// ── GET /api/backup — histórico + configuração ──────────
router.get('/', autenticar, exigirCargo('admin'), (req, res) => {
  const idx = lerIndice();
  // confirma que os arquivos listados ainda existem fisicamente (evita listar backups apagados manualmente do disco)
  const historico = idx.historico.filter(b => fs.existsSync(path.join(BACKUP_DIR, b.arquivo)));
  const tamanho_total = historico.reduce((a, b) => a + b.tamanho, 0);
  res.json({ config: idx.config, historico, tamanho_total, total: historico.length });
});

// ── POST /api/backup — criar backup manual agora ────────
router.post('/', autenticar, exigirCargo('admin'), (req, res) => {
  try {
    const registro = criarBackup(req.db, {
      tipo: 'manual',
      descricao: req.body.descricao || null,
      criado_por: req.usuario.nome,
    });
    res.status(201).json(registro);
  } catch (e) {
    res.status(500).json({ erro: 'Falha ao criar backup: ' + e.message });
  }
});

// ── PUT /api/backup/config — atualizar backup automático ─
router.put('/config', autenticar, exigirCargo('admin'), (req, res) => {
  const { auto_ativado, intervalo_horas, manter_qtd } = req.body;
  const idx = lerIndice();
  if (typeof auto_ativado === 'boolean') idx.config.auto_ativado = auto_ativado;
  if (intervalo_horas !== undefined) {
    const h = parseFloat(intervalo_horas);
    if (!(h > 0)) return res.status(400).json({ erro: 'Intervalo deve ser maior que zero' });
    idx.config.intervalo_horas = h;
  }
  if (manter_qtd !== undefined) {
    const n = parseInt(manter_qtd);
    if (!(n > 0)) return res.status(400).json({ erro: 'Quantidade a manter deve ser maior que zero' });
    idx.config.manter_qtd = n;
  }
  salvarIndice(idx);
  res.json(idx.config);
});

// ── GET /api/backup/:arquivo/download ───────────────────
router.get('/:arquivo/download', autenticar, exigirCargo('admin'), (req, res) => {
  const { arquivo } = req.params;
  if (!NOME_VALIDO.test(arquivo)) return res.status(400).json({ erro: 'Nome de arquivo inválido' });
  const idx = lerIndice();
  if (!idx.historico.find(b => b.arquivo === arquivo)) return res.status(404).json({ erro: 'Backup não encontrado no histórico' });
  const caminho = path.join(BACKUP_DIR, arquivo);
  if (!fs.existsSync(caminho)) return res.status(404).json({ erro: 'Arquivo de backup não encontrado em disco' });
  res.download(caminho, arquivo);
});

// ── POST /api/backup/:arquivo/restaurar ─────────────────
router.post('/:arquivo/restaurar', autenticar, exigirCargo('admin'), (req, res) => {
  const { arquivo } = req.params;
  const { confirmacao } = req.body;
  if (confirmacao !== 'RESTAURAR') return res.status(400).json({ erro: 'Confirmação obrigatória: envie confirmacao="RESTAURAR"' });
  if (!NOME_VALIDO.test(arquivo)) return res.status(400).json({ erro: 'Nome de arquivo inválido' });
  const idx = lerIndice();
  if (!idx.historico.find(b => b.arquivo === arquivo)) return res.status(404).json({ erro: 'Backup não encontrado no histórico' });
  const caminho = path.join(BACKUP_DIR, arquivo);
  if (!fs.existsSync(caminho)) return res.status(404).json({ erro: 'Arquivo de backup não encontrado em disco' });

  try {
    // salva o estado atual antes de sobrescrever, para permitir desfazer
    criarBackup(req.db, { tipo: 'seguranca', descricao: `Antes de restaurar ${arquivo}`, criado_por: req.usuario.nome });
    const bytes = fs.readFileSync(caminho);
    req.db.restaurarDeBytes(bytes);
    res.json({ mensagem: `Banco de dados restaurado a partir de ${arquivo}. Um backup de segurança do estado anterior foi criado automaticamente.` });
  } catch (e) {
    res.status(400).json({ erro: 'Falha ao restaurar: arquivo pode estar corrompido ou não é um backup válido (' + e.message + ')' });
  }
});

// ── POST /api/backup/restaurar-upload ───────────────────
// restaura a partir de um arquivo enviado pelo navegador (base64), não presente no histórico local
router.post('/restaurar-upload', autenticar, exigirCargo('admin'), (req, res) => {
  const { conteudo_base64, confirmacao, nome_original } = req.body;
  if (confirmacao !== 'RESTAURAR') return res.status(400).json({ erro: 'Confirmação obrigatória: envie confirmacao="RESTAURAR"' });
  if (!conteudo_base64) return res.status(400).json({ erro: 'Arquivo não enviado' });
  let bytes;
  try { bytes = Buffer.from(conteudo_base64, 'base64'); }
  catch { return res.status(400).json({ erro: 'Conteúdo do arquivo inválido' }); }
  // valida assinatura de arquivo SQLite antes de tentar carregar ("SQLite format 3\0")
  const assinatura = bytes.subarray(0, 16).toString('utf8');
  if (!assinatura.startsWith('SQLite format 3')) {
    return res.status(400).json({ erro: 'O arquivo enviado não é um banco de dados SQLite válido' });
  }
  try {
    criarBackup(req.db, { tipo: 'seguranca', descricao: `Antes de restaurar upload (${nome_original || 'arquivo enviado'})`, criado_por: req.usuario.nome });
    req.db.restaurarDeBytes(bytes);
    res.json({ mensagem: 'Banco de dados restaurado a partir do arquivo enviado. Um backup de segurança do estado anterior foi criado automaticamente.' });
  } catch (e) {
    res.status(400).json({ erro: 'Falha ao restaurar: arquivo pode estar corrompido (' + e.message + ')' });
  }
});

// ── DELETE /api/backup/:arquivo ──────────────────────────
router.delete('/:arquivo', autenticar, exigirCargo('admin'), (req, res) => {
  const { arquivo } = req.params;
  if (!NOME_VALIDO.test(arquivo)) return res.status(400).json({ erro: 'Nome de arquivo inválido' });
  const idx = lerIndice();
  if (!idx.historico.find(b => b.arquivo === arquivo)) return res.status(404).json({ erro: 'Backup não encontrado no histórico' });
  try { fs.unlinkSync(path.join(BACKUP_DIR, arquivo)); } catch { /* já não existia em disco */ }
  idx.historico = idx.historico.filter(b => b.arquivo !== arquivo);
  salvarIndice(idx);
  res.json({ mensagem: 'Backup excluído' });
});

module.exports = { router, verificarEExecutarBackupAutomatico };
