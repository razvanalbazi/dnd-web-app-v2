import {availableTalents} from './talent-library.ts'
import {armorProfile} from './armor-profiles.ts'
import {ruleProfile} from './rule-profiles.ts'
import {publishedQuests} from './quests.ts'
import {assignedReferenceFor,classFeaturesFor,profileFor} from './class-profiles.ts'
import {readPublished} from './handouts.ts'
import {goldFor,inventoryFor} from './inventory.ts'
import {loadDetails} from './sheets.ts'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID,randomBytes,createHash } from 'node:crypto'

export function campaigns(app:FastifyInstance,db:DatabaseSync) {
  const revision=db.prepare('PRAGMA user_version').get()?.user_version
  if(revision===1) db.exec(`BEGIN;
    CREATE TABLE campaigns(id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE characters(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),name TEXT NOT NULL,hp INTEGER NOT NULL);
    CREATE TABLE members(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),name TEXT NOT NULL,character TEXT UNIQUE REFERENCES characters(id),invite TEXT UNIQUE,expires INTEGER NOT NULL,session TEXT UNIQUE);
    PRAGMA user_version=2; COMMIT;`)
  const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
  const secret=()=>randomBytes(32).toString('base64url')
  const name=(data:unknown)=>typeof data==='string' && data.trim().length>0 && data.trim().length<=100
  type Params={campaign:string,id:string}
  type Body={name:string,hp:number,maxHp?:number,archetype?:string,level?:number,character:string,code:string}
  type Route={Params:Params,Body:Body}
  app.get('/api/dm/campaigns',()=>db.prepare('SELECT * FROM campaigns ORDER BY rowid').all())
  app.post<Route>('/api/dm/campaigns',(req,res)=>{
    if(!name(req.body?.name))return res.code(400).send()
    const id=randomUUID()
    db.prepare('INSERT INTO campaigns VALUES (?,?)').run(id,req.body.name.trim())
    return {id}
  })
  app.get<Route>('/api/dm/campaigns/:campaign',(req,res)=>{
    const id=req.params.campaign
    const campaign=db.prepare('SELECT * FROM campaigns WHERE id=?').get(id)
    if(!campaign)return res.code(404).send()
    return {...campaign,ruleProfile:ruleProfile(db,id),...(db.prepare('SELECT 1 FROM ferry_demos WHERE campaign=?').get(id)?{demo:true}:{}),characters:db.prepare('SELECT h.id,h.name,h.hp,COALESCE(h.max_hp,h.hp) AS maxHp,h.archetype,h.level,p.asset AS portrait FROM characters h LEFT JOIN character_portraits p ON p.campaign=h.campaign AND p.character=h.id WHERE h.campaign=? ORDER BY h.rowid').all(id).map(row=>({...row,armorProfile:armorProfile(db,id,String(row.id)),classProfile:profileFor(db,id,String(row.id))??null,classFeatures:classFeaturesFor(db,String(row.id)),details:loadDetails(db,String(row.id))})),members:db.prepare("SELECT id,name,character,session IS NULL AS dormant FROM members WHERE campaign=? AND name<>''").all(id)}
  })
  app.post<Route>('/api/dm/campaigns/:campaign',(req,res)=>{
    if(!name(req.body?.name))return res.code(400).send()
    const result=db.prepare('UPDATE campaigns SET name=? WHERE id=?').run(req.body.name.trim(),req.params.campaign)
    return res.code(result.changes?204:404).send()
  })
  for(const edit of [false,true]) app.post<Route>('/api/dm/campaigns/:campaign/characters'+(edit?'/:id':''),(req,res)=>{
    const {campaign,id}=req.params
    if(!name(req.body?.name)||!Number.isSafeInteger(req.body.hp)||req.body.hp<0||req.body.hp>9999)return res.code(400).send()
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    if(edit && db.prepare("SELECT 1 FROM battles,json_each(battles.state,'$.fighters') AS f WHERE campaign=? AND json_extract(f.value,'$.id')=?").get(campaign,id))return res.code(409).send()
    const {hp,maxHp,archetype,level}=req.body
    if(maxHp!==undefined&&(!Number.isSafeInteger(maxHp)||maxHp<hp||maxHp>9999))return res.code(400).send()
    if (archetype !== undefined && (typeof archetype !== 'string' || archetype.trim().length > 80)) return res.code(400).send()
    if (level !== undefined && (!Number.isInteger(level) || level < 1 || level > 20)) return res.code(400).send()
    const result = edit
      ? db.prepare('UPDATE characters SET name=?,max_hp=COALESCE(?,MAX(COALESCE(max_hp,hp),?)),hp=?,archetype=COALESCE(?,archetype),level=COALESCE(?,level) WHERE campaign=? AND id=?')
          .run(req.body.name.trim(),maxHp??null,hp,hp,archetype?.trim() ?? null,level ?? null,campaign,id)
      : db.prepare('INSERT INTO characters (id,campaign,name,hp,archetype,level,max_hp) VALUES (?,?,?,?,?,?,?)')
          .run(randomUUID(),campaign,req.body.name.trim(),hp,archetype?.trim() ?? '',level ?? 1,maxHp??hp)
    return res.code(result.changes?204:404).send()
  })
  app.post<Route>('/api/dm/campaigns/:campaign/invite',(req,res)=>{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(req.params.campaign))return res.code(404).send()
    const code=secret()
    db.prepare('INSERT INTO members(id,campaign,name,invite,expires) VALUES (?,?,?,?,?)').run(randomUUID(),req.params.campaign,'',hash(code),Date.now()+3600000)
    return {code}
  })
  app.post<Route>('/api/player/join',(req,res)=>{
    if(!name(req.body?.name)||typeof req.body.code!=='string')return res.code(400).send()
    const token=secret()
    const changed=db.prepare('UPDATE members SET name=?,invite=NULL,session=?,expires=? WHERE invite=? AND expires>?').run(req.body.name.trim(),hash(token),Date.now()+86400000,hash(req.body.code),Date.now())
    if(!changed.changes)return res.code(403).send()
    return res.header('Set-Cookie','player='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400').code(204).send()
  })
  app.post<Route>('/api/dm/campaigns/:campaign/members/:id',(req,res)=>{
    const {campaign,id}=req.params
    if(typeof req.body?.character!=='string')return res.code(400).send()
    if(!db.prepare('SELECT 1 FROM characters WHERE id=? AND campaign=?').get(req.body.character,campaign))return res.code(404).send()
    if(db.prepare('SELECT 1 FROM members WHERE character=? AND id<>?').get(req.body.character,id))return res.code(409).send()
    const result=db.prepare('UPDATE members SET character=? WHERE id=? AND campaign=? AND session IS NOT NULL').run(req.body.character,id,campaign)
    return res.code(result.changes?204:404).send()
  })
  app.post<Route>('/api/dm/campaigns/:campaign/members/:id/reinvite',(req,res)=>{
    const code=secret()
    const result=db.prepare('UPDATE members SET invite=?,expires=? WHERE campaign=? AND id=? AND session IS NULL').run(hash(code),Date.now()+3600000,req.params.campaign,req.params.id)
    return result.changes?{code}:res.code(404).send()
  })
  app.post<Route>('/api/dm/campaigns/:campaign/members/:id/revoke',(req,res)=>{
    const result=db.prepare('DELETE FROM members WHERE campaign=? AND id=?').run(req.params.campaign,req.params.id)
    return res.code(result.changes?204:404).send()
  })
  app.get('/api/player',(req,res)=>{
    const token=req.headers.cookie?.match(/(?:^|;\s*)player=([\w-]+)/)?.[1]??''
    const row=db.prepare('SELECT m.name AS player,c.id AS campaignId,c.name AS campaign,h.name AS hero,h.hp,COALESCE(h.max_hp,h.hp) AS maxHp,h.archetype,h.level,h.id AS characterId,p.asset AS portrait FROM members m JOIN campaigns c ON c.id=m.campaign LEFT JOIN characters h ON h.id=m.character AND h.campaign=m.campaign LEFT JOIN character_portraits p ON p.campaign=h.campaign AND p.character=h.id WHERE m.session=? AND m.expires>?').get(hash(token),Date.now())
    if(!row)return res.code(401).send()
    const {characterId,campaignId,...sheet}=row
    const profile=characterId?profileFor(db,String(campaignId),String(characterId)):undefined
    return {...sheet,characterId,armorSource:characterId?armorProfile(db,String(campaignId),String(characterId)).source:null,baseArmor:characterId?ruleProfile(db,String(campaignId)).baseArmor:null,quests:characterId?publishedQuests(db,String(campaignId)):[],talents:characterId?availableTalents(db,String(campaignId),String(characterId)).map(({name,text,minimumLevel,execution})=>({name,text,minimumLevel,execution})):[],classFeatures:characterId?classFeaturesFor(db,String(characterId)):[],classProfile:profile?{name:profile.name,specialization:profile.specialization}:null,classReference:characterId?assignedReferenceFor(db,String(campaignId),String(characterId)):null,handout:characterId?readPublished(db,String(campaignId)):null,details:characterId?loadDetails(db,String(characterId)):null,gold:characterId?goldFor(db,String(characterId)):0,inventory:characterId?inventoryFor(db,String(characterId),true):[]}
  })
}
