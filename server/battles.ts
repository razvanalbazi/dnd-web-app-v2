import type {EncounterObject,EncounterTemplate} from '../shared/encounter-template.ts'
import type {EnemyReference} from '../shared/enemy-reference.ts'
import {sourceItemId} from '../shared/blueprint-item.ts'
import {enemyMaxHp,heroMaxHp} from './health.ts'
import {armorProfile} from './armor-profiles.ts'
import {ruleProfile} from './rule-profiles.ts'
import {classArmorFor} from './class-profiles.ts'
import {combatGear} from './equipment.ts'
import {normalizedBaseArmor,attackHits,effectiveArmor,enterBossPhaseAfterDamage,type BossPhase,type BossPhaseConfig,type ConditionArmor,type HealingResult} from '../shared/combat.ts'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
type EnemyTemplate={sourceId:string,partySize:number|null}
type EnemyInput={enemyTemplate?:EnemyTemplate,bossPhase?:BossPhaseConfig,name:string,hp:number,armor:number,initiative:number,portrait?:string|null}
type Fighter={enemyTemplate?:EnemyTemplate,bossPhase?:BossPhase,startingHp?:number,maxHp?:number,portrait?:string,id:string,name:string,hp:number,initiative:number,armor:number,hero:boolean,conditions?:string[],conditionArmor?:ConditionArmor[]}
type Battle={encounter?:ActiveEncounter,playerHealing?:HealingResult,acted?:string[],playerActionsEnabled?:boolean,playerAttack?:{actor:string,target:string,hit:boolean,origin:"dm"|"player"},fighters:Fighter[],turn:number,round:number,revision:number,pending:string|null,log:string[]}
type ObjectState=Omit<EncounterObject,'count'|'mode'>&{instance:string,hpMax:number}
type ActiveEncounter={sourceId:string,partySize:number,name:string,mapSource:string|null,objects:ObjectState[]}
type EncounterInput={sourceId:string,partySize:number,counts:{id:string,count:number}[]}
type Input={encounterTemplate?:EncounterInput,enabled?:boolean,enemies?:EnemyInput[],heroPortraits?:(string|null)[],action:string,revision:number,requestId:string,heroes:string[],initiatives:number[],enemy:string,hp:number,armor:number,target:string,roll:number,modifier:number,amount:number,reason:string,condition:string,armorDelta?:number}
const integer=(n:number,min:number,max:number)=>Number.isSafeInteger(n)&&n>=min&&n<=max
function activeEncounter(db:DatabaseSync,campaign:string,preset:EncounterInput,heroes:string[],enemies:EnemyInput[]):ActiveEncounter{
  if(!preset||typeof preset!=='object'||Object.keys(preset).length!==3||!sourceItemId(preset.sourceId)||
    preset.partySize!==heroes.length||!Array.isArray(preset.counts))throw new RangeError()
  const row=db.prepare('SELECT content FROM encounter_import_sources WHERE campaign=? AND source_id=?').get(campaign,preset.sourceId)
  if(!row)throw new RangeError()
  const template=JSON.parse(String(row.content)) as EncounterTemplate
  const variant=template.variants.find(entry=>entry.partySize===preset.partySize)
  if(!variant)throw new RangeError()
  const counts=new Map<string,number>()
  for(const entry of preset.counts){
    if(!entry||Object.keys(entry).length!==2||!sourceItemId(entry.id)||counts.has(entry.id)||
      !template.objects.some(object=>object.id===entry.id&&object.mode!=='fixed'&&integer(entry.count,0,object.count)))throw new RangeError()
    counts.set(entry.id,entry.count)
  }
  const roster=new Map<string,number>()
  for(const enemy of enemies){
    const source=enemy.enemyTemplate
    if(!source||(source.partySize!==null&&source.partySize!==preset.partySize))throw new RangeError()
    const linked=db.prepare('SELECT content FROM enemy_import_sources WHERE campaign=? AND source_id=?').get(campaign,source.sourceId)
    if(!linked)throw new RangeError()
    const profile=JSON.parse(String(linked.content)) as EnemyReference
    if(source.partySize===null&&profile.variants.some(entry=>entry.partySize===preset.partySize))throw new RangeError()
    roster.set(source.sourceId,(roster.get(source.sourceId)??0)+1)
  }
  if(roster.size!==variant.roster.length||variant.roster.some(entry=>entry.count!==roster.get(entry.enemyId)))throw new RangeError()
  const objects=template.objects.flatMap(({count,mode,...object})=>Array.from({length:mode==='fixed'?count:counts.get(object.id)??0},
    ()=>({...object,instance:randomUUID(),hpMax:object.hp})))
  return {sourceId:template.id,partySize:preset.partySize,name:template.name,mapSource:template.mapSource,objects}
}

