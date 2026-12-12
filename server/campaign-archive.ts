import {importTalents} from './talent-library.ts'
import {readTalentTemplates} from '../shared/talent-template.ts'
import {lootImportBatch} from './loot-library.ts'
import {readSceneLoot} from '../shared/scene-loot.ts'
import {storyImportBatch} from './story-library.ts'
import {readStoryTemplate} from '../shared/story-template.ts'
import {sceneImportBatch,SceneLibraryCapacity} from './scene-library.ts'
import {MAX_SCENE_IMAGE_PIXELS,SceneMediaCapacity,sceneMediaBatch} from './scene-media.ts'
import {readSceneTemplates} from '../shared/scene-template.ts'
import {merchantImportBatch} from './merchant-batches.ts'
import {readMerchantTemplates} from '../shared/merchant-template.ts'
import {encounterImportBatch} from './encounter-library.ts'
import {readEncounterTemplates} from '../shared/encounter-template.ts'
import {enemyPortraitBatch} from './enemy-portraits.ts'
import {enemyImportBatch} from './enemy-batches.ts'
import {readEnemyReferences} from '../shared/enemy-reference.ts'
import {npcImportBatch} from './npc-batches.ts'
import {readNpcReferences} from '../shared/npc-reference.ts'
import {portraitJpeg} from './jpeg.ts'
import {artworkWebp} from './webp.ts'
import {classBatch,InvalidClassBatch} from './class-batches.ts'
import {itemArtworkBatch,type ItemArtwork} from './item-artwork.ts'
import {applyItemBatch,previewItemBatch} from './item-batches.ts'
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {crc32,inflateRawSync} from 'node:zlib'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {portraitPng,maxPortraitBytes} from './png.ts'
import {sourceItemId} from '../shared/blueprint-item.ts'
import {portraitBatch,portraitClass,storePortrait,type ImportedPortrait} from './portraits.ts'
import {archiveReceipt,materialize} from './blueprints.ts'
import {MAX_BLUEPRINT_V2_BYTES,parseAnyBlueprint,parseUniqueJson} from '../shared/blueprint.ts'
import {archiveOrderInput,MAX_CAMPAIGN_ARCHIVE_BYTES,MAX_MEDIA_ARCHIVE_BYTES,MAX_ITEM_ARTWORK_FILES,type CampaignArchivePreview} from '../shared/campaign-archive.ts'

