// Acesso ao banco. Em produção usa o Neon (DATABASE_URL vem da integração da Vercel).
// Nos testes locais (DB_LOCAL=1) usa um Postgres em memória (pglite).
import { neon } from '@neondatabase/serverless';
import { randomBytes, scryptSync } from 'node:crypto';

let _query = null;
let _schemaOk = false;

async function getQuery() {
  if (_query) return _query;
  if (process.env.DB_LOCAL) {
    const mod = '@electric-sql/pglite'; // só nos testes locais
    const { PGlite } = await import(mod);
    const db = globalThis.__pglite || (globalThis.__pglite = new PGlite());
    _query = async (text, params = []) => (await db.query(text, params)).rows;
  } else {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error('DATABASE_URL não configurada (conecte o Neon ao projeto na Vercel).');
    const sql = neon(url);
    _query = (text, params = []) => sql(text, params);
  }
  return _query;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS printers (
     id SERIAL PRIMARY KEY,
     ip TEXT UNIQUE NOT NULL,
     apelido TEXT,
     setor TEXT,
     ativo BOOLEAN NOT NULL DEFAULT TRUE,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // Só a ÚLTIMA leitura de cada impressora (sobrescrita a cada ciclo, sem histórico)
  `ALTER TABLE printers ADD COLUMN IF NOT EXISTS patrimonio TEXT`,
  `ALTER TABLE printers ADD COLUMN IF NOT EXISTS observacao TEXT`,
  `CREATE TABLE IF NOT EXISTS leituras (
     printer_id INT PRIMARY KEY REFERENCES printers(id) ON DELETE CASCADE,
     online BOOLEAN NOT NULL DEFAULT FALSE,
     dados JSONB,
     falhas INT NOT NULL DEFAULT 0,
     atualizado_em TIMESTAMPTZ,
     visto_online_em TIMESTAMPTZ
   )`,
  // Alertas em aberto (para não repetir o Telegram). Some quando o problema some.
  `CREATE TABLE IF NOT EXISTS alertas (
     printer_id INT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
     chave TEXT NOT NULL,
     enviado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (printer_id, chave)
   )`,
  `CREATE TABLE IF NOT EXISTS usuarios (
     id SERIAL PRIMARY KEY,
     nome TEXT NOT NULL,
     senha_hash TEXT NOT NULL,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS usuarios_nome ON usuarios (LOWER(nome))`,
  // perfil: 'admin' mexe em tudo · 'painel' só vê o painel e o estoque (ex.: o usuário da TV)
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS perfil TEXT NOT NULL DEFAULT 'admin'`,
  `CREATE TABLE IF NOT EXISTS sessoes (
     token_hash TEXT PRIMARY KEY,
     usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     expira_em TIMESTAMPTZ NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS ajustes (
     chave TEXT PRIMARY KEY,
     valor TEXT
   )`,
  // ---- estoque ----
  `CREATE TABLE IF NOT EXISTS estoque_itens (
     id SERIAL PRIMARY KEY,
     codigo TEXT,
     descricao TEXT NOT NULL,
     tipo TEXT NOT NULL DEFAULT 'toner',
     cor TEXT,
     compativel TEXT,
     minimo INT NOT NULL DEFAULT 0,
     ativo BOOLEAN NOT NULL DEFAULT TRUE,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS estoque_notas (
     id SERIAL PRIMARY KEY,
     numero TEXT,
     chave TEXT UNIQUE,
     fornecedor TEXT,
     emissao DATE,
     usuario TEXT,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // situacao: ok (conta no saldo) · pendente (troca sem item ligado) · estornado · ignorado
  `CREATE TABLE IF NOT EXISTS estoque_mov (
     id SERIAL PRIMARY KEY,
     item_id INT REFERENCES estoque_itens(id),
     qtd INT NOT NULL,
     origem TEXT NOT NULL,
     nota_id INT REFERENCES estoque_notas(id) ON DELETE SET NULL,
     printer_id INT REFERENCES printers(id) ON DELETE SET NULL,
     equipamento TEXT,
     modelo TEXT,
     suprimento TEXT,
     obs TEXT,
     usuario TEXT,
     situacao TEXT NOT NULL DEFAULT 'ok',
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS estoque_mov_item ON estoque_mov (item_id)`,
  // "esse suprimento desse modelo é aquele item" (aprendido ao resolver pendências)
  `CREATE TABLE IF NOT EXISTS estoque_vinculos (
     modelo TEXT NOT NULL,
     suprimento TEXT NOT NULL,
     item_id INT NOT NULL REFERENCES estoque_itens(id) ON DELETE CASCADE,
     PRIMARY KEY (modelo, suprimento)
   )`,
  `ALTER TABLE estoque_mov ADD COLUMN IF NOT EXISTS contador BIGINT`,
  `ALTER TABLE estoque_mov ADD COLUMN IF NOT EXISTS rendimento INT`,
  `ALTER TABLE estoque_itens ADD COLUMN IF NOT EXISTS rendimento_nominal INT`,
  // uma linha por dia por suprimento (a última leitura do dia), guardada ~45 dias, para prever a troca
  `CREATE TABLE IF NOT EXISTS historico_diario (
     printer_id INT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
     dia DATE NOT NULL,
     suprimento TEXT NOT NULL,
     pct REAL,
     contador BIGINT,
     PRIMARY KEY (printer_id, dia, suprimento)
   )`,
  // linha do tempo da ficha: offline, voltou, erro, troca, nota
  `CREATE TABLE IF NOT EXISTS eventos (
     id SERIAL PRIMARY KEY,
     printer_id INT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
     tipo TEXT NOT NULL,
     texto TEXT,
     usuario TEXT,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS eventos_printer ON eventos (printer_id, criado_em DESC)`,
  // pedidos à sede/almoxarifado central para repor o estoque local
  `CREATE TABLE IF NOT EXISTS solicitacoes (
     id SERIAL PRIMARY KEY,
     status TEXT NOT NULL DEFAULT 'aberta',
     itens JSONB NOT NULL,
     obs TEXT,
     usuario TEXT,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     recebida_em TIMESTAMPTZ
   )`,
  `ALTER TABLE estoque_mov ADD COLUMN IF NOT EXISTS suspeita BOOLEAN NOT NULL DEFAULT FALSE`,
  // contadores do mês: primeira e última leitura de cada impressora no mês (fechamento)
  `CREATE TABLE IF NOT EXISTS contadores_mes (
     printer_id INT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
     mes DATE NOT NULL,
     ini JSONB, ini_em TIMESTAMPTZ,
     fim JSONB, fim_em TIMESTAMPTZ,
     PRIMARY KEY (printer_id, mes)
   )`,
  // modelos de impressora: o nome que a impressora informa (snmp) e um nome curto para mostrar
  `CREATE TABLE IF NOT EXISTS modelos (
     id SERIAL PRIMARY KEY,
     nome TEXT NOT NULL,
     snmp TEXT UNIQUE,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `ALTER TABLE estoque_itens ADD COLUMN IF NOT EXISTS modelos INT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE printers ADD COLUMN IF NOT EXISTS modelo_id INT REFERENCES modelos(id) ON DELETE SET NULL`,
  // edifícios onde ficam as impressoras (a impressora guarda o nome no campo setor)
  `CREATE TABLE IF NOT EXISTS edificios (
     id SERIAL PRIMARY KEY,
     nome TEXT NOT NULL UNIQUE
   )`,
  // custo unitário do item (para o custo por página)
  `ALTER TABLE estoque_itens ADD COLUMN IF NOT EXISTS preco NUMERIC(12,2)`,
  // revisão geral: a máquina ficou "zerada" por dentro; o uso para decidir troca conta a partir daqui
  `CREATE TABLE IF NOT EXISTS revisoes (
     id SERIAL PRIMARY KEY,
     printer_id INT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
     contador BIGINT,
     obs TEXT,
     usuario TEXT,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // quanto tempo cada problema ficou na impressora até sumir (tempo de resolução)
  `CREATE TABLE IF NOT EXISTS resolucoes (
     id SERIAL PRIMARY KEY,
     printer_id INT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
     mensagem TEXT NOT NULL,
     inicio TIMESTAMPTZ NOT NULL,
     fim TIMESTAMPTZ NOT NULL,
     minutos INT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS resolucoes_fim ON resolucoes (fim)`,
  // celulares com o app que recebem notificação
  `CREATE TABLE IF NOT EXISTS dispositivos (
     token TEXT PRIMARY KEY,
     usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
     criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     visto_em TIMESTAMPTZ
   )`,
  `CREATE TABLE IF NOT EXISTS agente (
     id INT PRIMARY KEY,
     visto_em TIMESTAMPTZ,
     versao TEXT,
     host TEXT,
     ciclo_ms INT
   )`,
];

export async function q(text, params = []) {
  const query = await getQuery();
  if (!_schemaOk) {
    for (const s of SCHEMA) await query(s);
    await primeiroAcesso(query);
    _schemaOk = true;
  }
  return query(text, params);
}

// Primeiro acesso: banco sem nenhum usuário -> cria o admin com ADMIN_USER (padrão "admin") e ADMIN_PASSWORD.
// Depois disso a senha se troca pelo próprio admin; ADMIN_PASSWORD continua valendo só como senha de emergência.
// EDIFICIOS (opcional, separados por vírgula) já deixa a lista de edifícios pronta.
async function primeiroAcesso(query) {
  const [u] = await query('SELECT COUNT(*)::int AS n FROM usuarios');
  if (!u.n && process.env.ADMIN_PASSWORD) {
    const salt = randomBytes(16).toString('hex');
    const hash = `scrypt$${salt}$${scryptSync(String(process.env.ADMIN_PASSWORD), salt, 32).toString('hex')}`;
    await query('INSERT INTO usuarios (nome, senha_hash) VALUES ($1, $2)', [process.env.ADMIN_USER || 'admin', hash]);
  }
  const [e] = await query('SELECT COUNT(*)::int AS n FROM edificios');
  const lista = String(process.env.EDIFICIOS || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!e.n && lista.length) for (const nome of lista) await query('INSERT INTO edificios (nome) VALUES ($1) ON CONFLICT DO NOTHING', [nome]);
}
