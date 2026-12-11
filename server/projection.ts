import {mapDraft,mapRevision,mapRoutes,publishMap} from './map-images.ts'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import type {ServerResponse} from 'node:http'
import {randomBytes,randomUUID,createHash} from 'node:crypto'

type Mode = 'map'|'atmosphere'
const validMode = (value:unknown):value is Mode => value==='map'||value==='atmosphere'

export function migrateProjectionModes(db:DatabaseSync){
 if(db.prepare('PRAGMA user_version').get()?.user_version!==8)return
 db.exec('BEGIN IMMEDIATE')
 try{
  if(db.prepare('PRAGMA user_version').get()?.user_version===8)db.exec(`
    ALTER TABLE scenes ADD COLUMN mode TEXT NOT NULL DEFAULT 'map' CHECK(mode IN ('map','atmosphere'));
    ALTER TABLE scenes ADD COLUMN atmosphere TEXT NOT NULL DEFAULT '';
    ALTER TABLE scenes ADD COLUMN published_mode TEXT CHECK(published_mode IN ('map','atmosphere'));
    UPDATE scenes SET published_mode='map' WHERE published IS NOT NULL;
    PRAGMA user_version=9;`)
  db.exec('COMMIT')
 }catch(error){db.exec('ROLLBACK');throw error}
}

