import {sourceItemId} from './blueprint-item.ts'

export type RosterEntry={enemyId:string,count:number}
export type EncounterVariant={partySize:number,roster:RosterEntry[]}
export type EncounterObject={id:string,name:string,hp:number,armor:number,count:number,mode:'fixed'|'optional'|'maximum',activation:string,effect:string}
export type EncounterTemplate={
  id:string,name:string,region:string,location:string,trigger:string,notes:string,status:string,
  mapSource:string|null,sourcePage:number|null,variants:EncounterVariant[],objects:EncounterObject[]
}
const invalid=():never=>{throw Error('Ungültige Begegnungsvorlagen.')}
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
function integer(input:unknown,max:number){
  if(typeof input!=='number'||!Number.isSafeInteger(input)||input<1||input>max)return invalid()
  return input
}
function list<T>(input:unknown,max:number,entry:(value:unknown)=>T){
  if(!Array.isArray(input)||input.length>max)return invalid()
  return input.map(entry)
}
function id(input:unknown){
  if(!sourceItemId(input))return invalid()
  return input
}
function variant(input:unknown):EncounterVariant{
  const v=object(input,['partySize','roster'])
  const roster=list(v.roster,12,entry=>{
    const row=object(entry,['enemyId','count'])
    return {enemyId:id(row.enemyId),count:integer(row.count,12)}
  })
  if(!roster.length||new Set(roster.map(row=>row.enemyId)).size!==roster.length||
    roster.reduce((sum,row)=>sum+row.count,0)>12)return invalid()
  return {partySize:integer(v.partySize,12),roster}
}
function combatObject(input:unknown):EncounterObject{
  const v=object(input,['id','name','hp','armor','count','mode','activation','effect'])
  if(v.mode!=='fixed'&&v.mode!=='optional'&&v.mode!=='maximum')return invalid()
  return {id:id(v.id),name:text(v.name,100),hp:integer(v.hp,9999),armor:integer(v.armor,50),count:integer(v.count,12),
    mode:v.mode,activation:text(v.activation,2000,true),effect:text(v.effect,4000,true)}
}
export function readEncounterTemplates(input:unknown):EncounterTemplate[]{
  const records=list(input,96,entry=>{
    const r=object(entry,['id','name','region','location','trigger','notes','status','mapSource','sourcePage','variants','objects'])
    const variants=list(r.variants,12,variant)
    const objects=list(r.objects,24,combatObject)
    if(!variants.length||new Set(variants.map(v=>v.partySize)).size!==variants.length||
      new Set(objects.map(o=>o.id)).size!==objects.length||objects.reduce((sum,row)=>sum+row.count,0)>32)return invalid()
    return {id:id(r.id),name:text(r.name,100),region:text(r.region,160),location:text(r.location,200),
      trigger:text(r.trigger,2500,true),notes:text(r.notes,5000,true),status:text(r.status,180),
      mapSource:r.mapSource===null?null:id(r.mapSource),sourcePage:r.sourcePage===null?null:integer(r.sourcePage,9999),variants,objects}
  })
  const objects=records.flatMap(row=>row.objects)
  if(!records.length||new Set(records.map(row=>row.id)).size!==records.length||
    new Set(objects.map(row=>row.id)).size!==objects.length)return invalid()
  return records
}
