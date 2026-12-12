import {TALENT_LIBRARY_SCHEMA_VERSION,migrateTalentLibrary,talentLibrary} from './talent-library.ts'
import {migrateSceneLoot,lootLibrary} from './loot-library.ts'
import {migrateStoryLibrary,storyLibrary} from './story-library.ts'
import {migrateCatalogueMaps} from './catalogue-map.ts'
import {migrateAtmosphereProjection} from './atmosphere-projection.ts'
import {migrateSceneMedia,sceneMediaRoutes} from './scene-media.ts'
import {migrateSceneLibrary,sceneLibrary} from './scene-library.ts'
import {merchantLibrary,migrateMerchants} from './merchant-batches.ts'
import {encounterLibrary,migrateEncounterLibrary} from './encounter-library.ts'
import {migrateEnemyPortraits,enemyPortraitRoutes} from './enemy-portraits.ts'
import {enemyLibrary,migrateEnemyLibrary} from './enemy-batches.ts'
import {migrateNpcLibrary} from './npc-batches.ts'
import {itemArtworkRoutes,migrateItemArtwork,migrateItemWebp,migratePlayerArtwork} from './item-artwork.ts'
import {migratePortraitLibrary,migratePortraits,portraitRoutes} from './portraits.ts'
import {DM_AUTH_SCHEMA_VERSION,dmAuth,migrateDmAuth} from './dm-auth.ts'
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
import { randomBytes } from 'node:crypto'

process.umask(0o077)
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
const dbPath=join(dir,'spieltisch.sqlite'),keyPath=join(dir,'dm-key')
let version=0
if(existsSync(dbPath)){
  const existing=new DatabaseSync(dbPath,{readOnly:true})
  try{version=Number(existing.prepare('PRAGMA user_version').get()?.user_version)}
  finally{existing.close()}
}
if(!Number.isInteger(version)||version<0||version>TALENT_LIBRARY_SCHEMA_VERSION){
  throw Error('Unbekannte oder neuere Datenbankversion. Mit der passenden Studio-Version starten.')
}
mkdirSync(dir,{recursive:true,mode:0o700})
if(!existsSync(keyPath))writeFileSync(keyPath,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600})
const db=new DatabaseSync(dbPath)
if(version===0)db.exec('BEGIN; CREATE TABLE sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL); PRAGMA user_version=1; COMMIT;')
const app = Fastify({ bodyLimit: 4096, ...(https?{https}:{}) })
app.addHook('onRequest', async (req, reply) => {
  if (req.headers.host !== authority) return reply.code(403).send()
  if (req.method === 'POST' && req.headers.origin !== scheme + authority) return reply.code(403).send()
  reply.header('Cache-Control','no-store')
  if (/^\/api\/dm(?:\/|$)/.test(req.routeOptions.url ?? '')) {
  if (!auth.valid(req.headers.cookie)) return reply.code(401).send()
  }
})
app.addHook('onSend',async (_req,reply,payload)=>{
  const cookie=reply.getHeader('set-cookie')
  if(https && typeof cookie==='string'){reply.removeHeader('set-cookie');reply.header('Set-Cookie',cookie+'; Secure')}
  return payload
})
const auth=dmAuth(app,db,keyPath,process.env.TABLE_DM_COOKIE_SCOPE)
campaigns(app, db)
projection(app,db,cookie=>auth.valid(cookie))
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
campaignArchives(app,db,auth.tokenHash,auth.valid)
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
if(version<=DM_AUTH_SCHEMA_VERSION)migrateDmAuth(db,keyPath)
migrateItemArtwork(db)
migrateItemWebp(db)
migratePlayerArtwork(db)
migratePortraitLibrary(db)
migrateNpcLibrary(db)
migrateEnemyLibrary(db)
migrateEnemyPortraits(db)
migrateEncounterLibrary(db)
migrateMerchants(db)
migrateSceneLibrary(db)
migrateSceneMedia(db)
migrateAtmosphereProjection(db)
migrateCatalogueMaps(db)
migrateStoryLibrary(db)
migrateSceneLoot(db)
migrateTalentLibrary(db)
talentLibrary(app,db)
lootLibrary(app,db)
storyLibrary(app,db)
sceneMediaRoutes(app,db)
sceneLibrary(app,db)
merchantLibrary(app,db)
encounterLibrary(app,db)
enemyPortraitRoutes(app,db)
enemyLibrary(app,db)
portraitRoutes(app,db)
itemArtworkRoutes(app,db)
await app.register(assets, {root:resolve(process.env.BUILD_DIR ?? 'dist')})
for (const path of ['/dm','/player','/display']) app.get(path, (_, reply) => reply.sendFile('index.html'))
app.addHook('onClose', async () => db.close())
await app.listen({host, port})
console.log('Spieltisch bereit auf '+scheme+authority)
