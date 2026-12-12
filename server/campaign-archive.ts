import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {crc32,inflateRawSync} from 'node:zlib'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {archiveReceipt,materialize} from './blueprints.ts'
import {MAX_BLUEPRINT_V2_BYTES,parseAnyBlueprint,parseUniqueJson} from '../shared/blueprint.ts'
import {archiveOrderInput,MAX_CAMPAIGN_ARCHIVE_BYTES,type CampaignArchivePreview} from '../shared/campaign-archive.ts'

const limits=new Map([['manifest.json',4096],['blueprint.json',MAX_BLUEPRINT_V2_BYTES]])
const archiveType='application/zip'
const directorySignature=0x02014b50
const headerSignature=0x04034b50
const endSignature=0x06054b50
const utf8=new TextDecoder('utf-8',{fatal:true})

class InvalidArchive extends Error {}

function requireValid(condition:unknown,message='ZIP-Struktur ungültig oder nicht unterstützt.'):asserts condition{
  if(!condition)throw new InvalidArchive(message)
}

type Entry={name:string,flags:number,method:number,checksum:number,compressed:number,size:number,offset:number}
function directory(zip:Buffer):{entries:Entry[],offset:number}{
  requireValid(zip.length>=22&&zip.length<=MAX_CAMPAIGN_ARCHIVE_BYTES)
  const end=zip.length-22
  requireValid(zip.readUInt32LE(end)===endSignature&&zip.readUInt16LE(end+20)===0)
  const offset=zip.readUInt32LE(end+16),bytes=zip.readUInt32LE(end+12)
  const count=zip.readUInt16LE(end+10)
  requireValid(count===limits.size,'Das Paket muss genau zwei Dateien enthalten.')
  requireValid(zip.readUInt32LE(end+4)===0&&zip.readUInt16LE(end+8)===count&&offset+bytes===end)
  const entries:Entry[]=[]
  const names=new Set<string>()
  let cursor=offset
  for(let i=0;i<count;i++){
    requireValid(cursor+46<=end&&zip.readUInt32LE(cursor)===directorySignature)
    const length=zip.readUInt16LE(cursor+28),extra=zip.readUInt16LE(cursor+30),comment=zip.readUInt16LE(cursor+32)
    const next=cursor+46+length
    requireValid(next<=end&&!extra&&!comment&&zip.readUInt16LE(cursor+34)===0)
    const mode=(zip.readUInt32LE(cursor+38)>>>16)&0xf000
    requireValid((mode===0||mode===0x8000)&&!(zip.readUInt32LE(cursor+38)&0x10),'Nur reguläre Dateien sind zulässig.')
    const name=zip.toString('latin1',cursor+46,next),limit=limits.get(name)
    requireValid(limit!==undefined&&!names.has(name),'Dateiname, Dateityp oder doppelter ZIP-Eintrag unzulässig.')
    names.add(name)
    const flags=zip.readUInt16LE(cursor+8),method=zip.readUInt16LE(cursor+10)
    requireValid((method===0||method===8)&&!(flags&~(method===8?0x0806:0x0800)),'Nur unverschlüsselte Standard-ZIP-Einträge ohne Datenbeschreiber werden unterstützt.')
    const size=zip.readUInt32LE(cursor+24),compressed=zip.readUInt32LE(cursor+20)
    requireValid(size>0&&size<=limit&&compressed>0&&compressed<=MAX_CAMPAIGN_ARCHIVE_BYTES,'Archiv überschreitet das zulässige Dateibudget.')
    entries.push({name,flags,method,checksum:zip.readUInt32LE(cursor+16),compressed,size,offset:zip.readUInt32LE(cursor+42)})
    cursor=next
  }
  requireValid(cursor===end)
  return {entries:entries.sort((a,b)=>a.offset-b.offset),offset}
}

