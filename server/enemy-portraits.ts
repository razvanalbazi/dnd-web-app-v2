import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {ENEMY_LIBRARY_SCHEMA_VERSION} from './enemy-batches.ts'
import {sendImage} from './image-response.ts'

export const ENEMY_PORTRAIT_SCHEMA_VERSION=38
export type EnemyPortrait={
  id:string,enemyId:string,sha256:string,mime:'image/png'|'image/webp',
  width:number,height:number,body:Buffer
}

export function migrateEnemyPortraits(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==ENEMY_LIBRARY_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===ENEMY_LIBRARY_SCHEMA_VERSION)db.exec(`
      CREATE TABLE enemy_portraits(
        campaign TEXT NOT NULL, enemy TEXT NOT NULL, source_id TEXT NOT NULL, source_hash TEXT NOT NULL,
        mime TEXT NOT NULL CHECK(mime IN ('image/png','image/webp')),width INTEGER NOT NULL,height INTEGER NOT NULL,body BLOB NOT NULL,
        PRIMARY KEY(campaign,enemy),UNIQUE(campaign,source_id),
        FOREIGN KEY(campaign,enemy) REFERENCES enemy_import_sources(campaign,source_id)
      );
      PRAGMA user_version=${ENEMY_PORTRAIT_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function enemyPortraitBatch(db:DatabaseSync,campaign:string,images:EnemyPortrait[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const owner=db.prepare('SELECT 1 FROM enemy_import_sources WHERE campaign=? AND source_id=?')
    const existing=db.prepare('SELECT enemy,source_id,source_hash,mime FROM enemy_portraits WHERE campaign=? AND (enemy=? OR source_id=?)')
    const pending:EnemyPortrait[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const image of images){
      if(!owner.get(campaign,image.enemyId)){conflicts.push(image.enemyId);continue}
      const rows=existing.all(campaign,image.enemyId,image.id)
      if(!rows.length)pending.push(image)
      else if(rows.length===1&&rows[0].enemy===image.enemyId&&rows[0].source_id===image.id&&
        rows[0].source_hash===image.sha256&&rows[0].mime===image.mime)unchanged++
      else conflicts.push(image.enemyId)
    }
    if(confirm&&!conflicts.length){
      const insert=db.prepare('INSERT INTO enemy_portraits(campaign,enemy,source_id,source_hash,mime,width,height,body) VALUES(?,?,?,?,?,?,?,?)')
      for(const row of pending)insert.run(campaign,row.enemyId,row.id,row.sha256,row.mime,row.width,row.height,row.body)
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function enemyPortraitRoutes(app:FastifyInstance,db:DatabaseSync){
  app.get<{Params:{campaign:string,source:string}}>('/api/dm/campaigns/:campaign/enemy-library/:source/portrait',(req,res)=>
    sendImage(res,db.prepare('SELECT body,mime FROM enemy_portraits WHERE campaign=? AND enemy=?').get(req.params.campaign,req.params.source)))
}