const limits=new Map([['manifest.json',4096],['blueprint.json',MAX_BLUEPRINT_V2_BYTES],['classes.json',MAX_BLUEPRINT_V2_BYTES],['npcs.json',MAX_BLUEPRINT_V2_BYTES],['enemies.json',MAX_BLUEPRINT_V2_BYTES],['encounters.json',MAX_BLUEPRINT_V2_BYTES],['talents.json',MAX_BLUEPRINT_V2_BYTES],['loot.json',MAX_BLUEPRINT_V2_BYTES],['story.json',MAX_BLUEPRINT_V2_BYTES],['scenes.json',MAX_BLUEPRINT_V2_BYTES],['merchants.json',MAX_BLUEPRINT_V2_BYTES],['portrait.png',maxPortraitBytes]])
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
type ArchiveContents='talents.json'|'loot.json'|'story.json'|'scenes.json'|'merchants.json'|'encounters.json'|'enemies.json'|'npcs.json'|'classes.json'|'blueprint.json'|'portrait.png'|'item-artwork'|'portrait-library'|'enemy-portrait'|'scene-image'
const artworkFilename=/^images\/[a-z0-9][a-z0-9_-]{0,63}\.(?:png|webp)$/
const sceneImageFilename=/^images\/[a-f0-9]{64}\.webp$/
const portraitFilename=/^images\/[a-z0-9][a-z0-9_-]{0,63}\.(?:png|webp|jpeg)$/
function directory(zip:Buffer,filename:ArchiveContents):{entries:Entry[],offset:number}{
  const budget=filename==='blueprint.json'||filename==='classes.json'||(filename==='npcs.json'||filename==='enemies.json'||filename==='encounters.json'||filename==='merchants.json'||filename==='scenes.json'||filename==='story.json'||filename==='loot.json'||filename==='talents.json')?MAX_CAMPAIGN_ARCHIVE_BYTES:MAX_MEDIA_ARCHIVE_BYTES
  requireValid(zip.length>=22&&zip.length<=budget)
  const end=zip.length-22
  requireValid(zip.readUInt32LE(end)===endSignature&&zip.readUInt16LE(end+20)===0)
  const offset=zip.readUInt32LE(end+16),bytes=zip.readUInt32LE(end+12)
  const count=zip.readUInt16LE(end+10)
  const artwork=filename==='item-artwork'||filename==='portrait-library'||filename==='enemy-portrait'||filename==='scene-image'
  requireValid(artwork?count>=2&&count<=MAX_ITEM_ARTWORK_FILES+1:count===2,
    artwork?'Ein Bildpaket braucht 1 bis 32 Bilddateien und ein Manifest.':'Das Paket muss genau zwei Dateien enthalten.')
  requireValid(zip.readUInt32LE(end+4)===0&&zip.readUInt16LE(end+8)===count&&offset+bytes===end)
  const entries:Entry[]=[]
  const names=new Set<string>()
  let cursor=offset,total=0
  for(let i=0;i<count;i++){
    requireValid(cursor+46<=end&&zip.readUInt32LE(cursor)===directorySignature)
    const length=zip.readUInt16LE(cursor+28),extra=zip.readUInt16LE(cursor+30),comment=zip.readUInt16LE(cursor+32)
    const next=cursor+46+length
    requireValid(next<=end&&!extra&&!comment&&zip.readUInt16LE(cursor+34)===0)
    const mode=(zip.readUInt32LE(cursor+38)>>>16)&0xf000
    requireValid((mode===0||mode===0x8000)&&!(zip.readUInt32LE(cursor+38)&0x10),'Nur reguläre Dateien sind zulässig.')
    const name=zip.toString('latin1',cursor+46,next)
    const limit=artwork?(name==='manifest.json'?64*1024:(filename==='portrait-library'?portraitFilename:filename==='scene-image'?sceneImageFilename:artworkFilename).exec(name)?.[0]===name?maxPortraitBytes:0):limits.get(name)??0
    requireValid(limit&&!names.has(name)&&(artwork||name===filename||name==='manifest.json'),'Dateiname, Dateityp oder doppelter ZIP-Eintrag unzulässig.')
    names.add(name)
    const flags=zip.readUInt16LE(cursor+8),method=zip.readUInt16LE(cursor+10)
    requireValid((method===0||method===8)&&!(flags&~(method===8?0x0806:0x0800)),'Nur unverschlüsselte Standard-ZIP-Einträge ohne Datenbeschreiber werden unterstützt.')
    const size=zip.readUInt32LE(cursor+24),compressed=zip.readUInt32LE(cursor+20)
    requireValid(size>0&&size<=limit&&compressed>0&&compressed<=budget,'Archiv überschreitet das zulässige Dateibudget.')
    total+=size
    requireValid(total<=budget,'Entpackte Dateien überschreiten das Paketbudget.')
    entries.push({name,flags,method,checksum:zip.readUInt32LE(cursor+16),compressed,size,offset:zip.readUInt32LE(cursor+42)})
    cursor=next
  }
  requireValid(cursor===end&&names.has('manifest.json')&&(artwork||names.has(filename)))
  return {entries:entries.sort((a,b)=>a.offset-b.offset),offset}
}

