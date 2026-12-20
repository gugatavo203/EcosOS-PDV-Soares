// Balança — SERVIÇO.
//
// O PDV não calcula peso nem inventa leitura: ele SOLICITA uma pesagem, a balança
// processa e devolve a leitura, e só então o PDV segue o fluxo normal (preço, desconto,
// estoque e venda continuam sendo responsabilidade do PDV/backend).
//
//   PDV --solicita--> BALANÇA --processa--> leitura --devolve--> PDV
//
// Este módulo cuida de: sessões de pesagem, disponibilidade do equipamento, ocupação
// (uma plataforma atende um item por vez) e ciclo de vida da leitura. O comportamento
// físico do equipamento fica em ./simulador.js.
//
// Estados possíveis (vocabulário único, exposto na API):
//   aguardando | pesando | estabilizando | estavel | leitura_enviada | erro | desconectada | ocupada
//
// Estados terminais: leitura_enviada, erro.
//
// IMPORTANTE: quando a balança está indisponível ou falha, o PDV recebe erro e ponto —
// este serviço nunca devolve um peso estimado, aproximado ou "provável".

const simulador = require('./simulador');

const ESTADOS = {
  AGUARDANDO:      'aguardando',
  PESANDO:         'pesando',
  ESTABILIZANDO:   'estabilizando',
  ESTAVEL:         'estavel',
  LEITURA_ENVIADA: 'leitura_enviada',
  ERRO:            'erro',
  DESCONECTADA:    'desconectada',
  OCUPADA:         'ocupada',
};

const ESTADOS_TERMINAIS = [ESTADOS.LEITURA_ENVIADA, ESTADOS.ERRO];

// Uma pesagem esquecida (operador saiu da tela sem cancelar) não pode travar a
// plataforma para sempre: passado esse tempo a sessão expira e o equipamento é liberado.
const TIMEOUT_SESSAO_MS = 30000;

const estado = {
  disponivel: true,
  modo: 'normal',                        // modo de operação do equipamento (ver simulador.MODOS)
  cargaKg: null,                         // força um peso específico na plataforma
  limites: {
    minimo: simulador.PESO_MINIMO_KG_PADRAO,
    maximo: simulador.PESO_MAXIMO_KG_PADRAO,
  },
  sessoes: new Map(),
  sessaoAtiva: null,
  sequencia: 0,
  ultimaPesagem: null,
};

function disponivel() {
  return estado.disponivel;
}

function configuracao() {
  return {
    disponivel: estado.disponivel,
    modo: estado.modo,
    carga_kg: estado.cargaKg,
    peso_minimo_kg: estado.limites.minimo,
    peso_maximo_kg: estado.limites.maximo,
    tempo_limite_sessao_ms: TIMEOUT_SESSAO_MS,
    modos_disponiveis: simulador.MODOS,
  };
}

// Ajusta o equipamento. Usado pela tela de configuração do Admin e pelos testes das
// rotas de falha (peso inválido, capacidade excedida, perda de comunicação, offline).
function configurar(cfg = {}) {
  if (typeof cfg.disponivel === 'boolean') estado.disponivel = cfg.disponivel;
  if (typeof cfg.modo === 'string') {
    estado.modo = simulador.MODOS.includes(cfg.modo) ? cfg.modo : 'normal';
    // 'offline' é o único modo que também derruba a disponibilidade geral do equipamento.
    if (estado.modo === 'offline') estado.disponivel = false;
    else if (cfg.disponivel === undefined) estado.disponivel = true;
    if (estado.modo === 'perda_comunicacao') estado.disponivel = true;
  }
  if (cfg.carga_kg === null || cfg.carga_kg === undefined) estado.cargaKg = null;
  else if (Number.isFinite(Number(cfg.carga_kg))) estado.cargaKg = Number(cfg.carga_kg);
  if (Number.isFinite(Number(cfg.peso_minimo_kg))) estado.limites.minimo = Number(cfg.peso_minimo_kg);
  if (Number.isFinite(Number(cfg.peso_maximo_kg))) estado.limites.maximo = Number(cfg.peso_maximo_kg);
  return configuracao();
}

