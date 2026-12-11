export const attributes = ['Stärke','Geschicklichkeit','Konstitution','Intelligenz','Weisheit','Charisma'] as const
export type Scores = Record<typeof attributes[number], number>
type Resource = {name:string,maximum:number,remaining:number,recovery:'short'|'long'|'none'}
export type Pool = Resource & {id:string}
export const spellAttributes=['Intelligenz','Weisheit','Charisma'] as const
export type SpellAttribute=typeof spellAttributes[number]
export function spellModifier(scores:Scores,attribute:SpellAttribute,bonus:number){
  return Math.floor((scores[attribute]-10)/2)+bonus
}
export type HealingRule = {target:'self'|'party',maxRoll:number}
export type Ability = Resource & {healing?:HealingRule,spellAttribute?:SpellAttribute,poolId?:string,attackBonus?:number,description:string}
export function resourceFor(ability:Ability,pools:Pool[]):Ability|Pool|undefined {
  return ability.poolId===undefined?ability:pools.find(pool=>pool.id===ability.poolId)
}
export function spendAbility(ability:Ability,pools:Pool[]):boolean {
  const resource=resourceFor(ability,pools)
  if(!resource||resource.remaining<1)return false
  resource.remaining--
  return true
}
export type Details = {scores:Scores,abilities:Ability[],pools:Pool[],revision:number}
export function initialDetails():Details {
  return { scores:Object.fromEntries(attributes.map(key=>[key,10])) as Scores, abilities:[], pools:[], revision:0 }
}
