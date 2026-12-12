import {sourceItemId} from './blueprint-item.ts'

export type ClassReference={
  id:string,name:string,origin:string,startingLevel:number,
  attribute:{name:string,primary:number,secondary:number},
  starting:{context:string,values:{key:string,value:number}[]},
  loadout:{gold:number,page:number,equipment:GearReference[],inventory:(GearReference & {quantity:number})[]},
  abilities:{id:string,name:string,timing:string,text:string,execution:string}[],
  progression:(ReferenceRule & {status:string})[],
  source:{document:string,pages:{page:number,text:string}[]}
}
export type GearReference={kind:'blueprint',itemId:string}|{kind:'external',sourceId:string,name:string}
type ReferenceRule={level:number,text:string,visibility:'dm'|'player'}
type PlayerRule=Pick<ReferenceRule,'level'|'text'>
export type SpecializationReference={
  id:string,classId:string,name:string,availableAtLevel:number,sourcePages:number[],execution:string,rules:ReferenceRule[]
}
export type ClassReferencePair={class:ClassReference,specialization:SpecializationReference}
export type AssignedClassReference={
  availableAtLevel:number,abilities:Pick<ClassReference['abilities'][number],'name'|'timing'|'text'>[],
  progression:PlayerRule[],specializationRules:PlayerRule[]
}

