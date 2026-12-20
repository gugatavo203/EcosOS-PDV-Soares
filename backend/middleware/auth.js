const jwt = require('jsonwebtoken');
const crypto = require('crypto');

let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  // Sem segredo configurado: gera um valor aleatório válido apenas para esta execução do processo.
  // Isso evita usar um segredo fixo e previsível, mas invalida tokens emitidos a cada restart
  // e impede balanceamento entre múltiplas instâncias sem JWT_SECRET configurado.
  JWT_SECRET = crypto.randomBytes(48).toString('hex');
  console.warn('\n[AVISO DE SEGURANÇA] JWT_SECRET não definido nas variáveis de ambiente.');
  console.warn('[AVISO DE SEGURANÇA] Um segredo temporário foi gerado para esta execução.');
  console.warn('[AVISO DE SEGURANÇA] Configure JWT_SECRET no ambiente antes de usar em produção.\n');
}

function autenticar(req, res, next) {
  const h = req.headers['authorization'];
  if (!h) return res.status(401).json({ erro: 'Token não fornecido' });
  const token = h.startsWith('Bearer ') ? h.slice(7) : h;
  try { req.usuario = jwt.verify(token, JWT_SECRET); next(); }
  catch { return res.status(401).json({ erro: 'Token inválido' }); }
}
function exigirCargo(...cargos) {
  return (req, res, next) => {
    if (!cargos.includes(req.usuario?.cargo))
      return res.status(403).json({ erro: 'Permissão insuficiente' });
    next();
  };
}
module.exports = { autenticar, exigirCargo, JWT_SECRET };
