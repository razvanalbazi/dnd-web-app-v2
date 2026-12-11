import {attributes,type Scores} from './sheet.ts'
export type EquipmentProfile={
  slot:'hand'|'body',bonus:number,minLevel:number,
  attribute?:keyof Scores,minScore?:number
}
const integer=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=max
export function validEquipment(p:unknown):p is EquipmentProfile {
  if(!p||typeof p!=='object'||Array.isArray(p))return false
  const fields=p as Partial<EquipmentProfile>
  return Object.keys(p).every(k=>['slot','bonus','minLevel','attribute','minScore'].includes(k)) &&
    (fields.slot==='hand'||fields.slot==='body') && integer(fields.bonus,0,5) && integer(fields.minLevel,1,20) &&
    ((fields.attribute===undefined&&fields.minScore===undefined)||
      (fields.attribute!==undefined&&attributes.includes(fields.attribute)&&integer(fields.minScore,1,30)))
}
export function eligibleFor(profile:EquipmentProfile,level:number,scores:Scores){
  return level>=profile.minLevel && (!profile.attribute||scores[profile.attribute]>=profile.minScore!)
}
