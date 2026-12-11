import {randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance} from 'fastify'
import {catalog,parseBlueprint,parseUniqueJson,type Blueprint,type ItemKind} from '../shared/blueprint.ts'

function migrate(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==14)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===14)db.exec(`
      CREATE TABLE campaign_blueprints (
        campaign TEXT PRIMARY KEY NOT NULL REFERENCES campaigns(id),
        request TEXT NOT NULL UNIQUE,name TEXT NOT NULL,manifest TEXT NOT NULL
      );
      PRAGMA user_version=15;`)
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}

function materialize(db:DatabaseSync,name:string,request:string,plan:Blueprint){
  const manifest=JSON.stringify(plan)
  db.exec('BEGIN IMMEDIATE')
  try{
    const prior=db.prepare('SELECT campaign,name,manifest FROM campaign_blueprints WHERE request=?').get(request)
    if(prior){
      db.exec('COMMIT')
      return prior.name===name && prior.manifest===manifest?String(prior.campaign):null
    }
    const campaign=randomUUID()
    db.prepare('INSERT INTO campaigns(id,name) VALUES(?,?)').run(campaign,name)
    const ids=new Map<ItemKind,string>()
    const item=db.prepare('INSERT INTO items(id,campaign,request,name,description) VALUES(?,?,?,?,?)')
    for(const key of plan.items){
      const id=randomUUID()
      item.run(id,campaign,randomUUID(),catalog[key].name,catalog[key].description)
      ids.set(key,id)
    }
    const recipe=db.prepare(`INSERT INTO shop_services(id,campaign,kind,input,quantity,output,price)
      VALUES(?,?,'craft',?,?,?,?)`)
    for(const r of plan.recipes)recipe.run(randomUUID(),campaign,ids.get(r.input)!,r.quantity,ids.get(r.output)!,r.fee)
    db.prepare('INSERT INTO campaign_blueprints(campaign,request,name,manifest) VALUES(?,?,?,?)').run(campaign,request,name,manifest)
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
    const limit={bodyLimit:32768}
    routes.post('/api/dm/blueprints/export',limit,(req,res)=>{
      if(!hasFields(req.body,['source'])||typeof req.body.source!=='string')return res.code(400).send()
      try{return parseBlueprint(req.body.source)}catch{return res.code(400).send()}
    })
    routes.post('/api/dm/blueprints/import',limit,(req,res)=>{
      const b=req.body
      if(!hasFields(b,['source','name','requestId'])||typeof b.source!=='string'||typeof b.name!=='string'||
        !b.name.trim()||b.name.trim().length>100||typeof b.requestId!=='string'||!uuid.test(b.requestId))return res.code(400).send()
      let plan:Blueprint
      try{plan=parseBlueprint(b.source)}catch{return res.code(400).send()}
      const id=materialize(db,b.name.trim(),b.requestId,plan)
      return id?{id}:res.code(409).send()
    })
    routes.get<{Params:{campaign:string}}>('/api/dm/campaigns/:campaign/blueprint',(req,res)=>{
      const row=db.prepare('SELECT manifest FROM campaign_blueprints WHERE campaign=?').get(req.params.campaign)
      return row?parseBlueprint(String(row.manifest)):res.code(404).send()
    })
  })
}
