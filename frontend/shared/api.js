const API = (() => {
  const BASE = '/api';

  // Endpoints que respondem 401 por causa de uma credencial enviada NO PRÓPRIO CORPO
  // (login do operador, login/senha do supervisor, código de recuperação) — e não por
  // sessão expirada. Sem essa distinção, errar a senha do supervisor no meio de uma venda
  // derrubava o operador para a tela de login e recarregava o PDV, perdendo a venda.
  const CREDENCIAL_PONTUAL = [
    '/auth/login',
    '/auth/validar-supervisor',
    '/caixa/sangria',
    '/caixa/suprimento',
    '/recuperacao/',
  ];
  function ehCredencialPontual(ep) {
    return CREDENCIAL_PONTUAL.some(p => ep === p || ep.startsWith(p));
  }

  const auth = {
    getToken:   () => localStorage.getItem('pdv_token') || '',
    getUsuario: () => { try { return JSON.parse(localStorage.getItem('pdv_usuario')); } catch { return null; } },
    salvar(t, u) { localStorage.setItem('pdv_token', t); localStorage.setItem('pdv_usuario', JSON.stringify(u)); },
    limpar()     { localStorage.removeItem('pdv_token'); localStorage.removeItem('pdv_usuario'); },
  };
  async function req(method, ep, body) {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' };
    const t = auth.getToken(); if (t) headers['Authorization'] = 'Bearer ' + t;
    const opts = { method, headers };
    if (body !== undefined) opts.body = JSON.stringify(body);
    let res;
    try { res = await fetch(BASE + ep, opts); } catch { throw new Error('Sem conexão com o servidor'); }
    if (res.status === 401 && !ehCredencialPontual(ep)) {
      // Se for o próprio endpoint de login, deixa cair no !res.ok abaixo (lança erro normal)
      auth.limpar();
      if (window.location.pathname.startsWith('/admin') || window.location.pathname.startsWith('/comunicacoes')) {
        window.location.reload();
      } else {
        window.location.href = '/caixa';
      }
      return;
    }
    let data; try { data = await res.json(); } catch { data = {}; }
    if (!res.ok) throw new Error(data.erro || `Erro ${res.status}`);
    return data;
  }
  const get   = ep    => req('GET',    ep);
  const post  = (ep,b)=> req('POST',   ep, b);
  const put   = (ep,b)=> req('PUT',    ep, b);
  const patch = (ep,b)=> req('PATCH',  ep, b);
  const del   = ep    => req('DELETE', ep);

  async function login(login_s, senha) {
    const d = await post('/auth/login', { login: login_s, senha });
    auth.salvar(d.token, d.usuario);
    return d.usuario;
  }

  // Autorização pontual de supervisor (admin/gerente), validada no backend com bcrypt.
  // Não gera token novo — é só a checagem que libera uma ação sensível do caixa.
  async function validarSupervisor(login_s, senha) {
    return await post('/auth/validar-supervisor', { login: login_s, senha });
  }

  return {
    login, logout: auth.limpar, validarSupervisor,
    getToken: auth.getToken, getUsuario: auth.getUsuario, limparToken: auth.limpar,
    buscarPorCodigo: cod  => get(`/produtos/buscar/${encodeURIComponent(cod)}`),
    listarProdutos:  q    => get(`/produtos?q=${encodeURIComponent(q||'')}`),
    criarProduto:    b    => post('/produtos', b),
    atualizarProduto:(id,b)=>put(`/produtos/${id}`, b),
    deletarProduto:  id   => del(`/produtos/${id}`),
    registrarVenda:  b    => post('/vendas', b),
    listarVendas:    p    => get(`/vendas?${p||''}`),
    buscarVenda:     id   => get(`/vendas/${id}`),
    resumoVendas:    ()   => get('/vendas/resumo'),
    registrarSangria:   (cx,v,o,sup) => post('/caixa/sangria',    { caixa:cx, valor:v, observacao:o, supervisor:sup }),
    registrarSuprimento:(cx,v,o,sup) => post('/caixa/suprimento', { caixa:cx, valor:v, observacao:o, supervisor:sup }),
    abrirCaixa:  (cx,s) => post('/caixa/abrir',  { caixa:cx, saldo_inicio:s }),
    fecharCaixa: cx     => post('/caixa/fechar', { caixa:cx }),
    listarClientes:    ()    => get('/clientes'),
    buscarClientePorCodigo: cod => get(`/clientes/buscar/${encodeURIComponent(cod)}`),
    listarTiposVale:      ()  => get('/vales/tipos?ativo=1'),
    buscarValePorCodigo: cod => get(`/vales/credito/buscar/${encodeURIComponent(cod)}`),
    status: () => get('/status').catch(() => null),
    get, post, put, patch, del,
  };
})();