function readZip(zip:Buffer,filename:ArchiveContents){
  const {entries,offset}=directory(zip,filename)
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

function readPackage(zip:Buffer,filename:'blueprint.json'|'portrait.png'|'classes.json'|'npcs.json'|'enemies.json'|'encounters.json'|'merchants.json'|'scenes.json'|'story.json'|'loot.json'|'talents.json',formatVersion:1|2,format='spieltisch-campaign'){
  const contents=readZip(zip,filename)
  const manifest=contents.get('manifest.json')!,data=contents.get(filename)!
  let m:unknown
  try{m=parseUniqueJson(utf8.decode(manifest))}
  catch{throw new InvalidArchive('Das Manifest ist kein gültiges UTF-8-JSON.')}
  requireValid(record(m,formatVersion===2?['format','version','files','media']:['format','version','files'])&&
    m.format===format&&m.version===formatVersion,'Manifestversion und Dateien passen nicht zusammen.')
  requireValid(record(m.files,[filename]),'Das Manifest muss alle Paketdateien auflisten.')
  const file=m.files[filename]
  requireValid(record(file,['bytes','sha256'])&&Number.isSafeInteger(file.bytes)&&file.bytes===data.length&&
    typeof file.sha256==='string'&&sha256.test(file.sha256),'Dateigröße oder SHA-256 im Manifest ungültig.')
  requireValid(digest(data)===file.sha256,'SHA-256 einer Paketdatei stimmt nicht.')
  return {data,sourceHash:file.sha256,media:m.media}
}

function readCampaignArchive(zip:Buffer){
  const {data}=readPackage(zip,'blueprint.json',1)
  try{return parseAnyBlueprint(utf8.decode(data))}
  catch{throw new InvalidArchive('Bauplanschema oder Bauplanverweise sind ungültig.')}
}

function readPortraitArchive(zip:Buffer):ImportedPortrait{
  const {data,sourceHash,media}=readPackage(zip,'portrait.png',2)
  requireValid(record(media,['version','entries'])&&media.version===1&&Array.isArray(media.entries)&&media.entries.length===1,
    'Das Medienmanifest muss genau ein Porträt beschreiben.')
  const entry:unknown=media.entries[0]
  requireValid(record(entry,['id','kind','file','classId'])&&sourceItemId(entry.id)&&entry.kind==='portrait'&&entry.file==='portrait.png'&&sourceItemId(entry.classId),
    'Ungültiger Medienverweis.')
  try{return {...portraitPng(data),sourceId:entry.id,classId:entry.classId,sourceHash}}
  catch{throw new InvalidArchive('Porträt-PNG nicht lesbar oder nicht unterstützt. Verwende nicht-interlaced 8-Bit-RGB/RGBA bis 5 MiB, höchstens 2048 Pixel pro Achse und insgesamt 2.097.152 Pixel. Als Zusatzdaten sind nur pHYs-Auflösungsangaben erlaubt. sRGB und gAMA werden nicht unterstützt.')}
}

async function readMediaBatch(zip:Buffer,kind:'item-artwork'|'portrait-library'|'enemy-portrait'|'scene-image'){
  const files=readZip(zip,kind)
  const targetKey=kind==='item-artwork'?'itemId':kind==='enemy-portrait'?'enemyId':kind==='scene-image'?'id':'classId'
  let manifest:unknown
  try{manifest=parseUniqueJson(utf8.decode(files.get('manifest.json')!))}
  catch{throw new InvalidArchive('Das Manifest ist kein gültiges UTF-8-JSON.')}
  files.delete('manifest.json')
  requireValid(record(manifest,['format','version','entries'])&&manifest.format==='spieltisch-'+kind&&manifest.version===1&&
    Array.isArray(manifest.entries)&&manifest.entries.length===files.size,'Das Bildmanifest muss alle Bilddateien genau einmal beschreiben.')
  const sourceIds=new Set<string>(),itemIds=new Set<string>(),names=new Set<string>()
  const entries:{id:string,target:string,sha256:string,replaceSha256?:string,data:Buffer,mime:NonNullable<ImportedPortrait['mime']>}[]=[]
  for(const entry of manifest.entries as unknown[]){
    const keys=['id',...(targetKey==='id'?[]:[targetKey]),'file','bytes','sha256']
    if(kind==='item-artwork'&&entry&&typeof entry==='object'&&Object.hasOwn(entry,'replaceSha256'))keys.push('replaceSha256')
    requireValid(record(entry,keys)&&sourceItemId(entry.id)&&sourceItemId(entry[targetKey])&&
      typeof entry.file==='string'&&typeof entry.sha256==='string'&&sha256.test(entry.sha256)&&
      !sourceIds.has(entry.id)&&!(kind!=='portrait-library'&&itemIds.has(String(entry[targetKey])))&&!names.has(entry.file),'Bildverweise müssen eindeutig sein.')
    requireValid(kind!=='scene-image'||(entry.id===entry.sha256&&entry.file==='images/'+entry.sha256+'.webp'),
      'Szenenbilder benötigen eine unveränderliche SHA-256-Kennung.')
    const replaceSha256=entry.replaceSha256
    requireValid(replaceSha256===undefined||(typeof replaceSha256==='string'&&sha256.test(replaceSha256)),'Ungültiger Hash des zu ersetzenden Bildes.')
    const data=files.get(entry.file)
    requireValid(data&&entry.bytes===data.length&&digest(data)===entry.sha256,'Bilddatei, Größe oder SHA-256 stimmt nicht.')
    sourceIds.add(entry.id);itemIds.add(String(entry[targetKey]));names.add(entry.file)
    const mime=entry.file.endsWith('.webp')?'image/webp':entry.file.endsWith('.jpeg')?'image/jpeg':'image/png'
    entries.push({id:entry.id,target:String(entry[targetKey]),sha256:entry.sha256,data,mime,...(replaceSha256?{replaceSha256}:{})})
  }
  let remainingPixels=8_388_608
  const deadline=Date.now()+12_000
  const images:(Omit<typeof entries[number],'data'>&Pick<ItemArtwork,'width'|'height'|'body'>)[]=[]
  for(const {data,...entry} of entries){
    try{
      const remainingMs=deadline-Date.now()
      const image=entry.mime==='image/webp'?await artworkWebp(data,remainingPixels,remainingMs,kind==='scene-image'?MAX_SCENE_IMAGE_PIXELS:undefined):
        entry.mime==='image/jpeg'?await portraitJpeg(data,remainingPixels,remainingMs):portraitPng(data,remainingPixels)
      remainingPixels-=image.width*image.height
      images.push({...entry,...image})
    }catch{throw new InvalidArchive('Nicht unterstütztes Bild oder Zeit-/Bildbudget überschritten. Erlaubt sind statische Bilder, einzeln bis '+
      (kind==='scene-image'?'3.145.728':'2.097.152')+' und zusammen bis 8.388.608 Pixel.')}
  }
  return images
}

const digest=(zip:Buffer)=>createHash('sha256').update(zip).digest('hex')
const sha256=/^[a-f0-9]{64}$/
const ticketTtl=10*60*1000

export function campaignArchives(app:FastifyInstance,db:DatabaseSync,sessionId:(cookie?:string)=>string,validSession:(cookie?:string)=>boolean){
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
    scoped.addContentTypeParser(archiveType,{parseAs:'buffer',bodyLimit:MAX_MEDIA_ARCHIVE_BYTES},(_req,body,done)=>done(null,body))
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
    for(const confirm of [false,true]){
      const path='/api/dm/campaigns/:campaign/portrait-archives/'+(confirm?'import':'preview')
      scoped.post<{Params:{campaign:string},Body:Buffer}>(path,{bodyLimit:MAX_MEDIA_ARCHIVE_BYTES},(req,res)=>{
        if(req.headers['content-type']?.split(';')[0].toLowerCase()!==archiveType||!Buffer.isBuffer(req.body)){
          return res.code(415).send({error:'ZIP als application/zip senden.'})
        }
        const {campaign}=req.params
        const scope=campaign+':portrait:'+digest(req.body),session=sessionId(req.headers.cookie)
        if(confirm&&!validTicket(req.headers['x-archive-ticket'],session,scope)){
          return res.code(409).send({error:'Porträt erneut für diese Kampagne vorprüfen.'})
        }
        try{
          const portrait=readPortraitArchive(req.body),target=portraitClass(db,campaign,portrait.classId)
          if(!target)return res.code(400).send({error:'Die Porträtklasse fehlt in dieser Kampagne.'})
          if(!confirm)return {sourceId:portrait.sourceId,className:target.name,width:portrait.width,height:portrait.height,ticket:issueTicket(session,scope)}
          const receipt=storePortrait(db,campaign,portrait)
          return receipt??res.code(409).send({error:'Diese Medien-ID gehört bereits zu einem anderen Porträt.'})
        }catch(error){
          if(error instanceof InvalidArchive)return res.code(400).send({error:error.message})
          throw error
        }
      })
    }
    for(const confirm of [false,true]){
      const path='/api/dm/campaigns/:campaign/item-archives/'+(confirm?'import':'preview')
      scoped.post<{Params:{campaign:string},Body:Buffer}>(path,{bodyLimit:MAX_CAMPAIGN_ARCHIVE_BYTES},(req,res)=>{
        if(req.headers['content-type']?.split(';')[0].toLowerCase()!==archiveType||!Buffer.isBuffer(req.body)){
          return res.code(415).send({error:'ZIP als application/zip senden.'})
        }
        const {campaign}=req.params
        const scope=campaign+':item-batch:'+digest(req.body),session=sessionId(req.headers.cookie)
        if(confirm&&!validTicket(req.headers['x-archive-ticket'],session,scope)){
          return res.code(409).send({error:'Den Gegenstandsstapel erneut für diese Kampagne vorprüfen.'})
        }
        try{
          const plan=readCampaignArchive(req.body)
          requireValid(plan.version===3&&plan.recipes.length===0,'Für den Gegenstandsstapel einen Bauplan V3 ohne Rezepte verwenden.')
          const result=(confirm?applyItemBatch:previewItemBatch)(db,campaign,plan.items)
          if(!result)return res.code(404).send({error:'Kampagne nicht gefunden.'})
          const summary={added:result.added.length,unchanged:result.unchanged,conflicts:result.conflicts}
          if(confirm&&result.conflicts.length)return res.code(409).send({...summary,error:'Der Stapel enthält abweichende Vorlagen. Es wurde nichts übernommen.'})
          return {...summary,...(!confirm&&!result.conflicts.length?{ticket:issueTicket(session,scope)}:{})}
        }catch(error){
          if(error instanceof InvalidArchive)return res.code(400).send({error:error.message})
          throw error
        }
      })
    }
    let artworkBusy=false
    for(const kind of ['item-artwork','portrait-library','enemy-portrait','scene-image'] as const)for(const confirm of [false,true]){
      const path='/api/dm/campaigns/:campaign/'+kind+'-archives/'+(confirm?'import':'preview')
      scoped.post<{Params:{campaign:string},Body:Buffer}>(path,{bodyLimit:MAX_MEDIA_ARCHIVE_BYTES},async (req,res)=>{
        if(req.headers['content-type']?.split(';')[0].toLowerCase()!==archiveType||!Buffer.isBuffer(req.body)){
          return res.code(415).send({error:'ZIP als application/zip senden.'})
        }
        const {campaign}=req.params
        const scope=campaign+':'+kind+':'+digest(req.body),session=sessionId(req.headers.cookie)
        if(confirm&&!validTicket(req.headers['x-archive-ticket'],session,scope)){
          return res.code(409).send({error:'Den Bildstapel erneut für diese Kampagne vorprüfen.'})
        }
        if(artworkBusy)return res.code(429).send({error:'Ein Bildpaket wird verarbeitet. Bitte erneut versuchen.'})
        artworkBusy=true
        try{
          const pictures=await readMediaBatch(req.body,kind)
          if(!validSession(req.headers.cookie))return res.code(401).send()
          if(confirm&&!validTicket(req.headers['x-archive-ticket'],session,scope)){
            return res.code(409).send({error:'Den Bildstapel erneut für diese Kampagne vorprüfen.'})
          }
          let result:ReturnType<typeof itemArtworkBatch>
          if(kind==='scene-image')result=sceneMediaBatch(db,campaign,pictures,confirm)
          else if(kind==='portrait-library'){
            result=portraitBatch(db,campaign,pictures.map(({target,id,sha256,...picture})=>
              ({...picture,classId:target,sourceId:id,sourceHash:sha256})),confirm)
          }else{
            const nonJpeg=pictures.map(({mime,...picture})=>{
              requireValid(mime!=='image/jpeg')
              return {...picture,mime}
            })
            result=kind==='item-artwork'
              ?itemArtworkBatch(db,campaign,nonJpeg.map(({target,...picture})=>({...picture,itemId:target})),confirm)
              :enemyPortraitBatch(db,campaign,nonJpeg.map(({target,...picture})=>({...picture,enemyId:target})),confirm)
          }
          if(!result)return res.code(404).send({error:'Kampagne nicht gefunden.'})
          if(confirm&&result.conflicts.length)return res.code(409).send({...result,error:'Fehlende oder abweichende Medienverweise. Es wurde kein Bild übernommen.'})
          return {...result,...(!confirm&&!result.conflicts.length?{ticket:issueTicket(session,scope)}:{})}
        }catch(error){
          if(error instanceof InvalidArchive||error instanceof SceneMediaCapacity)return res.code(400).send({error:error.message})
          throw error
        }finally{artworkBusy=false}
      })
    }
    for(const confirm of [false,true]){
      const path='/api/dm/campaigns/:campaign/class-archives/'+(confirm?'import':'preview')
      scoped.post<{Params:{campaign:string},Body:Buffer}>(path,{bodyLimit:MAX_CAMPAIGN_ARCHIVE_BYTES},(req,res)=>{
        if(req.headers['content-type']?.split(';')[0].toLowerCase()!==archiveType||!Buffer.isBuffer(req.body)){
          return res.code(415).send({error:'ZIP als application/zip senden.'})
        }
        const {campaign}=req.params
        const scope=campaign+':class-batch:'+digest(req.body),session=sessionId(req.headers.cookie)
        if(confirm&&!validTicket(req.headers['x-archive-ticket'],session,scope)){
          return res.code(409).send({error:'Den Klassenstapel erneut für diese Kampagne vorprüfen.'})
        }
        try{
          const {data}=readPackage(req.body,'classes.json',1,'spieltisch-class-library')
          let content:unknown
          try{content=parseUniqueJson(utf8.decode(data))}
          catch{throw new InvalidArchive('Die Klassenbibliothek ist kein gültiges UTF-8-JSON.')}
          requireValid(record(content,['version','classes','specializations'])&&content.version===1,'Unbekannte Version der Klassenbibliothek.')
          const result=classBatch(db,campaign,content.classes,content.specializations,confirm)
          if(!result)return res.code(404).send({error:'Kampagne nicht gefunden.'})
          if(confirm&&result.conflicts.length)return res.code(409).send({...result,error:'Abweichende Klassen oder Spezialisierungen. Es wurde nichts übernommen.'})
          return {...result,...(!confirm&&!result.conflicts.length?{ticket:issueTicket(session,scope)}:{})}
        }catch(error){
          if(error instanceof InvalidArchive||error instanceof InvalidClassBatch)return res.code(400).send({error:error.message})
          throw error
        }
      })
    }
    for(const kind of ['npc','enemy','encounter','merchant','scene','story','loot','talent'] as const)for(const confirm of [false,true]){
      const path='/api/dm/campaigns/:campaign/'+kind+'-archives/'+(confirm?'import':'preview')
      scoped.post<{Params:{campaign:string},Body:Buffer}>(path,{bodyLimit:MAX_CAMPAIGN_ARCHIVE_BYTES},(req,res)=>{
        if(req.headers['content-type']?.split(';')[0].toLowerCase()!==archiveType||!Buffer.isBuffer(req.body)){
          return res.code(415).send({error:'ZIP als application/zip senden.'})
        }
        const {campaign}=req.params
        const scope=campaign+':'+kind+'-batch:'+digest(req.body),session=sessionId(req.headers.cookie)
        if(confirm&&!validTicket(req.headers['x-archive-ticket'],session,scope)){
          return res.code(409).send({error:'Die Bibliothek für diese Kampagne erneut vorprüfen.'})
        }
        try{
          const recordsKey=kind==='npc'?'npcs':kind==='enemy'?'enemies':kind==='encounter'?'encounters':kind==='merchant'?'merchants':kind==='scene'?'scenes':kind==='story'?'story':kind==='loot'?'loot':'talents'
          const {data}=readPackage(req.body,`${recordsKey}.json`,1,'spieltisch-'+kind+'-library')
          let content:unknown
          try{content=parseUniqueJson(utf8.decode(data))}
          catch{throw new InvalidArchive('Die Bibliothek ist kein gültiges UTF-8-JSON.')}
          requireValid(record(content,['version',recordsKey])&&content.version===1,'Unbekannte Bibliotheksversion.')
          const references=content[recordsKey]
          let apply:()=>ReturnType<typeof npcImportBatch>
          try{
            if(kind==='npc'){
              const records=readNpcReferences(references)
              apply=()=>npcImportBatch(db,campaign,records,confirm)
            }else if(kind==='enemy'){
              const records=readEnemyReferences(references)
              apply=()=>enemyImportBatch(db,campaign,records,confirm)
            }else if(kind==='encounter'){
              const records=readEncounterTemplates(references)
              apply=()=>encounterImportBatch(db,campaign,records,confirm)
            }else if(kind==='merchant'){
              const records=readMerchantTemplates(references)
              apply=()=>merchantImportBatch(db,campaign,records,confirm)
            }else if(kind==='scene'){
              const records=readSceneTemplates(references)
              apply=()=>sceneImportBatch(db,campaign,records,confirm)
            }else if(kind==='story'){
              const story=readStoryTemplate(references)
              apply=()=>storyImportBatch(db,campaign,story,confirm)
            }else if(kind==='loot'){
              const loot=readSceneLoot(references)
              apply=()=>lootImportBatch(db,campaign,loot,confirm)
            }else{
              const talents=readTalentTemplates(references)
              apply=()=>importTalents(db,campaign,talents,confirm)
            }
          }catch{throw new InvalidArchive('Die Bibliothek enthält ungültige oder doppelte Vorlagen.')}
          const result=apply()
          if(!result)return res.code(404).send({error:'Kampagne nicht gefunden.'})
          if(confirm&&result.conflicts.length)return res.code(409).send({...result,error:'Quellvorlagen weichen ab. Keine Vorlage wurde übernommen.'})
          return {...result,...(!confirm&&!result.conflicts.length?{ticket:issueTicket(session,scope)}:{})}
        }catch(error){
          if(error instanceof InvalidArchive||error instanceof SceneLibraryCapacity)return res.code(400).send({error:error.message})
          throw error
        }
      })
    }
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
