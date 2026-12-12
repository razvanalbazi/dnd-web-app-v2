import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {sourceItemId} from '../shared/blueprint-item.ts'
import {readSceneLoot,type SceneLoot} from '../shared/scene-loot.ts'
import {STORY_LIBRARY_SCHEMA_VERSION} from './story-library.ts'

export const SCENE_LOOT_SCHEMA_VERSION=46
type Allocation={characterId:string,itemId:string,quantity:number}
type Award={requestId:string,allocations:Allocation[]}

export function migrateSceneLoot(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==STORY_LIBRARY_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===STORY_LIBRARY_SCHEMA_VERSION)db.exec(`
      CREATE TABLE scene_loot_sources(
        campaign TEXT NOT NULL, scene_id TEXT NOT NULL, content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,scene_id), FOREIGN KEY(campaign,scene_id) REFERENCES scene_import_sources(campaign,source_id)
      );
      CREATE TABLE scene_loot_finds(
        campaign TEXT NOT NULL, find_id TEXT NOT NULL, scene_id TEXT NOT NULL, PRIMARY KEY(campaign,find_id),
        FOREIGN KEY(campaign,scene_id) REFERENCES scene_loot_sources(campaign,scene_id)
      );
      CREATE TABLE scene_loot_awards(
        campaign TEXT NOT NULL, find_id TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
        PRIMARY KEY(campaign,find_id), UNIQUE(campaign,request_id),
        FOREIGN KEY(campaign,find_id) REFERENCES scene_loot_finds(campaign,find_id)
      );
      CREATE TABLE scene_loot_allocations(
        campaign TEXT NOT NULL, find_id TEXT NOT NULL, grant_id TEXT NOT NULL,
        PRIMARY KEY(campaign,grant_id), FOREIGN KEY(campaign,find_id) REFERENCES scene_loot_awards(campaign,find_id),
        FOREIGN KEY(campaign,grant_id) REFERENCES inventory_grants(campaign,request)
      );
      PRAGMA user_version=${SCENE_LOOT_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

function itemReference(db:DatabaseSync){
  const statement=db.prepare("SELECT item FROM blueprint_item_cards WHERE campaign=? AND json_extract(card,'$.id')=? LIMIT 2")
  return (campaign:string,source:string)=>{
    const rows=statement.all(campaign,source)
    return rows.length===1?String(rows[0].item):null
  }
}

export function lootImportBatch(db:DatabaseSync,campaign:string,scenes:SceneLoot[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const exists=db.prepare('SELECT 1 FROM scene_import_sources WHERE campaign=? AND source_id=?')
    const prior=db.prepare('SELECT content FROM scene_loot_sources WHERE campaign=? AND scene_id=?')
    const findSource=db.prepare('SELECT scene_id FROM scene_loot_finds WHERE campaign=? AND find_id=?')
    const item=itemReference(db)
    const pending:SceneLoot[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const scene of scenes){
      if(!exists.get(campaign,scene.sceneId)||scene.finds.some(find=>{
        const linked=findSource.get(campaign,find.id)
        return (linked&&linked.scene_id!==scene.sceneId)||find.itemIds.some(ref=>item(campaign,ref)===null)
      })){
        conflicts.push(scene.sceneId);continue
      }
      const saved=prior.get(campaign,scene.sceneId)
      if(!saved)pending.push(scene)
      else if(saved.content===JSON.stringify(scene))unchanged++
      else conflicts.push(scene.sceneId)
    }
    const capacity=db.prepare('SELECT count(*) AS count,coalesce(sum(length(CAST(content AS BLOB))),0) AS size FROM scene_loot_sources WHERE campaign=?').get(campaign)
    if(pending.length+Number(capacity?.count)>256||pending.reduce((n,scene)=>n+Buffer.byteLength(JSON.stringify(scene)),Number(capacity?.size))>6*1024*1024){
      conflicts.push('Bibliotheksgrenze erreicht')
    }
    if(confirm&&!conflicts.length){
      const insert=db.prepare('INSERT INTO scene_loot_sources VALUES(?,?,?)')
      const find=db.prepare('INSERT INTO scene_loot_finds VALUES(?,?,?)')
      for(const scene of pending){
        insert.run(campaign,scene.sceneId,JSON.stringify(scene))
        for(const entry of scene.finds)find.run(campaign,entry.id,scene.sceneId)
      }
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(db.isTransaction&&confirm)db.exec('ROLLBACK')}
}

function allocationsOf(body:Award){
  if(!body||Object.keys(body).length!==2||typeof body.requestId!=='string'||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.requestId)||
    !Array.isArray(body.allocations)||!body.allocations.length||body.allocations.length>24)return null
  const pairs=new Set<string>()
  const rows:Allocation[]=[]
  for(const row of body.allocations){
    if(!row||Object.keys(row).length!==3||!sourceItemId(row.characterId)||!sourceItemId(row.itemId)||
      !Number.isSafeInteger(row.quantity)||row.quantity<1||row.quantity>9999)return null
    const key=row.characterId+':'+row.itemId
    if(pairs.has(key))return null
    pairs.add(key)
    rows.push({characterId:row.characterId,itemId:row.itemId,quantity:row.quantity})
  }
  const key=(row:Allocation)=>row.characterId+':'+row.itemId
  return rows.sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0)
}

export function lootLibrary(app:FastifyInstance,db:DatabaseSync){
  const url='/api/dm/campaigns/:campaign/loot-library'
  type Campaign={campaign:string}
  app.get<{Params:Campaign}>(url,(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare(`SELECT l.content,json_extract(s.content,'$.title') AS title FROM scene_loot_sources l
      JOIN scene_import_sources s ON s.campaign=l.campaign AND s.source_id=l.scene_id
      WHERE l.campaign=? ORDER BY json_extract(s.content,'$.order'),l.scene_id`).all(campaign)
    const awards=db.prepare('SELECT find_id,payload FROM scene_loot_awards WHERE campaign=?').all(campaign)
    const cards=db.prepare("SELECT json_extract(card,'$.id') AS id,json_extract(card,'$.name') AS name FROM blueprint_item_cards WHERE campaign=?").all(campaign)
    return {scenes:rows.map(row=>({...JSON.parse(String(row.content)) as SceneLoot,title:String(row.title)})),
      claimed:awards.map(row=>String(row.find_id)),awards:awards.map(row=>({find:String(row.find_id),allocations:JSON.parse(String(row.payload)) as Allocation[]})),cards}
  })
  app.post<{Params:Campaign&{find:string},Body:Award}>(url+'/:find/award',{bodyLimit:8192},(req,res)=>{
    const {campaign,find}=req.params,rows=allocationsOf(req.body)
    if(!rows)return res.code(400).send()
    const payload=JSON.stringify(rows),request=req.body.requestId
    db.exec('BEGIN IMMEDIATE')
    try{
      const prior=db.prepare('SELECT payload,find_id,request_id FROM scene_loot_awards WHERE campaign=? AND (find_id=? OR request_id=?)')
        .all(campaign,find,request)
      if(prior.length){
        const stored=prior.length===1&&prior[0].find_id===find
          ?allocationsOf({requestId:String(prior[0].request_id),allocations:JSON.parse(String(prior[0].payload))})
          :null
        return stored&&JSON.stringify(stored)===payload?res.code(204).send():res.code(409).send()
      }
      const linked=db.prepare(`SELECT l.content FROM scene_loot_finds f JOIN scene_loot_sources l
        ON l.campaign=f.campaign AND l.scene_id=f.scene_id WHERE f.campaign=? AND f.find_id=?`).get(campaign,find)
      const allowed=linked?(JSON.parse(String(linked.content)) as SceneLoot).finds.find(entry=>entry.id===find):null
      if(!allowed)return res.code(404).send()
      const item=itemReference(db),character=db.prepare('SELECT 1 FROM characters WHERE campaign=? AND id=?')
      const grants=rows.map(row=>({...row,internal:allowed.itemIds.includes(row.itemId)?item(campaign,row.itemId):null}))
      if(grants.some(row=>!row.internal||!character.get(campaign,row.characterId)))return res.code(422).send()
      const grant=db.prepare('INSERT INTO inventory_grants(campaign,request,character,item,quantity) VALUES(?,?,?,?,?)')
      const allocate=db.prepare('INSERT INTO scene_loot_allocations VALUES(?,?,?)')
      db.prepare('INSERT INTO scene_loot_awards VALUES(?,?,?,?)').run(campaign,find,request,payload)
      for(const row of grants){
        const id=randomUUID()
        grant.run(campaign,id,row.characterId,row.internal!,row.quantity)
        allocate.run(campaign,find,id)
      }
      db.exec('COMMIT')
      return res.code(204).send()
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
}

export function verifyLootBackup(db:DatabaseSync){
  const item=itemReference(db)
  const sources=db.prepare('SELECT campaign,scene_id,content FROM scene_loot_sources')
  const finds=db.prepare('SELECT find_id FROM scene_loot_finds WHERE campaign=? AND scene_id=?')
  const awards=db.prepare('SELECT request_id,payload FROM scene_loot_awards WHERE campaign=? AND find_id=?')
  const inventory=db.prepare(`SELECT g.character,g.item,g.quantity FROM scene_loot_allocations a
    JOIN inventory_grants g ON g.campaign=a.campaign AND g.request=a.grant_id WHERE a.campaign=? AND a.find_id=?`)
  if(db.prepare('SELECT 1 FROM scene_loot_sources GROUP BY campaign HAVING count(*)>256 OR sum(length(CAST(content AS BLOB)))>6291456 LIMIT 1').get()){
    throw Error('Fundbibliothek überschreitet das Sicherungsbudget.')
  }
  for(const row of sources.iterate()){
    const campaign=String(row.campaign),scene=readSceneLoot([JSON.parse(String(row.content))])[0]
    const linked=finds.all(campaign,scene.sceneId).map(row=>String(row.find_id))
    if(row.scene_id!==scene.sceneId||linked.length!==scene.finds.length)throw Error('Ungültige Fundbibliothek in der Sicherung.')
    for(const entry of scene.finds){
      if(!linked.includes(entry.id)||entry.itemIds.some(ref=>item(campaign,ref)===null))throw Error('Ungültiger Fundverweis in der Sicherung.')
      const award=awards.get(campaign,entry.id)
      if(!award)continue
      const allocations=allocationsOf({requestId:String(award.request_id),allocations:JSON.parse(String(award.payload))})
      const grants=inventory.all(campaign,entry.id)
      if(!allocations||grants.length!==allocations.length||allocations.some(row=>!entry.itemIds.includes(row.itemId)||
        !grants.some(grant=>grant.character===row.characterId&&grant.item===item(campaign,row.itemId)&&grant.quantity===row.quantity))){
        throw Error('Ungültige Fundverteilung in der Sicherung.')
      }
    }
  }
}
