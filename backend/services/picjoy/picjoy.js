// PicJoy — instituição financeira fictícia que processa PIX, débito e crédito
// para o PDV Soares. Este módulo é o orquestrador central: mantém o estado de
// saúde do serviço, a fila de transações em processamento, e delega a lógica
// específica de cada meio de pagamento para pix.js / debito.js / credito.js.

const transacoes = require('./transacoes');
const pix = require('./pix');
const debito = require('./debito');
const credito = require('./credito');

// Códigos de resposta no estilo de adquirentes reais, porém fictícios.
const CODIGOS = {
  '00': 'Aprovado',
  '05': 'Transação não autorizada',
  '51': 'Saldo ou limite insuficiente',
  '68': 'Tempo excedido — PIX expirado',
  '91': 'Instituição financeira indisponível',
  '96': 'Erro de processamento',
};

// Estado interno do serviço. Não é exposto em nenhuma API nem no frontend —
// existe só para o processador decidir, de forma centralizada, quando algo
// deve demorar mais, falhar temporariamente ou ficar indisponível por um
// instante, em vez de espalhar `Math.random()` pelo código de cada meio de
// pagamento.
const estado = {
  online: true,
  latenciaBase: 120,
  fila: 0,
  ultimaFalha: null,
  _voltaOnlineEm: null,
};

const PROB_INDISPONIBILIDADE_POR_CICLO = 0.0015; // checada a cada ciclo -> bem raro
const DURACAO_INDISPONIBILIDADE_MS = [3000, 9000];
const PROB_HICCUP_TRANSACAO = 0.06; // chance de um "solavanco" (recuperável) numa etapa sensível

function _sorteiaEntre([min, max]) {
  return min + Math.random() * (max - min);
}

// Único ponto de decisão sobre a disponibilidade geral do serviço. Chamado a
// cada ciclo do processador — nunca a partir dos módulos de pix/debito/credito
// diretamente, para manter esse comportamento centralizado e observável.
function _avaliarDisponibilidadeGeral() {
  const agora = Date.now();
  if (!estado.online) {
    if (agora >= estado._voltaOnlineEm) {
      estado.online = true;
      estado._voltaOnlineEm = null;
    }
    return;
  }
  if (Math.random() < PROB_INDISPONIBILIDADE_POR_CICLO) {
    estado.online = false;
    estado.ultimaFalha = new Date().toISOString();
    estado._voltaOnlineEm = agora + _sorteiaEntre(DURACAO_INDISPONIBILIDADE_MS);
  }
}

function estaOnline() {
  return estado.online;
}

// Tempo de espera até o próximo passo (min/max em ms). Mantido simples e fixo
// de propósito: com no máximo um ou dois caixas operando ao mesmo tempo neste
// negócio, uma lógica de "escala por demanda" seria complexidade sem ganho
// real — o objetivo aqui é só ser rápido e consistente.
function latenciaAtual(min, max) {
  return _sorteiaEntre([min, max]);
}

// Chance de um "solavanco" recuperável numa etapa sensível de processamento
// (usado pelos módulos de pix/debito/credito nos pontos certos do próprio
// fluxo, não como falha bruta — o chamador decide como se recuperar).
function chanceDeHiccup() {
  return Math.random() < PROB_HICCUP_TRANSACAO;
}

function moduloDoTipo(tipo) {
  if (tipo === 'pix') return pix;
  if (tipo === 'debito') return debito;
  if (tipo === 'credito') return credito;
  return null;
}

function criarPagamento({ tipo, valor, ...meta }) {
  const modulo = moduloDoTipo(tipo);
  if (!modulo) throw new Error(`Tipo de pagamento desconhecido: ${tipo}`);
  const camposIniciais = modulo.iniciar({ valor, ...meta }, { latenciaAtual });
  const transacao = transacoes.criar({ tipo, valor, ...camposIniciais });
  estado.fila++;
  return transacao;
}

function buscarTransacao(id) {
  return transacoes.buscar(id);
}

function listarTransacoes() {
  return transacoes.listar();
}

// Estorno é genérico aos três tipos de pagamento — não precisa de lógica
// própria em pix/debito/credito.js. Só pode ser solicitado para transações
// já aprovadas, e só uma vez.
function estornar(id) {
  const transacao = transacoes.buscar(id);
  if (!transacao) return { erro: 'nao_encontrada' };
  if (transacao.status !== 'aprovado') return { erro: 'nao_aprovada', status_atual: transacao.status };
  transacoes.atualizar(id, { status: 'estorno_solicitado', _proximoPasso: Date.now() + 400 });
  return { ok: true, transacao: transacoes.buscar(id) };
}

// ── processador assíncrono ──────────────────────────────────────────────
// Não depende do frontend: roda em segundo plano, avançando cada transação
// pendente de acordo com a máquina de estados do seu próprio tipo.
const STATUS_TERMINAIS = new Set(['aprovado', 'negado', 'erro', 'expirado', 'estornado']);

function processarFila() {
  _avaliarDisponibilidadeGeral();

  for (const transacao of transacoes.listar()) {
    if (STATUS_TERMINAIS.has(transacao.status)) continue;
    if (transacao._proximoPasso && Date.now() < transacao._proximoPasso) continue;

    // estorno é genérico, tratado aqui direto — não delega ao módulo do tipo
    if (transacao.status === 'estorno_solicitado') {
      transacoes.atualizar(transacao.id, { status: 'estorno_processando', _proximoPasso: Date.now() + latenciaAtual(200, 400) });
      continue;
    }
    if (transacao.status === 'estorno_processando') {
      transacoes.atualizar(transacao.id, { status: 'estornado', processada_em: new Date().toISOString(), _proximoPasso: null });
      continue;
    }

    const modulo = moduloDoTipo(transacao.tipo);
    if (!modulo) continue;

    const resultado = modulo.avancar(transacao, { estaOnline: estaOnline(), chanceDeHiccup, CODIGOS, latenciaAtual });
    const dados = { ...resultado };
    delete dados.delayMs;

    if (STATUS_TERMINAIS.has(resultado.status)) {
      dados.processada_em = new Date().toISOString();
      dados._proximoPasso = null;
      estado.fila = Math.max(0, estado.fila - 1);
    } else {
      dados._proximoPasso = Date.now() + (resultado.delayMs ?? estado.latenciaBase);
    }
    transacoes.atualizar(transacao.id, dados);
  }
}

let _intervaloProcessador = null;
function iniciarProcessador() {
  if (_intervaloProcessador) return;
  _intervaloProcessador = setInterval(processarFila, 150);
}
function pararProcessador() {
  if (_intervaloProcessador) clearInterval(_intervaloProcessador);
  _intervaloProcessador = null;
}

module.exports = {
  CODIGOS,
  criarPagamento,
  buscarTransacao,
  listarTransacoes,
  estornar,
  iniciarProcessador,
  pararProcessador,
  estaOnline,
  chanceDeHiccup,
  latenciaAtual,
  _estado: estado, // uso interno/testes — não expor em nenhuma rota
};