function _gerarId() {
  estado.sequencia = (estado.sequencia + 1) % 1000000;
  return `BL-${Date.now()}-${estado.sequencia}`;
}

// Libera a plataforma se a sessão ativa já terminou ou expirou. Chamado a cada leitura,
// para que o equipamento volte a aceitar uma nova pesagem sem depender de timer.
function _liberarSeOciosa(agoraMs) {
  const ativa = estado.sessaoAtiva ? estado.sessoes.get(estado.sessaoAtiva) : null;
  if (!ativa) { estado.sessaoAtiva = null; return; }
  const expirou = (agoraMs - ativa.iniciadaEm) > TIMEOUT_SESSAO_MS;
  if (ESTADOS_TERMINAIS.includes(ativa._estadoCache) || expirou) {
    if (expirou && !ESTADOS_TERMINAIS.includes(ativa._estadoCache)) {
      ativa._estadoCache = ESTADOS.ERRO;
      ativa.motivo = 'tempo_esgotado';
      ativa.mensagem = 'Tempo de pesagem esgotado sem leitura confirmada pelo PDV.';
    }
    estado.sessaoAtiva = null;
  }
}

// Snapshot da sessão no instante atual: aplica a evolução do equipamento e devolve o
// estado consolidado. Nunca devolve peso em estado de erro (o PDV não tem o que usar).
function _snapshot(sessao, agoraMs = Date.now()) {
  const resultado = {
    id: sessao.id,
    plu: sessao.plu,
    produto: sessao.produto || null,
    operador: sessao.operador || null,
    unidade: 'kg',
    iniciada_em: new Date(sessao.iniciadaEm).toISOString(),
    decorrido_ms: agoraMs - sessao.iniciadaEm,
    limites: {
      minimo_kg: sessao._limites.minimo,
      maximo_kg: sessao._limites.maximo,
    },
  };

  // Sessões já encerradas devolvem o estado congelado (consumida/cancelada/expirada).
  if (ESTADOS_TERMINAIS.includes(sessao._estadoCache)) {
    return {
      ...resultado,
      estado: sessao._estadoCache,
      peso: sessao._pesoFinal ?? null,
      motivo: sessao.motivo || null,
      mensagem: sessao.mensagem || null,
    };
  }

  const expirou = (agoraMs - sessao.iniciadaEm) > TIMEOUT_SESSAO_MS;
  if (expirou) {
    sessao._estadoCache = ESTADOS.ERRO;
    sessao.motivo = 'tempo_esgotado';
    sessao.mensagem = 'Tempo de pesagem esgotado sem leitura confirmada pelo PDV.';
    return { ...resultado, estado: ESTADOS.ERRO, peso: null, motivo: sessao.motivo, mensagem: sessao.mensagem };
  }

  const leitura = simulador.ler(sessao._dispositivo, agoraMs);
  if (leitura.estado === 'erro') {
    sessao._estadoCache = ESTADOS.ERRO;
    sessao.motivo = leitura.motivo;
    sessao.mensagem = leitura.mensagem;
    // perda de comunicação é transitória: o modo volta ao normal para que a próxima
    // tentativa funcione (recuperação), em vez de deixar o equipamento preso em falha.
    if (leitura.motivo === 'perda_comunicacao' && estado.modo === 'perda_comunicacao') {
      estado.modo = 'normal';
    }
    return { ...resultado, estado: ESTADOS.ERRO, peso: null, motivo: leitura.motivo, mensagem: leitura.mensagem };
  }

  return { ...resultado, estado: leitura.estado, peso: leitura.peso, motivo: null, mensagem: leitura.mensagem };
}

// ── API do serviço ────────────────────────────────────────────────────────

