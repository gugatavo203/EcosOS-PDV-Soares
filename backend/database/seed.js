const { initDb } = require('./db');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

// Senhas: vêm de SEED_SENHA_ADMIN / _GERENTE / _OPERADOR1 / _OPERADOR2 ou, se não forem
// definidas, são geradas aleatoriamente e mostradas uma única vez neste terminal.
const senhaDe = (nome) => process.env['SEED_SENHA_' + nome] || crypto.randomBytes(6).toString('base64url');
async function seed() {
  const db = await initDb();
  const users = [
    { nome:'Administrador', login:'admin',      senha:senhaDe('ADMIN'),     cargo:'admin'    },
    { nome:'Gerente',       login:'gerente',    senha:senhaDe('GERENTE'),   cargo:'gerente'  },
    { nome:'Operador 1',    login:'operador1',  senha:senhaDe('OPERADOR1'), cargo:'operador' },
    { nome:'Operador 2',    login:'operador2',  senha:senhaDe('OPERADOR2'), cargo:'operador' },
  ];
  for (const u of users) {
    db.prepare('INSERT OR IGNORE INTO usuarios(nome,login,senha,cargo) VALUES(?,?,?,?)')
      .run(u.nome, u.login, bcrypt.hashSync(u.senha,10), u.cargo);
    console.log(' usuario:', u.login, '/', u.senha);
  }
  const prods = [
    ['1','Pão Francês',12.00,100,'Hortifruti','1',1],
    ['2','Banana Prata',5.50,80,'Hortifruti','2',1],
    ['3','Maçã Fuji',8.90,60,'Hortifruti','3',1],
    ['4','Tomate',6.70,90,'Hortifruti','4',1],
    ['5','Sacola Plástica',0.25,500,'Utilidades','5',0],
    ['6','Laranja Pera',4.90,70,'Hortifruti','6',1],
    ['7','Mamão Papaia',5.20,40,'Hortifruti','7',1],
    ['8','Manga Tommy',7.50,50,'Hortifruti','8',1],
    ['10','Melancia',2.90,20,'Hortifruti','10',1],
    ['12','Cebola',4.30,80,'Hortifruti','12',1],
    ['13','Batata Inglesa',5.80,100,'Hortifruti','13',1],
    ['14','Cenoura',4.10,70,'Hortifruti','14',1],
    ['7891030002033','Mococa Leite Condensado 395g',5.90,55,'Mercearia',null,0],
    ['7898215151784','Piracanjuba Creme de Leite 200g',4.50,40,'Laticínios',null,0],
    ['7896408432214','Macarrão Parafuso Casaredo 500g',3.79,65,'Mercearia',null,0],
    ['7896036099988','Pomarola Tradicional 300g',5.79,45,'Mercearia',null,0],
    ['7896114901738','Pescador Sardinhas 125g',4.29,30,'Mercearia',null,0],
    ['7891048040003','Dr. Oetker Fermento 100g',2.49,50,'Mercearia',null,0],
    ['7897062500073','Açúcar Barralcool 2kg',6.90,60,'Mercearia',null,0],
    ['7896101711326','Sal Grosso Marlin 1kg',3.20,80,'Mercearia',null,0],
    ['7896089016215','Café Caboclo Extra Forte 500g',16.90,40,'Mercearia',null,0],
    ['7898251711928','Batata Palha Claumar 100g',4.99,50,'Mercearia',null,0],
    ['7894900011517','Coca-Cola 2L Fardo 6un',44.90,20,'Bebidas',null,0],
    ['7896010200027','Cerveja Skol 350ml Fardo 12un',38.90,15,'Bebidas',null,0],
    ['7896045100035','Guaraná Antarctica 2L Fardo 6un',32.90,22,'Bebidas',null,0],
    ['7896036100010','Arroz Camil 5kg Fardo 2un',34.90,25,'Grãos',null,0],
    ['7896036100034','Feijão Carioca Camil 1kg',37.50,30,'Grãos',null,0],
  ];
  for (const [c,n,p,e,cat,plu,w] of prods)
    db.prepare('INSERT OR IGNORE INTO produtos(codigo,nome,preco,estoque,estoque_min,categoria,plu,por_peso) VALUES(?,?,?,?,?,?,?,?)')
      .run(c,n,p,e,Math.floor(e*0.1),cat,plu,w);
  console.log('[SEED] OK —', prods.length, 'produtos');
  process.exit(0);
}
seed().catch(e=>{ console.error(e); process.exit(1); });
