import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {attributes,spellAttributes,initialDetails,spendAbility,type Details,type Ability,type Pool} from '../shared/sheet.ts'

export function loadDetails(db:DatabaseSync,id:string):Details {
  const row=db.prepare('SELECT contents FROM character_details WHERE character=?').get(id)
  if(!row)return initialDetails()
  const sheet=JSON.parse(String(row.contents)) as Details
  sheet.pools??=[]
  return sheet
}
function validResource(r:Pool|Ability){
  return !!r && typeof r.name==='string' && !!r.name.trim() && r.name.length<=80 &&
    Number.isInteger(r.maximum) && r.maximum>=0 && r.maximum<=99 &&
    Number.isInteger(r.remaining) && r.remaining>=0 && r.remaining<=r.maximum &&
    ['none','short','long'].includes(r.recovery)
}
function validPool(p:Pool){
  return validResource(p) && typeof p.id==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(p.id)
}
function validAbility(a:Ability,poolIds:Set<string>){
  return validResource(a) && typeof a.description==='string' && a.description.length<=500 &&
    (a.healing===undefined
      ?a.spellAttribute===undefined||spellAttributes.includes(a.spellAttribute)
      :a.healing!==null&&['self','party'].includes(a.healing.target)&&Number.isInteger(a.healing.maxRoll)&&
        a.healing.maxRoll>=1&&a.healing.maxRoll<=99&&a.spellAttribute===undefined&&!a.attackBonus) &&
    (a.poolId===undefined||poolIds.has(a.poolId)) &&
    (a.attackBonus===undefined || (Number.isInteger(a.attackBonus) && a.attackBonus>=0 && a.attackBonus<=10))
}
export function sheets(app:FastifyInstance,db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version===5)db.exec(`BEGIN;
    CREATE TABLE character_details(character TEXT PRIMARY KEY REFERENCES characters(id), contents TEXT NOT NULL);
    PRAGMA user_version=6; COMMIT;`)
  type Body={editorVersion?:number,action:string,revision:number,scores:Details['scores'],abilities:Ability[],pools?:Pool[],index:number}
  app.post<{Params:{campaign:string,id:string},Body:Body}>('/api/dm/campaigns/:campaign/characters/:id/sheet',{bodyLimit:65536},(req,res)=>{
    const {campaign,id}=req.params,b=req.body
    if(!db.prepare('SELECT 1 FROM characters WHERE id=? AND campaign=?').get(id,campaign))return res.code(404).send()
    const current=loadDetails(db,id)
    if(!b||b.revision!==current.revision)return res.code(409).send()
    if(b.action==='edit'){
      // An older editor cannot represent a pooled sheet without losing its bindings.
      if(b.editorVersion!==3&&current.abilities.some(a=>a.healing!==undefined))return res.code(409).send()
      if(b.editorVersion!==2&&b.editorVersion!==3&&current.abilities.some(a=>a.spellAttribute!==undefined))return res.code(409).send()
      if(b.pools===undefined&&current.pools.length)return res.code(409).send()
      const pools=b.pools===undefined?[]:b.pools
      if(!Array.isArray(pools)||pools.length>12||!pools.every(validPool))return res.code(400).send()
      const poolIds=new Set(pools.map(p=>p.id))
      if(poolIds.size!==pools.length)return res.code(400).send()
      if(!b.scores||!attributes.every(key=>Number.isInteger(b.scores[key])&&b.scores[key]>=1&&b.scores[key]<=30)||
        !Array.isArray(b.abilities)||b.abilities.length>12||!b.abilities.every(a=>validAbility(a,poolIds)))return res.code(400).send()
      if(b.editorVersion!==3&&b.abilities.some(a=>a.healing!==undefined))return res.code(400).send()
      current.scores=Object.fromEntries(attributes.map(key=>[key,b.scores[key]])) as Details['scores']
      current.pools=pools.map(({id,name,maximum,remaining,recovery})=>({id,name:name.trim(),maximum,remaining,recovery}))
      current.abilities=b.abilities.map(({name,description,maximum,remaining,recovery,attackBonus,poolId,spellAttribute,healing})=>({
        name:name.trim(),description,maximum,remaining,recovery,attackBonus:attackBonus??0,poolId,spellAttribute,
        ...(healing?{healing:{target:healing.target,maxRoll:healing.maxRoll}}:{})
      }))
    }else if(b.action==='use'){
      const ability=Number.isInteger(b.index)?current.abilities[b.index]:undefined
      if(!ability||ability.healing||!spendAbility(ability,current.pools))return res.code(400).send()
    }else if(b.action==='short'||b.action==='long'){
      for(const a of [...current.pools,...current.abilities.filter(ability=>ability.poolId===undefined)])if(a.recovery==='short'||(a.recovery==='long'&&b.action==='long'))a.remaining=a.maximum
    }else return res.code(400).send()
    current.revision++
    const result=db.prepare(`INSERT INTO character_details VALUES (?,?)
      ON CONFLICT(character) DO UPDATE SET contents=excluded.contents
      WHERE json_extract(character_details.contents,'$.revision')=?`).run(id,JSON.stringify(current),b.revision)
    return result.changes ? current : res.code(409).send()
  })
}
