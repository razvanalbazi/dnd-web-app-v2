import {randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {NpcReference} from '../shared/npc-reference.ts'
import {PORTRAIT_LIBRARY_SCHEMA_VERSION} from './portraits.ts'

export const NPC_LIBRARY_SCHEMA_VERSION=36

export function migrateNpcLibrary(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==PORTRAIT_LIBRARY_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===PORTRAIT_LIBRARY_SCHEMA_VERSION)db.exec(`
      CREATE UNIQUE INDEX npcs_campaign_id ON npcs(campaign,id);
      CREATE TABLE npc_import_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_id TEXT NOT NULL,
        npc TEXT UNIQUE NOT NULL, content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,source_id), FOREIGN KEY(campaign,npc) REFERENCES npcs(campaign,id)
      );
      PRAGMA user_version=${NPC_LIBRARY_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function npcImportBatch(db:DatabaseSync,campaign:string,records:NpcReference[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const saved=db.prepare('SELECT content FROM npc_import_sources WHERE campaign=? AND source_id=?')
    const pending:NpcReference[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const entry of records){
      const prior=saved.get(campaign,entry.id)
      if(!prior)pending.push(entry)
      else if(prior.content===JSON.stringify(entry))unchanged++
      else conflicts.push(entry.id)
    }
    if(confirm&&!conflicts.length){
      const npc=db.prepare('INSERT INTO npcs(id,campaign,name,role,note,revision) VALUES(?,?,?,?,?,1)')
      const source=db.prepare('INSERT INTO npc_import_sources(campaign,source_id,npc,content) VALUES(?,?,?,?)')
      for(const row of pending){
        const id=randomUUID()
        npc.run(id,campaign,row.name.trim(),row.kind.trim(),row.description)
        source.run(campaign,row.id,id,JSON.stringify(row))
      }
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}
