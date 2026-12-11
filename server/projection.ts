import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import type {ServerResponse} from 'node:http'
import {randomBytes,createHash} from 'node:crypto'

export function projection(app:FastifyInstance,db:DatabaseSync){
 if(db.prepare('PRAGMA user_version').get()?.user_version===2)db.exec(`BEGIN;
 CREATE TABLE scenes(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),draft TEXT NOT NULL DEFAULT '',published TEXT,grid INTEGER NOT NULL DEFAULT 48,black INTEGER NOT NULL DEFAULT 1,invite TEXT,expires INTEGER,sessionExpires INTEGER,session TEXT);
 PRAGMA user_version=3;COMMIT;`)
 const secret=()=>randomBytes(32).toString('base64url'),hash=(v:string)=>createHash('sha256').update(v).digest('hex')
 const listeners=new Map<ServerResponse,string>()
 const snapshot=(id:string)=>{const state=db.prepare('SELECT published,grid,black FROM scenes WHERE campaign=?').get(id);return state?.black?{black:true}:state}
 const send=(id:string)=>{for(const [stream,campaign] of listeners)if(id===campaign)stream.write('data: '+JSON.stringify(snapshot(id))+'\n\n')}
 const endpoint='/api/dm/campaigns/:campaign/projection'
 type Route={Params:{campaign:string},Body:{action:string,title:string,grid:number,expectedGrid?:number}}
 app.get<Route>(endpoint,(req,res)=>{
  const id=req.params.campaign
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  return db.prepare('SELECT draft,published,grid,black FROM scenes WHERE campaign=?').get(id)??{draft:'',published:null,grid:48,black:1}
 })
 app.post<Route>(endpoint,(req,res)=>{
  const id=req.params.campaign
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  db.prepare('INSERT OR IGNORE INTO scenes(campaign) VALUES (?)').run(id)
  const body=req.body
  switch(body?.action){
   case 'draft':
    if(typeof body.title!=='string'||!body.title.trim()||body.title.length>100)return res.code(400).send()
    db.prepare('UPDATE scenes SET draft=? WHERE campaign=?').run(body.title.trim(),id);break
   case 'publish':
    if(typeof body.title!=='string'||!db.prepare("UPDATE scenes SET published=draft,black=0 WHERE campaign=? AND draft=? AND draft<>''").run(id,body.title.trim()).changes)return res.code(409).send()
    break
   case 'black':db.prepare('UPDATE scenes SET black=1 WHERE campaign=?').run(id);break
   case 'grid':
    if(!Number.isInteger(body.grid)||body.grid<8||body.grid>240)return res.code(400).send()
    if(body.expectedGrid!==undefined){
     if(!Number.isInteger(body.expectedGrid)||body.expectedGrid<8||body.expectedGrid>240)return res.code(400).send()
     if(!db.prepare('UPDATE scenes SET grid=? WHERE campaign=? AND grid=?').run(body.grid,id,body.expectedGrid).changes)return res.code(409).send()
    }else db.prepare('UPDATE scenes SET grid=? WHERE campaign=?').run(body.grid,id)
    break
   case 'invite':{
    const code=secret()
    db.prepare('UPDATE scenes SET invite=?,expires=? WHERE campaign=?').run(hash(code),Date.now()+600000,id)
    return {code}
   }
   default:return res.code(400).send()
  }
  if(body.action!=='draft')send(id)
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
