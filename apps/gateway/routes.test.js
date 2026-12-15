const Fastify = require('fastify')
const routes = require('./routes')

const id = 'c8a1b1e2-a5b7-4ab3-8f19-a3ba3c14be21'
let app
let db

beforeEach(async () => {
  db = { query: jest.fn(async sql => sql.includes('FROM sessions')
    ? { rows: [{ id }] }
    : { rowCount: 1, rows: [] }) }
  app = Fastify()
  await app.register(require('@fastify/jwt'), { secret: 'synthetic-jest-only-signing-secret' })
  await app.register(require('@fastify/rate-limit'), { global: false })
  await app.register(routes, { db })
})

afterEach(async () => {
  await app.close()
})

test('expired access tokens are rejected before database access', async () => {
  const token = app.jwt.sign({ sub: id, sid: id, purpose: 'access' }, { expiresIn: -1 })
  const result = await app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } })
  expect(result.statusCode).toBe(401)
  expect(db.query).not.toHaveBeenCalled()
})

test('blank chat questions are rejected and repeated requests are limited', async () => {
  const token = app.jwt.sign({ sub: id, sid: id, purpose: 'access' })
  const options = {
    method: 'POST', url: `/api/workspaces/${id}/chat`, payload: { message: '   ' },
    headers: { authorization: `Bearer ${token}` }
  }
  for (let index = 0; index < 60; index++) {
    expect((await app.inject(options)).statusCode).toBe(400)
  }
  const limited = await app.inject(options)
  expect(limited.statusCode).toBe(429)
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
})
