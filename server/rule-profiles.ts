import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance} from 'fastify'
import {defaultBaseArmor,type RuleProfile} from '../shared/combat.ts'

export function ruleProfile(db:DatabaseSync,campaign:string):RuleProfile{
  const row=db.prepare('SELECT base_armor AS baseArmor,revision FROM campaign_rules WHERE campaign=?').get(campaign)
  return row?{baseArmor:Number(row.baseArmor),revision:Number(row.revision)}:{baseArmor:defaultBaseArmor,revision:0}
}

export function ruleProfiles(app:FastifyInstance,db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version===23){
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare('PRAGMA user_version').get()?.user_version===23)db.exec(`
        CREATE TABLE campaign_rules(
          campaign TEXT PRIMARY KEY REFERENCES campaigns(id),
          base_armor INTEGER NOT NULL CHECK(base_armor BETWEEN 1 AND 50),
          revision INTEGER NOT NULL CHECK(revision>=1)
        );
        PRAGMA user_version=24;`)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  app.post<{Params:{campaign:string},Body:RuleProfile}>('/api/dm/campaigns/:campaign/rule-profile',(req,res)=>{
    const body=req.body,{campaign}=req.params
    if(!body||Object.keys(body).length!==2||!Number.isInteger(body.baseArmor)||body.baseArmor<1||body.baseArmor>50||
      !Number.isSafeInteger(body.revision)||body.revision<0)return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
      const current=ruleProfile(db,campaign)
      if(current.baseArmor===body.baseArmor&&(current.revision===body.revision||current.revision===body.revision+1))return current
      if(current.revision!==body.revision)return res.code(409).send({reason:'stale',profile:current})
      if(db.prepare('SELECT 1 FROM battles WHERE campaign=?').get(campaign))return res.code(409).send({reason:'battle',profile:current})
      const revision=current.revision+1
      db.prepare(`INSERT INTO campaign_rules(campaign,base_armor,revision) VALUES(?,?,?)
        ON CONFLICT(campaign) DO UPDATE SET base_armor=excluded.base_armor,revision=excluded.revision`).run(campaign,body.baseArmor,revision)
      db.exec('COMMIT')
      return {baseArmor:body.baseArmor,revision}
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
}
