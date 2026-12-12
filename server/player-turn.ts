import {enemyMaxHp,heroMaxHp} from './health.ts'
import {combatGear} from './equipment.ts'
import {resourceFor,spellModifier,spendAbility,type Details} from '../shared/sheet.ts'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { attackHits,effectiveArmor,enterBossPhaseAfterDamage,type BossPhase,type ConditionArmor,type HealingResult } from '../shared/combat.ts'
import { loadDetails } from './sheets.ts'

type Fighter = {bossPhase?:BossPhase,id:string, name:string, hp:number, startingHp?:number, maxHp?:number, armor:number, conditionArmor?:ConditionArmor[], hero:boolean}
type PlayerAttack = {actor:string, target:string, hit:boolean, origin:'dm'|'player'}
type Battle = {
  revision:number, turn:number, fighters:Fighter[], pending:string|null,
  playerAttack?:PlayerAttack, playerHealing?:HealingResult, playerActionsEnabled?:boolean, log:string[]
}
type Identity = {member:string, campaign:string, character:string|null}
type Target = {id:string, name:string}
type Action = {
  action:'attack'|'damage'|'heal', actor:string, revision:number, requestId:string,
  target:string, roll?:number, ability?:number, sheetRevision?:number, amount?:number
}

class Rejected extends Error {
  status:number
  constructor(status:number) { super(); this.status=status }
}
function integer(value:unknown, min:number, max:number):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=min && value<=max
}
function identity(db:DatabaseSync,cookie=''):Identity {
  const token=cookie.match(/(?:^|;\s*)player=([\w-]+)/)?.[1]??''
  const digest=createHash('sha256').update(token).digest('hex')
  const row=db.prepare(`SELECT m.id AS member,m.campaign,h.id AS character
    FROM members m LEFT JOIN characters h ON h.id=m.character AND h.campaign=m.campaign
    WHERE session=? AND expires>?`).get(digest,Date.now())
  if(!row)throw new Rejected(401)
  return {member:String(row.member),campaign:String(row.campaign),character:row.character===null?null:String(row.character)}
}
function readBattle(db:DatabaseSync,campaign:string):Battle|null {
  const row=db.prepare('SELECT state FROM battles WHERE campaign=?').get(campaign)
  return row?JSON.parse(String(row.state)):null
}
function nameAndId(f:Fighter):Target { return {id:f.id,name:f.name} }
function healingTargets(db:DatabaseSync,campaign:string,battle:Battle){
  return battle.fighters.filter(f=>f.hero&&f.hp<heroMaxHp(db,campaign,f))
}
function saveSpentAbility(db:DatabaseSync,character:string,sheet:Details){
  sheet.revision++
  db.prepare('UPDATE character_details SET contents=? WHERE character=?').run(JSON.stringify(sheet),character)
}
function snapshot(db:DatabaseSync,who:Identity,battle:Battle|null) {
  if(!battle?.playerActionsEnabled || !who.character ||
     !battle.fighters.some(f=>f.hero && f.id===who.character))return {phase:'inactive'} as const
  const active=battle.fighters[battle.turn]
  if(active.id!==who.character || active.hp<=0)return {phase:'waiting'} as const
  const base={actor:who.character,revision:battle.revision}
  const targets=battle.fighters.filter(f=>!f.hero && f.hp>0)
  if(battle.playerHealing)return {...base,phase:'done',healed:battle.playerHealing.amount} as const
  if(battle.playerAttack || battle.pending){
    const attack=battle.playerAttack
    const target=targets.find(f=>f.id===battle.pending)
    if(attack?.origin==='player' && attack.actor===who.character && attack.hit &&
       target && attack.target===target.id)return {...base,phase:'damage',pendingTarget:nameAndId(target)} as const
    return {...base,phase:'done',hit:attack?.hit} as const
  }
  const sheet=loadDetails(db,who.character)
  const heals=sheet.abilities.flatMap((a,index)=>{
    const rule=a.healing
    if(!rule)return []
    const remaining=resourceFor(a,sheet.pools)?.remaining??0
    const targets=remaining>0?healingTargets(db,who.campaign,battle).filter(f=>rule.target==='party'||f.id===active.id).map(nameAndId):[]
    return [{index,name:a.name,maxRoll:rule.maxRoll,remaining,targets}]
  })
  return {...base,...(heals.length?{heals}:{}),phase:'attack',targets:targets.map(nameAndId),sheetRevision:sheet.revision,
    modifier:Math.floor((sheet.scores.Stärke-10)/2)+combatGear(db,active).equipmentAttack,
    abilities:sheet.abilities.flatMap((a,index)=>{
      if(a.healing)return []
      const resource=resourceFor(a,sheet.pools)
      return [{...(a.spellAttribute?{spellAttribute:a.spellAttribute,modifier:spellModifier(sheet.scores,a.spellAttribute,a.attackBonus??0)}:{}),index,name:a.name,remaining:resource?.remaining??0,attackBonus:a.attackBonus??0,poolName:a.poolId?resource?.name:undefined}]
    })} as const
}
function validate(b:Action){
  if(!b || !['attack','damage','heal'].includes(b.action) || typeof b.requestId!=='string' ||
     !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(b.requestId) ||
     typeof b.actor!=='string' || typeof b.target!=='string' || !integer(b.revision,0,Number.MAX_SAFE_INTEGER))throw new Rejected(400)
  const specific=b.action==='attack'?['roll','ability','sheetRevision']:b.action==='heal'?['amount','ability','sheetRevision']:['amount']
  const allowed=['action','actor','target','requestId','revision',...specific]
  if(Object.keys(b).some(key=>!allowed.includes(key)))throw new Rejected(400)
  if(b.action==='attack' && (!integer(b.roll,1,20) || !integer(b.sheetRevision,0,Number.MAX_SAFE_INTEGER) ||
     (b.ability!==undefined && !integer(b.ability,0,11))))throw new Rejected(400)
  if(b.action==='heal'&&(!integer(b.amount,1,99)||!integer(b.ability,0,11)||
    !integer(b.sheetRevision,0,Number.MAX_SAFE_INTEGER)))throw new Rejected(400)
  if(b.action==='damage' && !integer(b.amount,0,9999))throw new Rejected(400)
}
function mutate(db:DatabaseSync,who:Identity,battle:Battle,body:Action){
  if(!battle.playerActionsEnabled || !who.character || who.character!==body.actor)throw new Rejected(403)
  if(battle.revision!==body.revision)throw new Rejected(409)
  const actor=battle.fighters[battle.turn]
  if(!actor?.hero || actor.id!==who.character || actor.hp<=0)throw new Rejected(403)
  if(battle.playerHealing)throw new Rejected(409)
  const target=(body.action==='heal'?healingTargets(db,who.campaign,battle):battle.fighters.filter(f=>!f.hero&&f.hp>0)).find(f=>f.id===body.target)
  if(!target)throw new Rejected(400)
  if(body.action==='heal'){
    if(battle.playerAttack||battle.pending)throw new Rejected(409)
    const sheet=loadDetails(db,who.character)
    if(sheet.revision!==body.sheetRevision)throw new Rejected(409)
    const ability=sheet.abilities[body.ability!]
    const rule=ability?.healing
    if(!rule||body.amount!>rule.maxRoll||(rule.target==='self'&&target.id!==actor.id))throw new Rejected(400)
    if(!spendAbility(ability,sheet.pools))throw new Rejected(409)
    const amount=Math.min(body.amount!,heroMaxHp(db,who.campaign,target)-target.hp)
    const before=target.hp
    target.hp+=amount
    saveSpentAbility(db,who.character,sheet)
    db.prepare('UPDATE characters SET hp=? WHERE campaign=? AND id=?').run(target.hp,who.campaign,target.id)
    battle.playerHealing={actor:actor.id,target:target.id,amount}
    battle.log.push(actor.name+' → '+target.name+' · '+ability.name+': '+before+' → '+target.hp+' LP · Heilung +'+amount+' · Wurf '+body.amount)
  }else if(body.action==='attack'){
    if(battle.playerAttack || battle.pending)throw new Rejected(409)
    const sheet=loadDetails(db,who.character)
    if(sheet.revision!==body.sheetRevision)throw new Rejected(409)
    let move='Grundangriff'
    let modifier=Math.floor((sheet.scores.Stärke-10)/2)+combatGear(db,actor).equipmentAttack
    if(body.ability!==undefined){
      const ability=sheet.abilities[body.ability]
      if(!ability || ability.healing || !spendAbility(ability,sheet.pools))throw new Rejected(409)
      move=ability.name
      modifier=ability.spellAttribute?spellModifier(sheet.scores,ability.spellAttribute,ability.attackBonus??0):modifier+(ability.attackBonus??0)
      saveSpentAbility(db,who.character,sheet)
    }
    const roll=body.roll!
    const hit=attackHits(roll,modifier,effectiveArmor({...target,...combatGear(db,target)}))
    battle.playerAttack={actor:actor.id,target:target.id,origin:'player',hit}
    battle.pending=hit?target.id:null
    battle.log.push(actor.name+' → '+target.name+' · '+move+': '+roll+' + '+modifier+' = '+(roll+modifier)+(hit?' · Treffer':' · verfehlt'))
  }else{
    const attack=battle.playerAttack
    if(attack?.origin!=='player'||attack.actor!==who.character||!attack.hit||attack.target!==target.id||battle.pending!==target.id)throw new Rejected(409)
    const before=target.hp
    target.maxHp=enemyMaxHp(target)
    target.hp=Math.max(0,before-body.amount!)
    battle.pending=null
    battle.log.push(target.name+': '+before+' → '+target.hp+' LP · Schaden '+body.amount+' ('+actor.name+')')
    enterBossPhaseAfterDamage(target,before,battle.log)
  }
  battle.revision++
  db.prepare('UPDATE battles SET state=? WHERE campaign=?').run(JSON.stringify(battle),who.campaign)
}
export function playerTurns(app:FastifyInstance,db:DatabaseSync){
  app.get('/api/player/turn',(req,res)=>{
    try{
      const who=identity(db,req.headers.cookie)
      return snapshot(db,who,readBattle(db,who.campaign))
    }catch(error){if(error instanceof Rejected)return res.code(error.status).send();throw error}
  })
  app.post<{Body:Action}>('/api/player/turn',(req,res)=>{
    db.exec('BEGIN IMMEDIATE')
    try{
      const who=identity(db,req.headers.cookie),body=req.body
      validate(body)
      if(!who.character||body.actor!==who.character)throw new Rejected(403)
      const battle=readBattle(db,who.campaign)
      const key='player:'+who.member+':'+body.requestId
      const payload=JSON.stringify(body,Object.keys(body).sort())
      const previous=db.prepare('SELECT payload,healed_amount FROM battle_requests WHERE campaign=? AND request=?').get(who.campaign,key)
      let healed=previous?.healed_amount==null?null:Number(previous.healed_amount)
      if(previous){
        if(previous.payload!==payload)throw new Rejected(409)
      }else{
        if(!battle)throw new Rejected(409)
        mutate(db,who,battle,body)
        healed=body.action==='heal'?battle.playerHealing!.amount:null
        db.prepare('INSERT INTO battle_requests(campaign,request,payload,healed_amount) VALUES(?,?,?,?)').run(who.campaign,key,payload,healed)
      }
      const result=snapshot(db,who,battle)
      db.exec('COMMIT')
      return healed===null?result:{...result,healingReceipt:{amount:healed}}
    }catch(error){
      db.exec('ROLLBACK')
      if(error instanceof Rejected)return res.code(error.status).send()
      throw error
    }
  })
}
