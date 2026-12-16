const fastify = require('fastify')({ logger: true })
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { Pool } = require('pg')
require('dotenv').config({ quiet: true })

fastify.setErrorHandler((error, request, reply) => {
  if (error.statusCode === 429) {
    return reply.code(429).send({ message: 'Too many requests. Please wait before trying again.' })
  }
  if (error.statusCode >= 400 && error.statusCode < 500) {
    return reply.code(error.statusCode).send({ message: 'The request could not be processed.' })
  }
  request.log.error({ errorType: error.name, errorCode: error.code }, 'Gateway request failed')
  return reply.code(500).send({ message: 'The request could not be completed.' })
})

const start = async () => {
  try {
    if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32) {
      throw new Error('JWT_SECRET must be at least 32 bytes')
    }
    const webOrigin = process.env.WEB_ORIGIN || 'http://localhost:3000'
    if (process.env.APP_ENV === 'production' && (
      new URL(webOrigin).origin !== webOrigin || !webOrigin.startsWith('https://') ||
      process.env.COOKIE_SECURE !== 'true' || !process.env.DATABASE_URL || !process.env.RAG_ENGINE_URL
    )) throw new Error('Production requires an HTTPS web origin, secure cookies, database and RAG endpoint')
    const db = new Pool({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 5000,
      onConnect: process.env.DATABASE_SCHEMA === 'intellisearch' ? async client => {
        await client.query('CREATE SCHEMA IF NOT EXISTS intellisearch')
        await client.query('SET search_path TO intellisearch, extensions, public')
        const { rows: [schema] } = await client.query('SELECT current_schema() AS name')
        if (schema.name !== 'intellisearch') throw new Error('Create the private intellisearch schema before startup')
      } : undefined,
    })
    db.on('error', () => fastify.log.error('Database connection lost'))
    fastify.addHook('onClose', () => db.end())
    fastify.get('/health', async (_request, reply) => {
      try {
        await db.query('SELECT 1')
        if (process.env.REQUIRE_RAG_READY === 'true') {
          const upstream = await fetch(new URL('/health', process.env.RAG_ENGINE_URL), {
            signal: AbortSignal.timeout(2000)
          })
          if (!upstream.ok) return reply.code(503).send({ status: 'unavailable' })
        }
        return { status: 'ok' }
      } catch {
        return reply.code(503).send({ status: 'unavailable' })
      }
    })
    const sql = readFileSync(join(__dirname, '001-core.sql'), 'utf8')
    await db.query(sql)
    const { rows } = await db.query(
      "SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = 'chunks'::regclass AND attname = 'embedding'"
    )
    if (rows[0]?.type !== 'vector(384)') throw new Error('Existing embeddings require a data-preserving migration')
    await fastify.register(require('@fastify/jwt'), { secret: process.env.JWT_SECRET })
    await fastify.register(require('@fastify/cors'), {
      origin: process.env.WEB_ORIGIN || 'http://localhost:3000',
      credentials: true
    })
    await fastify.register(require('@fastify/rate-limit'), {
      max: 120, timeWindow: '1 minute',
      allowList: request => !request.url.startsWith('/api/')
    })
    await fastify.register(require('./routes'), { db })
    const port = process.env.PORT || 4000
    await fastify.listen({ port: port, host: '0.0.0.0' })
  } catch (err) {
    fastify.log.error(err)
    process.exit(1)
  }
}
start()
