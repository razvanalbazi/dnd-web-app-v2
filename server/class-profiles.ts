import {assignedClassReference,type ClassReference,type SpecializationReference} from '../shared/blueprint-class.ts'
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

export function migrateClassReferences(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==28)return
  atomic(db,()=>{
    if(db.prepare('PRAGMA user_version').get()?.user_version!==28)return
    db.exec(`
      CREATE TABLE blueprint_class_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id),source_id TEXT NOT NULL,content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,source_id)
      );
      CREATE TABLE blueprint_specialization_sources(
        campaign TEXT NOT NULL,source_id TEXT NOT NULL,class_source TEXT NOT NULL,profile TEXT NOT NULL,
        content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,source_id),UNIQUE(campaign,profile),
        FOREIGN KEY(campaign,class_source) REFERENCES blueprint_class_sources(campaign,source_id),
        FOREIGN KEY(campaign,profile) REFERENCES class_profiles(campaign,id)
      );
      PRAGMA user_version=29;`)
  })
}

export function insertClassReferences(db:DatabaseSync,campaign:string,classes:ClassReference[],specializations:SpecializationReference[],knownClasses=classes){
  const byId=new Map(knownClasses.map(c=>[c.id,c]))
  const insertClass=db.prepare('INSERT INTO blueprint_class_sources(campaign,source_id,content) VALUES(?,?,?)')
  const insertSpec=db.prepare('INSERT INTO blueprint_specialization_sources(campaign,source_id,class_source,profile,content) VALUES(?,?,?,?,?)')
  const insertProfile=db.prepare('INSERT INTO class_profiles(id,campaign,request,name,specialization) VALUES(?,?,?,?,?)')
  for(const c of classes)insertClass.run(campaign,c.id,JSON.stringify(c))
  for(const spec of specializations){
    const profile=randomUUID()
    insertProfile.run(profile,campaign,randomUUID(),byId.get(spec.classId)!.name,spec.name)
    insertSpec.run(campaign,spec.id,spec.classId,profile,JSON.stringify(spec))
  }
}

function classReferencePair(row:{classSource?:unknown,specializationSource?:unknown}){
  if(typeof row.classSource!=='string'||typeof row.specializationSource!=='string')return
  return {class:JSON.parse(row.classSource) as ClassReference,specialization:JSON.parse(row.specializationSource) as SpecializationReference}
}

export function assignedReferenceFor(db:DatabaseSync,campaign:string,character:string){
  const row=db.prepare(`SELECT c.content AS classSource,s.content AS specializationSource,h.level
    FROM class_assignments a JOIN characters h ON h.id=a.character AND h.campaign=a.campaign
    JOIN blueprint_specialization_sources s ON s.profile=a.profile AND s.campaign=a.campaign
    JOIN blueprint_class_sources c ON c.campaign=s.campaign AND c.source_id=s.class_source
    WHERE a.campaign=? AND a.character=?`).get(campaign,character)
  const pair=row&&classReferencePair(row)
  return pair?assignedClassReference(pair,Number(row.level)):null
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
    const profiles=db.prepare(`SELECT p.id,p.name,p.specialization,p.features,c.content AS classSource,s.content AS specializationSource
      FROM class_profiles p
      LEFT JOIN blueprint_specialization_sources s ON s.profile=p.id AND s.campaign=p.campaign
      LEFT JOIN blueprint_class_sources c ON c.source_id=s.class_source AND c.campaign=s.campaign
      WHERE p.campaign=? ORDER BY p.name,p.specialization,p.id`).all(campaign)
    return {profiles:profiles.map(({features,classSource,specializationSource,...profile})=>({...profile,
      features:JSON.parse(String(features)) as Features,reference:classReferencePair({classSource,specializationSource})}))}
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
