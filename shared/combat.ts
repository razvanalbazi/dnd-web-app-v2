export const defaultBaseArmor=10
export type RuleProfile={baseArmor:number,revision:number}
export type ArmorSource={recordedArmor:number,includedArmor:number}
export type ArmorProfile={source:ArmorSource|null,revision:number}

export function normalizedBaseArmor(campaignBase:number,source:ArmorSource|null){
  return source?source.recordedArmor-source.includedArmor:campaignBase
}

export type BossPhaseConfig={name:string,threshold:number,armorDelta:number}
export type BossPhase=BossPhaseConfig & {active:boolean,triggered:boolean}

export function enterBossPhaseAfterDamage(target:{name:string,hp:number,bossPhase?:BossPhase},before:number,log:string[]){
  const phase=target.bossPhase
  if(!phase||phase.triggered||target.hp>=before||target.hp>phase.threshold)return
  phase.active=true
  phase.triggered=true
  log.push(target.name+' · Bossphase aktiviert: '+phase.name+' ('+target.hp+' LP)')
}
export type ClassFeatureStatus={name:string,level:number,armor:number,scope:'class'|'specialization',active:boolean}
export type HealingResult = {actor:string,target:string,amount:number}
export type ConditionArmor={name:string,delta:number}
export function effectiveArmor(target:{armor:number,bossPhase?:BossPhase,equipmentArmor?:number,classArmor?:number,conditionArmor?:ConditionArmor[]}):number{
  return (target.conditionArmor??[]).reduce((armor,effect)=>armor+effect.delta,target.armor+(target.equipmentArmor??0)+(target.classArmor??0)+(target.bossPhase?.active?target.bossPhase.armorDelta:0))
}

export function attackHits(roll:number, modifier:number, armor:number):boolean {
  if (roll === 1) return false
  return roll === 20 || roll + modifier >= armor
}