function invalid():never{throw Error('Ungültige Klassen- oder Spezialisierungsvorlage.')}
function object(value:unknown,keys:string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||
    Object.keys(value).length!==keys.length||!keys.every(key=>Object.hasOwn(value,key)))invalid()
  return value as Record<string,unknown>
}
function text(value:unknown,max:number,multiline=false){
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\p{Cf}\p{Cs}]/u.test(value)||
    (multiline?/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u:/\p{Cc}/u).test(value))invalid()
  return value
}
function id(value:unknown){
  if(!sourceItemId(value))invalid()
  return value
}
function integer(value:unknown,min:number,max:number){
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)invalid()
  return value
}
function list<T>(value:unknown,max:number,parse:(entry:unknown)=>T){
  if(!Array.isArray(value)||value.length>max)invalid()
  return value.map(parse)
}
function unique<T>(values:T[]){
  if(new Set(values).size!==values.length)invalid()
  return values
}
function readGear(value:unknown,itemIds:Set<string>,withQuantity:false):GearReference
function readGear(value:unknown,itemIds:Set<string>,withQuantity:true):GearReference & {quantity:number}
function readGear(value:unknown,itemIds:Set<string>,withQuantity:boolean){
  const local=!!value&&typeof value==='object'&&'kind' in value&&value.kind==='blueprint'
  const keys=local?['kind','itemId']:['kind','sourceId','name']
  const g=object(value,withQuantity?[...keys,'quantity']:keys)
  let reference:GearReference
  if(g.kind==='blueprint'){
    const itemId=id(g.itemId)
    if(!itemIds.has(itemId))invalid()
    reference={kind:'blueprint',itemId}
  }else if(g.kind==='external')reference={kind:'external',sourceId:id(g.sourceId),name:text(g.name,100)}
  else return invalid()
  return withQuantity?{...reference,quantity:integer(g.quantity,1,9999)}:reference
}
function readRule(rule:Record<string,unknown>):ReferenceRule{
  if(rule.visibility!=='dm'&&rule.visibility!=='player')invalid()
  return {level:integer(rule.level,1,20),text:text(rule.text,16000,true),visibility:rule.visibility}
}
function playerRules(rules:ReferenceRule[],level:number):PlayerRule[]{
  return rules.filter(rule=>rule.visibility==='player'&&rule.level<=level).map(({level,text})=>({level,text}))
}
function readClass(value:unknown,itemIds:Set<string>):ClassReference{
  const c=object(value,['id','name','origin','startingLevel','attribute','starting','loadout','abilities','progression','source'])
  const attribute=object(c.attribute,['name','primary','secondary'])
  const starting=object(c.starting,['context','values'])
  const source=object(c.source,['document','pages'])
  const loadout=object(c.loadout,['gold','page','equipment','inventory'])
  const values=list(starting.values,32,value=>{
    const v=object(value,['key','value'])
    return {key:text(v.key,80),value:integer(v.value,-99999,99999)}
  })
  const pages=list(source.pages,20,value=>{
    const p=object(value,['page','text'])
    return {page:integer(p.page,1,9999),text:text(p.text,20000,true)}
  })
  const abilities=list(c.abilities,48,value=>{
    const a=object(value,['id','name','timing','text','execution'])
    return {id:id(a.id),name:text(a.name,100),timing:text(a.timing,4000,true),text:text(a.text,12000,true),execution:text(a.execution,160)}
  })
  const progression=list(c.progression,40,value=>{
    const p=object(value,['level','text','status','visibility'])
    return {...readRule(p),status:text(p.status,160)}
  })
  const equipment=list(loadout.equipment,32,value=>readGear(value,itemIds,false))
  const inventory=list(loadout.inventory,48,value=>readGear(value,itemIds,true))
  unique(values.map(v=>v.key))
  unique(abilities.map(a=>a.id))
  const pageNumbers=unique(pages.map(p=>p.page))
  const loadoutPage=integer(loadout.page,1,9999)
  if(!values.length||!pageNumbers.includes(loadoutPage))invalid()
  return {id:id(c.id),name:text(c.name,80),origin:text(c.origin,160),startingLevel:integer(c.startingLevel,1,20),
    attribute:{name:text(attribute.name,80),primary:integer(attribute.primary,-100,100),secondary:integer(attribute.secondary,-100,100)},
    starting:{context:text(starting.context,400),values},
    loadout:{gold:integer(loadout.gold,0,999999),page:loadoutPage,equipment,inventory},abilities,progression,
    source:{document:text(source.document,500),pages}}
}
function readSpecialization(value:unknown):SpecializationReference{
  const s=object(value,['id','classId','name','availableAtLevel','sourcePages','execution','rules'])
  const sourcePages=unique(list(s.sourcePages,20,page=>integer(page,1,9999)))
  if(!sourcePages.length)invalid()
  const availableAtLevel=integer(s.availableAtLevel,1,20)
  const rules=list(s.rules,40,value=>readRule(object(value,['level','text','visibility'])))
  if(rules.some(rule=>rule.level<availableAtLevel))invalid()
  return {id:id(s.id),classId:id(s.classId),name:text(s.name,80),availableAtLevel,
    sourcePages,execution:text(s.execution,160),rules}
}
export function readClassReferences(rawClasses:unknown,rawSpecializations:unknown,itemIds:Set<string>){
  const classes=list(rawClasses,64,value=>readClass(value,itemIds))
  const specializations=list(rawSpecializations,128,readSpecialization)
  unique(classes.map(c=>c.id))
  unique(specializations.map(s=>s.id))
  const indexed=new Map(classes.map(c=>[c.id,c]))
  for(const s of specializations){
    const c=indexed.get(s.classId)
    if(!c||s.availableAtLevel<c.startingLevel||!s.sourcePages.every(page=>c.source.pages.some(source=>source.page===page)))invalid()
  }
  if(!classes.length||classes.some(c=>!specializations.some(s=>s.classId===c.id)))invalid()
  const byId=(a:{id:string},b:{id:string})=>a.id<b.id?-1:a.id>b.id?1:0
  return {classes:classes.sort(byId),specializations:specializations.sort(byId)}
}

export function assignedClassReference({class:c,specialization}:ClassReferencePair,level:number):AssignedClassReference{
  return {availableAtLevel:specialization.availableAtLevel,
    abilities:level>=c.startingLevel?c.abilities.map(({name,timing,text})=>({name,timing,text})):[],
    progression:playerRules(c.progression,level),
    specializationRules:level>=specialization.availableAtLevel?playerRules(specialization.rules??[],level):[]}
}