export function battles(app:FastifyInstance,db:DatabaseSync){
 if(db.prepare('PRAGMA user_version').get()?.user_version===3)db.exec(`BEGIN;
 CREATE TABLE battles(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),state TEXT NOT NULL);
 CREATE TABLE battle_history(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),state TEXT NOT NULL);
 CREATE TABLE battle_requests(campaign TEXT NOT NULL,request TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(campaign,request));
 PRAGMA user_version=4;COMMIT;`)
 const url='/api/dm/campaigns/:campaign/battle'
 const withGear=(b:Battle|null,fighterCampaign:string)=>b?{...b,fighters:b.fighters.map(f=>({...f,maxHp:f.hero?heroMaxHp(db,fighterCampaign,f):enemyMaxHp(f),...combatGear(db,f),...classArmorFor(db,f)}))}:null
 const read=(id:string):Battle|null=>{const row=db.prepare('SELECT state FROM battles WHERE campaign=?').get(id);return row?JSON.parse(String(row.state)):null}
 app.get<{Params:{campaign:string}}>(url,(req)=>({battle:withGear(read(req.params.campaign),req.params.campaign),history:db.prepare('SELECT state FROM battle_history WHERE campaign=? ORDER BY rowid DESC').all(req.params.campaign).map(row=>JSON.parse(String(row.state)) as Battle)}))
 app.post<{Params:{campaign:string},Body:Input}>(url,{bodyLimit:32768},(req,res)=>{
  const id=req.params.campaign,b=req.body
  if(!b||typeof b.requestId!=='string'||!/^[-a-f0-9]{36}$/.test(b.requestId))return res.code(400).send()
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id))return res.code(404).send()
  db.exec('BEGIN IMMEDIATE')
  try{
   let battle=read(id)
   const previous=db.prepare('SELECT payload FROM battle_requests WHERE campaign=? AND request=?').get(id,b.requestId)
   if(previous){db.exec('ROLLBACK');return previous.payload===JSON.stringify(b)?{battle:withGear(battle,id)}:res.code(409).send()}
   const last=db.prepare("SELECT MAX(CAST(json_extract(state,'$.revision') AS INTEGER)) AS revision FROM battle_history WHERE campaign=?").get(id)
   const revision=battle?.revision??Number(last?.revision??0)
   if(revision!==b.revision){db.exec('ROLLBACK');return res.code(409).send()}
   if(b.action==='start'){
    if(battle || !Array.isArray(b.heroes) || b.heroes.length<1 || b.heroes.length>12 ||
       new Set(b.heroes).size!==b.heroes.length || !Array.isArray(b.initiatives))throw new RangeError()
    const enemies:EnemyInput[]=b.enemies===undefined
      ? [{name:b.enemy,hp:b.hp,armor:b.armor,initiative:b.initiatives[b.heroes.length]}]
      : b.enemies
    if(!Array.isArray(enemies)||!enemies.length||enemies.length>12||
       b.initiatives.length!==b.heroes.length+enemies.length||
       !b.initiatives.every(value=>integer(value,-20,50)))throw new RangeError()
    const validPortrait=(value:unknown)=>value==null||value==='wanderer'
    if(b.heroPortraits!==undefined&&(!Array.isArray(b.heroPortraits)||b.heroPortraits.length!==b.heroes.length||!b.heroPortraits.every(validPortrait)))throw new RangeError()
    const {baseArmor}=ruleProfile(db,id)
    const fighters:Fighter[]=b.heroes.map((h,i)=>{
      if(typeof h!=='string')throw new RangeError()
      const row=db.prepare('SELECT name,hp,COALESCE(max_hp,hp) AS maxHp FROM characters WHERE id=? AND campaign=?').get(h,id)
      if(!row)throw new RangeError()
      const hp=Number(row.hp)
      return {id:h,name:String(row.name),hp,startingHp:hp,maxHp:Number(row.maxHp),armor:normalizedBaseArmor(baseArmor,armorProfile(db,id,h).source),initiative:b.initiatives[i],hero:true,portrait:b.heroPortraits?.[i]??undefined}
    })
    for(const [i,enemy] of enemies.entries()){
      if(!enemy||typeof enemy.name!=='string'||!enemy.name.trim()||enemy.name.length>100||
        !integer(enemy.hp,1,9999)||!integer(enemy.armor,1,50)||enemy.initiative!==b.initiatives[b.heroes.length+i]||!validPortrait(enemy.portrait))throw new RangeError()
      const template=enemy.enemyTemplate
      if(template!==undefined){
        if(!template||typeof template!=='object'||Object.keys(template).length!==2||!sourceItemId(template.sourceId)||
          (template.partySize!==null&&!integer(template.partySize,1,12)))throw new RangeError()
        const row=db.prepare('SELECT content FROM enemy_import_sources WHERE campaign=? AND source_id=?').get(id,template.sourceId)
        if(!row||!(JSON.parse(String(row.content)) as EnemyReference).variants.some(v=>v.partySize===template.partySize))throw new RangeError()
      }
      const phase=enemy.bossPhase
      if(phase!==undefined && (!phase||typeof phase!=='object'||Object.keys(phase).some(k=>!['name','threshold','armorDelta'].includes(k))||
        typeof phase.name!=='string'||!phase.name.trim()||phase.name.length>48||/[\p{Cc}\p{Cf}]/u.test(phase.name)||
        !integer(phase.threshold,1,enemy.hp-1)||!integer(phase.armorDelta,-5,5)))throw new RangeError()
      fighters.push({...(template?{enemyTemplate:{sourceId:template.sourceId,partySize:template.partySize}}:{}),...(phase?{bossPhase:{name:phase.name.trim(),threshold:phase.threshold,armorDelta:phase.armorDelta,active:false,triggered:false}}:{}),
        id:randomUUID(),name:enemy.name.trim(),hp:enemy.hp,startingHp:enemy.hp,maxHp:enemy.hp,armor:enemy.armor,initiative:enemy.initiative,hero:false,portrait:enemy.portrait??undefined})
    }
    const encounter=b.encounterTemplate===undefined?undefined:activeEncounter(db,id,b.encounterTemplate,b.heroes,enemies)
    battle={...(encounter?{encounter}:{}),fighters:fighters.sort((a,b)=>b.initiative-a.initiative),turn:0,round:1,revision,pending:null,log:['Begegnung begonnen.']}
   }else{
    if(!battle)throw new RangeError()
    const actor=battle.fighters[battle.turn],target=battle.fighters.find(f=>f.id===b.target)
    switch(b.action){
     case 'player-actions':
      if(typeof b.enabled!=='boolean')throw new RangeError()
      battle.playerActionsEnabled=b.enabled
      if(!b.enabled && battle.playerAttack?.origin==='player')battle.playerAttack.origin='dm'
      battle.log.push(b.enabled?'Spieleraktionen freigegeben.':'Spieleraktionen durch die Spielleitung gesperrt.')
      break
     case 'initiative':
      if(!target||!integer(b.amount,-20,50))throw new RangeError()
      battle.acted??=battle.fighters.slice(0,battle.turn).map(f=>f.id)
      target.initiative=b.amount
      battle.fighters.sort((a,b)=>b.initiative-a.initiative)
      battle.turn=battle.fighters.findIndex(f=>f.id===actor.id)
      battle.log.push(target.name+' · Initiative korrigiert auf '+b.amount)
      break
     case 'attack':{
      if(battle.playerHealing){db.exec('ROLLBACK');return res.code(409).send()}
      if(!target||target.id===actor.id||!integer(b.roll,1,20)||!integer(b.modifier,-20,20))throw new RangeError()
      const modifier=b.modifier+combatGear(db,actor).equipmentAttack
      const hit=attackHits(b.roll,modifier,effectiveArmor({...target,...combatGear(db,target),...classArmorFor(db,target)}))
      battle.playerAttack={actor:actor.id,target:target.id,hit,origin:'dm'}
      battle.pending=hit?target.id:null;battle.log.push(actor.name+' → '+target.name+': '+b.roll+' + '+modifier+' = '+(b.roll+modifier)+(hit?' · Treffer':' · verfehlt'));break
     }
     case 'boss-override':{
      if(!target||target.hero||!target.bossPhase||typeof b.enabled!=='boolean'||typeof b.reason!=='string'||
        !b.reason.trim()||b.reason.length>200||/[\p{Cc}\p{Cf}]/u.test(b.reason))throw new RangeError()
      target.bossPhase.active=b.enabled
      target.bossPhase.triggered=true
      battle.log.push(target.name+' · Bossphase '+target.bossPhase.name+(b.enabled?' aktiviert':' deaktiviert')+' · DM-Korrektur: '+b.reason.trim())
      break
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
       const delta=b.armorDelta===undefined?0:b.armorDelta
       if(!integer(delta,-5,5))throw new RangeError()
       target.conditions=[...conditions,label]
       if(delta!==0)target.conditionArmor=[...(target.conditionArmor??[]),{name:label,delta}]
       battle.log.push(target.name+' · Zustand hinzugefügt: '+label+(delta?' (RK '+(delta>0?'+':'')+delta+')':''))
      }else{
       if(index<0) throw new RangeError()
       target.conditions=conditions.filter((_,i)=>i!==index)
       if(target.conditionArmor){
        target.conditionArmor=target.conditionArmor.filter(effect=>effect.name!==conditions[index])
        if(!target.conditionArmor.length)delete target.conditionArmor
       }
       battle.log.push(target.name+' · Zustand entfernt: '+conditions[index])
      }
      break
     }
     case 'damage':
     case 'correct':{
      if(!target||!integer(b.amount,0,9999))throw new RangeError()
      if(b.action==='damage'&&battle.pending!==target.id)throw new RangeError()
      if(b.action==='correct'&&(typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>200))throw new RangeError()
      const maximum=target.hero?heroMaxHp(db,id,target):enemyMaxHp(target)
      if(b.action==='correct'&&b.amount>maximum){
        db.exec('ROLLBACK')
        return res.code(400).send({code:'hp-above-max',maxHp:maximum})
      }
      const before=target.hp
      target.maxHp=maximum
      target.hp=b.action==='damage'?Math.max(0,target.hp-b.amount):b.amount
      if(b.action==='damage')battle.pending=null
      if(target.hero)db.prepare('UPDATE characters SET hp=? WHERE id=? AND campaign=?').run(target.hp,target.id,id)
      battle.log.push(target.name+': '+before+' → '+target.hp+' LP · '+(b.action==='damage'?'Schaden '+b.amount:'Korrektur: '+b.reason.trim()))
      if(b.action==='damage')enterBossPhaseAfterDamage(target,before,battle.log)
      break
     }
     case 'object-hp':{
      const object=battle.encounter?.objects.find(row=>row.instance===b.target)
      if(!object||!integer(b.amount,0,object.hpMax)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>120)throw new RangeError()
      object.hp=b.amount
      battle.log.push('Kampfobjekt '+object.name+': '+object.hp+'/'+object.hpMax+' LP · '+b.reason.trim())
      break
     }
     case 'finish':battle.log.push('Begegnung abgeschlossen.');break
     case 'next':
      battle.acted??=battle.fighters.slice(0,battle.turn).map(f=>f.id)
      battle.acted.push(actor.id)
      const next=battle.fighters.findIndex(f=>!battle!.acted!.includes(f.id))
      if(next<0){battle.round++;battle.acted=[];battle.turn=0}else battle.turn=next
      delete battle.playerAttack
      delete battle.playerHealing
      battle.pending=null;battle.log.push('Am Zug: '+battle.fighters[battle.turn].name);break
     default:throw new RangeError()
    }
   }
   battle.revision++
   db.prepare('INSERT INTO battles VALUES (?,?) ON CONFLICT(campaign) DO UPDATE SET state=excluded.state').run(id,JSON.stringify(battle))
   db.prepare('INSERT INTO battle_requests(campaign,request,payload) VALUES (?,?,?)').run(id,b.requestId,JSON.stringify(b))
   if(b.action==='finish'){
    db.prepare('INSERT INTO battle_history VALUES (?,?,?)').run(randomUUID(),id,JSON.stringify(withGear(battle,id)))
    db.prepare('DELETE FROM battles WHERE campaign=?').run(id)
    db.exec('COMMIT');return {battle:null,revision:battle.revision}
   }
   const result=withGear(battle,id)
   db.exec('COMMIT');return {battle:result,revision:battle.revision}
  }catch(err){db.exec('ROLLBACK');if(err instanceof RangeError)return res.code(400).send();throw err}
 })
}
