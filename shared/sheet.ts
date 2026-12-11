export const attributes = ['Stärke','Geschicklichkeit','Konstitution','Intelligenz','Weisheit','Charisma'] as const
export type Scores = Record<typeof attributes[number], number>
export type Ability = {attackBonus?:number,name:string,description:string,maximum:number,remaining:number,recovery:'short'|'long'|'none'}
export type Details = {scores:Scores,abilities:Ability[],revision:number}
export function initialDetails():Details {
  return { scores:Object.fromEntries(attributes.map(key=>[key,10])) as Scores, abilities:[], revision:0 }
}
