import type {NpcReference} from '../shared/npc-reference.ts'
import {createHash,randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance} from 'fastify'

type Params={campaign:string}
type Command={requestId:string,name:string,role:string,note:string,id?:string,revision?:number}
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export const npcSchema=`
  CREATE TABLE npcs(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),
    name TEXT NOT NULL,role TEXT NOT NULL,note TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>=1));
  CREATE INDEX npcs_campaign ON npcs(campaign,name);
  CREATE TABLE npc_requests(campaign TEXT NOT NULL REFERENCES campaigns(id),request TEXT NOT NULL,
    fingerprint TEXT NOT NULL,npc TEXT NOT NULL REFERENCES npcs(id),revision INTEGER NOT NULL,
    PRIMARY KEY(campaign,request));`

function valid(b:Command){
  if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.requestId!=='string'||!uuid.test(b.requestId))return false
  if(typeof b.name!=='string'||!b.name.trim()||b.name.length>100||
     typeof b.role!=='string'||b.role.length>100||typeof b.note!=='string'||b.note.length>4000)return false
  if(Object.keys(b).some(k=>!['requestId','name','role','note','id','revision'].includes(k)))return false
  return b.id===undefined?b.revision===undefined:
    typeof b.id==='string'&&uuid.test(b.id)&&Number.isSafeInteger(b.revision)&&b.revision!>=1
}
function change(db:DatabaseSync,campaign:string,b:Command){
  const fingerprint=createHash('sha256').update(JSON.stringify([b.id??null,b.revision??null,b.name,b.role,b.note])).digest('hex')
  const prior=db.prepare('SELECT fingerprint,npc AS id,revision FROM npc_requests WHERE campaign=? AND request=?').get(campaign,b.requestId)
  if(prior)return prior.fingerprint===fingerprint?{status:200,body:{id:prior.id,revision:prior.revision}}:{status:409}
  const id=b.id??randomUUID(),revision=(b.revision??0)+1
  if(b.id){
    const current=db.prepare('SELECT revision FROM npcs WHERE campaign=? AND id=?').get(campaign,id)
    if(!current)return {status:404}
    if(current.revision!==b.revision)return {status:409}
    db.prepare('UPDATE npcs SET name=?,role=?,note=?,revision=? WHERE campaign=? AND id=?')
      .run(b.name.trim(),b.role.trim(),b.note,revision,campaign,id)
  }else db.prepare('INSERT INTO npcs(id,campaign,name,role,note,revision) VALUES(?,?,?,?,?,?)')
    .run(id,campaign,b.name.trim(),b.role.trim(),b.note,revision)
  db.prepare('INSERT INTO npc_requests(campaign,request,fingerprint,npc,revision) VALUES(?,?,?,?,?)')
    .run(campaign,b.requestId,fingerprint,id,revision)
  return {status:200,body:{id,revision}}
}
export function npcs(app:FastifyInstance,db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version===18){
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare('PRAGMA user_version').get()?.user_version===18){
        db.exec(npcSchema)
        db.exec('PRAGMA user_version=19')
      }
      db.exec('COMMIT')
    }
    catch(error){db.exec('ROLLBACK');throw error}
  }
  const url='/api/dm/campaigns/:campaign/npcs'
  const exists=(id:string)=>db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id)
  app.get<{Params:Params}>(url,(req,res)=>{
    if(!exists(req.params.campaign))return res.code(404).send()
    return {npcs:db.prepare(`
      SELECT n.id,n.name,n.role,n.note,n.revision,s.content FROM npcs n
      LEFT JOIN npc_import_sources s ON s.npc=n.id AND s.campaign=n.campaign
      WHERE n.campaign=? ORDER BY n.name COLLATE NOCASE,n.id
    `).all(req.params.campaign).map(({content,...row})=>({...row,
      ...(typeof content==='string'?{reference:JSON.parse(content) as NpcReference}:{})}))}
  })
  app.get<{Params:Params & {requestId:string}}>(url+'/requests/:requestId',(req,res)=>{
    res.header('Cache-Control','no-store')
    const receipt=db.prepare('SELECT npc AS id,revision FROM npc_requests WHERE campaign=? AND request=?').get(req.params.campaign,req.params.requestId)
    return receipt??res.code(404).send()
  })
  app.post<{Params:Params,Body:Command}>(url,{bodyLimit:32768},(req,res)=>{
    if(!exists(req.params.campaign))return res.code(404).send()
    if(!valid(req.body))return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=change(db,req.params.campaign,req.body)
      db.exec('COMMIT')
      return res.code(result.status).send(result.body)
    }catch(error){db.exec('ROLLBACK');throw error}
  })
}
