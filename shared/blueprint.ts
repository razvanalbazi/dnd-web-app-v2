import {readClassReferences,type ClassReference,type SpecializationReference} from './blueprint-class.ts'
import {readItemCardProfile,itemOperationAllowed,sourceItemId,type ItemCardProfile} from './blueprint-item.ts'

export const catalog = {
  iron: {name:'Eisenerz', description:'Ein Stück eisenhaltiges Gestein für den Schmelzofen.'},
  ingot: {name:'Eisenbarren', description:'Ein gegossener Barren als Rohling für die Schmiede.'},
  chain: {name:'Eisenkette', description:'Eine kurze Kette aus geschlossenen Eisengliedern.'},
  hook: {name:'Lasthaken', description:'Ein gebogener Eisenhaken zum Heben und Befestigen.'}
} as const

export type ItemKind = keyof typeof catalog
export type Blueprint = {
  version:1
  items:ItemKind[]
  recipes:{input:ItemKind,output:ItemKind,quantity:number,fee:number}[]
}
export const MAX_BLUEPRINT_BYTES = 4096
const kinds = Object.keys(catalog) as ItemKind[]

function invalid():never { throw new Error('Ungültiger Kampagnenbauplan.') }
function exact(value:unknown, keys:string[]):value is Record<string,unknown> {
  return value!==null && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key))
}
function kind(value:unknown):value is ItemKind {
  return typeof value==='string' && Object.hasOwn(catalog,value)
}
function integer(value:unknown,min:number,max:number):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=min && value<=max
}

// JSON.parse validates syntax but collapses duplicate names. Inspect string tokens in
// the original text before accepting the parsed object, decoding escapes for comparison.
function rejectDuplicateKeys(raw:string){
  const objects:Set<string>[]=[]
  for(const token of raw.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}]/g)){
    const value=token[0]
    if(value==='{')objects.push(new Set())
    else if(value==='}')objects.pop()
    else if(/^\s*:/.test(raw.slice(token.index+value.length))){
      const name=JSON.parse(value) as string
      const keys=objects.at(-1)
      if(!keys || keys.has(name))invalid()
      keys.add(name)
    }
  }
}

export function parseUniqueJson(raw:string):unknown {
  let data:unknown
  try {data=JSON.parse(raw)} catch {return invalid()}
  rejectDuplicateKeys(raw)
  return data
}

export function parseBlueprint(raw:string):Blueprint {
  if(typeof raw!=='string'||raw.length>MAX_BLUEPRINT_BYTES||new TextEncoder().encode(raw).length>MAX_BLUEPRINT_BYTES)invalid()
  const data=parseUniqueJson(raw)
  if(!exact(data,['version','items','recipes'])||data.version!==1||!Array.isArray(data.items)||
    !data.items.length||data.items.length>kinds.length||!data.items.every(kind)||new Set(data.items).size!==data.items.length||
    !Array.isArray(data.recipes)||data.recipes.length>12)invalid()
  const selected=new Set<ItemKind>(data.items)
  const pairs=new Set<string>()
  const recipes=data.recipes.map((r:unknown)=>{
    if(!exact(r,['input','output','quantity','fee'])||!kind(r.input)||!kind(r.output)||r.input===r.output||
      !selected.has(r.input)||!selected.has(r.output)||!integer(r.quantity,1,99)||!integer(r.fee,0,999))invalid()
    const pair=r.input+'/'+r.output
    if(pairs.has(pair))invalid()
    pairs.add(pair)
    return {input:r.input,output:r.output,quantity:r.quantity,fee:r.fee}
  })
  recipes.sort((a,b)=>kinds.indexOf(a.input)-kinds.indexOf(b.input)||kinds.indexOf(a.output)-kinds.indexOf(b.output))
  return {version:1,items:kinds.filter(k=>selected.has(k)),recipes}
}

export type BlueprintV2 = {
  version:2
  items:{id:string,name:string,rarity:'common'|'uncommon'|'rare',value:number}[]
  recipes:{input:string,output:string,quantity:number,fee:number}[]
}
export type BlueprintV3={version:3,items:ItemCardProfile[],recipes:BlueprintV2['recipes']}
export type BlueprintV4={version:4,items:BlueprintV3['items'],recipes:BlueprintV3['recipes'],
  classes:ClassReference[],specializations:SpecializationReference[]}
