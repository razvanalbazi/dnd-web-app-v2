import {catalogueMapGrid,catalogueMapSources,prepareCatalogueMap,publishCatalogueMap} from './catalogue-map.ts'
import {atmosphereAssets,atmosphereMedia,clearAtmosphereDraft,prepareAtmosphere,publishAtmosphere} from './atmosphere-projection.ts'
import {sourceItemId} from '../shared/blueprint-item.ts'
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

export function projection(app:FastifyInstance,db:DatabaseSync,validSession:(cookie?:string)=>boolean){
 if(db.prepare('PRAGMA user_version').get()?.user_version===2)db.exec(`BEGIN;
 CREATE TABLE scenes(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),draft TEXT NOT NULL DEFAULT '',published TEXT,grid INTEGER NOT NULL DEFAULT 48,black INTEGER NOT NULL DEFAULT 1,invite TEXT,expires INTEGER,sessionExpires INTEGER,session TEXT);
 PRAGMA user_version=3;COMMIT;`)
 const secret=()=>randomBytes(32).toString('base64url'),hash=(v:string)=>createHash('sha256').update(v).digest('hex')
 const listeners=new Map<ServerResponse,string>()
 const snapshot=(id:string)=>{
  const row=db.prepare('SELECT published,published_mode AS mode,grid,black FROM scenes WHERE campaign=?').get(id)
  if(!row||row.black)return {black:true}
  const handout=db.prepare('SELECT title AS published,body AS text FROM display_handouts WHERE campaign=?').get(id)
  if(handout)return {black:0,mode:'handout',...handout}
  if(!row.published||!validMode(row.mode))return {black:true}
  const revision=row.mode==='map'?mapRevision(db,id):atmosphereAssets(db,id).revision
  const gridProfile=row.mode==='map'?catalogueMapGrid(db,id,true):null
  return row.mode==='map'?{...(gridProfile?{gridProfile}:{}),...(revision?{revision}:{}),published:row.published,mode:row.mode,grid:row.grid,black:0}
    :{...(revision?{revision}:{}),published:row.published,mode:row.mode,black:0}
 }
 const send=(id:string)=>{for(const [stream,campaign] of listeners)if(id===campaign)stream.write('data: '+JSON.stringify(snapshot(id))+'\n\n')}
 mapRoutes(app,db,send)
 atmosphereMedia(app,db)
 const endpoint='/api/dm/campaigns/:campaign/projection'
 type Route={Params:{campaign:string},Body:{text?:string,revision?:number,asset?:string|null,source?:string,expectedRevision?:string,action:string,mode?:Mode,title:string,grid:number,expectedGrid?:number}}
 app.get<Route>(endpoint,(req,res)=>{
  const id=req.params.campaign
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  const row=db.prepare('SELECT mode,draft,atmosphere,published,published_mode AS publishedMode,grid,black,projection_revision FROM scenes WHERE campaign=?').get(id)
  const mode=row?.mode==='atmosphere'?'atmosphere':'map'
  const drafts={map:row?.draft??'',atmosphere:row?.atmosphere??''}
  const projected=db.prepare('SELECT title FROM display_handouts WHERE campaign=?').get(id)
  return {projectionRevision:row?.projection_revision??'initial',layers:mapDraft(db,id),mapSources:catalogueMapSources(db,id),gridProfile:catalogueMapGrid(db,id,false),atmosphereAssets:atmosphereAssets(db,id),draft:drafts[mode],mode,drafts,published:projected?.title??row?.published??null,publishedMode:projected?'handout':row?.publishedMode??null,grid:row?.grid??48,black:row?.black??1}
 })
 app.post<Route>(endpoint,{bodyLimit:24576},async(req,res)=>{
  const id=req.params.campaign
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  db.prepare('INSERT OR IGNORE INTO scenes(campaign) VALUES (?)').run(id)
  const body=req.body
  if(body?.mode!==undefined&&!validMode(body.mode))return res.code(400).send()
  const mode=body?.mode??'map'
  const nextRevision=randomUUID()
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
   case 'stage-encounter-map':
   case 'stage-map':{
    if(!sourceItemId(body.source))return res.code(400).send()
    const mapSource=body.action==='stage-map'?body.source:db.prepare(
      "SELECT json_extract(content,'$.mapSource') AS source FROM encounter_import_sources WHERE campaign=? AND source_id=?"
    ).get(id,body.source)?.source
    if(!sourceItemId(mapSource))return res.code(409).send()
    const result=await prepareCatalogueMap(db,id,mapSource,()=>validSession(req.headers.cookie))
    if(result==='prepared')return res.code(204).send()
    if(result==='forbidden')return res.code(401).send()
    if(result==='busy')return res.code(429).send()
    return res.code(result==='invalid'?422:409).send()
   }
   case 'stage-atmosphere':
    if(!sourceItemId(body.source))return res.code(400).send()
    if(!prepareAtmosphere(db,id,body.source))return res.code(409).send()
    return res.code(204).send()
   case 'detach-atmosphere':
    if(mode!=='atmosphere')return res.code(400).send()
    clearAtmosphereDraft(db,id)
    return res.code(204).send()
   case 'handout':{
    if(typeof body.title!=='string'||typeof body.text!=='string'||!Number.isSafeInteger(body.revision))return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
     const selected=db.prepare(`INSERT INTO display_handouts(campaign,title,body)
      SELECT campaign,title,body FROM handouts WHERE campaign=? AND revision=? AND title=? AND body=?
      AND length(trim(title))>0 AND length(trim(body))>0
      ON CONFLICT(campaign) DO UPDATE SET title=excluded.title,body=excluded.body`).run(id,body.revision!,body.title,body.text)
     if(!selected.changes){db.exec('ROLLBACK');return res.code(409).send()}
     db.prepare('UPDATE scenes SET black=0,projection_revision=? WHERE campaign=?').run(nextRevision,id)
     db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    break
   }
   case 'publish':{
    if(typeof body.title!=='string')return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
     const before=db.prepare('SELECT black,published_mode,projection_revision FROM scenes WHERE campaign=?').get(id)
     const sources=mode==='map'?catalogueMapSources(db,id):null
     const imported=sources?sources.draft!==null:atmosphereAssets(db,id).draft!==null
     if((imported||body.expectedRevision!==undefined)&&body.expectedRevision!==before?.projection_revision){
      db.exec('ROLLBACK');return res.code(409).send()
     }
     const updated=db.prepare(`UPDATE scenes SET published=${column},published_mode=?,black=0,projection_revision=?
       WHERE campaign=? AND mode=? AND ${column}=? AND ${column}<>''`).run(mode,nextRevision,id,mode,body.title.trim())
     const validSource=!sources||(body.source??null)===sources.draft
     if(!updated.changes||!validSource||!(mode==='map'?publishMap(db,id,body.asset,sources?.draft!==sources?.live):publishAtmosphere(db,id,body.asset))){
      db.exec('ROLLBACK');return res.code(409).send()
     }
     if(mode==='map')publishCatalogueMap(db,id,mapDraft(db,id).asset as string|null)
     const replacedHandout=db.prepare('DELETE FROM display_handouts WHERE campaign=?').run(id).changes
     if(mode==='map'&&(replacedHandout||before?.black||before?.published_mode!=='map'))db.prepare('UPDATE map_layers SET revision=? WHERE campaign=? AND live IS NOT NULL').run(randomUUID(),id)
     db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    break
   }
   case 'black':db.prepare('UPDATE scenes SET black=1,projection_revision=? WHERE campaign=?').run(nextRevision,id);break
   case 'grid':{
    if(mode!=='map'||!Number.isInteger(body.grid)||body.grid<8||body.grid>240)return res.code(400).send()
    if(body.expectedGrid!==undefined&&(!Number.isInteger(body.expectedGrid)||body.expectedGrid<8||body.expectedGrid>240))return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
     const current=db.prepare("SELECT grid,black,published_mode,projection_revision FROM scenes WHERE campaign=? AND mode='map'").get(id)
     const sources=catalogueMapSources(db,id)
     const hasCatalogue=sources.draft!==null||sources.live!==null
     const visible=current?.black===0&&current.published_mode==='map'&&!db.prepare('SELECT 1 FROM display_handouts WHERE campaign=?').get(id)
     if(!current||(body.expectedGrid!==undefined&&current.grid!==body.expectedGrid)||
       (hasCatalogue&&(!visible||!sources.live||sources.draft!==sources.live||body.source!==sources.live||
         body.expectedRevision!==current.projection_revision))){
      db.exec('ROLLBACK');return res.code(409).send()
     }
     db.prepare('UPDATE scenes SET grid=?,projection_revision=? WHERE campaign=?').run(body.grid,nextRevision,id)
     if(hasCatalogue)db.prepare('UPDATE catalogue_map_projection SET grid_override=? WHERE campaign=?').run(body.grid,id)
     db.exec('COMMIT')
     if(!visible)return res.header('X-Projection-Revision',nextRevision).code(204).send()
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
    break
   }
   case 'invite':{
    const code=secret()
    db.prepare('UPDATE scenes SET invite=?,expires=? WHERE campaign=?').run(hash(code),Date.now()+600000,id)
    return {code}
   }
   default:return res.code(400).send()
  }
  send(id)
  if(body.action==='publish'||body.action==='black'||body.action==='handout'||body.action==='grid')res.header('X-Projection-Revision',nextRevision)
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
