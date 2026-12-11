import {createHash,randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance} from 'fastify'

type Content={title:string,text:string,status:'open'|'done'}
type Create={action:'create',requestId:string}&Content
type Change={id:string,revision:number,requestId:string}
type Command=Create|({action:'save'}&Change&Content)|({action:'publish'|'revoke'}&Change)

function migrate(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==19)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===19)db.exec(`
      CREATE TABLE quests(
        id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),
        title TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('open','done')),
        revision INTEGER NOT NULL CHECK(revision>=1),
        published_title TEXT,published_body TEXT,published_status TEXT CHECK(published_status IN ('open','done')),
        UNIQUE(campaign,id),
        CHECK((published_title IS NULL)=(published_body IS NULL) AND (published_title IS NULL)=(published_status IS NULL))
      );
      CREATE TABLE quest_requests(
        campaign TEXT NOT NULL,request TEXT NOT NULL,payload TEXT NOT NULL,quest TEXT NOT NULL,
        PRIMARY KEY(campaign,request),FOREIGN KEY(campaign,quest) REFERENCES quests(campaign,id)
      );
      PRAGMA user_version=20;`)
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}

export function publishedQuests(db:DatabaseSync,campaign:string){
  return db.prepare(`SELECT id,published_title AS title,published_body AS text,published_status AS status
    FROM quests WHERE campaign=? AND published_title IS NOT NULL ORDER BY rowid`).all(campaign)
}

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)
function valid(b:Command){
  if(!b||!uuid(b.requestId))return false
  let keys:string[]=['action','requestId']
  if(b.action!=='create'){
    if(!uuid(b.id)||!Number.isSafeInteger(b.revision)||b.revision<1)return false
    keys.push('id','revision')
  }
  if(b.action==='create'||b.action==='save'){
    if(typeof b.title!=='string'||!b.title.trim()||b.title.length>100||typeof b.text!=='string'||b.text.length>4000||
      (b.status!=='open'&&b.status!=='done'))return false
    keys.push('title','text','status')
  }else if(b.action!=='publish'&&b.action!=='revoke')return false
  return Object.keys(b).every(key=>keys.includes(key))
}
type Result={status:number,id?:string}
function apply(db:DatabaseSync,campaign:string,b:Command):Result{
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return {status:404}
  const payload=createHash('sha256').update(JSON.stringify(b,Object.keys(b).sort())).digest('hex')
  const receipt=db.prepare('SELECT payload,quest FROM quest_requests WHERE campaign=? AND request=?').get(campaign,b.requestId)
  if(receipt)return receipt.payload===payload?{status:200,id:String(receipt.quest)}:{status:409}
  const id=b.action==='create'?randomUUID():b.id
  if(b.action==='create'){
    db.prepare('INSERT INTO quests(id,campaign,title,body,status,revision) VALUES(?,?,?,?,?,1)').run(id,campaign,b.title.trim(),b.text,b.status)
  }else{
    const current=db.prepare('SELECT revision,body FROM quests WHERE campaign=? AND id=?').get(campaign,id)
    if(!current)return {status:404}
    if(current.revision!==b.revision)return {status:409}
    if(b.action==='save'){
      db.prepare('UPDATE quests SET title=?,body=?,status=?,revision=revision+1 WHERE campaign=? AND id=?')
        .run(b.title.trim(),b.text,b.status,campaign,id)
    }else if(b.action==='publish'){
      if(!String(current.body).trim())return {status:400}
      db.prepare(`UPDATE quests SET published_title=title,published_body=body,published_status=status,
        revision=revision+1 WHERE campaign=? AND id=?`).run(campaign,id)
    }else{
      db.prepare(`UPDATE quests SET published_title=NULL,published_body=NULL,published_status=NULL,
        revision=revision+1 WHERE campaign=? AND id=?`).run(campaign,id)
    }
  }
  db.prepare('INSERT INTO quest_requests(campaign,request,payload,quest) VALUES(?,?,?,?)').run(campaign,b.requestId,payload,id)
  return {status:200,id}
}

export function quests(app:FastifyInstance,db:DatabaseSync){
  migrate(db)
  const url='/api/dm/campaigns/:campaign/quests'
  type Params={campaign:string}
  app.get<{Params:Params}>(url,(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare(`SELECT id,title,body AS text,status,revision,published_title,published_body,published_status
      FROM quests WHERE campaign=? ORDER BY rowid`).all(campaign)
    return {quests:rows.map(({published_title,published_body,published_status,...draft})=>({...draft,
      published:published_title===null?null:{title:published_title,text:published_body,status:published_status}}))}
  })
  app.post<{Params:Params,Body:Command}>(url,{bodyLimit:32768},(req,res)=>{
    if(!valid(req.body))return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    let result:Result
    try{
      result=apply(db,req.params.campaign,req.body)
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
    return res.code(result.status).send(result.id?{id:result.id}:undefined)
  })
}
