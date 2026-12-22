// Proteções do servidor: força bruta aos códigos, corpo grande, cabeçalhos e apoio repetido.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from './core.mjs'

async function newApp() {
  const sqlite = new DatabaseSync(':memory:')
  const db = {
    all: async (sql, ...p) => sqlite.prepare(sql).all(...p),
    get: async (sql, ...p) => sqlite.prepare(sql).get(...p),
    run: async (sql, ...p) => ({ changes: Number(sqlite.prepare(sql).run(...p).changes) }),
    exec: async sql => { sqlite.exec(sql) },
  }
  const modHtml = () => '<!doctype html><p>mod</p><script>console.log(1)</script>'
  return createApp({ db, env: { MOD_TOKEN: 'segredo-de-teste-123', RATE_LIMIT: '1000', ALLOWED_ORIGIN: 'https://casulo.space' }, modHtml })
}
const req = (path, init = {}) => new Request('http://localhost' + path, init)
const auth = t => ({ headers: { authorization: 'Bearer ' + t } })

test('depois de 10 códigos de moderação errados, a ligação fica bloqueada (mesmo com o certo)', async () => {
  const app = await newApp()
  for (let i = 0; i < 10; i++) assert.equal((await app.handle(req('/api/mod/queue', auth('errado-' + i)), '1.1.1.1')).status, 401)
  assert.equal((await app.handle(req('/api/mod/queue', auth('segredo-de-teste-123')), '1.1.1.1')).status, 429)
  // Outra ligação não é afetada.
  assert.equal((await app.handle(req('/api/mod/queue', auth('segredo-de-teste-123')), '2.2.2.2')).status, 200)
})

test('o painel das entidades também conta as chaves erradas', async () => {
  const app = await newApp()
  const body = JSON.stringify({ id: 'x', key: 'errada' })
  for (let i = 0; i < 10; i++) assert.equal((await app.handle(req('/api/entity/me', { method: 'POST', body }), '3.3.3.3')).status, 401)
  assert.equal((await app.handle(req('/api/entity/me', { method: 'POST', body }), '3.3.3.3')).status, 429)
})

test('um corpo maior do que o limite é recusado antes de ser lido', async () => {
  const app = await newApp()
  const r = await app.handle(req('/api/places', { method: 'POST', body: 'x'.repeat(20_000), headers: { 'content-length': '20000' } }), '4.4.4.4')
  assert.equal(r.status, 400)
})

test('a API e a página de moderação mandam cabeçalhos de segurança', async () => {
  const app = await newApp()
  const api = await app.handle(req('/api/health'), '5.5.5.5')
  assert.equal(api.headers.get('x-frame-options'), 'DENY')
  assert.match(api.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.match(api.headers.get('strict-transport-security'), /max-age=31536000/)
  const mod = await app.handle(req('/mod'), '5.5.5.5')
  const csp = mod.headers.get('content-security-policy')
  assert.match(csp, /script-src 'sha256-[A-Za-z0-9+/=]+'/)
  assert.doesNotMatch(csp, /unsafe-eval/)
  assert.match(csp, /frame-ancestors 'none'/)
})

test('o apoio a um testemunho só conta uma vez por dia e por ligação', async () => {
  const app = await newApp()
  const created = await app.handle(req('/api/stories', { method: 'POST', body: JSON.stringify({ kind: 'testemunho', topic: 'mastectomia', phase: 'semanas', title: 'Duas semanas depois', body: 'O mais difícil foi dormir de costas, mas a sensação de liberdade é enorme.' }) }), '6.6.6.6')
  assert.equal(created.status, 201)
  const [story] = await (await app.handle(req('/api/stories'), '6.6.6.6')).json()
  const support = ip => app.handle(req(`/api/stories/${story.id}/support`, { method: 'POST', body: '{}' }), ip)
  await support('7.7.7.7')
  await support('7.7.7.7')
  assert.equal((await (await support('8.8.8.8')).json()).support, 2)
})

test('a descrição dos incidentes e o texto das sugestões ficam cifrados; só a moderação os lê', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const sqlite = new DatabaseSync(':memory:')
  const db = {
    all: async (sql, ...p) => sqlite.prepare(sql).all(...p),
    get: async (sql, ...p) => sqlite.prepare(sql).get(...p),
    run: async (sql, ...p) => ({ changes: Number(sqlite.prepare(sql).run(...p).changes) }),
    exec: async sql => { sqlite.exec(sql) },
  }
  const env = { MOD_TOKEN: 'segredo-de-teste-123', RATE_LIMIT: '1000', DATA_KEY: 'chave' }
  const app = await createApp({ db, env })
  const send = (p, b) => app.handle(req(p, { method: 'POST', body: JSON.stringify(b) }), '9.9.9.9')
  assert.equal((await send('/api/incidents', { kind: 'Insulto', setting: 'Rua', district: 'Lisboa', description: 'Aconteceu na paragem do 728', reported: false })).status, 201)
  assert.equal((await send('/api/wishes', { kind: 'procurei', text: 'Endocrinologista em Viseu' })).status, 201)
  const raw = (await db.all('SELECT payload FROM submissions')).map(r => r.payload).join('\n')
  assert.doesNotMatch(raw, /728|Viseu/)
  const q = await (await app.handle(req('/api/mod/queue?status=received', auth('segredo-de-teste-123')), '9.9.9.9')).json()
  assert.ok(q.some(r => r.payload.description === 'Aconteceu na paragem do 728'))
  assert.ok(q.some(r => r.payload.text === 'Endocrinologista em Viseu'))
  // O que foi guardado em claro por uma versão antiga é cifrado no arranque seguinte.
  await db.run("INSERT INTO submissions (id, type, payload, status, month) VALUES ('velho', 'wish', ?, 'received', '2026-11')", JSON.stringify({ kind: 'gostava', text: 'Texto antigo em claro' }))
  await createApp({ db, env })
  assert.doesNotMatch((await db.get("SELECT payload FROM submissions WHERE id = 'velho'")).payload, /antigo/)
})
