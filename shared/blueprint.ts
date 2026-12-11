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
