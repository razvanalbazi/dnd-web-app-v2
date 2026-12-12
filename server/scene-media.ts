import {createHash} from 'node:crypto'
import {artworkWebp} from './webp.ts'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import type {SceneTemplate} from '../shared/scene-template.ts'
import {SCENE_LIBRARY_SCHEMA_VERSION} from './scene-library.ts'

export const SCENE_MEDIA_SCHEMA_VERSION=42
export const MAX_SCENE_IMAGE_PIXELS=3_145_728
export class SceneMediaCapacity extends Error {}
const MAX_SCENE_ASSETS=256
const MAX_SCENE_BYTES=160*1024*1024
type SceneImage={sha256:string,width:number,height:number,body:Buffer}

export function migrateSceneMedia(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==SCENE_LIBRARY_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===SCENE_LIBRARY_SCHEMA_VERSION)db.exec(`
      CREATE TABLE scene_media(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_hash TEXT NOT NULL CHECK(length(source_hash)=64),
        width INTEGER NOT NULL CHECK(width BETWEEN 4 AND 2048), height INTEGER NOT NULL CHECK(height BETWEEN 4 AND 2048),
        body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 5242880),
        PRIMARY KEY(campaign,source_hash)
      );
      PRAGMA user_version=${SCENE_MEDIA_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

function sceneMediaReferences(db:DatabaseSync,campaign:string){
  const referenced=new Set<string>(),primary=new Map<string,Set<string>>()
  for(const row of db.prepare('SELECT content FROM scene_import_sources WHERE campaign=?').all(campaign)){
    const scene=JSON.parse(String(row.content)) as SceneTemplate
    for(const hash of [scene.image,scene.thumbnail,scene.animationGround,...scene.motion.map(layer=>layer.asset)])if(hash)referenced.add(hash)
    const dimensions=primary.get(scene.image)??new Set<string>()
    dimensions.add(scene.width+'x'+scene.height)
    primary.set(scene.image,dimensions)
  }
  return {referenced,primary}
}
function validReference(refs:ReturnType<typeof sceneMediaReferences>,hash:string,width:number,height:number){
  const size=refs.primary.get(hash)
  return refs.referenced.has(hash)&&(!size||(size.size===1&&size.has(width+'x'+height)))
}

export async function verifySceneMediaBackup(db:DatabaseSync,verifyCodec:boolean){
  const deadline=Date.now()+90_000
  const capacities=db.prepare('SELECT campaign,count(*) AS files,sum(length(body)) AS bytes FROM scene_media GROUP BY campaign').all()
  const records=db.prepare('SELECT source_hash,width,height,body FROM scene_media WHERE campaign=?')
  for(const capacity of capacities){
    if(Number(capacity.files)>MAX_SCENE_ASSETS||Number(capacity.bytes)>MAX_SCENE_BYTES)throw Error('Szenenmedien überschreiten das Sicherungsbudget.')
    const campaign=String(capacity.campaign),refs=sceneMediaReferences(db,campaign)
    for(const row of records.iterate(campaign)){
      const bytes=row.body
      if(!(bytes instanceof Uint8Array)||Number(row.width)*Number(row.height)>MAX_SCENE_IMAGE_PIXELS||
        !validReference(refs,String(row.source_hash),Number(row.width),Number(row.height))||
        createHash('sha256').update(bytes).digest('hex')!==row.source_hash)throw Error('Ungültiger Szenenbildverweis in der Sicherung.')
      if(verifyCodec){
        try{
          const decoded=await artworkWebp(Buffer.from(bytes),MAX_SCENE_IMAGE_PIXELS,deadline-Date.now(),MAX_SCENE_IMAGE_PIXELS)
          if(decoded.width!==row.width||decoded.height!==row.height)throw Error()
        }catch{throw Error('Ungültiges Szenen-WebP, abweichende Abmessungen oder überschrittenes Prüfbudget in der Sicherung.')}
      }
    }
  }
}

export function sceneMediaBatch(db:DatabaseSync,campaign:string,images:SceneImage[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const refs=sceneMediaReferences(db,campaign)
    const saved=db.prepare('SELECT 1 FROM scene_media WHERE campaign=? AND source_hash=?')
    const pending:SceneImage[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const image of images){
      if(!validReference(refs,image.sha256,image.width,image.height))conflicts.push(image.sha256)
      else if(saved.get(campaign,image.sha256))unchanged++
      else pending.push(image)
    }
    const capacity=db.prepare('SELECT count(*) AS files,coalesce(sum(length(body)),0) AS bytes FROM scene_media WHERE campaign=?').get(campaign)
    if(pending.length+Number(capacity?.files)>MAX_SCENE_ASSETS||
      pending.reduce((bytes,image)=>bytes+image.body.length,Number(capacity?.bytes))>MAX_SCENE_BYTES)throw new SceneMediaCapacity('Bildbudget dieser Szenenbibliothek überschritten.')
    if(confirm&&!conflicts.length){
      const insert=db.prepare('INSERT INTO scene_media(campaign,source_hash,width,height,body) VALUES(?,?,?,?,?)')
      for(const image of pending)insert.run(campaign,image.sha256,image.width,image.height,image.body)
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function sceneMediaRoutes(app:FastifyInstance,db:DatabaseSync){
  app.get<{Params:{campaign:string}}>('/api/dm/campaigns/:campaign/scene-media',(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare('SELECT source_hash FROM scene_media WHERE campaign=?').all(campaign)
    return {hashes:rows.map(row=>String(row.source_hash))}
  })
  app.get<{Params:{campaign:string,hash:string}}>('/api/dm/campaigns/:campaign/scene-media/:hash',(req,res)=>{
    const {campaign,hash}=req.params
    if(!/^[a-f0-9]{64}$/.test(hash))return res.code(404).send()
    const row=db.prepare('SELECT body FROM scene_media WHERE campaign=? AND source_hash=?').get(campaign,hash)
    if(!row)return res.code(404).send()
    return res.type('image/webp').header('X-Content-Type-Options','nosniff').header('Cache-Control','private, no-store').send(Buffer.from(row.body as Uint8Array))
  })
}