// Solicita uma pesagem. Devolve { ok:true, pesagem } ou { ok:false, estado, erro }.
function solicitarPesagem({ plu = null, produto = null, operador = null } = {}) {
  const agoraMs = Date.now();
  _liberarSeOciosa(agoraMs);

  if (!estado.disponivel || estado.modo === 'offline') {
    return { ok: false, estado: ESTADOS.DESCONECTADA, erro: 'Balança indisponível. Nenhum peso foi lido.' };
  }

  if (estado.sessaoAtiva) {
    return { ok: false, estado: ESTADOS.OCUPADA, erro: 'Balança ocupada: já existe uma pesagem em andamento.' };
  }

  const id = _gerarId();
  const sessao = {
    id,
    plu,
    produto,
    operador,
    iniciadaEm: agoraMs,
    _estadoCache: null,
    _pesoFinal: null,
    _limites: { ...estado.limites },
    _dispositivo: simulador.criarSessao({
      plu,
      cargaKg: estado.cargaKg,
      modo: estado.modo,
      agoraMs,
      limites: estado.limites,
    }),
  };
  estado.sessoes.set(id, sessao);
  estado.sessaoAtiva = id;

  return { ok: true, pesagem: _snapshot(sessao, agoraMs) };
}

function buscarPesagem(id) {
  const sessao = estado.sessoes.get(id);
  if (!sessao) return null;
  const snap = _snapshot(sessao);
  if (ESTADOS_TERMINAIS.includes(snap.estado)) _liberarSeOciosa(Date.now());
  return snap;
}

// PDV confirma que usou a leitura. Só é aceito a partir de uma leitura estável — não se
// "consome" um peso que a balança ainda não estabilizou.
function consumirPesagem(id) {
  const sessao = estado.sessoes.get(id);
  if (!sessao) return { erro: 'nao_encontrada' };
  const snap = _snapshot(sessao);
  if (snap.estado === ESTADOS.LEITURA_ENVIADA) return { pesagem: snap };
  if (snap.estado !== ESTADOS.ESTAVEL) {
    return { erro: 'nao_estavel', estado: snap.estado, pesagem: snap };
  }
  sessao._estadoCache = ESTADOS.LEITURA_ENVIADA;
  sessao._pesoFinal = snap.peso;
  sessao.mensagem = 'Leitura enviada ao PDV.';
  estado.ultimaPesagem = { id, peso: snap.peso, em: new Date().toISOString() };
  if (estado.sessaoAtiva === id) estado.sessaoAtiva = null;
  return { pesagem: _snapshot(sessao) };
}

function cancelarPesagem(id) {
  const sessao = estado.sessoes.get(id);
  if (!sessao) return { erro: 'nao_encontrada' };
  if (ESTADOS_TERMINAIS.includes(sessao._estadoCache)) return { pesagem: _snapshot(sessao) };
  sessao._estadoCache = ESTADOS.ERRO;
  sessao.motivo = 'cancelada';
  sessao.mensagem = 'Pesagem cancelada pelo operador.';
  if (estado.sessaoAtiva === id) estado.sessaoAtiva = null;
  return { pesagem: _snapshot(sessao) };
}

function status() {
  _liberarSeOciosa(Date.now());
  return {
    servico: 'balanca',
    disponivel: estado.disponivel,
    ocupada: !!estado.sessaoAtiva,
    sessao_ativa: estado.sessaoAtiva,
    ultima_pesagem: estado.ultimaPesagem,
    configuracao: configuracao(),
  };
}

module.exports = {
  ESTADOS,
  ESTADOS_TERMINAIS,
  TIMEOUT_SESSAO_MS,
  solicitarPesagem,
  buscarPesagem,
  consumirPesagem,
  cancelarPesagem,
  status,
  configurar,
  disponivel,
  _estado: estado, // uso interno/testes — não expor em nenhuma rota
};
