import {randomUUID} from 'node:crypto'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'

function migrate(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==20)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===20)db.exec(`
      CREATE TABLE chronicle_entries(
        seq INTEGER PRIMARY KEY,id TEXT NOT NULL UNIQUE,campaign TEXT NOT NULL REFERENCES campaigns(id),
        request TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,created_at INTEGER NOT NULL,
        UNIQUE(campaign,request)
      );
      CREATE INDEX chronicle_campaign_seq ON chronicle_entries(campaign,seq);
      PRAGMA user_version=21;`)
    db.exec('COMMIT')
  }catch(error){db.exec('ROLLBACK');throw error}
}

const sources={
  item:{source:'Gegenstände',table:'items',label:'name',content:'description'},
  class:{source:'Klassenprofile',table:'class_profiles',label:"name || CASE WHEN specialization='' THEN '' ELSE ' · ' || specialization END",content:'specialization'},
  npc:{source:'NSCs',table:'npcs',label:'name',content:"role || ' ' || note"},
  quest:{source:'Quests',table:'quests',label:'title',content:'body'}
} as const
const detailFields={
  item:[['Beschreibung','description']],
  class:[['Klassenname','name'],['Spezialisierung','specialization']],
  npc:[['Rolle','role'],['Notiz','note']],
  quest:[['Text','body'],['Status',"CASE status WHEN 'open' THEN 'Offen' WHEN 'done' THEN 'Erledigt' END"]]
} as const
type Kind=keyof typeof sources
const kinds=Object.keys(sources) as Kind[]
function fold(value:string){return value.normalize('NFC').toLocaleLowerCase('de').replaceAll('ß','ss')}
function numberParam(value:unknown,defaultValue:number,min:number,max:number){
  if(value===undefined)return defaultValue
  if(typeof value!=='string'||!/^\d{1,16}$/.test(value))return NaN
  const n=Number(value)
  return Number.isSafeInteger(n)&&n>=min&&n<=max?n:NaN
}
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v)
type Params={campaign:string}
type Query=Record<string,unknown>
type Entry={requestId:string,title:string,text:string}
export function campaignBook(app:FastifyInstance,db:DatabaseSync){
  migrate(db)
  db.function('book_fold',{deterministic:true},v=>fold(String(v)))
  const base='/api/dm/campaigns/:campaign/'
  const exists=(id:string)=>db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id)
  app.post<{Params:Params,Body:Entry}>(base+'chronicle',{bodyLimit:32768},(req,res)=>{
    const {campaign}=req.params,b=req.body
    if(!uuid(b?.requestId)||typeof b.title!=='string'||b.title.length>100||!b.title.trim()||
      typeof b.text!=='string'||b.text.length>4000||!b.text.trim()||Object.keys(b).length!==3)return res.code(400).send()
    const title=b.title.trim()
    db.exec('BEGIN IMMEDIATE')
    try{
      db.prepare(`INSERT INTO chronicle_entries(id,campaign,request,title,body,created_at)
        SELECT ?,id,?,?,?,? FROM campaigns WHERE id=? ON CONFLICT(campaign,request) DO NOTHING`)
        .run(randomUUID(),b.requestId,title,b.text,Date.now(),campaign)
      const row=db.prepare('SELECT id,title,body FROM chronicle_entries WHERE campaign=? AND request=?').get(campaign,b.requestId)
      db.exec('COMMIT')
      if(!row)return res.code(404).send()
      return row.title===title&&row.body===b.text?{id:row.id}:res.code(409).send()
    }catch(error){db.exec('ROLLBACK');throw error}
  })
  app.get<{Params:Params,Querystring:Query}>(base+'chronicle',(req,res)=>{
    const {campaign}=req.params,q=req.query
    const limit=numberParam(q.limit,20,1,50)
    const before=numberParam(q.before,Number.MAX_SAFE_INTEGER,1,Number.MAX_SAFE_INTEGER)
    if(Object.keys(q).some(k=>k!=='limit'&&k!=='before')||!Number.isFinite(limit)||!Number.isFinite(before))return res.code(400).send()
    if(!exists(campaign))return res.code(404).send()
    const rows=db.prepare(`SELECT seq,id,title,body AS text,created_at AS createdAt FROM chronicle_entries
      WHERE campaign=? AND seq<? ORDER BY seq DESC LIMIT ?`).all(campaign,before,limit+1)
    const page=rows.slice(0,limit)
    return {entries:page.map(({seq,...entry})=>entry),nextBefore:rows.length>limit?Number(page[page.length-1].seq):null}
  })
  app.get<{Params:Params,Querystring:Query}>(base+'compendium',(req,res)=>{
    const {campaign}=req.params,q=req.query
    const limit=numberParam(q.limit,20,1,50),offset=numberParam(q.offset,0,0,Number.MAX_SAFE_INTEGER)
    const term=q.q??'',type=q.type??'all'
    if(Object.keys(q).some(k=>!['q','type','limit','offset'].includes(k))||!Number.isFinite(limit)||!Number.isFinite(offset)||
      typeof term!=='string'||term.length>100||term.includes('\0')||typeof type!=='string'||
      (type!=='all'&&!Object.hasOwn(sources,type)))return res.code(400).send()
    if(!exists(campaign))return res.code(404).send()
    const selected=type==='all'?kinds:[type as Kind]
    const pattern='%'+fold(term.trim()).replace(/[!%_]/g,m=>'!'+m)+'%'
    const sql=selected.map(kind=>{
      const s=sources[kind]
      // Only constants from the source map become SQL identifiers or expressions.
      return `SELECT id,'${kind}' AS type,'${s.source}' AS source,${s.label} AS label
        FROM ${s.table} WHERE campaign=? AND (book_fold(${s.label}) LIKE ? ESCAPE '!' OR book_fold(${s.content}) LIKE ? ESCAPE '!')`
    }).join(' UNION ALL ')
    const args=selected.flatMap(()=>[campaign,pattern,pattern])
    const rows=db.prepare('SELECT * FROM ('+sql+') ORDER BY book_fold(label),type,id LIMIT ? OFFSET ?')
      .all(...args,limit+1,offset)
    return {results:rows.slice(0,limit),nextOffset:rows.length>limit?offset+limit:null}
  })
  app.get<{Params:Params&{kind:string,id:string}}>(base+'compendium/:kind/:id',(req,res)=>{
    const {campaign,kind,id}=req.params
    if(!Object.hasOwn(sources,kind))return res.code(404).send()
    const source=sources[kind as Kind],fields=detailFields[kind as Kind]
    const columns=fields.map(([,column],index)=>column+' AS field'+index).join(',')
    const row=db.prepare(`SELECT ${source.label} AS label,${columns} FROM ${source.table} WHERE campaign=? AND id=?`).get(campaign,id)
    if(!row)return res.code(404).send()
    return {label:String(row.label),source:source.source,fields:fields.map(([label],index)=>({label,value:String(row['field'+index])}))}
  })
}
