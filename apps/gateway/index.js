const fastify = require('fastify')({ logger: true })
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { Pool } = require('pg')
require('dotenv').config({ quiet: true })

fastify.get('/health', async (request, reply) => {
  return { status: 'ok' }
})

fastify.setErrorHandler((error, request, reply) => {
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
    const db = new Pool({ connectionString: process.env.DATABASE_URL })
    db.on('error', () => fastify.log.error('Database connection lost'))
    fastify.addHook('onClose', () => db.end())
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
    await fastify.register(require('./routes'), { db })
    const port = process.env.PORT || 4000
    await fastify.listen({ port: port, host: '0.0.0.0' })
  } catch (err) {
    fastify.log.error(err)
    process.exit(1)
  }
}
start()
