const bcrypt = require('bcryptjs')
const { Readable } = require('node:stream')

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const sessionAge = 7 * 24 * 60 * 60
const engineAddress = process.env.RAG_ENGINE_URL || 'http://rag-engine:8000'
const engine = engineAddress.includes('://') ? engineAddress : 'http://' + engineAddress

function sessionCookie(token, age) {
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : ''
  return `refresh=${token}; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=${age}${secure}`
}

module.exports = async function routes(app, { db }) {
  async function currentSession(token, purpose) {
    const claims = app.jwt.verify(token)
    if (claims.purpose !== purpose || !uuid.test(claims.sid) || !uuid.test(claims.sub)) return null
    const { rows } = await db.query(
      `SELECT u.id, u.email, u.name, u.org_id, u.role FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 AND u.id = $2 AND s.expires_at > now()`,
      [claims.sid, claims.sub]
    )
    return rows[0] ? { user: rows[0], sid: claims.sid } : null
  }

  function accessToken(user, sid) {
    return app.jwt.sign({ sub: user.id, sid, purpose: 'access' }, { expiresIn: '15m' })
  }

  function refreshToken(request) {
    return request.headers.cookie?.match(/(?:^|;\s*)refresh=([^;]+)/)?.[1]
  }

  async function authenticate(request, reply) {
    const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
    try {
      if (token) request.session = await currentSession(token, 'access')
    } catch (error) {
      if (!error.code?.startsWith('FAST_JWT')) throw error
    }
    if (!request.session) return reply.code(401).send({ message: 'Sign in to continue.' })
  }

  app.post('/api/auth/register', async (request, reply) => {
    const { email, password, name } = request.body || {}
    if (typeof email !== 'string' || email.length > 254 || !emailPattern.test(email.trim()) ||
        typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72 ||
        typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      return reply.code(400).send({ message: 'Enter a valid email, name, and password of at least 8 characters and at most 72 bytes.' })
    }
    const passwordHash = await bcrypt.hash(password, 12)
    await db.query("INSERT INTO organizations (name) VALUES ('IntelliSearch') ON CONFLICT DO NOTHING")
    const { rows } = await db.query(
      `INSERT INTO users (org_id, email, password_hash, name)
       SELECT id, $1, $2, $3 FROM organizations WHERE name = 'IntelliSearch'
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name`,
      [email.trim().toLowerCase(), passwordHash, name.trim()]
    )
    if (!rows.length) return reply.code(409).send({ message: 'That email is already registered.' })
    return reply.code(201).send(rows[0])
  })

  app.post('/api/auth/login', async (request, reply) => {
    const { email, password } = request.body || {}
    if (typeof email !== 'string' || email.length > 254 ||
        typeof password !== 'string' || Buffer.byteLength(password) > 72) {
      return reply.code(400).send({ message: 'Enter your email and password.' })
    }
    const { rows: [user] } = await db.query(
      'SELECT id, email, name, password_hash FROM users WHERE email = $1', [email.trim().toLowerCase()]
    )
    if (!user || !await bcrypt.compare(password, user.password_hash)) {
      return reply.code(401).send({ message: 'Email or password is incorrect.' })
    }
    const { rows: [{ id: sid }] } = await db.query(
      "INSERT INTO sessions (user_id, expires_at) VALUES ($1, now() + interval '7 days') RETURNING id", [user.id]
    )
    const refresh = app.jwt.sign({ sub: user.id, sid, purpose: 'refresh' }, { expiresIn: '7d' })
    return reply.header('set-cookie', sessionCookie(refresh, sessionAge)).send({ accessToken: accessToken(user, sid) })
  })

  async function readRefresh(request) {
    const token = refreshToken(request)
    if (!token) return null
    try {
      return await currentSession(token, 'refresh')
    } catch (error) {
      if (!error.code?.startsWith('FAST_JWT')) throw error
      return null
    }
  }

  app.post('/api/auth/refresh', async (request, reply) => {
    const session = await readRefresh(request)
    if (!session) return reply.code(401).send({ message: 'Sign in to continue.' })
    return { accessToken: accessToken(session.user, session.sid) }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    const session = await readRefresh(request)
    if (session) await db.query('DELETE FROM sessions WHERE id = $1', [session.sid])
    return reply.header('set-cookie', sessionCookie('', 0)).code(204).send()
  })

  app.get('/api/auth/me', { preHandler: authenticate }, async request => request.session.user)

  app.get('/api/workspaces', { preHandler: authenticate }, async request => {
    const { rows } = await db.query(
      'SELECT id, name, created_at FROM workspaces WHERE owner_id = $1 ORDER BY created_at, id',
      [request.session.user.id]
    )
    return rows
  })

  app.post('/api/workspaces', { preHandler: authenticate }, async (request, reply) => {
    const { name } = request.body || {}
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      return reply.code(400).send({ message: 'Enter a workspace name of up to 100 characters.' })
    }
    const { user } = request.session
    const { rows } = await db.query(
      'INSERT INTO workspaces (org_id, owner_id, name) VALUES ($1, $2, $3) RETURNING id, name, created_at',
      [user.org_id, user.id, name.trim()]
    )
    return reply.code(201).send(rows[0])
  })

  async function authorizeWorkspace(request, reply) {
    const { id } = request.params
    const user = request.session.user
    if (uuid.test(id)) {
      const result = await db.query('SELECT 1 FROM workspaces WHERE id = $1 AND owner_id = $2', [id, user.id])
      if (result.rowCount) return
    }
    return reply.code(404).send({ message: 'Workspace not found.' })
  }

  const workspace = { preHandler: [authenticate, authorizeWorkspace] }
  app.get('/api/workspaces/:id/documents', workspace, async request => {
    const { rows } = await db.query(
      'SELECT id, filename, status, created_at FROM documents WHERE workspace_id = $1 ORDER BY created_at DESC',
      [request.params.id]
    )
    return rows
  })

  app.delete('/api/documents/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params
    if (!uuid.test(id)) return reply.code(404).send({ message: 'Document not found.' })
    try {
      const response = await fetch(`${engine}/internal/documents/${id}`, {
        method: 'DELETE', headers: { 'x-owner-id': request.session.user.id },
        signal: AbortSignal.timeout(30000)
      })
      if (response.ok) return reply.code(204).send()
      if (response.status === 404) return reply.code(404).send({ message: 'Document not found.' })
      if (response.status === 409) {
        return reply.code(409).send({ message: 'Wait for indexing to finish before deleting this document.' })
      }
    } catch {
      request.log.warn('Document deletion failed')
    }
    return reply.code(503).send({ message: 'Document deletion is temporarily unavailable.' })
  })

  app.addContentTypeParser(/^multipart\/form-data(?:;|$)/i, (_request, payload, done) => done(null, payload))
  app.post('/api/workspaces/:id/documents', workspace, async (request, reply) => {
    if (Number(request.headers['content-length']) > 20 * 1024 * 1024 + 64 * 1024) {
      return reply.code(413).send({ message: 'File exceeds the 20 MB limit.' })
    }
    if (!request.headers['content-type']?.startsWith('multipart/form-data') || !request.body?.pipe) {
      return reply.code(415).send({ message: 'Upload a multipart file.' })
    }
    const query = new URLSearchParams({ workspace_id: request.params.id, uploaded_by: request.session.user.id })
    try {
      const response = await fetch(`${engine}/internal/ingest?${query}`, {
        method: 'POST', body: Readable.toWeb(request.body), duplex: 'half',
        headers: { 'content-type': request.headers['content-type'] },
        signal: AbortSignal.timeout(60000)
      })
      if (response.status >= 500) throw new Error('Ingestion unavailable')
      const body = await response.json()
      return reply.code(response.status).send(response.ok ? body : { message: body.detail || 'Upload rejected.' })
    } catch {
      return reply.code(502).send({ message: 'Document upload is temporarily unavailable.' })
    }
  })

  app.post('/api/workspaces/:id/chat', {
    ...workspace, config: { rateLimit: { max: 60, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    const { message } = request.body || {}
    if (typeof message !== 'string' || !message.trim() || message.length > 4000) {
      return reply.code(400).send({ message: 'Enter a question of up to 4,000 characters.' })
    }
    const streaming = request.headers.accept?.split(',').some(type => type.trim().split(';')[0] === 'text/event-stream')
    const disconnect = new AbortController()
    reply.raw.once('close', () => disconnect.abort())
    try {
      const path = streaming ? '/internal/agent/run' : '/internal/chat'
      const response = await fetch(engine + path, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspace_id: request.params.id, query: message.trim() }),
        signal: AbortSignal.any([disconnect.signal, AbortSignal.timeout(150000)])
      })
      if (response.ok) {
        if (!streaming) return await response.json()
        if (response.body && response.headers.get('content-type')?.startsWith('text/event-stream')) {
          return reply.type('text/event-stream').header('Cache-Control', 'no-cache')
            .header('X-Accel-Buffering', 'no').send(Readable.fromWeb(response.body))
        }
      } else if (!streaming && [422, 503].includes(response.status)) {
        const body = await response.json()
        const messages = [
          'The calculator could not evaluate that expression.',
          'A required tool is temporarily unavailable. Please try again.',
        ]
        if (messages.includes(body.detail)) return reply.code(response.status).send({ message: body.detail })
      }
    } catch {
      request.log.warn('RAG chat request failed')
    }
    return reply.code(503).send({ message: 'Answer generation is temporarily unavailable.' })
  })
}
