import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import type {EnemyReference} from '../shared/enemy-reference.ts'
import {NPC_LIBRARY_SCHEMA_VERSION} from './npc-batches.ts'

export const ENEMY_LIBRARY_SCHEMA_VERSION=37

export function migrateEnemyLibrary(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==NPC_LIBRARY_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===NPC_LIBRARY_SCHEMA_VERSION)db.exec(`
      CREATE TABLE enemy_import_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_id TEXT NOT NULL,
        content TEXT NOT NULL CHECK(json_valid(content)),PRIMARY KEY(campaign,source_id)
      );
      PRAGMA user_version=${ENEMY_LIBRARY_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function enemyImportBatch(db:DatabaseSync,campaign:string,records:EnemyReference[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const saved=db.prepare('SELECT content FROM enemy_import_sources WHERE campaign=? AND source_id=?')
    const pending:EnemyReference[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const entry of records){
      const prior=saved.get(campaign,entry.id)
      if(!prior)pending.push(entry)
      else if(prior.content===JSON.stringify(entry))unchanged++
      else conflicts.push(entry.id)
    }
    if(confirm&&!conflicts.length){
      const insert=db.prepare('INSERT INTO enemy_import_sources(campaign,source_id,content) VALUES(?,?,?)')
      for(const row of pending)insert.run(campaign,row.id,JSON.stringify(row))
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function enemyLibrary(app:FastifyInstance,db:DatabaseSync){
  app.get<{Params:{campaign:string}}>('/api/dm/campaigns/:campaign/enemy-library',(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare(`SELECT e.content,p.source_hash AS portraitRevision
      FROM enemy_import_sources e LEFT JOIN enemy_portraits p ON p.campaign=e.campaign AND p.enemy=e.source_id
      WHERE e.campaign=? ORDER BY json_extract(e.content,'$.name') COLLATE NOCASE,e.source_id`).all(campaign)
    return {enemies:rows.map(row=>({...JSON.parse(String(row.content)) as EnemyReference,
      ...(typeof row.portraitRevision==='string'?{portraitRevision:row.portraitRevision}:{})}))}
  })
}
