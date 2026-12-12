import {isAbsolute} from 'node:path'

export function studioNetwork(lan:boolean,env:NodeJS.ProcessEnv){
  const clean=Object.fromEntries(Object.entries(env).filter(([key])=>!key.startsWith('TABLE_')&&!key.startsWith('STUDIO_LAN_')))
  if(!lan)return {...clean,TABLE_HOST:'127.0.0.1'}
  const host=env.STUDIO_LAN_HOST,cert=env.STUDIO_LAN_CERT,key=env.STUDIO_LAN_KEY
  const parts=host?.split('.')??[],octets=parts.map(Number)
  if(octets.length!==4||!octets.every((n,i)=>Number.isInteger(n)&&n>=0&&n<=255&&String(n)===parts[i])||
    !(octets[0]===10||(octets[0]===192&&octets[1]===168)||(octets[0]===172&&octets[1]>=16&&octets[1]<=31))||
    !cert||!key||!isAbsolute(cert)||!isAbsolute(key)){
    throw Error('Studio-LAN benötigt eine ausdrücklich konfigurierte private IPv4-Adresse und absolute TLS-Pfade.')
  }
  return {...clean,TABLE_HOST:host,TABLE_TLS_CERT:cert,TABLE_TLS_KEY:key}
}
