import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
type Fighter={id:string,name:string,hp:number,initiative:number,armor:number,hero:boolean,conditions?:string[]}
type Battle={fighters:Fighter[],turn:number,round:number,revision:number,pending:string|null,log:string[]}
type Input={action:string,revision:number,requestId:string,heroes:string[],initiatives:number[],enemy:string,hp:number,armor:number,target:string,roll:number,modifier:number,amount:number,reason:string,condition:string}
const integer=(n:number,min:number,max:number)=>Number.isSafeInteger(n)&&n>=min&&n<=max
export function battles(app:FastifyInstance,db:DatabaseSync){
 if(db.prepare('PRAGMA user_version').get()?.user_version===3)db.exec(`BEGIN;
 CREATE TABLE battles(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),state TEXT NOT NULL);
 CREATE TABLE battle_history(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),state TEXT NOT NULL);
 CREATE TABLE battle_requests(campaign TEXT NOT NULL,request TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(campaign,request));
 PRAGMA user_version=4;COMMIT;`)
 const url='/api/dm/campaigns/:campaign/battle'
 const read=(id:string):Battle|null=>{const row=db.prepare('SELECT state FROM battles WHERE campaign=?').get(id);return row?JSON.parse(String(row.state)):null}
 app.get<{Params:{campaign:string}}>(url,(req)=>({battle:read(req.params.campaign),history:db.prepare('SELECT state FROM battle_history WHERE campaign=? ORDER BY rowid DESC').all(req.params.campaign).map(row=>JSON.parse(String(row.state)) as Battle)}))
 app.post<{Params:{campaign:string},Body:Input}>(url,(req,res)=>{
  const id=req.params.campaign,b=req.body
  if(!b||typeof b.requestId!=='string'||!/^[-a-f0-9]{36}$/.test(b.requestId))return res.code(400).send()
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  db.exec('BEGIN IMMEDIATE')
  try{
   let battle=read(id)
   const previous=db.prepare('SELECT payload FROM battle_requests WHERE campaign=? AND request=?').get(id,b.requestId)
   if(previous){db.exec('ROLLBACK');return previous.payload===JSON.stringify(b)?{battle}:res.code(409).send()}
   const last=db.prepare("SELECT MAX(CAST(json_extract(state,'$.revision') AS INTEGER)) AS revision FROM battle_history WHERE campaign=?").get(id)
   const revision=battle?.revision??Number(last?.revision??0)
   if(revision!==b.revision){db.exec('ROLLBACK');return res.code(409).send()}
   if(b.action==='start'){
    if(battle||!Array.isArray(b.heroes)||b.heroes.length!==2||new Set(b.heroes).size!==2||!Array.isArray(b.initiatives)||b.initiatives.length!==3||!b.initiatives.every(x=>integer(x,-20,50))||typeof b.enemy!=='string'||!b.enemy.trim()||b.enemy.length>100||!integer(b.hp,1,9999)||!integer(b.armor,1,50))throw new RangeError()
    const fighters:Fighter[]=b.heroes.map((h,i)=>{if(typeof h!=='string')throw new RangeError();const row=db.prepare('SELECT name,hp FROM characters WHERE id=? AND campaign=?').get(h,id);if(!row)throw new RangeError();return {id:h,name:String(row.name),hp:Number(row.hp),armor:10,initiative:b.initiatives[i],hero:true}})
    fighters.push({id:randomUUID(),name:b.enemy.trim(),hp:b.hp,armor:b.armor,initiative:b.initiatives[2],hero:false})
    battle={fighters:fighters.sort((a,b)=>b.initiative-a.initiative),turn:0,round:1,revision,pending:null,log:['Begegnung begonnen.']}
   }else{
    if(!battle)throw new RangeError()
    const actor=battle.fighters[battle.turn],target=battle.fighters.find(f=>f.id===b.target)
    switch(b.action){
     case 'attack':{
      if(!target||target.id===actor.id||!integer(b.roll,1,20)||!integer(b.modifier,-20,20))throw new RangeError()
      const hit=b.roll===20||(b.roll!==1&&b.roll+b.modifier>=target.armor)
      battle.pending=hit?target.id:null;battle.log.push(actor.name+' → '+target.name+': '+b.roll+' + '+b.modifier+' = '+(b.roll+b.modifier)+(hit?' · Treffer':' · verfehlt'));break
     }
     case 'condition-add':
     case 'condition-remove': {
      if(!target || typeof b.condition!=='string') throw new RangeError()
      const label=b.condition.trim()
      if(!label || label.length>48 || /[\u0000-\u001f]/.test(label)) throw new RangeError()
      const conditions=target.conditions??[]
      const index=conditions.findIndex(value=>value.toLocaleLowerCase('de')===label.toLocaleLowerCase('de'))
      if(b.action==='condition-add'){
       if(index>=0 || conditions.length>=8) throw new RangeError()
       target.conditions=[...conditions,label]
       battle.log.push(target.name+' · Zustand hinzugefügt: '+label)
      }else{
       if(index<0) throw new RangeError()
       target.conditions=conditions.filter((_,i)=>i!==index)
       battle.log.push(target.name+' · Zustand entfernt: '+conditions[index])
      }
      break
     }
     case 'damage':
     case 'correct':{
      if(!target||!integer(b.amount,0,9999))throw new RangeError()
      if(b.action==='damage'&&battle.pending!==target.id)throw new RangeError()
      if(b.action==='correct'&&(typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>200))throw new RangeError()
      const before=target.hp
      target.hp=b.action==='damage'?Math.max(0,target.hp-b.amount):b.amount
      if(b.action==='damage')battle.pending=null
      if(target.hero)db.prepare('UPDATE characters SET hp=? WHERE id=? AND campaign=?').run(target.hp,target.id,id)
      battle.log.push(target.name+': '+before+' → '+target.hp+' LP · '+(b.action==='damage'?'Schaden '+b.amount:'Korrektur: '+b.reason.trim()));break
     }
     case 'finish':battle.log.push('Begegnung abgeschlossen.');break
     case 'next':
      battle.turn=(battle.turn+1)%battle.fighters.length;if(battle.turn===0)battle.round++
      battle.pending=null;battle.log.push('Am Zug: '+battle.fighters[battle.turn].name);break
     default:throw new RangeError()
    }
   }
   battle.revision++
   db.prepare('INSERT INTO battles VALUES (?,?) ON CONFLICT(campaign) DO UPDATE SET state=excluded.state').run(id,JSON.stringify(battle))
   db.prepare('INSERT INTO battle_requests VALUES (?,?,?)').run(id,b.requestId,JSON.stringify(b))
   if(b.action==='finish'){
    db.prepare('INSERT INTO battle_history VALUES (?,?,?)').run(randomUUID(),id,JSON.stringify(battle))
    db.prepare('DELETE FROM battles WHERE campaign=?').run(id)
    db.exec('COMMIT');return {battle:null,revision:battle.revision}
   }
   db.exec('COMMIT');return {battle,revision:battle.revision}
  }catch(err){db.exec('ROLLBACK');if(err instanceof RangeError)return res.code(400).send();throw err}
 })
}
