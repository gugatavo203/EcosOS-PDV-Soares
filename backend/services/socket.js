const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middleware/auth');

function iniciarSocket(io) {
  // Exige um token JWT válido (o mesmo emitido no login HTTP) para estabelecer a conexão.
  // Sem isso, qualquer cliente poderia conectar e emitir eventos administrativos.
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Token não fornecido'));
    try {
      socket.usuario = jwt.verify(token, JWT_SECRET);
      next();
    } catch {
      next(new Error('Token inválido'));
    }
  });

  io.on('connection', socket => {
    socket.on('identificar', d => {
      // tipo declarado pelo cliente só decide a *sala de leitura*; quem pode emitir
      // eventos administrativos é decidido pelo cargo do token, não pelo que o cliente alega.
      socket.join(d?.tipo === 'admin' ? 'admins' : `caixa-${d?.caixa || '01'}`);
    });

    socket.on('admin:atualizar_preco', d => {
      if (!['admin', 'gerente'].includes(socket.usuario?.cargo)) return;
      io.emit('preco:alterado', d);
    });

    socket.on('admin:mensagem_todos', d => {
      if (!['admin', 'gerente'].includes(socket.usuario?.cargo)) return;
      io.emit('mensagem:recebida', d);
    });
  });
}
module.exports = { iniciarSocket };
