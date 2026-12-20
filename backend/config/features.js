// Feature flags do sistema. Para reativar uma funcionalidade desativada,
// basta trocar o valor aqui — todo o código relacionado já está implementado
// e pronto, só aguardando ser religado.
module.exports = {
  // Sincronização de atualizações Admin -> PDV ("Carga"). Desativada em 01/09/2026
  // a pedido: manter o código existente, mas sem acesso pelo app (nem backend, nem interface).
  CARGA_HABILITADA: false,
};
