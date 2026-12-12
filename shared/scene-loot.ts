import {sourceItemId} from './blueprint-item.ts'

export type LootFind={id:string,title:string,text:string,order:number,marker:number,itemIds:string[]}
export type SceneLoot={sceneId:string,summary:string,introText:string[],markers:{number:number,xPercent:number,yPercent:number}[],finds:LootFind[]}

const invalid=():never=>{throw Error('Ungültiger Fundstapel.')}
function row(input:unknown,keys:string[]){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==keys.length||
    !keys.every(key=>Object.hasOwn(input,key)))return invalid()
  return input as Record<string,unknown>
}
function id(input:unknown){
  if(!sourceItemId(input))return invalid()
  return input
}
function text(input:unknown,max:number,empty=false){
  if(typeof input!=='string'||input.length>max||(!empty&&!input.trim())||
    /[\p{Cf}\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(input))return invalid()
  return input
}
function number(input:unknown,min:number,max:number,integer=false){
  if(typeof input!=='number'||!Number.isFinite(input)||input<min||input>max||(integer&&!Number.isSafeInteger(input)))return invalid()
  return input
}
function list<T>(input:unknown,max:number,entry:(v:unknown)=>T){
  if(!Array.isArray(input)||input.length>max)return invalid()
  return input.map(entry)
}
function unique<T>(values:T[]){
  if(new Set(values).size!==values.length)return invalid()
  return values
}

export function readSceneLoot(value:unknown){
  const scenes=list(value,96,input=>{
    const scene=row(input,['sceneId','summary','introText','markers','finds'])
    const markers=list(scene.markers,48,input=>{
      const mark=row(input,['number','xPercent','yPercent'])
      return {number:number(mark.number,1,1000,true),xPercent:number(mark.xPercent,0,100),yPercent:number(mark.yPercent,0,100)}
    })
    unique(markers.map(marker=>marker.number))
    const finds=list(scene.finds,48,input=>{
      const find=row(input,['id','title','text','order','marker','itemIds'])
      const marker=number(find.marker,1,1000,true)
      if(!markers.some(entry=>entry.number===marker))return invalid()
      return {id:id(find.id),title:text(find.title,100),text:text(find.text,6000),order:number(find.order,0,1000,true),
        marker,itemIds:unique(list(find.itemIds,32,id))}
    })
    return {sceneId:id(scene.sceneId),summary:text(scene.summary,4000,true),introText:list(scene.introText,48,v=>text(v,8000)),markers,finds}
  })
  if(!scenes.length||scenes.flatMap(scene=>scene.finds).length>384)return invalid()
  unique(scenes.map(scene=>scene.sceneId))
  unique(scenes.flatMap(scene=>scene.finds.map(find=>find.id)))
  return scenes
}
