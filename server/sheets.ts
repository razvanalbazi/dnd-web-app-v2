import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {attributes,initialDetails,type Details,type Ability} from '../shared/sheet.ts'

export function loadDetails(db:DatabaseSync,id:string):Details {
  const row=db.prepare('SELECT contents FROM character_details WHERE character=?').get(id)
  return row?JSON.parse(String(row.contents)):initialDetails()
}
function validAbility(a:Ability):boolean {
  return !!a && typeof a.name==='string' && !!a.name.trim() && a.name.length<=80 &&
    typeof a.description==='string' && a.description.length<=500 &&
    Number.isInteger(a.maximum) && a.maximum>=0 && a.maximum<=99 &&
    Number.isInteger(a.remaining) && a.remaining>=0 && a.remaining<=a.maximum &&
    (a.attackBonus===undefined || (Number.isInteger(a.attackBonus) && a.attackBonus>=0 && a.attackBonus<=10)) &&
    ['none','short','long'].includes(a.recovery)
}
export function sheets(app:FastifyInstance,db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version===5)db.exec(`BEGIN;
    CREATE TABLE character_details(character TEXT PRIMARY KEY REFERENCES characters(id), contents TEXT NOT NULL);
    PRAGMA user_version=6; COMMIT;`)
  type Body={action:string,revision:number,scores:Details['scores'],abilities:Ability[],index:number}
  app.post<{Params:{campaign:string,id:string},Body:Body}>('/api/dm/campaigns/:campaign/characters/:id/sheet',{bodyLimit:65536},(req,res)=>{
    const {campaign,id}=req.params,b=req.body
    if(!db.prepare('SELECT 1 FROM characters WHERE id=? AND campaign=?').get(id,campaign))return res.code(404).send()
    const current=loadDetails(db,id)
    if(!b||b.revision!==current.revision)return res.code(409).send()
    if(b.action==='edit'){
      if(!b.scores||!attributes.every(key=>Number.isInteger(b.scores[key])&&b.scores[key]>=1&&b.scores[key]<=30)||
        !Array.isArray(b.abilities)||b.abilities.length>12||!b.abilities.every(validAbility))return res.code(400).send()
      current.scores=Object.fromEntries(attributes.map(key=>[key,b.scores[key]])) as Details['scores']
      current.abilities=b.abilities.map(({name,description,maximum,remaining,recovery,attackBonus})=>({name:name.trim(),description,maximum,remaining,recovery,attackBonus:attackBonus??0}))
    }else if(b.action==='use'){
      const ability=Number.isInteger(b.index)?current.abilities[b.index]:undefined
      if(!ability||ability.remaining<1)return res.code(400).send()
      ability.remaining--
    }else if(b.action==='short'||b.action==='long'){
      for(const a of current.abilities)if(a.recovery==='short'||(a.recovery==='long'&&b.action==='long'))a.remaining=a.maximum
    }else return res.code(400).send()
    current.revision++
    const result=db.prepare(`INSERT INTO character_details VALUES (?,?)
      ON CONFLICT(character) DO UPDATE SET contents=excluded.contents
      WHERE json_extract(character_details.contents,'$.revision')=?`).run(id,JSON.stringify(current),b.revision)
    return result.changes ? current : res.code(409).send()
  })
}
