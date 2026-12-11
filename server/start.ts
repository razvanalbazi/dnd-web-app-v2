import {battles} from './battles.ts'
import {projection} from './projection.ts'
import { campaigns } from './campaigns.ts'
import Fastify from 'fastify'
import assets from '@fastify/static'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'

const port = Number(process.env.PORT ?? 43171)
const host = '127.0.0.1'
const authority = host + ':' + port
const dir = resolve(process.env.DATA_DIR ?? '.data')
mkdirSync(dir, { recursive: true, mode: 0o700 })
const keyPath = join(dir, 'dm-key')
if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 })
const digest = (value: string) => createHash('sha256').update(value).digest()
const key = digest(readFileSync(keyPath, 'utf8'))
const db = new DatabaseSync(join(dir, 'spieltisch.sqlite'))
const version = db.prepare('PRAGMA user_version').get()?.user_version
if (version === 0) db.exec('BEGIN; CREATE TABLE sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL); PRAGMA user_version=1; COMMIT;')
else if (version !== 1 && version !== 2 && version !== 3 && version !== 4) throw new Error('Unbekannte Datenbankversion')
const app = Fastify({ bodyLimit: 4096 })
app.addHook('onRequest', async (req, reply) => {
  if (req.headers.host !== authority) return reply.code(403).send()
  if (req.method === 'POST' && req.headers.origin !== 'http://' + authority) return reply.code(403).send()
  reply.header('Cache-Control','no-store')
  if (/^\/api\/dm(?:\/|$)/.test(req.routeOptions.url ?? '')) {
  if (!db.prepare('SELECT 1 FROM sessions WHERE token=? AND expires>?').get(tokenHash(req.headers.cookie), Date.now())) return reply.code(401).send()
  }
})
const tokenHash = (cookie = '') => digest(cookie.match(/(?:^|;\s*)dm=([\w-]+)/)?.[1] ?? '').toString('hex')
app.post<{Body: {key?: string}}>('/api/login', async (req, reply) => {
  if (typeof req.body?.key !== 'string' || !timingSafeEqual(key, digest(req.body.key))) return reply.code(401).send()
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now())
  db.prepare('INSERT INTO sessions VALUES (?,?)').run(digest(token).toString('hex'), Date.now()+8*3600000)
  return reply.header('Set-Cookie','dm='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800').code(204).send()
})
app.post('/api/logout', async (req, reply) => {
  db.prepare('DELETE FROM sessions WHERE token=?').run(tokenHash(req.headers.cookie))
  return reply.header('Set-Cookie','dm=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0').code(204).send()
})
app.get('/api/dm', async (req, reply) => {
  return { area: 'Content Studio' }
})
campaigns(app, db)
projection(app, db)
battles(app, db)
await app.register(assets, {root:resolve(process.env.BUILD_DIR ?? 'dist')})
for (const path of ['/dm','/player','/display']) app.get(path, (_, reply) => reply.sendFile('index.html'))
app.addHook('onClose', async () => db.close())
await app.listen({host, port})
console.log('Spieltisch bereit auf http://'+authority)
