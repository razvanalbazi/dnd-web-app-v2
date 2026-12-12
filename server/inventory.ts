import {ownedItemProfile,type ItemCardProfile} from '../shared/blueprint-item.ts'
import {equipmentEligibility,equippedProfiles} from './equipment.ts'
import {validEquipment,type EquipmentProfile} from '../shared/equipment.ts'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'

type Campaign = {campaign:string}
type TemplateInput = {requestId:string, name:string, description:string,equipment?:EquipmentProfile}
type GrantInput = {requestId:string, itemId:string, characterId:string, quantity:number}

function migrate(db:DatabaseSync) {
  if(![6,7].includes(Number(db.prepare('PRAGMA user_version').get()?.user_version)))return
  db.exec('BEGIN IMMEDIATE')
  try {
    if(db.prepare('PRAGMA user_version').get()?.user_version===6) {
      db.exec(`
        CREATE UNIQUE INDEX characters_campaign_id ON characters(campaign,id);
        CREATE TABLE items (
          id TEXT PRIMARY KEY,
          campaign TEXT NOT NULL REFERENCES campaigns(id),
          request TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL,
          UNIQUE(campaign,request),
          UNIQUE(campaign,id)
        );
        CREATE TABLE inventory_grants (
          campaign TEXT NOT NULL,
          request TEXT NOT NULL,
          character TEXT NOT NULL,
          item TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity BETWEEN 1 AND 9999),
          PRIMARY KEY(campaign,request),
          FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),
          FOREIGN KEY(campaign,item) REFERENCES items(campaign,id)
        );
        CREATE INDEX inventory_for_character ON inventory_grants(character,item);
        PRAGMA user_version=7;
      `)
    }
    if(db.prepare('PRAGMA user_version').get()?.user_version===7){
      db.exec(`CREATE TABLE treasury (
        campaign TEXT NOT NULL REFERENCES campaigns(id), request TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN ('loot-add','loot-give','gold-add','gold-give','equip')),
        character TEXT, item TEXT,
        quantity INTEGER CHECK(quantity IS NULL OR (typeof(quantity)='integer' AND quantity BETWEEN 1 AND 9999)),
        equipped INTEGER CHECK(equipped IS NULL OR equipped IN (0,1)),
        UNIQUE(campaign,request),
        FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),
        FOREIGN KEY(campaign,item) REFERENCES items(campaign,id)
      );
      CREATE INDEX treasury_stock ON treasury(campaign,item,action);
      CREATE INDEX treasury_character ON treasury(character,item,action);
      PRAGMA user_version=8;`)
    }
    db.exec('COMMIT')
  } catch(error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function inventoryFor(db:DatabaseSync,characterId:string,playerArtwork=false) {
  const eligible=equipmentEligibility(db,characterId)
  return db.prepare(`SELECT i.id,i.name,i.description,b.rarity,b.value,bic.card,e.profile,
    CASE WHEN ? THEN (SELECT a.source_hash FROM item_artwork a
      JOIN item_artwork_releases r ON r.campaign=a.campaign AND r.item=a.item AND r.revision=a.source_hash
      WHERE a.campaign=i.campaign AND a.item=i.id) END AS artwork,
    SUM(g.quantity) AS quantity,
    COALESCE((SELECT t.equipped FROM treasury t WHERE t.character=g.character AND t.item=i.id AND t.action='equip' ORDER BY t.rowid DESC LIMIT 1),0) AS equipped
    FROM inventory_changes g JOIN items i ON i.id=g.item AND i.campaign=g.campaign
    LEFT JOIN item_equipment e ON e.item=i.id AND e.campaign=i.campaign
    LEFT JOIN blueprint_items b ON b.item=i.id AND b.campaign=i.campaign
    LEFT JOIN blueprint_item_cards bic ON bic.item=i.id AND bic.campaign=i.campaign
    WHERE g.character=? GROUP BY i.id HAVING SUM(g.quantity)>0 ORDER BY i.name COLLATE NOCASE,i.id`).all(playerArtwork?1:0,characterId).map(row=>{
      const profile=row.profile===null?undefined:JSON.parse(String(row.profile)) as EquipmentProfile
      const qualifies=profile?eligible(profile):false
      return {id:String(row.id),name:String(row.name),description:String(row.description),quantity:Number(row.quantity),equipped:row.equipped===1,
      ...(typeof row.artwork==='string'?{artwork:row.artwork}:{}),
      ...(profile?{equipment:profile,eligible:qualifies,active:qualifies&&row.equipped===1}:{}),
      ...(row.rarity===null?{}:{rarity:String(row.rarity),value:Number(row.value)}),
      ...(typeof row.card==='string'?{card:ownedItemProfile(JSON.parse(row.card) as ItemCardProfile)}:{})}
    })
}

const uuid = (value:unknown):value is string => typeof value==='string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)

export function inventory(app:FastifyInstance,db:DatabaseSync) {
  migrate(db)
  const path='/api/dm/campaigns/:campaign'
  treasury(app,db,path+'/treasury')
  const exists=(campaign:string)=>db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign)
  app.get<{Params:Campaign}>(path+'/items',(req,res)=>{
    if(!exists(req.params.campaign))return res.code(404).send()
    const items=db.prepare(`SELECT i.id,i.name,i.description,b.slug,b.rarity,b.value,bic.card,e.profile FROM items i
      LEFT JOIN item_equipment e ON e.campaign=i.campaign AND e.item=i.id
      LEFT JOIN blueprint_items b ON b.campaign=i.campaign AND b.item=i.id
      LEFT JOIN blueprint_item_cards bic ON bic.item=i.id AND bic.campaign=i.campaign
      WHERE i.campaign=? ORDER BY i.name COLLATE NOCASE,i.id`).all(req.params.campaign)
      .map(({id,name,description,slug,rarity,value,profile,card})=>({id,name,description,
        ...(slug===null?{}:{blueprintId:slug,rarity,value}),...(typeof card==='string'?{card:JSON.parse(card)}:{}),...(profile===null?{}:{equipment:JSON.parse(String(profile))})}))
    return {items}
  })
  app.post<{Params:Campaign,Body:TemplateInput}>(path+'/items',{bodyLimit:8192},(req,res)=>{
    const {campaign}=req.params,b=req.body
    if(!uuid(b?.requestId) || typeof b.name!=='string' || !b.name.trim() || b.name.trim().length>100 ||
       typeof b.description!=='string' || b.description.length>1000 || (b.equipment!==undefined&&!validEquipment(b.equipment)))return res.code(400).send()
    const name=b.name.trim(),description=b.description.trim()
    const profile=b.equipment?JSON.stringify({slot:b.equipment.slot,bonus:b.equipment.bonus,minLevel:b.equipment.minLevel,attribute:b.equipment.attribute,minScore:b.equipment.minScore}):null
    db.exec('BEGIN IMMEDIATE')
    try {
      const item=db.prepare(`INSERT INTO items(id,campaign,request,name,description)
        SELECT ?,id,?,?,? FROM campaigns WHERE id=?
        ON CONFLICT(campaign,request) DO NOTHING RETURNING id`)
        .get(randomUUID(),b.requestId,name,description,campaign)
      if(item && profile)db.prepare('INSERT INTO item_equipment(campaign,item,profile) VALUES(?,?,?)').run(campaign,item.id,profile)
      const old=item?undefined:db.prepare(`SELECT i.id,i.name,i.description,e.profile FROM items i
        LEFT JOIN item_equipment e ON e.item=i.id AND e.campaign=i.campaign WHERE i.campaign=? AND i.request=?`).get(campaign,b.requestId)
      db.exec('COMMIT')
      if(item)return {id:item.id}
      if(!old)return res.code(404).send()
      return old.name===name && old.description===description && old.profile===profile?{id:old.id}:res.code(409).send()
    } catch(error) {
      db.exec('ROLLBACK')
      throw error
    }
  })
  app.post<{Params:Campaign,Body:GrantInput}>(path+'/grants',(req,res)=>{
    const {campaign}=req.params,b=req.body
    if(!uuid(b?.requestId) || typeof b.itemId!=='string' || typeof b.characterId!=='string' ||
       !Number.isSafeInteger(b.quantity) || b.quantity<1 || b.quantity>9999)return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try {
      const granted=db.prepare(`INSERT INTO inventory_grants(campaign,request,character,item,quantity)
        SELECT i.campaign,?,c.id,i.id,? FROM items i JOIN characters c ON c.campaign=i.campaign
        WHERE i.campaign=? AND i.id=? AND c.id=?
        ON CONFLICT(campaign,request) DO NOTHING`).run(b.requestId,b.quantity,campaign,b.itemId,b.characterId)
      const old=granted.changes?undefined:db.prepare('SELECT item,character,quantity FROM inventory_grants WHERE campaign=? AND request=?').get(campaign,b.requestId)
      db.exec('COMMIT')
      if(granted.changes)return res.code(204).send()
      if(!old)return res.code(404).send()
      return res.code(old.item===b.itemId && old.character===b.characterId && old.quantity===b.quantity?204:409).send()
    } catch(error) {
      db.exec('ROLLBACK')
      throw error
    }
  })
}

type TreasuryInput = {
  requestId:string, action:'loot-add'|'loot-give'|'gold-add'|'gold-give'|'equip',
  characterId?:string, itemId?:string, quantity?:number, equipped?:boolean
}

const fieldsByAction = {
  'loot-add':['itemId','quantity'],
  'loot-give':['itemId','characterId','quantity'],
  'gold-add':['quantity'],
  'gold-give':['characterId','quantity'],
  equip:['itemId','characterId','equipped']
} as const

function validTransaction(b:TreasuryInput){
  if(!uuid(b?.requestId)||typeof b.action!=='string'||!Object.hasOwn(fieldsByAction,b.action))return false
  const fields:readonly string[]=fieldsByAction[b.action]
  return Object.keys(b).every(key=>key==='requestId'||key==='action'||fields.includes(key)) &&
    fields.every(key=>Object.hasOwn(b,key)) &&
    (!fields.includes('itemId')||typeof b.itemId==='string') &&
    (!fields.includes('characterId')||typeof b.characterId==='string') &&
    (!fields.includes('equipped')||typeof b.equipped==='boolean') &&
    (!fields.includes('quantity')||(Number.isSafeInteger(b.quantity)&&b.quantity!>=1&&b.quantity!<=9999))
}
export function goldFor(db:DatabaseSync,characterId:string):number {
  return Number(db.prepare(`SELECT
    (SELECT COALESCE(SUM(quantity),0) FROM treasury WHERE character=? AND action='gold-give') -
    (SELECT COALESCE(SUM(CASE WHEN kind='sell' THEN -price ELSE price END),0) FROM shop_receipts WHERE character=?) AS gold`).get(characterId,characterId)?.gold)
}
function groupStock(db:DatabaseSync,campaign:string,item:string|null):number {
  const actions=item===null?['gold-add','gold-give']:['loot-add','loot-give']
  return Number(db.prepare(`SELECT COALESCE(SUM(CASE WHEN action=? THEN quantity ELSE -quantity END),0) AS amount
    FROM treasury WHERE campaign=? AND item IS ? AND action IN (?,?)`).get(actions[0],campaign,item,...actions)?.amount)
}
function book(db:DatabaseSync,campaign:string,b:TreasuryInput):number {
  const character=b.characterId??null,item=b.itemId??null,quantity=b.quantity??null
  const equipped=b.equipped===undefined?null:Number(b.equipped)
  const prior=db.prepare('SELECT action,character,item,quantity,equipped FROM treasury WHERE campaign=? AND request=?').get(campaign,b.requestId)
  if(prior)return prior.action===b.action && prior.character===character && prior.item===item &&
    prior.quantity===quantity && prior.equipped===equipped?204:409
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return 404
  if(character!==null && !db.prepare('SELECT 1 FROM characters WHERE id=? AND campaign=?').get(character,campaign))return 404
  if(item!==null && !db.prepare('SELECT 1 FROM items WHERE id=? AND campaign=?').get(item,campaign))return 404
  if(b.action==='equip' && !db.prepare('SELECT SUM(quantity) FROM inventory_changes WHERE campaign=? AND character=? AND item=? HAVING SUM(quantity)>0').get(campaign,character,item))return 409
  if(b.action==='equip'&&b.equipped){
    const row=db.prepare('SELECT profile FROM item_equipment WHERE campaign=? AND item=?').get(campaign,item)
    if(row){
      const profile=JSON.parse(String(row.profile)) as EquipmentProfile
      if(!equipmentEligibility(db,character!)(profile)||
        equippedProfiles(db,character!).some(other=>other.id!==item&&other.profile.slot===profile.slot))return 409
    }
  }
  if((b.action==='gold-give'||b.action==='loot-give') && groupStock(db,campaign,item)<quantity!)return 409
  db.prepare('INSERT INTO treasury(campaign,request,action,character,item,quantity,equipped) VALUES (?,?,?,?,?,?,?)')
    .run(campaign,b.requestId,b.action,character,item,quantity,equipped)
  if(b.action==='loot-give'){
    db.prepare('INSERT INTO inventory_grants(campaign,request,character,item,quantity) VALUES (?,?,?,?,?)')
      .run(campaign,'treasury:'+b.requestId,character,item,quantity)
  }
  return 204
}
function treasury(app:FastifyInstance,db:DatabaseSync,path:string){
  app.get<{Params:Campaign}>(path,(req,res)=>{
    const {campaign}=req.params
    db.exec('BEGIN')
    try{
      if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign)){
        db.exec('ROLLBACK')
        return res.code(404).send()
      }
      const gold=groupStock(db,campaign,null)
      const loot=db.prepare(`SELECT i.id,i.name,i.description,
          SUM(CASE WHEN t.action='loot-add' THEN t.quantity ELSE -t.quantity END) AS quantity
        FROM treasury t JOIN items i ON i.id=t.item AND i.campaign=t.campaign
        WHERE t.campaign=? AND t.action IN ('loot-add','loot-give')
        GROUP BY i.id HAVING SUM(CASE WHEN t.action='loot-add' THEN t.quantity ELSE -t.quantity END)>0 ORDER BY i.name COLLATE NOCASE,i.id`).all(campaign)
      const characters=db.prepare('SELECT id,name FROM characters WHERE campaign=? ORDER BY name COLLATE NOCASE,id').all(campaign)
        .map(row=>({...row,gold:goldFor(db,String(row.id)),inventory:inventoryFor(db,String(row.id))}))
      db.exec('COMMIT')
      return {gold,loot,characters}
    }catch(error){db.exec('ROLLBACK');throw error}
  })
  app.post<{Params:Campaign,Body:TreasuryInput}>(path,(req,res)=>{
    if(!validTransaction(req.body))return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      const status=book(db,req.params.campaign,req.body)
      db.exec('COMMIT')
      return res.code(status).send()
    }catch(error){db.exec('ROLLBACK');throw error}
  })
}
