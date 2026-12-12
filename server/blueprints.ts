import {insertClassReferences} from './class-profiles.ts'
import {randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance} from 'fastify'
import {catalog,parseAnyBlueprint,parseUniqueJson,MAX_BLUEPRINT_V2_BYTES,type AnyBlueprint} from '../shared/blueprint.ts'

function migrate(db:DatabaseSync){
  if(![14,15].includes(Number(db.prepare('PRAGMA user_version').get()?.user_version)))return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===14)db.exec(`
      CREATE TABLE campaign_blueprints (
        campaign TEXT PRIMARY KEY NOT NULL REFERENCES campaigns(id),
        request TEXT NOT NULL UNIQUE,name TEXT NOT NULL,manifest TEXT NOT NULL
      );
      PRAGMA user_version=15;`)
    if(db.prepare('PRAGMA user_version').get()?.user_version===15)db.exec(`
      CREATE TABLE blueprint_items(
        campaign TEXT NOT NULL,item TEXT NOT NULL,slug TEXT NOT NULL,
        rarity TEXT NOT NULL CHECK(rarity IN ('common','uncommon','rare')),
        value INTEGER NOT NULL CHECK(typeof(value)='integer' AND value BETWEEN 0 AND 99999),
        PRIMARY KEY(campaign,item),UNIQUE(campaign,slug),
        FOREIGN KEY(campaign,item) REFERENCES items(campaign,id)
      );
      PRAGMA user_version=16;`)
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}

export function migrateArchiveReceipts(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==26)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===26)db.exec(`
      ALTER TABLE campaign_blueprints ADD COLUMN source_digest TEXT;
      PRAGMA user_version=27;`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function migrateItemCards(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==27)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===27)db.exec(`
      CREATE TABLE blueprint_item_cards(
        campaign TEXT NOT NULL,item TEXT NOT NULL,card TEXT NOT NULL CHECK(json_valid(card)),
        PRIMARY KEY(campaign,item),FOREIGN KEY(campaign,item) REFERENCES items(campaign,id)
      );
      PRAGMA user_version=28;`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function archiveReceipt(db:DatabaseSync,digest:string){
  return db.prepare('SELECT campaign,name FROM campaign_blueprints WHERE source_digest=? ORDER BY rowid LIMIT 1').get(digest)
}

export function materialize(db:DatabaseSync,name:string,request:string,plan:AnyBlueprint,sourceDigest:string|null=null){
  const manifest=JSON.stringify(plan)
  db.exec('BEGIN IMMEDIATE')
  try{
    if(sourceDigest!==null){
      const receipt=archiveReceipt(db,sourceDigest)
      const conflict=db.prepare('SELECT 1 FROM campaign_blueprints WHERE source_digest IS NOT NULL AND (manifest=? OR name=?)').get(manifest,name)
      if(receipt||conflict){
        db.exec('COMMIT')
        return receipt?.name===name?String(receipt.campaign):null
      }
    }
    const prior=db.prepare('SELECT campaign,name,manifest,source_digest FROM campaign_blueprints WHERE request=?').get(request)
    if(prior){
      db.exec('COMMIT')
      return prior.name===name && prior.manifest===manifest && prior.source_digest===sourceDigest?String(prior.campaign):null
    }
    const campaign=randomUUID()
    db.prepare('INSERT INTO campaigns(id,name) VALUES(?,?)').run(campaign,name)
    const ids=new Map<string,string>()
    const item=db.prepare('INSERT INTO items(id,campaign,request,name,description) VALUES(?,?,?,?,?)')
    const detail=db.prepare('INSERT INTO blueprint_items(campaign,item,slug,rarity,value) VALUES(?,?,?,?,?)')
    const cards=db.prepare('INSERT INTO blueprint_item_cards(campaign,item,card) VALUES(?,?,?)')
    if(plan.version===1){
      for(const entry of plan.items){
        const id=randomUUID()
        item.run(id,campaign,randomUUID(),catalog[entry].name,catalog[entry].description)
        ids.set(entry,id)
      }
    }else{
      for(const entry of plan.items){
        const id=randomUUID()
        item.run(id,campaign,randomUUID(),entry.name,'')
        if('prices' in entry)cards.run(campaign,id,JSON.stringify(entry))
        else detail.run(campaign,id,entry.id,entry.rarity,entry.value)
        ids.set(entry.id,id)
      }
    }
    const recipe=db.prepare(`INSERT INTO shop_services(id,campaign,kind,input,quantity,output,price,open)
      VALUES(?,?,'craft',?,?,?,?,?)`)
    for(const r of plan.recipes)recipe.run(randomUUID(),campaign,ids.get(r.input)!,r.quantity,ids.get(r.output)!,r.fee,sourceDigest===null?1:0)
    if(plan.version===4)insertClassReferences(db,campaign,plan.classes,plan.specializations)
    db.prepare('INSERT INTO campaign_blueprints(campaign,request,name,manifest,source_digest) VALUES(?,?,?,?,?)').run(campaign,request,name,manifest,sourceDigest)
    db.exec('COMMIT')
    return campaign
  }catch(e){db.exec('ROLLBACK');throw e}
}

function hasFields(body:unknown,fields:string[]):body is Record<string,unknown>{
  return !!body && typeof body==='object' && !Array.isArray(body) &&
    Object.keys(body).length===fields.length && fields.every(key=>Object.hasOwn(body,key))
}
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
export function blueprints(app:FastifyInstance,db:DatabaseSync){
  migrate(db)
  // Preserve duplicate-key evidence in both the transport envelope and the manifest.
  app.register(async routes=>{
    routes.removeContentTypeParser('application/json')
    routes.addContentTypeParser('application/json',{parseAs:'string'},(_req,raw,done)=>{
      try{done(null,parseUniqueJson(String(raw)))}catch{done(Object.assign(new Error('Ungültiges JSON.'),{statusCode:400}))}
    })
    // A JSON envelope can encode one source byte as a six-byte Unicode escape.
    const limit={bodyLimit:6*MAX_BLUEPRINT_V2_BYTES+4096}
    routes.post('/api/dm/blueprints/export',limit,(req,res)=>{
      if(!hasFields(req.body,['source'])||typeof req.body.source!=='string')return res.code(400).send()
      try{
        const plan=parseAnyBlueprint(req.body.source)
        return plan.version>=3?res.code(400).send():plan
      }catch{return res.code(400).send()}
    })
    routes.post('/api/dm/blueprints/import',limit,(req,res)=>{
      const b=req.body
      if(!hasFields(b,['source','name','requestId'])||typeof b.source!=='string'||typeof b.name!=='string'||
        !b.name.trim()||b.name.trim().length>100||typeof b.requestId!=='string'||!uuid.test(b.requestId))return res.code(400).send()
      let plan:AnyBlueprint
      try{plan=parseAnyBlueprint(b.source)}catch{return res.code(400).send()}
      if(plan.version>=3)return res.code(400).send()
      const id=materialize(db,b.name.trim(),b.requestId,plan)
      return id?{id}:res.code(409).send()
    })
    routes.get<{Params:{campaign:string}}>('/api/dm/campaigns/:campaign/blueprint',(req,res)=>{
      const row=db.prepare('SELECT manifest FROM campaign_blueprints WHERE campaign=?').get(req.params.campaign)
      return row?parseAnyBlueprint(String(row.manifest)):res.code(404).send()
    })
  })
}
