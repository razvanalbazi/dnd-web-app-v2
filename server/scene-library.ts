import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {readSceneTemplates,type SceneTemplate} from '../shared/scene-template.ts'
import {MERCHANT_LIBRARY_SCHEMA_VERSION} from './merchant-batches.ts'

export const SCENE_LIBRARY_SCHEMA_VERSION=41
export const MAX_SCENE_LIBRARY_ROWS=256
export const MAX_SCENE_LIBRARY_BYTES=6*1024*1024
export class SceneLibraryCapacity extends Error {}

export function migrateSceneLibrary(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==MERCHANT_LIBRARY_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===MERCHANT_LIBRARY_SCHEMA_VERSION)db.exec(`
      CREATE TABLE scene_import_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_id TEXT NOT NULL, content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,source_id)
      );
      PRAGMA user_version=${SCENE_LIBRARY_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function sceneImportBatch(db:DatabaseSync,campaign:string,scenes:SceneTemplate[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const saved=db.prepare('SELECT content FROM scene_import_sources WHERE campaign=? AND source_id=?')
    const existingDimensions=db.prepare("SELECT width,height FROM scene_media WHERE campaign=? AND source_hash=?")
    const conflictingScene=db.prepare(`SELECT 1 FROM scene_import_sources WHERE campaign=? AND json_extract(content,'$.image')=?
      AND (json_extract(content,'$.width')<>? OR json_extract(content,'$.height')<>?) LIMIT 1`)
    const dimensions=new Map<string,Set<string>>()
    for(const scene of scenes){
      const size=dimensions.get(scene.image)??new Set<string>()
      size.add(scene.width+'x'+scene.height)
      dimensions.set(scene.image,size)
    }
    const pending:SceneTemplate[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const scene of scenes){
      const media=existingDimensions.get(campaign,scene.image)
      if(dimensions.get(scene.image)!.size!==1||(media&&(media.width!==scene.width||media.height!==scene.height))||
        conflictingScene.get(campaign,scene.image,scene.width,scene.height)){
        conflicts.push(scene.id);continue
      }
      const prior=saved.get(campaign,scene.id)
      if(!prior)pending.push(scene)
      else if(JSON.stringify(readSceneTemplates([JSON.parse(String(prior.content))])[0])===JSON.stringify(scene))unchanged++
      else conflicts.push(scene.id)
    }
    const capacity=db.prepare('SELECT count(*) AS rows,coalesce(sum(length(CAST(content AS BLOB))),0) AS bytes FROM scene_import_sources WHERE campaign=?').get(campaign)
    if(pending.length+Number(capacity?.rows)>MAX_SCENE_LIBRARY_ROWS||
      pending.reduce((bytes,scene)=>bytes+Buffer.byteLength(JSON.stringify(scene)),Number(capacity?.bytes))>MAX_SCENE_LIBRARY_BYTES){
      throw new SceneLibraryCapacity('Die Szenenbibliothek überschreitet ihr Speicherbudget.')
    }
    if(confirm&&!conflicts.length){
      const insert=db.prepare('INSERT INTO scene_import_sources(campaign,source_id,content) VALUES(?,?,?)')
      for(const scene of pending)insert.run(campaign,scene.id,JSON.stringify(scene))
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function sceneLibrary(app:FastifyInstance,db:DatabaseSync){
  app.get<{Params:{campaign:string}}>('/api/dm/campaigns/:campaign/scene-library',(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare("SELECT content FROM scene_import_sources WHERE campaign=? ORDER BY json_extract(content,'$.order'),source_id").all(campaign)
    return {scenes:rows.map(row=>JSON.parse(String(row.content)) as SceneTemplate)}
  })
}
