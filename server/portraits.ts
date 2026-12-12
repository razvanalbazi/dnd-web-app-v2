import {DM_AUTH_SCHEMA_VERSION} from './dm-auth.ts'
import {createHash,randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance,FastifyReply} from 'fastify'
import type {PortraitPng} from './png.ts'

export type ImportedPortrait=PortraitPng&{sourceId:string,classId:string,sourceHash:string}

export function migratePortraits(db:DatabaseSync){
  const current=()=>db.prepare('PRAGMA user_version').get()?.user_version
  if(current()!==29&&current()!==DM_AUTH_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    const version=current()
    const tables=Number(db.prepare("SELECT COUNT(*) AS count FROM sqlite_schema WHERE type='table' AND name IN ('campaign_media','character_portraits')").get()?.count)
    if(tables===1)throw Error('Das Porträtschema ist unvollständig.')
    if((version===29||version===DM_AUTH_SCHEMA_VERSION)&&tables===0)db.exec([
      'CREATE TABLE campaign_media(campaign TEXT NOT NULL,id TEXT NOT NULL,source_id TEXT NOT NULL,class_source TEXT NOT NULL,',
      "source_hash TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind='portrait'),width INTEGER NOT NULL,height INTEGER NOT NULL,body BLOB NOT NULL,",
      'PRIMARY KEY(campaign,id),UNIQUE(campaign,source_id),',
      'FOREIGN KEY(campaign,class_source) REFERENCES blueprint_class_sources(campaign,source_id));',
      'CREATE TABLE character_portraits(campaign TEXT NOT NULL,character TEXT NOT NULL,asset TEXT,PRIMARY KEY(campaign,character),',
      'FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),FOREIGN KEY(campaign,asset) REFERENCES campaign_media(campaign,id));',
    ].join(' '))
    if(version===29)db.exec('PRAGMA user_version=30')
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function portraitClass(db:DatabaseSync,campaign:string,classId:string){
  return db.prepare("SELECT json_extract(content,'$.name') AS name FROM blueprint_class_sources WHERE campaign=? AND source_id=?").get(campaign,classId)
}

export function storePortrait(db:DatabaseSync,campaign:string,image:ImportedPortrait){
  const created=db.prepare([
    'INSERT INTO campaign_media(campaign,id,source_id,class_source,source_hash,kind,width,height,body)',
    "VALUES(?,?,?,?,?,'portrait',?,?,?) ON CONFLICT(campaign,source_id) DO NOTHING RETURNING id"
  ].join(' ')).get(campaign,randomUUID(),image.sourceId,image.classId,image.sourceHash,image.width,image.height,image.body)
  return created??db.prepare("SELECT id FROM campaign_media WHERE campaign=? AND source_id=? AND class_source=? AND source_hash=? AND kind='portrait'")
    .get(campaign,image.sourceId,image.classId,image.sourceHash)
}

export function sendImage(res:FastifyReply,row?:{body?:unknown,mime?:unknown}){
  if(!(row?.body instanceof Uint8Array))return res.code(404).send()
  return res.type(row.mime==='image/webp'?'image/webp':'image/png').header('X-Content-Type-Options','nosniff').header('Cross-Origin-Resource-Policy','same-origin')
    .send(Buffer.from(row.body))
}

export function portraitRoutes(app:FastifyInstance,db:DatabaseSync){
  const base='/api/dm/campaigns/:campaign'
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
  type Campaign={campaign:string}
  app.get<{Params:Campaign}>(base+'/portraits',req=>({
    portraits:db.prepare([
      "SELECT m.id,m.source_id AS sourceId,json_extract(c.content,'$.name') AS className FROM campaign_media m",
      'JOIN blueprint_class_sources c ON c.campaign=m.campaign AND c.source_id=m.class_source',
      "WHERE m.campaign=? AND m.kind='portrait' ORDER BY m.source_id"
    ].join(' ')).all(req.params.campaign)
  }))
  app.get<{Params:Campaign&{id:string}}>(base+'/portraits/:id',(req,res)=>sendImage(res,
    db.prepare("SELECT body FROM campaign_media WHERE campaign=? AND id=? AND kind='portrait'").get(req.params.campaign,req.params.id)))
  app.post<{Params:Campaign&{character:string},Body:{asset:string|null,expected:string|null}}>(
    base+'/characters/:character/portrait',(req,res)=>{
      const {campaign,character}=req.params,b=req.body
      const id=(value:unknown)=>value===null||(typeof value==='string'&&uuid.test(value))
      if(!b||Object.keys(b).length!==2||!id(b.asset)||!id(b.expected))return res.code(400).send()
      db.exec('BEGIN IMMEDIATE')
      try{
        const hero=db.prepare('SELECT p.asset FROM characters h LEFT JOIN character_portraits p ON p.character=h.id AND p.campaign=h.campaign WHERE h.campaign=? AND h.id=?')
          .get(campaign,character)
        if(!hero||(b.asset&&!db.prepare("SELECT 1 FROM campaign_media WHERE campaign=? AND id=? AND kind='portrait'").get(campaign,b.asset)))return res.code(404).send()
        const current=hero.asset??null
        if(current===b.asset)return res.code(204).send()
        if(current!==b.expected)return res.code(409).send()
        db.prepare('INSERT INTO character_portraits(campaign,character,asset) VALUES(?,?,?) ON CONFLICT(campaign,character) DO UPDATE SET asset=excluded.asset')
          .run(campaign,character,b.asset)
        db.exec('COMMIT')
        return res.code(204).send()
      }finally{if(db.isTransaction)db.exec('ROLLBACK')}
    })
  app.get<{Params:{id:string}}>('/api/player/portrait/:id',(req,res)=>{
    const token=req.headers.cookie?.match(/(?:^|;\s*)player=([\w-]+)/)?.[1]??''
    return sendImage(res,db.prepare([
      'SELECT a.body FROM members m JOIN character_portraits p ON p.campaign=m.campaign AND p.character=m.character',
      'JOIN campaign_media a ON a.id=p.asset AND a.campaign=p.campaign',
      "WHERE m.session=? AND m.expires>? AND a.id=? AND a.kind='portrait'"
    ].join(' ')).get(createHash('sha256').update(token).digest('hex'),Date.now(),req.params.id))
  })
}
