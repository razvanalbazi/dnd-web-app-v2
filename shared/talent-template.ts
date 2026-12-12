import {sourceItemId} from './blueprint-item.ts'

export type TalentTemplate={id:string,name:string,text:string,minimumLevel:number,execution:'manual'}

export function readTalentTemplates(input:unknown):TalentTemplate[]{
  const invalid=():never=>{throw Error('Ungültiger Talentstapel.')}
  if(!Array.isArray(input)||!input.length||input.length>128)return invalid()
  const ids=new Set<string>()
  const control=/[\p{Cf}\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u
  return input.map(value=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==5)return invalid()
    const {id,name,text,minimumLevel,execution}=value
    if(!sourceItemId(id)||ids.has(id)||typeof name!=='string'||!name.trim()||name.length>100||control.test(name)||
      typeof text!=='string'||!text.trim()||text.length>8000||control.test(text)||!Number.isSafeInteger(minimumLevel)||
      minimumLevel<1||minimumLevel>20||execution!=='manual')return invalid()
    ids.add(id)
    return {id,name,text,minimumLevel,execution}
  })
}
