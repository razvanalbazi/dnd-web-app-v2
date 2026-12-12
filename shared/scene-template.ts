import {sourceItemId} from './blueprint-item.ts'

type Geometry = null|number|string|Geometry[]|{[name:string]:Geometry}
type Motion = {kind:string,areas?:Geometry[],asset?:string,clip?:Geometry[],clipPaths?:Geometry[],strength?:number}

export type SceneTemplate = {
  id:string,title:string,region:string,order:number,mode:'map'|'atmosphere',
  image:string,thumbnail:string,animationGround:string|null,width:number,height:number,imageHasGrid:boolean,
  grid:{columns:number,rows:number,cellWidthPixels:number,cellHeightPixels:number,origin:string,kind:string,coordinates:string},
  gridClip:string|null,motion:Motion[]
}

const invalid=():never=>{throw Error('Ungültige Szenenvorlage.')}
function record(value:unknown,keys:string[],optional:string[]=[]){
  if(!value||typeof value!=='object'||Array.isArray(value)||!keys.every(key=>Object.hasOwn(value,key))||
    Object.keys(value).some(key=>!keys.includes(key)&&!optional.includes(key)))return invalid()
  return value as Record<string,unknown>
}
function text(value:unknown,max:number){
  if(typeof value!=='string'||value.length>max||!value.trim()||/[\p{Cf}\p{Cs}\x00-\x1f\x7f-\x9f]/u.test(value))return invalid()
  return value
}
function integer(value:unknown,min:number,max:number){
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)return invalid()
  return value
}
function real(value:unknown,min:number,max:number){
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)return invalid()
  return value
}
function hash(value:unknown){
  if(typeof value!=='string'||!(/^[a-f0-9]{64}$/).test(value))return invalid()
  return value
}
const geometryKeys=['core','origin','paths','pixelScale','color','height','width']
function readMotion(input:unknown):Motion{
  const row=record(input,['kind'],['areas','asset','clip','clipPaths','strength'])
  let nodes=0
  function geometry(value:unknown,depth:number):Geometry{
    if(++nodes>8192||depth>8)return invalid()
    if(value===null)return null
    if(typeof value==='number')return real(value,-32768,32768)
    if(typeof value==='string')return text(value,4096)
    if(Array.isArray(value)){
      if(value.length>1024)return invalid()
      return value.map(entry=>geometry(entry,depth+1))
    }
    const fields=record(value,[],geometryKeys)
    return Object.fromEntries(geometryKeys.filter(key=>Object.hasOwn(fields,key)).map(key=>[key,geometry(fields[key],depth+1)]))
  }
  const motion:Motion={kind:text(row.kind,64)}
  for(const field of ['areas','clip','clipPaths'] as const)if(row[field]!==undefined){
    const value=row[field]
    if(!Array.isArray(value))return invalid()
    motion[field]=value.map(entry=>geometry(entry,1))
  }
  if(row.asset!==undefined)motion.asset=hash(row.asset)
  if(row.strength!==undefined)motion.strength=real(row.strength,0,100)
  return motion
}

export function readSceneTemplates(input:unknown):SceneTemplate[]{
  if(!Array.isArray(input)||!input.length||input.length>96)return invalid()
  const ids=new Set<string>()
  return input.map(value=>{
    const row=record(value,['id','title','region','order','mode','image','thumbnail','animationGround','width','height',
      'imageHasGrid','grid','gridClip','motion'])
    if(!sourceItemId(row.id)||ids.has(row.id))return invalid()
    ids.add(row.id)
    if((row.mode!=='map'&&row.mode!=='atmosphere')||typeof row.imageHasGrid!=='boolean'||!Array.isArray(row.motion)||row.motion.length>16)return invalid()
    const width=integer(row.width,4,4096),height=integer(row.height,4,4096)
    if(width*height>8_388_608)return invalid()
    const grid=record(row.grid,['columns','rows','cellWidthPixels','cellHeightPixels','origin','kind','coordinates'])
    return {id:row.id,title:text(row.title,100),region:text(row.region,100),order:integer(row.order,0,9999),mode:row.mode,
      width,height,image:hash(row.image),thumbnail:hash(row.thumbnail),animationGround:row.animationGround===null?null:hash(row.animationGround),
      imageHasGrid:row.imageHasGrid,gridClip:row.gridClip===null?null:text(row.gridClip,4096),motion:row.motion.map(readMotion),
      grid:{columns:integer(grid.columns,0,256),rows:integer(grid.rows,0,256),
        cellWidthPixels:real(grid.cellWidthPixels,0,4096),cellHeightPixels:real(grid.cellHeightPixels,0,4096),
        origin:text(grid.origin,128),kind:text(grid.kind,128),coordinates:text(grid.coordinates,128)}}
  })
}
