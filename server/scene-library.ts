import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import type {SceneTemplate} from '../shared/scene-template.ts'
import {MERCHANT_LIBRARY_SCHEMA_VERSION} from './merchant-batches.ts'

export const SCENE_LIBRARY_SCHEMA_VERSION=41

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
    const pending:SceneTemplate[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const scene of scenes){
      const prior=saved.get(campaign,scene.id)
      if(!prior)pending.push(scene)
      else if(prior.content===JSON.stringify(scene))unchanged++
      else conflicts.push(scene.id)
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