function readZip(zip:Buffer){
  const {entries,offset}=directory(zip)
  const contents=new Map<string,Buffer>()
  let cursor=0
  for(const entry of entries){
    const {name,flags,method,checksum,compressed,size}=entry
    requireValid(entry.offset===cursor&&cursor+30+name.length+compressed<=offset)
    requireValid(zip.readUInt32LE(cursor)===headerSignature&&zip.readUInt16LE(cursor+6)===flags&&
      zip.readUInt16LE(cursor+8)===method&&zip.readUInt32LE(cursor+14)===checksum&&
      zip.readUInt32LE(cursor+18)===compressed&&zip.readUInt32LE(cursor+22)===size&&
      zip.readUInt16LE(cursor+26)===name.length&&zip.readUInt16LE(cursor+28)===0)
    const start=cursor+30+name.length
    requireValid(zip.toString('latin1',cursor+30,start)===name)
    cursor=start+compressed
    const raw=zip.subarray(start,cursor)
    let decoded:Buffer
    try{
      if(method===0)decoded=raw
      else{
        // Node returns the engine with info:true, which the sync typings omit.
        const inflated=inflateRawSync(raw,{maxOutputLength:size,info:true}) as unknown as {buffer:Buffer,engine:{bytesWritten:number}}
        requireValid(inflated.engine.bytesWritten===raw.length)
        decoded=inflated.buffer
      }
    }catch{throw new InvalidArchive('ZIP-Eintrag beschädigt oder größer als angegeben.')}
    requireValid(decoded.length===size&&crc32(decoded)===checksum,'ZIP-Prüfsumme oder Dateigröße stimmt nicht.')
    contents.set(name,decoded)
  }
  requireValid(cursor===offset)
  return contents
}

function record(value:unknown,keys:string[]):value is Record<string,unknown>{
  return value!==null&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key))
}

function readCampaignArchive(zip:Buffer){
  const contents=readZip(zip)
  const manifest=contents.get('manifest.json')!,data=contents.get('blueprint.json')!
  let m:unknown
  try{
    m=parseUniqueJson(utf8.decode(manifest))
  }catch{throw new InvalidArchive('Das Manifest ist kein gültiges UTF-8-JSON.')}
  requireValid(record(m,['format','version','files'])&&m.format==='spieltisch-campaign'&&m.version===1,
    'Nur das Manifestformat spieltisch-campaign in Version 1 wird unterstützt.')
  requireValid(record(m.files,['blueprint.json']),'Das Manifest muss genau blueprint.json auflisten.')
  const file=m.files['blueprint.json']
  requireValid(record(file,['bytes','sha256'])&&Number.isSafeInteger(file.bytes)&&file.bytes===data.length&&
    typeof file.sha256==='string'&&/^[a-f0-9]{64}$/.test(file.sha256),'Dateigröße oder SHA-256 im Manifest ungültig.')
  requireValid(createHash('sha256').update(data).digest('hex')===file.sha256,'SHA-256 von blueprint.json stimmt nicht.')
  try{
    const blueprint=parseAnyBlueprint(utf8.decode(data))
    return blueprint
  }catch{throw new InvalidArchive('Bauplanschema oder Gegenstandsreferenzen sind ungültig.')}
}

const digest=(zip:Buffer)=>createHash('sha256').update(zip).digest('hex')
const sha256=/^[a-f0-9]{64}$/
const ticketTtl=10*60*1000

