// Balança — camada de EQUIPAMENTO.
//
// Separada de balanca.js (o serviço) de propósito, na mesma ideia da separação usada
// no PicJoy: aqui mora somente o comportamento físico do equipamento — o que a
// plataforma "sente" enquanto o item é colocado, e o que ela responde quando a leitura
// termina. Nenhuma regra de preço, desconto, estoque ou venda passa por este arquivo:
// ele devolve exclusivamente uma leitura de peso, em quilogramas.
//
// O peso NÃO é sorteado a cada chamada. Para o mesmo PLU (ou para a mesma carga
// configurada) a leitura é sempre idêntica, como num equipamento real — o que muda ao
// longo do tempo é apenas a fase de acomodação da plataforma:
//
//   aguardando -> pesando -> estabilizando -> estável
//
// `Math.random()` não é usado em nenhum ponto deste módulo: uma balança que responde um
// valor diferente a cada leitura não é uma balança, é um gerador de números.

// Tempo (ms, desde o início da pesagem) em que cada fase termina.
const FIM_FASE_AGUARDANDO_MS    = 600;
const FIM_FASE_PESANDO_MS       = 1500;
const FIM_FASE_ESTABILIZANDO_MS = 2300;

// Limites de operação do equipamento (kg). Configuráveis pelo serviço.
const PESO_MINIMO_KG_PADRAO   = 0.020; // abaixo disso a plataforma considera que não há item
const PESO_MAXIMO_KG_PADRAO   = 15.000; // capacidade da plataforma

// Sequências fixas de oscilação (kg) — a plataforma "treme" durante a acomodação e
// converge para o peso final. Determinísticas, para que duas pesagens do mesmo item
// tenham exatamente o mesmo comportamento.
const OSCILACAO_PESANDO       = [ 0.041, -0.027,  0.018, -0.012,  0.006, -0.004];
const OSCILACAO_ESTABILIZANDO = [ 0.002, -0.001];

// Modos de operação do equipamento. 'normal' é o padrão; os demais existem para
// exercitar (e testar) os caminhos de falha sem precisar de hardware de verdade.
const MODOS = [
  'normal',
  'peso_abaixo_minimo',   // item leve demais para a plataforma
  'capacidade_excedida',  // item acima da capacidade
  'leitura_invalida',     // plataforma não consegue converter a leitura
  'perda_comunicacao',    // comunicação cai durante a pesagem (transitório)
  'offline',              // equipamento indisponível
];