export type AnyBlueprint=Blueprint|BlueprintV2|BlueprintV3|BlueprintV4
export const MAX_BLUEPRINT_V2_BYTES=256*1024

function validSlug(value:unknown):value is string{
  return typeof value==='string' && value.length<=64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value)
}
function validTitle(value:unknown):value is string{
  return typeof value==='string' && [...value].length<=100 && value.normalize('NFC')===value &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ '’-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(value)
}
function byId(a:string,b:string){return a<b?-1:a>b?1:0}
function validatedV2(data:unknown):BlueprintV2{
  if(!exact(data,['version','items','recipes'])||data.version!==2||!Array.isArray(data.items)||
    !data.items.length||data.items.length>512||!Array.isArray(data.recipes)||data.recipes.length>1024)invalid()
  const ids=new Set<string>()
  const items:BlueprintV2['items']=data.items.map((i:unknown)=>{
    if(!exact(i,['id','name','rarity','value'])||!validSlug(i.id)||ids.has(i.id)||!validTitle(i.name)||
      (i.rarity!=='common'&&i.rarity!=='uncommon'&&i.rarity!=='rare')||!integer(i.value,0,99999))invalid()
    ids.add(i.id)
    return {id:i.id,name:i.name,rarity:i.rarity,value:i.value}
  })
  return {version:2,items:items.sort((a,b)=>byId(a.id,b.id)),recipes:profileRecipes(data.recipes,ids,validSlug)}
}

function profileRecipes(raw:unknown[],ids:Set<string>,validId:(value:unknown)=>value is string):BlueprintV2['recipes']{
  const pairs=new Set<string>()
  return raw.map(r=>{
    if(!exact(r,['input','output','quantity','fee'])||!validId(r.input)||!validId(r.output)||r.input===r.output||
      !ids.has(r.input)||!ids.has(r.output)||!integer(r.quantity,1,99)||!integer(r.fee,0,999))invalid()
    const pair=r.input+'/'+r.output
    if(pairs.has(pair))invalid()
    pairs.add(pair)
    return {input:r.input,output:r.output,quantity:r.quantity,fee:r.fee}
  }).sort((a,b)=>byId(a.input,b.input)||byId(a.output,b.output))
}

function profileItems(data:Record<string,unknown>,requireItems:boolean){
  if(!Array.isArray(data.items)||(requireItems&&!data.items.length)||data.items.length>512||
    !Array.isArray(data.recipes)||data.recipes.length>1024)invalid()
  const items=data.items.map(readItemCardProfile).sort((a,b)=>byId(a.id,b.id))
  const ids=new Set(items.map(item=>item.id))
  if(ids.size!==items.length)invalid()
  const recipes=profileRecipes(data.recipes,ids,sourceItemId)
  const bySource=new Map(items.map(item=>[item.id,item]))
  if(recipes.some(recipe=>!itemOperationAllowed(bySource.get(recipe.input),'craft-input')||
    !itemOperationAllowed(bySource.get(recipe.output),'craft-output')))invalid()
  return {items,recipes}
}
function validatedV3(data:unknown):BlueprintV3{
  if(!exact(data,['version','items','recipes'])||data.version!==3)invalid()
  return {version:3,...profileItems(data,true)}
}
function validatedV4(data:unknown):BlueprintV4{
  if(!exact(data,['version','items','recipes','classes','specializations'])||data.version!==4)invalid()
  const content=profileItems(data,false)
  return {version:4,...content,...readClassReferences(data.classes,data.specializations,new Set(content.items.map(item=>item.id)))}
}

export function parseAnyBlueprint(raw:string):AnyBlueprint{
  if(typeof raw!=='string'||raw.length>MAX_BLUEPRINT_V2_BYTES||new TextEncoder().encode(raw).length>MAX_BLUEPRINT_V2_BYTES)invalid()
  const data=parseUniqueJson(raw)
  if(data&&typeof data==='object'&&'version' in data){
    if(data.version===1)return parseBlueprint(raw)
    if(data.version===3)return validatedV3(data)
    if(data.version===4)return validatedV4(data)
  }
  return validatedV2(data)
}
export function parseBlueprintV2(raw:string):BlueprintV2{
  const result=parseAnyBlueprint(raw)
  if(result.version!==2)invalid()
  return result
}
