import {randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {ClassFeatureStatus} from '../shared/combat.ts'
import type {FastifyInstance} from 'fastify'

function migrate(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==16)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===16)db.exec(`
      CREATE TABLE class_profiles (
        id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),request TEXT NOT NULL,
        name TEXT NOT NULL,specialization TEXT NOT NULL,UNIQUE(campaign,request),UNIQUE(campaign,id)
      );
      CREATE TABLE class_assignments (
        campaign TEXT NOT NULL,character TEXT NOT NULL,profile TEXT,
        PRIMARY KEY(campaign,character),
        FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),
        FOREIGN KEY(campaign,profile) REFERENCES class_profiles(campaign,id)
      );
      CREATE TABLE class_assignment_requests (
        campaign TEXT NOT NULL,character TEXT NOT NULL,request TEXT NOT NULL,profile TEXT,
        PRIMARY KEY(campaign,request),
        FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),
        FOREIGN KEY(campaign,profile) REFERENCES class_profiles(campaign,id)
      );
      PRAGMA user_version=17;`)
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}
export function profileFor(db:DatabaseSync,campaign:string,character:string){
  return db.prepare(`SELECT p.id,p.name,p.specialization FROM class_assignments a JOIN class_profiles p
    ON p.id=a.profile AND p.campaign=a.campaign WHERE a.character=? AND a.campaign=?`).get(character,campaign)
}
function atomic<T>(db:DatabaseSync,work:()=>T):T{
  db.exec('BEGIN IMMEDIATE')
  try{const result=work();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
}
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v)
const label=(v:unknown):v is string=>typeof v==='string'&&v.length<=80&&!/[\p{Cc}\p{Cf}]/u.test(v)
type Params={campaign:string,character:string}
type ClassFeature={name:string,level:number,armor:number}
type Features={class?:ClassFeature,specialization?:ClassFeature}
type Create={name:string,specialization:string,requestId:string,features?:Features}

export function migrateClassFeatures(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==22)return
  atomic(db,()=>{
    if(db.prepare('PRAGMA user_version').get()?.user_version!==22)return
    db.exec("ALTER TABLE class_profiles ADD COLUMN features TEXT NOT NULL DEFAULT '{}'; PRAGMA user_version=23;")
  })
}

function parseFeatures(raw:unknown,specialization:string):Features|null{
  if(raw===undefined)return {}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
  const result:Features={}
  for(const [scope,value] of Object.entries(raw)){
    if((scope!=='class'&&scope!=='specialization')||(scope==='specialization'&&!specialization))return null
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3||
       !label(value.name)||!value.name.trim()||!Number.isInteger(value.level)||value.level<1||value.level>20||
       !Number.isInteger(value.armor)||value.armor<1||value.armor>5)return null
    result[scope]={name:value.name.trim(),level:value.level,armor:value.armor}
  }
  return result
}

export function classFeaturesFor(db:DatabaseSync,character:string):ClassFeatureStatus[]{
  const row=db.prepare(`SELECT p.features,h.level FROM characters h
    JOIN class_assignments a ON a.character=h.id AND a.campaign=h.campaign
    JOIN class_profiles p ON p.id=a.profile AND p.campaign=h.campaign WHERE h.id=?`).get(character)
  if(!row)return []
  const features=JSON.parse(String(row.features)) as Features
  return (['class','specialization'] as const).flatMap(scope=>{
    const feature=features[scope]
    return feature?[{...feature,scope,active:Number(row.level)>=feature.level}]:[]
  })
}

export function classArmorFor(db:DatabaseSync,fighter:{id:string,hero:boolean}){
  const classArmor=fighter.hero?classFeaturesFor(db,fighter.id).reduce((sum,feature)=>sum+(feature.active?feature.armor:0),0):0
  return {classArmor}
}
type Assign={profileId:string|null,requestId:string}
export function classProfiles(app:FastifyInstance,db:DatabaseSync){
  migrate(db)
  const base='/api/dm/campaigns/:campaign'
  app.get<{Params:Params}>(base+'/class-profiles',(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const profiles=db.prepare('SELECT id,name,specialization,features FROM class_profiles WHERE campaign=? ORDER BY name,specialization,id').all(campaign)
    return {profiles:profiles.map(({features,...profile})=>({...profile,features:JSON.parse(String(features)) as Features}))}
  })
  app.post<{Params:Params,Body:Create}>(base+'/class-profiles',(req,res)=>{
    const b=req.body,{campaign}=req.params
    if(!uuid(b?.requestId)||!label(b.name)||!b.name.trim()||!label(b.specialization)||Object.keys(b).some(key=>!['name','specialization','requestId','features'].includes(key)))return res.code(400).send()
    const name=b.name.trim(),specialization=b.specialization.trim()
    const features=parseFeatures(b.features,specialization)
    if(!features)return res.code(400).send()
    const encoded=JSON.stringify({class:features.class,specialization:features.specialization})
    const prior=atomic(db,()=>{
      db.prepare(`INSERT INTO class_profiles(id,campaign,request,name,specialization,features)
        SELECT ?,id,?,?,?,? FROM campaigns WHERE id=? ON CONFLICT(campaign,request) DO NOTHING`)
        .run(randomUUID(),b.requestId,name,specialization,encoded,campaign)
      return db.prepare('SELECT id,name,specialization,features FROM class_profiles WHERE campaign=? AND request=?').get(campaign,b.requestId)
    })
    if(!prior)return res.code(404).send()
    return prior.name===name&&prior.specialization===specialization&&prior.features===encoded?{id:prior.id}:res.code(409).send()
  })
  app.post<{Params:Params,Body:Assign}>(base+'/characters/:character/class-profile',(req,res)=>{
    const b=req.body,{campaign,character}=req.params
    if(!uuid(b?.requestId)||(b.profileId!==null&&!uuid(b.profileId))||Object.keys(b).length!==2)return res.code(400).send()
    const status=atomic(db,()=>{
      const prior=db.prepare('SELECT character,profile FROM class_assignment_requests WHERE campaign=? AND request=?').get(campaign,b.requestId)
      if(prior)return prior.character===character&&prior.profile===b.profileId?204:409
      if(!db.prepare('SELECT 1 FROM characters WHERE campaign=? AND id=?').get(campaign,character)||
        (b.profileId&&!db.prepare('SELECT 1 FROM class_profiles WHERE campaign=? AND id=?').get(campaign,b.profileId)))return 404
      const fighter={id:character,hero:true}
      const previousArmor=classArmorFor(db,fighter).classArmor
      db.prepare(`INSERT INTO class_assignments(campaign,character,profile) VALUES(?,?,?)
        ON CONFLICT(campaign,character) DO UPDATE SET profile=excluded.profile`).run(campaign,character,b.profileId)
      if(classArmorFor(db,fighter).classArmor!==previousArmor){
        // Invalidate stale attack inputs while keeping any already resolved hit.
        db.prepare(`UPDATE battles SET state=json_set(state,'$.revision',json_extract(state,'$.revision')+1)
          WHERE campaign=? AND EXISTS(SELECT 1 FROM json_each(battles.state,'$.fighters') AS f
          WHERE json_extract(f.value,'$.id')=? AND json_extract(f.value,'$.hero')=1)`).run(campaign,character)
      }
      db.prepare('INSERT INTO class_assignment_requests(campaign,character,request,profile) VALUES(?,?,?,?)')
        .run(campaign,character,b.requestId,b.profileId)
      return 204
    })
    return res.code(status).send()
  })
}
