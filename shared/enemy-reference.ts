import {sourceItemId} from './blueprint-item.ts'

export type EnemyVariant={partySize:number|null,hp:number|null,armor:number|null,values:{label:string,reference:string}[]}
export type EnemyReference={
  id:string,name:string,kind:string,region:string,location:string|null,status:string,
  mechanics:string[],execution:string,portraitReference:string|null,sources:{label:string,reference:string}[],
  variants:EnemyVariant[]
}
const invalid=():never=>{throw Error('Ungültige Gegnerbibliothek.')}
function object(input:unknown,keys:string[]){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==keys.length||
    !keys.every(key=>Object.hasOwn(input,key)))return invalid()
  return input as Record<string,unknown>
}
function text(input:unknown,max:number){
  if(typeof input!=='string'||input.length>max||!input.trim()||
    /[\p{Cf}\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(input))return invalid()
  return input
}
function optional(input:unknown,max:number){return input===null?null:text(input,max)}
function list<T>(input:unknown,max:number,entry:(value:unknown)=>T){
  if(!Array.isArray(input)||input.length>max)return invalid()
  return input.map(entry)
}
function integerOrUnknown(input:unknown,max:number){
  if(input===null)return null
  if(typeof input!=='number'||!Number.isSafeInteger(input)||input<1||input>max)return invalid()
  return input
}
function labelled(input:unknown){
  const row=object(input,['label','reference'])
  return {label:text(row.label,80),reference:text(row.reference,2000)}
}
function variant(input:unknown):EnemyVariant{
  const row=object(input,['partySize','hp','armor','values'])
  const values=list(row.values,36,labelled)
  if(new Set(values.map(value=>value.label)).size!==values.length)return invalid()
  return {partySize:integerOrUnknown(row.partySize,12),hp:integerOrUnknown(row.hp,9999),armor:integerOrUnknown(row.armor,50),values}
}
export function readEnemyReferences(input:unknown):EnemyReference[]{
  if(!Array.isArray(input)||input.length<1||input.length>96)return invalid()
  const records=input.map(row=>{
    const ref=object(row,['id','name','kind','region','location','status','mechanics','execution','portraitReference','sources','variants'])
    if(!sourceItemId(ref.id))return invalid()
    const variants=list(ref.variants,13,variant)
    if(!variants.length||new Set(variants.map(variant=>variant.partySize)).size!==variants.length)return invalid()
    return {id:ref.id,name:text(ref.name,100),kind:text(ref.kind,100),region:text(ref.region,160),location:optional(ref.location,200),
      status:text(ref.status,200),mechanics:list(ref.mechanics,40,line=>text(line,4000)),execution:text(ref.execution,200),
      portraitReference:optional(ref.portraitReference,500),sources:list(ref.sources,24,labelled),variants}
  })
  if(new Set(records.map(row=>row.id)).size!==records.length)return invalid()
  return records
}
