import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'

export const handoutSchema = `CREATE TABLE handouts (
  campaign TEXT PRIMARY KEY REFERENCES campaigns(id),
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  published_title TEXT,
  published_body TEXT,
  CHECK((published_title IS NULL) = (published_body IS NULL))
);`

export type PublishedText = {title:string,text:string}
type Draft = PublishedText & {revision:number,published:PublishedText|null}
type Command = {action:'save'|'publish'|'revoke',revision:number,title?:string,text?:string}

export function readPublished(db:DatabaseSync,campaign:string):PublishedText|null {
  const row=db.prepare(`SELECT published_title AS title,published_body AS text
    FROM handouts WHERE campaign=? AND published_title IS NOT NULL`).get(campaign)
  return row?{title:String(row.title),text:String(row.text)}:null
}

function readDraft(db:DatabaseSync,campaign:string):Draft {
  const row=db.prepare('SELECT title,body,revision,published_title,published_body FROM handouts WHERE campaign=?').get(campaign)
  if(!row)return {title:'',text:'',revision:0,published:null}
  return {
    title:String(row.title),text:String(row.body),revision:Number(row.revision),
    published:row.published_title===null?null:{title:String(row.published_title),text:String(row.published_body)}
  }
}

function mutate(db:DatabaseSync,campaign:string,body:Command) {
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return {status:404}
  const current=readDraft(db,campaign)
  if(!body||!Number.isSafeInteger(body.revision)||body.revision<0)return {status:400}
  if(body.revision!==current.revision)return {status:409}
  switch(body.action){
    case 'save':
    case 'publish': {
      if(typeof body.title!=='string'||typeof body.text!=='string'||body.title.length>100||body.text.length>4000)return {status:400}
      const title=body.title.trim(),text=body.text.replace(/\r\n?/g,'\n')
      if(body.action==='save'){
        current.title=title
        current.text=text
      }else{
        if(!title||!text.trim())return {status:400}
        if(title!==current.title||text!==current.text)return {status:409}
        current.published={title,text}
      }
      break
    }
    case 'revoke':
      current.published=null
      break
    default:
      return {status:400}
  }
  current.revision++
  db.prepare(`INSERT INTO handouts(campaign,title,body,revision,published_title,published_body) VALUES (?,?,?,?,?,?)
    ON CONFLICT(campaign) DO UPDATE SET title=excluded.title,body=excluded.body,revision=excluded.revision,
    published_title=excluded.published_title,published_body=excluded.published_body`).run(
    campaign,current.title,current.text,current.revision,current.published?.title??null,current.published?.text??null)
  return {status:200,draft:current}
}

export function handouts(app:FastifyInstance,db:DatabaseSync) {
  const url='/api/dm/campaigns/:campaign/handout'
  app.get<{Params:{campaign:string}}>(url,(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    return readDraft(db,campaign)
  })
  app.post<{Params:{campaign:string},Body:Command}>(url,{bodyLimit:24576},(req,res)=>{
    db.exec('BEGIN IMMEDIATE')
    let result
    try{
      result=mutate(db,req.params.campaign,req.body)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    return res.code(result.status).send(result.draft)
  })
}
