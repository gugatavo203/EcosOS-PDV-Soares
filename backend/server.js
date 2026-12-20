const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const cors       = require('cors');
const morgan     = require('morgan');
const path       = require('path');
const { initDb } = require('./database/db');
const { iniciarSocket } = require('./services/socket');
const { router: backupRouter, verificarEExecutarBackupAutomatico } = require('./routes/backup');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(morgan('dev'));
app.set('io', io);

// impede cache de arquivos JS no browser
app.use((req, res, next) => {
  if (req.path.endsWith('.js')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

// timeout global de resposta — evita que uma requisição travada segure o servidor
// indefinidamente. Rotas de backup ficam de fora: um restore de até 50mb (ver limite
// acima) pode legitimamente levar mais que 15s em máquinas/discos mais lentos.
app.use((req, res, next) => {
  if (req.path.startsWith('/api/backup')) return next();
  res.setTimeout(15000, () => res.status(503).json({ erro: 'Timeout' }));
  next();
});

app.use('/caixa',        express.static(path.join(__dirname, '../frontend/caixa')));
app.use('/admin',        express.static(path.join(__dirname, '../frontend/admin')));
app.use('/shared',       express.static(path.join(__dirname, '../frontend/shared')));
app.use('/comunicacoes', express.static(path.join(__dirname, '../frontend/comunicacoes')));
app.get('/', (_, res) => res.redirect('/caixa'));
app.get('/api/status', (_, res) => res.json({ ok: true, ts: new Date().toISOString() }));

const PORT = process.env.PORT || 3000;

// Sem isso, um erro ao "ouvir" a porta (ex: porta já em uso por outro processo) cai
// no uncaughtException genérico abaixo, que só loga e NÃO encerra o processo — o
// servidor fica "zumbi" (nunca liga, nunca morre), e o Electron espera até 30s por
// uma resposta que nunca chega antes de desistir. Com isso aqui, falha na hora.
server.on('error', (erro) => {
  if (erro.code === 'EADDRINUSE') {
    console.error(`[FATAL] A porta ${PORT} já está em uso por outro processo.`);
  } else {
    console.error('[FATAL] Erro ao iniciar o servidor HTTP:', erro.message);
  }
  process.exit(1);
});

initDb().then(db => {
  app.set('db', db);
  app.use('/api/auth',       require('./routes/auth'));
  app.use('/api/produtos',   require('./routes/produtos'));
  app.use('/api/vendas',     require('./routes/vendas'));
  app.use('/api/usuarios',   require('./routes/usuarios'));
  app.use('/api/caixa',      require('./routes/caixa'));
  app.use('/api/recuperacao',require('./routes/recuperacao'));
  app.use('/api/estoque',    require('./routes/estoque'));
  app.use('/api/clientes',   require('./routes/clientes'));
  app.use('/api/vales',      require('./routes/vales'));
  app.use('/api/cargas',     require('./routes/cargas'));
  app.use('/api/backup',     backupRouter);
  app.use('/api/balanca',    require('./routes/balanca'));
  const picjoyRouter = require('./routes/picjoy');
  app.use('/picjoy',         picjoyRouter);
  app.use('/api/picjoy',     picjoyRouter);
  require('./services/picjoy/picjoy').iniciarProcessador();
  iniciarSocket(io);

  // verifica a cada 15 minutos se é hora de rodar o backup automático agendado
  setInterval(() => {
    try {
      const executado = verificarEExecutarBackupAutomatico(db);
      if (executado) console.log('[BACKUP] Backup automático executado:', executado.arquivo);
    } catch (e) {
      console.error('[BACKUP] Falha ao verificar/executar backup automático:', e.message);
    }
  }, 15 * 60 * 1000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log('\n╔══════════════════════════════╗');
    console.log(`║  PDV Soares — porta ${PORT}      ║`);
    console.log(`║  http://localhost:${PORT}/caixa  ║`);
    console.log(`║  http://localhost:${PORT}/admin  ║`);
    console.log('╚══════════════════════════════╝');
    console.log('AVISO: simulação de um caixa. Não é um PDV real e não movimenta dinheiro de verdade.\n');
  });
}).catch(e => { console.error('[FATAL]', e.message); process.exit(1); });

// Evita que um erro não tratado em algum ponto do código derrube o processo
// silenciosamente. Isso não "corrige" o erro — só garante que ele fica registrado
// no log em vez de matar o servidor sem explicação nenhuma.
process.on('uncaughtException', e => console.error('[UNCAUGHT]', e.message));
process.on('unhandledRejection', e => console.error('[UNHANDLED]', e));
