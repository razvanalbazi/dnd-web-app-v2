import {migratePortraits,portraitRoutes} from './portraits.ts'
import {campaignArchives} from './campaign-archive.ts'
import {ferryDemo} from './ferry-demo.ts'
import {campaignBook} from './campaign-book.ts'
import {quests} from './quests.ts'
import {npcs} from './npcs.ts'
import {migrateEquipment} from './equipment.ts'
import {migrateHealth} from './health.ts'
import {armorProfiles} from './armor-profiles.ts'
import {ruleProfiles} from './rule-profiles.ts'
import {classProfiles,migrateClassFeatures,migrateClassReferences} from './class-profiles.ts'
import {blueprints,migrateArchiveReceipts,migrateItemCards} from './blueprints.ts'
import {shop} from './shop.ts'
import {handouts,handoutSchema} from './handouts.ts'
import {migrateMaps} from './map-images.ts'
import {inventory} from './inventory.ts'
import {playerTurns} from './player-turn.ts'
import {sheets} from './sheets.ts'
import {battles} from './battles.ts'
import {projection,migrateProjectionModes} from './projection.ts'
import { campaigns } from './campaigns.ts'
import Fastify from 'fastify'
import assets from '@fastify/static'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'

const port = Number(process.env.PORT ?? 43171)
const host = process.env.TABLE_HOST ?? '127.0.0.1'
const keyFile=process.env.TABLE_TLS_KEY,certFile=process.env.TABLE_TLS_CERT
if(Boolean(keyFile)!==Boolean(certFile))throw Error('Zertifikat und Schlüssel gemeinsam angeben.')
const https=keyFile&&certFile?{key:readFileSync(keyFile),cert:readFileSync(certFile)}:undefined
const octets=host.split('.').map(Number)
const privateAddress=octets.length===4&&octets.every((n,i)=>Number.isInteger(n)&&n>=0&&n<=255&&String(n)===host.split('.')[i])&&(octets[0]===10||(octets[0]===192&&octets[1]===168)||(octets[0]===172&&octets[1]>=16&&octets[1]<=31))
if(host!=='127.0.0.1'&&(!https||!privateAddress))throw Error('LAN benötigt eine private IPv4-Adresse und TLS.')
const scheme=https?'https://':'http://'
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
else if (version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== 5 && version !== 6 && version !== 7 && version !== 8 && version !== 9 && version !== 10 && version !== 11 && version !== 12 && version !== 13 && version !== 14 && version !== 15 && version !== 16 && version !== 17 && version !== 18 && version !== 19 && version !== 20 && version !== 21 && version !== 22 && version !== 23 && version !== 24 && version !== 25 && version !== 26 && version !== 27 && version !== 28 && version !== 29 && version !== 30) throw new Error('Unbekannte Datenbankversion')
const app = Fastify({ bodyLimit: 4096, ...(https?{https}:{}) })
app.addHook('onRequest', async (req, reply) => {
  if (req.headers.host !== authority) return reply.code(403).send()
  if (req.method === 'POST' && req.headers.origin !== scheme + authority) return reply.code(403).send()
  reply.header('Cache-Control','no-store')
  if (/^\/api\/dm(?:\/|$)/.test(req.routeOptions.url ?? '')) {
  if (!db.prepare('SELECT 1 FROM sessions WHERE token=? AND expires>?').get(tokenHash(req.headers.cookie), Date.now())) return reply.code(401).send()
  }
})
const tokenHash = (cookie = '') => digest(cookie.match(/(?:^|;\s*)dm=([\w-]+)/)?.[1] ?? '').toString('hex')
app.addHook('onSend',async (_req,reply,payload)=>{
  const cookie=reply.getHeader('set-cookie')
  if(https && typeof cookie==='string'){reply.removeHeader('set-cookie');reply.header('Set-Cookie',cookie+'; Secure')}
  return payload
})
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
if (db.prepare('PRAGMA user_version').get()?.user_version === 4) {
  db.exec(`BEGIN;
    ALTER TABLE characters ADD COLUMN archetype TEXT NOT NULL DEFAULT '';
    ALTER TABLE characters ADD COLUMN level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 20);
    PRAGMA user_version=5;
    COMMIT;`)
}
sheets(app, db)
playerTurns(app, db)
inventory(app, db)
migrateProjectionModes(db)
migrateMaps(db)
if(db.prepare('PRAGMA user_version').get()?.user_version===10)db.exec('BEGIN IMMEDIATE;'+handoutSchema+'PRAGMA user_version=11;COMMIT;')
if(db.prepare('PRAGMA user_version').get()?.user_version===11)db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE display_handouts(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),title TEXT NOT NULL,body TEXT NOT NULL);
 PRAGMA user_version=12;COMMIT;`)
handouts(app,db)
shop(app,db)
blueprints(app,db)
campaignArchives(app,db,tokenHash)
classProfiles(app,db)
migrateEquipment(db)
npcs(app,db)
quests(app,db)
campaignBook(app,db)
ferryDemo(app,db)
migrateClassFeatures(db)
ruleProfiles(app,db)
armorProfiles(app,db)
migrateHealth(db)
migrateArchiveReceipts(db)
migrateItemCards(db)
migrateClassReferences(db)
migratePortraits(db)
portraitRoutes(app,db)
await app.register(assets, {root:resolve(process.env.BUILD_DIR ?? 'dist')})
for (const path of ['/dm','/player','/display']) app.get(path, (_, reply) => reply.sendFile('index.html'))
app.addHook('onClose', async () => db.close())
await app.listen({host, port})
console.log('Spieltisch bereit auf '+scheme+authority)
