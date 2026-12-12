import {pngChunk} from './png.ts'
import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance} from 'fastify'
import {createHash,randomUUID} from 'node:crypto'
import {deflateSync} from 'node:zlib'

const maxPixels=2_097_152
const maxBytes=8*1024*1024
// Encode only visible pixels. Covered cells contain a constant colour in the actual PNG.
function render(rgb:Uint8Array,width:number,height:number,mask:number){
  const stride=1+width*3,rows=Buffer.alloc(stride*height)
  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++){
      const cell=Math.floor(y*4/height)*4+Math.floor(x*4/width)
      const pos=y*stride+1+x*3,source=(y*width+x)*3
      if(mask&(1<<cell)){rows[pos]=rgb[source];rows[pos+1]=rgb[source+1];rows[pos+2]=rgb[source+2]}
      else {rows[pos]=24;rows[pos+1]=27;rows[pos+2]=28}
    }
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),pngChunk('IDAT',deflateSync(rows,{level:1})),pngChunk('IEND',Buffer.alloc(0))])
}
export function migrateMaps(db:DatabaseSync){
 if(db.prepare('PRAGMA user_version').get()?.user_version!==9)return
 db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE map_images(campaign TEXT NOT NULL REFERENCES campaigns(id),id TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,rgb BLOB NOT NULL,PRIMARY KEY(campaign,id));
 CREATE TABLE map_layers(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),draft TEXT,live TEXT,mask INTEGER NOT NULL DEFAULT 0,rendered BLOB,revision TEXT);
 PRAGMA user_version=10;COMMIT;`)
}
function prune(db:DatabaseSync,id:string){
 db.prepare('DELETE FROM map_images WHERE campaign=? AND id NOT IN (SELECT draft FROM map_layers WHERE campaign=? AND draft IS NOT NULL UNION SELECT live FROM map_layers WHERE campaign=? AND live IS NOT NULL)').run(id,id,id)
}
export function saveMapDraft(db:DatabaseSync,campaign:string,asset:string,width:number,height:number,pixels:Uint8Array){
 db.prepare('INSERT OR IGNORE INTO map_images VALUES(?,?,?,?,?)').run(campaign,asset,width,height,pixels)
 db.prepare('INSERT INTO map_layers(campaign,draft) VALUES(?,?) ON CONFLICT(campaign) DO UPDATE SET draft=excluded.draft').run(campaign,asset)
 prune(db,campaign)
}
export function mapDraft(db:DatabaseSync,id:string){
 return db.prepare('SELECT draft AS asset,live AS liveAsset,mask,revision FROM map_layers WHERE campaign=?').get(id)??{asset:null,liveAsset:null,mask:0,revision:null}
}
export function mapRevision(db:DatabaseSync,id:string){return db.prepare('SELECT revision FROM map_layers WHERE campaign=?').get(id)?.revision??null}
function setMask(db:DatabaseSync,campaign:string,asset:string,mask:number){
 const image=db.prepare('SELECT width,height,rgb FROM map_images WHERE campaign=? AND id=?').get(campaign,asset)
 if(!image)throw Error('Kartenbild fehlt.')
 const data=render(image.rgb as Uint8Array,Number(image.width),Number(image.height),mask)
 db.prepare('UPDATE map_layers SET live=?,mask=?,rendered=?,revision=? WHERE campaign=?').run(asset,mask,data,randomUUID(),campaign)
}
export function publishMap(db:DatabaseSync,campaign:string,expected:unknown,reset=false){
 const layers=mapDraft(db,campaign)
 if((expected??null)!==layers.asset)return false
 if(layers.liveAsset===layers.asset&&!reset)return true
 if(layers.asset)setMask(db,campaign,String(layers.asset),0)
 else db.prepare('UPDATE map_layers SET live=NULL,mask=0,rendered=NULL,revision=NULL WHERE campaign=?').run(campaign)
 prune(db,campaign)
 return true
}
export function verifyMapImagesBackup(db:DatabaseSync){
  for(const image of db.prepare('SELECT width,height,length(rgb) AS bytes,typeof(rgb) AS storage FROM map_images').iterate()){
    const width=Number(image.width),height=Number(image.height)
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<4||height<4||width>2048||height>2048||
      width*height>3_145_728||image.storage!=='blob'||image.bytes!==width*height*3)throw Error('Ungültiges Kartenbild in der Sicherung.')
  }
  const imageExists=db.prepare('SELECT 1 FROM map_images WHERE campaign=? AND id=?')
  for(const layer of db.prepare('SELECT campaign,draft,live,mask FROM map_layers').iterate()){
    if(!Number.isSafeInteger(layer.mask)||Number(layer.mask)<0||Number(layer.mask)>65535||
      [layer.draft,layer.live].some(asset=>asset!==null&&!imageExists.get(layer.campaign,asset)))throw Error('Ungültige Kartenebene in der Sicherung.')
  }
}

export function restoreMapVisiblePixels(db:DatabaseSync){
  const layers=db.prepare('SELECT campaign,live,mask FROM map_layers').all()
  const clear=db.prepare('UPDATE map_layers SET rendered=NULL,revision=NULL WHERE campaign=?')
  // Only generate newly authorized pixels from the verified source and exposure mask.
  for(const layer of layers){
    if(layer.live===null)clear.run(layer.campaign)
    else setMask(db,String(layer.campaign),String(layer.live),Number(layer.mask))
  }
}

export function mapRoutes(app:FastifyInstance,db:DatabaseSync,notify:(campaign:string)=>void){
 const base='/api/dm/campaigns/:campaign/map'
 type Params={campaign:string}
 app.addContentTypeParser('application/octet-stream',{parseAs:'buffer',bodyLimit:maxBytes},(_req,body,done)=>done(null,body))
 app.post<{Params:Params,Querystring:{width:string,height:string,expected?:string},Body:Buffer}>(base,{bodyLimit:maxBytes},(req,res)=>{
  const {campaign}=req.params,width=Number(req.query.width),height=Number(req.query.height)
  if(!Buffer.isBuffer(req.body)||!Number.isInteger(width)||!Number.isInteger(height)||width<4||height<4||width>2048||height>2048||width*height>maxPixels||req.body.length!==width*height*3)return res.code(400).send()
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
  const asset=createHash('sha256').update(width+'x'+height+':').update(req.body).digest('hex')
  db.exec('BEGIN IMMEDIATE')
  try{
   const previous=mapDraft(db,campaign).asset
   if(previous!==asset&&previous!==(req.query.expected||null)){db.exec('ROLLBACK');return res.code(409).send()}
   saveMapDraft(db,campaign,asset,width,height,req.body)
   db.prepare('UPDATE catalogue_map_projection SET draft_source=NULL,draft_asset=NULL WHERE campaign=?').run(campaign)
   db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
  return {asset}
 })
 app.get<{Params:Params&{asset:string}}>(base+'/:asset',(req,res)=>{
  const image=db.prepare('SELECT width,height,rgb FROM map_images WHERE campaign=? AND id=?').get(req.params.campaign,req.params.asset)
  if(!image)return res.code(404).send()
  return res.type('image/png').header('X-Content-Type-Options','nosniff').send(render(image.rgb as Uint8Array,Number(image.width),Number(image.height),65535))
 })
 app.get<{Params:{revision:string}}>('/api/display/map/:revision',(req,res)=>{
  const token=req.headers.cookie?.match(/(?:^|;\s*)display=([\w-]+)/)?.[1]??''
  const row=db.prepare(`SELECT m.rendered FROM map_layers m JOIN scenes s ON s.campaign=m.campaign WHERE s.session=? AND s.sessionExpires>? AND s.black=0 AND s.published_mode='map' AND NOT EXISTS(SELECT 1 FROM display_handouts h WHERE h.campaign=s.campaign) AND m.revision=?`).get(createHash('sha256').update(token).digest('hex'),Date.now(),req.params.revision)
  if(!row?.rendered)return res.code(404).send()
  return res.type('image/png').header('X-Content-Type-Options','nosniff').send(Buffer.from(row.rendered as Uint8Array))
 })
 app.post<{Params:Params,Body:{asset:string,mask:number,expected:number,revision:string}}>(base+'/reveal',(req,res)=>{
  const b=req.body,id=req.params.campaign
  if(typeof b?.asset!=='string'||typeof b.revision!=='string'||![b.mask,b.expected].every(n=>Number.isInteger(n)&&n>=0&&n<=65535))return res.code(400).send()
  db.exec('BEGIN IMMEDIATE')
  try{
   const current=mapDraft(db,id)
   const visible=db.prepare("SELECT 1 FROM scenes WHERE campaign=? AND black=0 AND published_mode='map' AND NOT EXISTS(SELECT 1 FROM display_handouts WHERE campaign=scenes.campaign)").get(id)
   const staged=db.prepare('SELECT 1 FROM catalogue_map_projection WHERE campaign=? AND draft_source IS NOT live_source').get(id)
   if(staged||!visible||current.asset!==b.asset||current.liveAsset!==b.asset||current.revision!==b.revision||current.mask!==b.expected){db.exec('ROLLBACK');return res.code(409).send()}
   if(current.mask!==b.mask)setMask(db,id,b.asset,b.mask)
   db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
  notify(id);return res.code(204).send()
 })
}
