import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance} from 'fastify'
import type {ArmorProfile,ArmorSource} from '../shared/combat.ts'

export function armorProfile(db:DatabaseSync,campaign:string,character:string):ArmorProfile{
  const row=db.prepare('SELECT recorded_armor,included_armor,revision FROM character_armor WHERE campaign=? AND character=?').get(campaign,character)
  return {
    revision:Number(row?.revision??0),
    source:row?.recorded_armor==null?null:{recordedArmor:Number(row.recorded_armor),includedArmor:Number(row.included_armor)}
  }
}

function validSource(source:ArmorSource|null){
  return source===null||!!source&&Object.keys(source).length===2&&
    Number.isInteger(source.recordedArmor)&&source.recordedArmor>=1&&source.recordedArmor<=50&&
    Number.isInteger(source.includedArmor)&&source.includedArmor>=0&&source.includedArmor<source.recordedArmor
}

export function armorProfiles(app:FastifyInstance,db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version===24){
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare('PRAGMA user_version').get()?.user_version===24)db.exec(`
        CREATE TABLE character_armor(
          campaign TEXT NOT NULL,
          character TEXT NOT NULL,
          recorded_armor INTEGER,
          included_armor INTEGER,
          revision INTEGER NOT NULL CHECK(revision>=1),
          PRIMARY KEY(campaign,character),
          FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),
          CHECK((recorded_armor IS NULL AND included_armor IS NULL) OR
            (recorded_armor IS NOT NULL AND included_armor IS NOT NULL AND
              recorded_armor BETWEEN 1 AND 50 AND included_armor>=0 AND included_armor<recorded_armor))
        );
        PRAGMA user_version=25;`)
      db.exec('COMMIT')
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  }
  app.post<{Params:{campaign:string,character:string},Body:ArmorProfile}>('/api/dm/campaigns/:campaign/characters/:character/armor-profile',(req,res)=>{
    const body=req.body,{campaign,character}=req.params
    if(!body||Object.keys(body).length!==2||!validSource(body.source)||
      !Number.isSafeInteger(body.revision)||body.revision<0)return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      if(!db.prepare('SELECT 1 FROM characters WHERE campaign=? AND id=?').get(campaign,character))return res.code(404).send()
      const current=armorProfile(db,campaign,character)
      const same=current.source?.recordedArmor===body.source?.recordedArmor&&current.source?.includedArmor===body.source?.includedArmor
      if(same&&(current.revision===body.revision||current.revision===body.revision+1))return current
      if(current.revision!==body.revision)return res.code(409).send({reason:'stale'})
      if(db.prepare(`SELECT 1 FROM battles,json_each(battles.state,'$.fighters') AS f
        WHERE campaign=? AND json_extract(f.value,'$.id')=? AND json_extract(f.value,'$.hero')=1`).get(campaign,character)){
        return res.code(409).send({reason:'battle'})
      }
      const revision=current.revision+1,source=body.source
      db.prepare(`INSERT INTO character_armor(campaign,character,recorded_armor,included_armor,revision) VALUES(?,?,?,?,?)
        ON CONFLICT(campaign,character) DO UPDATE SET recorded_armor=excluded.recorded_armor,included_armor=excluded.included_armor,revision=excluded.revision`)
        .run(campaign,character,source?.recordedArmor??null,source?.includedArmor??null,revision)
      db.exec('COMMIT')
      return {source,revision}
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
}