function hashEstavel(texto) {
  let h = 2166136261;
  const s = String(texto ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// Peso de referência do item, derivado do PLU: sempre o mesmo para o mesmo produto.
// Faixa plausível para pesáveis de supermercado, resolução de 1 grama.
function pesoDeReferencia(plu) {
  const h = hashEstavel('plu:' + String(plu ?? ''));
  return Number((0.150 + (h % 3351) / 1000).toFixed(3));
}

// Cria o estado inicial de uma pesagem. `cargaKg` (opcional) permite fixar o peso da
// plataforma — usado quando o operador já sabe o que está pesando.
function criarSessao({ plu, cargaKg = null, modo = 'normal', agoraMs = Date.now(), limites = {} }) {
  const pesoAlvo = cargaKg != null ? Number(cargaKg) : pesoDeReferencia(plu);
  return {
    plu: plu != null ? String(plu) : null,
    modo: MODOS.includes(modo) ? modo : 'normal',
    pesoAlvo,
    iniciadaEm: agoraMs,
    pesoMinimo: limites.minimo ?? PESO_MINIMO_KG_PADRAO,
    pesoMaximo: limites.maximo ?? PESO_MAXIMO_KG_PADRAO,
  };
}

// Leitura da plataforma em um instante. Devolve sempre { estado, peso, motivo, mensagem }.
//   estado: fase do equipamento ('aguardando' | 'pesando' | 'estabilizando' | 'estavel' | 'erro')
//   peso:   kg (apenas quando estabilizado; nas demais fases é a leitura instável)
function ler(sessao, agoraMs = Date.now()) {
  const decorrido = agoraMs - sessao.iniciadaEm;

  // ── falhas que impedem qualquer leitura útil ────────────────────────────
  // Item leve demais: a plataforma nunca sai de "aguardando" com um peso válido.
  if (sessao.modo === 'peso_abaixo_minimo' && decorrido >= FIM_FASE_AGUARDANDO_MS) {
    return {
      estado: 'erro', peso: null, motivo: 'peso_minimo',
      mensagem: `Peso abaixo do mínimo de operação (${sessao.pesoMinimo.toFixed(3)} kg).`,
    };
  }

  // Capacidade excedida: a plataforma acusa sobrecarga assim que o item é colocado.
  if (sessao.modo === 'capacidade_excedida' && decorrido >= FIM_FASE_AGUARDANDO_MS) {
    return {
      estado: 'erro', peso: null, motivo: 'capacidade_excedida',
      mensagem: `Peso acima da capacidade da balança (${sessao.pesoMaximo.toFixed(3)} kg).`,
    };
  }

  // Perda de comunicação: a plataforma some no meio da pesagem (falha transitória).
  if (sessao.modo === 'perda_comunicacao' && decorrido >= FIM_FASE_PESANDO_MS) {
    return {
      estado: 'erro', peso: null, motivo: 'perda_comunicacao',
      mensagem: 'Comunicação com a balança foi interrompida durante a pesagem.',
    };
  }

  // ── evolução normal da plataforma ───────────────────────────────────────
  if (decorrido < FIM_FASE_AGUARDANDO_MS) {
    return {
      estado: 'aguardando', peso: 0, motivo: null,
      mensagem: 'Coloque o item na plataforma.',
    };
  }

  if (decorrido < FIM_FASE_PESANDO_MS) {
    const passo = Math.floor((decorrido - FIM_FASE_AGUARDANDO_MS) / 150) % OSCILACAO_PESANDO.length;
    return {
      estado: 'pesando', peso: arredondarKg(sessao.pesoAlvo + OSCILACAO_PESANDO[passo]),
      motivo: null, mensagem: 'Pesando — leitura instável.',
    };
  }

  if (decorrido < FIM_FASE_ESTABILIZANDO_MS) {
    const passo = Math.floor((decorrido - FIM_FASE_PESANDO_MS) / 200) % OSCILACAO_ESTABILIZANDO.length;
    return {
      estado: 'estabilizando', peso: arredondarKg(sessao.pesoAlvo + OSCILACAO_ESTABILIZANDO[passo]),
      motivo: null, mensagem: 'Estabilizando a leitura...',
    };
  }

  // Leitura estável: a plataforma conseguiu (ou não) converter o peso.
  if (sessao.modo === 'leitura_invalida') {
    return {
      estado: 'erro', peso: null, motivo: 'leitura_invalida',
      mensagem: 'A balança não conseguiu converter a leitura. Retire e recoloque o item.',
    };
  }

  const peso = arredondarKg(sessao.pesoAlvo);

  // Revalidação dos limites sobre o valor já estabilizado: protege contra uma carga
  // fixada acima da capacidade, que só é percebida depois da acomodação.
  if (peso < sessao.pesoMinimo) {
    return {
      estado: 'erro', peso: null, motivo: 'peso_minimo',
      mensagem: `Peso abaixo do mínimo de operação (${sessao.pesoMinimo.toFixed(3)} kg).`,
    };
  }
  if (peso > sessao.pesoMaximo) {
    return {
      estado: 'erro', peso: null, motivo: 'capacidade_excedida',
      mensagem: `Peso acima da capacidade da balança (${sessao.pesoMaximo.toFixed(3)} kg).`,
    };
  }

  return {
    estado: 'estavel', peso, motivo: null,
    mensagem: 'Leitura estável.',
  };
}

function arredondarKg(v) {
  return Number(Number(v).toFixed(3));
}

module.exports = {
  MODOS,
  PESO_MINIMO_KG_PADRAO,
  PESO_MAXIMO_KG_PADRAO,
  FIM_FASE_AGUARDANDO_MS,
  FIM_FASE_PESANDO_MS,
  FIM_FASE_ESTABILIZANDO_MS,
  pesoDeReferencia,
  criarSessao,
  ler,
};
