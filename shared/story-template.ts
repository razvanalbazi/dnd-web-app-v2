import {sourceItemId} from './blueprint-item.ts'

type Page={page:number,text:string}
type Chapter={id:string,name:string,enterLevel:number,milestoneLevel:number,entrySceneId:string,sceneIds:string[],gmPages:Page[]}
type OptionalQuest={id:string,chapterId:string,title:string,optional:boolean,publishableByDefault:boolean,
  encounterId:string|null,gmSourcePages:number[],npcIds:string[],sceneIds:string[]}
type StoryItem={id:string,name:string,type:string,inventoryType:string,releaseState:string,sceneId:string,sourceRef:string,text:string}
export type StoryTemplate={id:string,title:string,chapters:Chapter[],optionalQuests:OptionalQuest[],storyObjects:StoryItem[],compendiumText:Page[]}

const invalid=():never=>{throw Error('Ungültiger Kapitelstapel.')}
function record(value:unknown,keys:string[]){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||
    !keys.every(key=>Object.hasOwn(value,key)))return invalid()
  return value as Record<string,unknown>
}
function id(value:unknown){
  if(!sourceItemId(value))return invalid()
  return value
}
function text(value:unknown,max:number){
  if(typeof value!=='string'||value.length>max||!value.trim()||/[\p{Cf}\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(value))return invalid()
  return value
}
function integer(value:unknown,min:number,max:number){
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)return invalid()
  return value
}
function array<T>(value:unknown,max:number,entry:(v:unknown)=>T){
  if(!Array.isArray(value)||value.length>max)return invalid()
  return value.map(entry)
}
function distinct(values:string[]){
  if(new Set(values).size!==values.length)return invalid()
  return values
}
function page(value:unknown):Page{
  const row=record(value,['page','text'])
  return {page:integer(row.page,1,10000),text:text(row.text,16000)}
}

export function readStoryTemplate(value:unknown):StoryTemplate{
  const row=record(value,['id','title','chapters','optionalQuests','storyObjects','compendiumText'])
  const chapters=array(row.chapters,32,item=>{
    const chapter=record(item,['id','name','enterLevel','milestoneLevel','entrySceneId','sceneIds','gmPages'])
    const enterLevel=integer(chapter.enterLevel,1,30),milestoneLevel=integer(chapter.milestoneLevel,enterLevel,30)
    const sceneIds=distinct(array(chapter.sceneIds,96,id)),entrySceneId=id(chapter.entrySceneId)
    if(!sceneIds.includes(entrySceneId))return invalid()
    return {id:id(chapter.id),name:text(chapter.name,100),enterLevel,milestoneLevel,entrySceneId,sceneIds,gmPages:array(chapter.gmPages,64,page)}
  })
  if(!chapters.length)return invalid()
  const chapterIds=distinct(chapters.map(chapter=>chapter.id))
  const optionalQuests=array(row.optionalQuests,96,item=>{
    const quest=record(item,['id','chapterId','title','optional','publishableByDefault','encounterId','gmSourcePages','npcIds','sceneIds'])
    const chapterId=id(quest.chapterId)
    if(!chapterIds.includes(chapterId)||typeof quest.optional!=='boolean'||typeof quest.publishableByDefault!=='boolean')return invalid()
    return {id:id(quest.id),chapterId,title:text(quest.title,100),optional:quest.optional,publishableByDefault:quest.publishableByDefault,
      encounterId:quest.encounterId===null?null:id(quest.encounterId),gmSourcePages:array(quest.gmSourcePages,64,n=>integer(n,1,10000)),
      npcIds:distinct(array(quest.npcIds,48,id)),sceneIds:distinct(array(quest.sceneIds,96,id))}
  })
  distinct(optionalQuests.map(quest=>quest.id))
  const storyObjects=array(row.storyObjects,128,item=>{
    const object=record(item,['id','name','type','inventoryType','releaseState','sceneId','sourceRef','text'])
    return {id:id(object.id),name:text(object.name,100),type:text(object.type,80),inventoryType:text(object.inventoryType,80),
      releaseState:text(object.releaseState,80),sceneId:id(object.sceneId),sourceRef:text(object.sourceRef,160),text:text(object.text,16000)}
  })
  distinct(storyObjects.map(object=>object.id))
  return {id:id(row.id),title:text(row.title,100),chapters,optionalQuests,storyObjects,compendiumText:array(row.compendiumText,64,page)}
}
