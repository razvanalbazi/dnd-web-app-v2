import {sourceItemId} from './blueprint-item.ts'

export type MerchantTemplate={
  id:string,name:string,npcId:string,sceneId:string,services:string[],
  upgrades:{fromRank:number,toRank:number,feeGold:number,materialId:string,materialCount:number}[],
  groups:{id:string,afterEncounter:string,maximum:number}[],
  offers:{id:string,itemId:string,price:number,stock:number,availability:string,groupId:string|null,condition:string|null,legacyIds:string[]}[]
}
const invalid=():never=>{throw Error('Ungültiger Händlerstapel.')}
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
function integer(input:unknown,min:number,max:number){
  if(typeof input!=='number'||!Number.isSafeInteger(input)||input<min||input>max)return invalid()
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
function offerId(input:unknown){
  if(typeof input!=='string'||input.length>96||!/^[A-Za-z0-9]+(?:[-_.:][A-Za-z0-9]+)*$/.test(input))return invalid()
  return input
}
function unique(ids:string[]){if(new Set(ids).size!==ids.length)invalid()}
export function readMerchantTemplates(input:unknown):MerchantTemplate[]{
  const merchants=list(input,64,value=>{
    const row=object(value,['id','name','npcId','sceneId','services','upgrades','groups','offers'])
    const groups=list(row.groups,24,value=>{
      const g=object(value,['id','afterEncounter','maximum'])
      return {id:id(g.id),afterEncounter:id(g.afterEncounter),maximum:integer(g.maximum,1,9999)}
    })
    const offers=list(row.offers,160,value=>{
      const offer=object(value,['id','itemId','price','stock','availability','groupId','condition','legacyIds'])
      const groupId=offer.groupId===null?null:id(offer.groupId)
      if(groupId&&!groups.some(g=>g.id===groupId))return invalid()
      if(!groupId&&offer.condition!==null)return invalid()
      return {id:offerId(offer.id),itemId:id(offer.itemId),price:integer(offer.price,1,9999),stock:integer(offer.stock,1,9999),
        availability:text(offer.availability,1600,true),groupId,condition:offer.condition===null?null:text(offer.condition,1600),
        legacyIds:list(offer.legacyIds,48,offerId)}
    })
    const upgrades=list(row.upgrades,24,value=>{
      const upgrade=object(value,['fromRank','toRank','feeGold','materialId','materialCount'])
      const fromRank=integer(upgrade.fromRank,0,99),toRank=integer(upgrade.toRank,1,99)
      if(toRank!==fromRank+1)return invalid()
      return {fromRank,toRank,feeGold:integer(upgrade.feeGold,0,9999),materialId:id(upgrade.materialId),materialCount:integer(upgrade.materialCount,1,99)}
    })
    return {id:id(row.id),name:text(row.name,100),npcId:id(row.npcId),sceneId:id(row.sceneId),services:list(row.services,48,v=>text(v,3000)),upgrades,groups,offers}
  })
  if(!merchants.length||merchants.reduce((sum,m)=>sum+m.offers.length,0)>512)return invalid()
  unique(merchants.map(v=>v.id))
  unique(merchants.flatMap(v=>v.groups.map(g=>g.id)))
  unique(merchants.flatMap(v=>v.offers.map(o=>o.id)))
  return merchants
}
