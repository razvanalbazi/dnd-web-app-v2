export type ConditionArmor={name:string,delta:number}
export function effectiveArmor(target:{armor:number,equipmentArmor?:number,conditionArmor?:ConditionArmor[]}):number{
  return (target.conditionArmor??[]).reduce((armor,effect)=>armor+effect.delta,target.armor+(target.equipmentArmor??0))
}

export function attackHits(roll:number, modifier:number, armor:number):boolean {
  if (roll === 1) return false
  return roll === 20 || roll + modifier >= armor
}
