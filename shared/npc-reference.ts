import {sourceItemId} from './blueprint-item.ts'

export type NpcReference={
  id:string,name:string,kind:string,description:string,roles:string[],region:string,chapter:number,
  locations:string[],availability:string,dialogue:string|null,topics:string[],notes:string[],
  quantity:number|null,species:string|null,appearance:string|null,portraitReference:string|null,
  combatReference:string|null,questReferences:string[],sources:{label:string,reference:string}[]
}

const invalid=():never=>{throw Error('Ungültige NSC-Referenzbibliothek.')}
function object(input:unknown,keys:string[]){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==keys.length||
    !keys.every(key=>Object.hasOwn(input,key)))return invalid()
  return input as Record<string,unknown>
}
function text(input:unknown,max:number,empty=false){
  if(typeof input!=='string'||input.length>max||(!empty&&!input.trim())||
    /[\p{Cf}\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(input))return invalid()
  return input
}
function optional(input:unknown,max:number){return input===null?null:text(input,max)}
function list(input:unknown,max:number){
  if(!Array.isArray(input)||input.length>64)return invalid()
  return input.map(value=>text(value,max))
}
function integer(input:unknown,max:number){
  if(typeof input!=='number'||!Number.isSafeInteger(input)||input<0||input>max)return invalid()
  return input
}
export function readNpcReferences(input:unknown):NpcReference[]{
  if(!Array.isArray(input)||input.length<1||input.length>96)return invalid()
  const records=input.map(row=>{
    const ref=object(row,['id','name','kind','description','roles','region','chapter','locations','availability',
      'dialogue','topics','notes','quantity','species','appearance','portraitReference','combatReference','questReferences','sources'])
    if(!sourceItemId(ref.id)||!Array.isArray(ref.sources)||ref.sources.length>24)return invalid()
    return {id:ref.id,name:text(ref.name,100),kind:text(ref.kind,100),description:text(ref.description,4000,true),
      roles:list(ref.roles,200),region:text(ref.region,160),chapter:integer(ref.chapter,999),
      locations:list(ref.locations,400),availability:text(ref.availability,4000,true),dialogue:optional(ref.dialogue,20_000),
      topics:list(ref.topics,1000),notes:list(ref.notes,4000),quantity:ref.quantity===null?null:integer(ref.quantity,9999),
      species:optional(ref.species,100),appearance:optional(ref.appearance,4000),portraitReference:optional(ref.portraitReference,500),
      combatReference:optional(ref.combatReference,120),questReferences:list(ref.questReferences,120),
      sources:ref.sources.map(entry=>{
        const source=object(entry,['label','reference'])
        return {label:text(source.label,80),reference:text(source.reference,1000)}
      })}
  })
  if(new Set(records.map(row=>row.id)).size!==records.length)return invalid()
  return records
}