export function projection(app:FastifyInstance,db:DatabaseSync){
 if(db.prepare('PRAGMA user_version').get()?.user_version===2)db.exec(`BEGIN;
 CREATE TABLE scenes(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),draft TEXT NOT NULL DEFAULT '',published TEXT,grid INTEGER NOT NULL DEFAULT 48,black INTEGER NOT NULL DEFAULT 1,invite TEXT,expires INTEGER,sessionExpires INTEGER,session TEXT);
 PRAGMA user_version=3;COMMIT;`)
 const secret=()=>randomBytes(32).toString('base64url'),hash=(v:string)=>createHash('sha256').update(v).digest('hex')
 const listeners=new Map<ServerResponse,string>()
 const snapshot=(id:string)=>{
  const row=db.prepare('SELECT published,published_mode AS mode,grid,black FROM scenes WHERE campaign=?').get(id)
  if(!row||row.black||!row.published||!validMode(row.mode))return {black:true}
  const revision=row.mode==='map'?mapRevision(db,id):null
  return row.mode==='map'?{...(revision?{revision}:{}),published:row.published,mode:row.mode,grid:row.grid,black:0}
    :{published:row.published,mode:row.mode,black:0}
 }
 const send=(id:string)=>{for(const [stream,campaign] of listeners)if(id===campaign)stream.write('data: '+JSON.stringify(snapshot(id))+'\n\n')}
 mapRoutes(app,db,send)
 const endpoint='/api/dm/campaigns/:campaign/projection'
 type Route={Params:{campaign:string},Body:{asset?:string|null,action:string,mode?:Mode,title:string,grid:number,expectedGrid?:number}}
 app.get<Route>(endpoint,(req,res)=>{
  const id=req.params.campaign
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  const row=db.prepare('SELECT mode,draft,atmosphere,published,published_mode AS publishedMode,grid,black FROM scenes WHERE campaign=?').get(id)
  const mode=row?.mode==='atmosphere'?'atmosphere':'map'
  const drafts={map:row?.draft??'',atmosphere:row?.atmosphere??''}
  return {layers:mapDraft(db,id),draft:drafts[mode],mode,drafts,published:row?.published??null,publishedMode:row?.publishedMode??null,grid:row?.grid??48,black:row?.black??1}
 })
 app.post<Route>(endpoint,(req,res)=>{
  const id=req.params.campaign
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  db.prepare('INSERT OR IGNORE INTO scenes(campaign) VALUES (?)').run(id)
  const body=req.body
  if(body?.mode!==undefined&&!validMode(body.mode))return res.code(400).send()
  const mode=body?.mode??'map'
  const column=mode==='map'?'draft':'atmosphere'
  switch(body?.action){
   case 'mode':
    if(!validMode(body.mode))return res.code(400).send()
    db.prepare('UPDATE scenes SET mode=? WHERE campaign=?').run(body.mode,id)
    return res.code(204).send()
   case 'draft':
    if(typeof body.title!=='string'||!body.title.trim()||body.title.length>100)return res.code(400).send()
    if(!db.prepare(`UPDATE scenes SET ${column}=? WHERE campaign=? AND mode=?`).run(body.title.trim(),id,mode).changes)return res.code(409).send()
    return res.code(204).send()
   case 'publish':{
    if(typeof body.title!=='string')return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
     const before=db.prepare('SELECT black,published_mode FROM scenes WHERE campaign=?').get(id)
     const updated=db.prepare(`UPDATE scenes SET published=${column},published_mode=?,black=0
       WHERE campaign=? AND mode=? AND ${column}=? AND ${column}<>''`).run(mode,id,mode,body.title.trim())
     if(!updated.changes||(mode==='map'&&!publishMap(db,id,body.asset))){db.exec('ROLLBACK');return res.code(409).send()}
     if(mode==='map'&&(before?.black||before?.published_mode!=='map'))db.prepare('UPDATE map_layers SET revision=? WHERE campaign=? AND live IS NOT NULL').run(randomUUID(),id)
     db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    break
   }
   case 'black':db.prepare('UPDATE scenes SET black=1 WHERE campaign=?').run(id);break
   case 'grid':
    if(mode!=='map')return res.code(400).send()
    if(!Number.isInteger(body.grid)||body.grid<8||body.grid>240)return res.code(400).send()
    if(body.expectedGrid!==undefined){
     if(!Number.isInteger(body.expectedGrid)||body.expectedGrid<8||body.expectedGrid>240)return res.code(400).send()
     if(!db.prepare("UPDATE scenes SET grid=? WHERE campaign=? AND mode='map' AND grid=?").run(body.grid,id,body.expectedGrid).changes)return res.code(409).send()
    }else if(!db.prepare("UPDATE scenes SET grid=? WHERE campaign=? AND mode='map'").run(body.grid,id).changes)return res.code(409).send()
    if(!db.prepare("SELECT 1 FROM scenes WHERE campaign=? AND black=0 AND published_mode='map'").get(id))return res.code(204).send()
    break
   case 'invite':{
    const code=secret()
    db.prepare('UPDATE scenes SET invite=?,expires=? WHERE campaign=?').run(hash(code),Date.now()+600000,id)
    return {code}
   }
   default:return res.code(400).send()
  }
  send(id)
  return res.code(204).send()
 })
 app.post<{Body:{code:string}}>('/api/display/join',(req,res)=>{
  if(typeof req.body?.code!=='string')return res.code(400).send()
  const token=secret()
  const row=db.prepare('UPDATE scenes SET invite=NULL,expires=NULL,session=?,sessionExpires=? WHERE invite=? AND expires>? RETURNING campaign').get(hash(token),Date.now()+43200000,hash(req.body.code),Date.now())
  if(!row)return res.code(403).send()
  for(const [stream,id] of listeners)if(id===row.campaign){stream.write('event: revoked\ndata: {}\n\n');stream.end();listeners.delete(stream)}
  return res.header('Set-Cookie','display='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200').code(204).send()
 })
 app.get('/api/display/events',(req,res)=>{
  const token=req.headers.cookie?.match(/(?:^|;\s*)display=([\w-]+)/)?.[1]??''
  const row=db.prepare('SELECT campaign,sessionExpires FROM scenes WHERE session=? AND sessionExpires>?').get(hash(token),Date.now())
  if(!row)return res.code(401).send()
  const id=String(row.campaign),stream=res.raw
  res.hijack();stream.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'})
  listeners.set(stream,id);stream.write('data: '+JSON.stringify(snapshot(id))+'\n\n')
  const expiry=setTimeout(()=>{stream.write('event: revoked\ndata: {}\n\n');stream.end()},Number(row.sessionExpires)-Date.now())
  stream.once('close',()=>{clearTimeout(expiry);listeners.delete(stream)})
 })
}
