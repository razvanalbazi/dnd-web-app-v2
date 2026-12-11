import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'

type Campaign = {campaign:string}
type TemplateInput = {requestId:string, name:string, description:string}
type GrantInput = {requestId:string, itemId:string, characterId:string, quantity:number}

function migrate(db:DatabaseSync) {
  if(db.prepare('PRAGMA user_version').get()?.user_version!==6)return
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
    db.exec('COMMIT')
  } catch(error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function inventoryFor(db:DatabaseSync,characterId:string) {
  return db.prepare(`SELECT i.id,i.name,i.description,SUM(g.quantity) AS quantity
    FROM inventory_grants g JOIN items i ON i.id=g.item AND i.campaign=g.campaign
    WHERE g.character=? GROUP BY i.id ORDER BY i.name COLLATE NOCASE,i.id`).all(characterId)
}

const uuid = (value:unknown):value is string => typeof value==='string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)

export function inventory(app:FastifyInstance,db:DatabaseSync) {
  migrate(db)
  const path='/api/dm/campaigns/:campaign'
  const exists=(campaign:string)=>db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign)
  app.get<{Params:Campaign}>(path+'/items',(req,res)=>{
    if(!exists(req.params.campaign))return res.code(404).send()
    const items=db.prepare('SELECT id,name,description FROM items WHERE campaign=? ORDER BY name COLLATE NOCASE,id').all(req.params.campaign)
    return {items}
  })
  app.post<{Params:Campaign,Body:TemplateInput}>(path+'/items',{bodyLimit:8192},(req,res)=>{
    const {campaign}=req.params,b=req.body
    if(!uuid(b?.requestId) || typeof b.name!=='string' || !b.name.trim() || b.name.trim().length>100 ||
       typeof b.description!=='string' || b.description.length>1000)return res.code(400).send()
    const name=b.name.trim(),description=b.description.trim()
    db.exec('BEGIN IMMEDIATE')
    try {
      const item=db.prepare(`INSERT INTO items(id,campaign,request,name,description)
        SELECT ?,id,?,?,? FROM campaigns WHERE id=?
        ON CONFLICT(campaign,request) DO NOTHING RETURNING id`)
        .get(randomUUID(),b.requestId,name,description,campaign)
      const old=item?undefined:db.prepare('SELECT id,name,description FROM items WHERE campaign=? AND request=?').get(campaign,b.requestId)
      db.exec('COMMIT')
      if(item)return {id:item.id}
      if(!old)return res.code(404).send()
      return old.name===name && old.description===description?{id:old.id}:res.code(409).send()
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