export function campaignArchives(app:FastifyInstance,db:DatabaseSync,sessionId:(cookie?:string)=>string){
  const ticketKey=randomBytes(32)
  function signature(session:string,hash:string,expiry:string){
    return createHmac('sha256',ticketKey).update(session+':'+hash+':'+expiry).digest()
  }
  function issueTicket(session:string,hash:string){
    const expiry=String(Date.now()+ticketTtl)
    return expiry+'.'+signature(session,hash,expiry).toString('hex')
  }
  function validTicket(ticket:unknown,session:string,hash:string){
    if(typeof ticket!=='string')return false
    const parts=/^(\d{13})\.([a-f0-9]{64})$/.exec(ticket)
    return !!parts&&Number(parts[1])>Date.now()&&
      timingSafeEqual(signature(session,hash,parts[1]),Buffer.from(parts[2],'hex'))
  }
  app.register(async scoped=>{
    scoped.addContentTypeParser(archiveType,{parseAs:'buffer',bodyLimit:MAX_CAMPAIGN_ARCHIVE_BYTES},(_req,body,done)=>done(null,body))
    scoped.post<{Body:Buffer}>('/api/dm/campaign-archives/preview',{bodyLimit:MAX_CAMPAIGN_ARCHIVE_BYTES},(req,res)=>{
      if(req.headers['content-type']?.split(';')[0].toLowerCase()!==archiveType||!Buffer.isBuffer(req.body))return res.code(415).send({error:'ZIP als application/zip senden.'})
      try{
        const blueprint=readCampaignArchive(req.body)
        const sha256=digest(req.body)
        const preview:CampaignArchivePreview={archiveVersion:1,sha256,
          blueprintVersion:blueprint.version,items:blueprint.items.length,recipes:blueprint.recipes.length,
          ...(blueprint.version===4?{classes:blueprint.classes.length,specializations:blueprint.specializations.length}:{}),
          ticket:blueprint.version!==1?issueTicket(sessionId(req.headers.cookie),sha256):null}
        return preview
      }
      catch(error){
        if(error instanceof InvalidArchive)return res.code(400).send({error:error.message})
        throw error
      }
    })
    scoped.get<{Params:{digest:string,order:string}}>('/api/dm/campaign-archives/receipt/:digest/:order',(req,res)=>{
      const {digest:archive,order}=req.params
      if(!sha256.test(archive)||!sha256.test(order))return res.code(400).send()
      const receipt=archiveReceipt(db,archive)
      if(typeof receipt?.name!=='string')return res.code(404).send()
      const committed=createHash('sha256').update(archiveOrderInput(archive,receipt.name)).digest('hex')
      return order===committed?{id:receipt.campaign}:res.code(404).send()
    })
    scoped.post<{Body:Buffer}>('/api/dm/campaign-archives/import',{bodyLimit:MAX_CAMPAIGN_ARCHIVE_BYTES},(req,res)=>{
      if(req.headers['content-type']?.split(';')[0].toLowerCase()!==archiveType||!Buffer.isBuffer(req.body)){
        return res.code(415).send({error:'ZIP als application/zip senden.'})
      }
      const ticket=req.headers['x-archive-ticket'],encodedName=req.headers['x-campaign-name']
      if(typeof encodedName!=='string'){
        return res.code(400).send({error:'Importbestätigung ungültig.'})
      }
      let name:string
      try{name=decodeURIComponent(encodedName).trim()}
      catch{return res.code(400).send({error:'Kampagnenname ungültig.'})}
      if(!name||name.length>100||/[\p{Cc}\p{Cf}]/u.test(name))return res.code(400).send({error:'Kampagnenname ungültig.'})
      const hash=digest(req.body)
      if(!validTicket(ticket,sessionId(req.headers.cookie),hash)){
        return res.code(409).send({error:'ZIP-Vorprüfung fehlt, ist abgelaufen oder gehört zu einer anderen DM-Sitzung oder Datei.'})
      }
      try{
        const plan=readCampaignArchive(req.body)
        if(plan.version===1)return res.code(400).send({error:'Die ZIP-Übernahme benötigt einen Bauplan ab V2 mit stabilen Gegenstands-IDs.'})
        const id=materialize(db,name,randomUUID(),plan,hash)
        return id?{id}:res.code(409).send({error:'Dieser Bauplan oder Kampagnenname wurde bereits für eine ZIP-Übernahme verwendet. Die bestehende Kampagne bleibt erhalten.'})
      }catch(error){
        if(error instanceof InvalidArchive)return res.code(400).send({error:error.message})
        throw error
      }
    })
  })
}
