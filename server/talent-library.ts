import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {sourceItemId} from '../shared/blueprint-item.ts'
import {readTalentTemplates,type TalentTemplate} from '../shared/talent-template.ts'
import {SCENE_LOOT_SCHEMA_VERSION} from './loot-library.ts'

export const TALENT_LIBRARY_SCHEMA_VERSION=47

export function migrateTalentLibrary(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==SCENE_LOOT_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===SCENE_LOOT_SCHEMA_VERSION)db.exec(`
      CREATE TABLE talent_import_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_id TEXT NOT NULL, content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,source_id)
      );
      CREATE TABLE character_talents(
        campaign TEXT NOT NULL, character TEXT NOT NULL, talent TEXT NOT NULL, PRIMARY KEY(campaign,character,talent),
        FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),
        FOREIGN KEY(campaign,talent) REFERENCES talent_import_sources(campaign,source_id)
      );
      PRAGMA user_version=${TALENT_LIBRARY_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function importTalents(db:DatabaseSync,campaign:string,talents:TalentTemplate[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const saved=db.prepare('SELECT content FROM talent_import_sources WHERE campaign=? AND source_id=?')
    const pending:TalentTemplate[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const talent of talents){
      const prior=saved.get(campaign,talent.id)
      if(!prior)pending.push(talent)
      else if(prior.content===JSON.stringify(talent))unchanged++
      else conflicts.push(talent.id)
    }
    const count=Number(db.prepare('SELECT count(*) AS n FROM talent_import_sources WHERE campaign=?').get(campaign)?.n)
    if(count+pending.length>256)conflicts.push('Bibliotheksgrenze erreicht')
    if(confirm&&!conflicts.length){
      const insert=db.prepare('INSERT INTO talent_import_sources VALUES(?,?,?)')
      for(const row of pending)insert.run(campaign,row.id,JSON.stringify(row))
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function availableTalents(db:DatabaseSync,campaign:string,character:string){
  return db.prepare(`SELECT t.content FROM character_talents a JOIN characters c ON c.campaign=a.campaign AND c.id=a.character
    JOIN talent_import_sources t ON t.campaign=a.campaign AND t.source_id=a.talent
    WHERE a.campaign=? AND a.character=? AND c.level>=json_extract(t.content,'$.minimumLevel')
    ORDER BY t.source_id`).all(campaign,character).map(row=>JSON.parse(String(row.content)) as TalentTemplate)
}

export function verifyTalentBackup(db:DatabaseSync){
  db.prepare('SELECT campaign,character,talent FROM character_talents LIMIT 0').all()
  if(db.prepare('SELECT 1 FROM talent_import_sources GROUP BY campaign HAVING count(*)>256 LIMIT 1').get())throw Error('Talentbibliothek überschreitet das Sicherungsbudget.')
  for(const row of db.prepare('SELECT source_id,content FROM talent_import_sources').iterate()){
    if(readTalentTemplates([JSON.parse(String(row.content))])[0].id!==row.source_id)throw Error('Ungültiger Talentverweis in der Sicherung.')
  }
}

export function talentLibrary(app:FastifyInstance,db:DatabaseSync){
  const url='/api/dm/campaigns/:campaign/talent-library'
  type Campaign={campaign:string}
  app.get<{Params:Campaign}>(url,(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const talents=db.prepare('SELECT content FROM talent_import_sources WHERE campaign=? ORDER BY source_id').all(campaign)
    const assignments=db.prepare('SELECT character AS characterId,talent AS talentId FROM character_talents WHERE campaign=?').all(campaign)
    return {talents:talents.map(row=>JSON.parse(String(row.content)) as TalentTemplate),assignments}
  })
  app.post<{Params:Campaign,Body:{characterId:string,talentId:string,assign:boolean,expected:boolean}}>(url+'/assignment',(req,res)=>{
    const {campaign}=req.params,b=req.body
    if(!b||Object.keys(b).length!==4||!sourceItemId(b.characterId)||!sourceItemId(b.talentId)||
      typeof b.assign!=='boolean'||typeof b.expected!=='boolean')return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      const hero=db.prepare('SELECT level FROM characters WHERE campaign=? AND id=?').get(campaign,b.characterId)
      const talent=db.prepare("SELECT json_extract(content,'$.minimumLevel') AS minimum FROM talent_import_sources WHERE campaign=? AND source_id=?").get(campaign,b.talentId)
      if(!hero||!talent)return res.code(404).send()
      const current=!!db.prepare('SELECT 1 FROM character_talents WHERE campaign=? AND character=? AND talent=?').get(campaign,b.characterId,b.talentId)
      if(current===b.assign)return res.code(204).send()
      if(current!==b.expected)return res.code(409).send()
      if(b.assign&&Number(hero.level)<Number(talent.minimum))return res.code(422).send()
      db.prepare(b.assign?'INSERT INTO character_talents VALUES(?,?,?)':
        'DELETE FROM character_talents WHERE campaign=? AND character=? AND talent=?').run(campaign,b.characterId,b.talentId)
      db.exec('COMMIT')
      return res.code(204).send()
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
}
