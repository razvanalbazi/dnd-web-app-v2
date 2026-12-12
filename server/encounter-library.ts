import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import type {EncounterTemplate} from '../shared/encounter-template.ts'
import type {EnemyReference} from '../shared/enemy-reference.ts'
import {ENEMY_PORTRAIT_SCHEMA_VERSION} from './enemy-portraits.ts'

export const ENCOUNTER_LIBRARY_SCHEMA_VERSION=39

export function migrateEncounterLibrary(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==ENEMY_PORTRAIT_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===ENEMY_PORTRAIT_SCHEMA_VERSION)db.exec(`
      CREATE TABLE encounter_import_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_id TEXT NOT NULL,
        content TEXT NOT NULL CHECK(json_valid(content)),PRIMARY KEY(campaign,source_id)
      );
      PRAGMA user_version=${ENCOUNTER_LIBRARY_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function encounterImportBatch(db:DatabaseSync,campaign:string,records:EncounterTemplate[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const saved=db.prepare('SELECT content FROM encounter_import_sources WHERE campaign=? AND source_id=?')
    const enemies=new Map(db.prepare('SELECT source_id,content FROM enemy_import_sources WHERE campaign=?').all(campaign)
      .map(row=>[String(row.source_id),JSON.parse(String(row.content)) as EnemyReference]))
    const otherObjects=new Map<string,string>()
    for(const row of db.prepare('SELECT source_id,content FROM encounter_import_sources WHERE campaign=?').all(campaign)){
      for(const object of (JSON.parse(String(row.content)) as EncounterTemplate).objects)otherObjects.set(object.id,String(row.source_id))
    }
    const pending:EncounterTemplate[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const entry of records){
      const usesMissingEnemy=entry.variants.some(variant=>variant.roster.some(member=>{
        const enemy=enemies.get(member.enemyId)
        return !enemy?.variants.some(v=>v.partySize===variant.partySize||v.partySize===null)
      }))
      const duplicateObject=entry.objects.some(object=>otherObjects.has(object.id)&&otherObjects.get(object.id)!==entry.id)
      if(usesMissingEnemy||duplicateObject){conflicts.push(entry.id);continue}
      const prior=saved.get(campaign,entry.id)
      if(!prior)pending.push(entry)
      else if(prior.content===JSON.stringify(entry))unchanged++
      else conflicts.push(entry.id)
    }
    if(confirm&&!conflicts.length){
      const insert=db.prepare('INSERT INTO encounter_import_sources(campaign,source_id,content) VALUES(?,?,?)')
      for(const row of pending)insert.run(campaign,row.id,JSON.stringify(row))
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function encounterLibrary(app:FastifyInstance,db:DatabaseSync){
  app.get<{Params:{campaign:string}}>('/api/dm/campaigns/:campaign/encounter-library',(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare("SELECT content FROM encounter_import_sources WHERE campaign=? ORDER BY json_extract(content,'$.name') COLLATE NOCASE,source_id").all(campaign)
    return {encounters:rows.map(row=>JSON.parse(String(row.content)) as EncounterTemplate)}
  })
}
