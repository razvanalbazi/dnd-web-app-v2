import {existsSync} from 'node:fs'
import {execFileSync,spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {caseDir} from './test-environment.ts'
import sharp from 'sharp'
import {artworkWebp} from '../server/webp.ts'
import {pngChunk} from '../server/png.ts'
import {expect,test} from '@playwright/test'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {crc32,deflateRawSync,deflateSync} from 'node:zlib'
import {MAX_CAMPAIGN_ARCHIVE_BYTES} from '../shared/campaign-archive.ts'

function orderFingerprint(sha256:string,name:string){
  return createHash('sha256').update(JSON.stringify([sha256,name.trim()])).digest('hex')
}

type Member={name:string,bytes:Buffer,deflate?:boolean,mode?:number,declared?:number}

function zip(members:Member[]){
  const local:Buffer[]=[],directory:Buffer[]=[]
  let offset=0
  for(const {name,bytes,deflate,mode,declared} of members){
    const filename=Buffer.from(name),content=deflate?deflateRawSync(bytes):bytes
    const header=Buffer.alloc(30),central=Buffer.alloc(46)
    header.writeUInt32LE(0x04034b50)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(0x0314,4)
    header.writeUInt16LE(20,4)
    central.writeUInt16LE(20,6)
    if(deflate){header.writeUInt16LE(8,8);central.writeUInt16LE(8,10)}
    header.writeUInt32LE(crc32(bytes),14);central.writeUInt32LE(crc32(bytes),16)
    header.writeUInt32LE(content.length,18);central.writeUInt32LE(content.length,20)
    header.writeUInt32LE(declared??bytes.length,22);central.writeUInt32LE(declared??bytes.length,24)
    header.writeUInt16LE(filename.length,26);central.writeUInt16LE(filename.length,28)
    central.writeUInt32LE((mode??0o100644)*65536,38)
    central.writeUInt32LE(offset,42)
    local.push(header,filename,content)
    directory.push(central,filename)
    offset+=header.length+filename.length+content.length
  }
  const end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(members.length,8);end.writeUInt16LE(members.length,10)
  end.writeUInt32LE(directory.reduce((sum,part)=>sum+part.length,0),12)
  end.writeUInt32LE(offset,16)
  return Buffer.concat([...local,...directory,end])
}

const blueprint={version:2,items:[{id:'rohstein',name:'Rohstein',rarity:'common',value:1},
  {id:'probestab',name:'Synthetischer Probestab',rarity:'rare',value:6}],
  recipes:[{input:'rohstein',output:'probestab',quantity:2,fee:1}]}

function members(data:unknown=blueprint,version=1,sha?:string):Member[]{
  const bytes=Buffer.from(JSON.stringify(data))
  const manifest={format:'spieltisch-campaign',version,files:{'blueprint.json':{bytes:bytes.length,sha256:sha??createHash('sha256').update(bytes).digest('hex')}}}
  return [{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'blueprint.json',bytes,deflate:true}]
}

test('DM prüft ZIP im Content Studio; Spieler und Beamer erhalten keine Paketdaten',async({page,browser})=>{
  await page.goto('/')
  await page.getByRole('link',{name:/DM Studio/}).click()
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  const get=async(path:string)=>(await(await page.request.get(origin+path)).json())
  const name='ZIP-Spielrunde'
  const {id}=await(await post('/api/dm/campaigns',{name})).json()
  const path='/api/dm/campaigns/'+id
  expect((await post(path+'/characters',{name:'Rika',hp:12})).status()).toBe(204)
  const player=await browser.newPage({viewport:{width:390,height:844}})
  const display=await browser.newPage({viewport:{width:1280,height:720}})
  try{
    const {code}=await(await post(path+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers:{origin},data:{code,name:'Gast'}})).status()).toBe(204)
    const state=await get(path)
    expect((await post(path+'/members/'+state.members[0].id,{character:state.characters[0].id})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect(player.getByRole('heading',{name:'Rika',exact:true})).toBeVisible()
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByRole('button',{name:'Beamer verbinden'}).click()
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    const before=await get('/api/dm/campaigns'),dto=await get(path)
    const buffer=zip(members())
    const upload=page.getByRole('region',{name:'ZIP-Vorprüfung'})
    await upload.getByLabel('Kampagnenpaket ZIP').setInputFiles({name:'synthetisch.zip',mimeType:'application/zip',buffer})
    await upload.getByRole('button',{name:'ZIP prüfen',exact:true}).click()
    await expect(upload.getByRole('status')).toContainText('Paketformat V1 · Bauplan V2 · 2 Gegenstände · 1 Rezepte')
    expect(await get('/api/dm/campaigns')).toEqual(before)
    expect(await get(path)).toEqual(dto)
    await expect(player.getByText('Synthetischer Probestab',{exact:true})).toHaveCount(0)
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    const headers={origin,'content-type':'application/zip'}
    const endpoint=origin+'/api/dm/campaign-archives/preview'
    expect((await player.request.post(endpoint,{headers,data:buffer})).status()).toBe(401)
    expect((await display.request.post(endpoint,{headers,data:buffer})).status()).toBe(401)
  }finally{await Promise.all([player.close(),display.close()])}
})

test('ZIP-Validator lehnt Struktur-, Integritäts-, Schema- und Verweisfehler ab',async({request})=>{
  const origin='http://127.0.0.1:43172'
  expect((await request.post('/api/login',{headers:{origin},data:{key:readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8')}})).status()).toBe(204)
  const headers={origin,'content-type':'application/zip'}
  const cases:[string,Buffer][]=[
    ['Version',zip(members(blueprint,2))],
    ['Hash',zip(members(blueprint,1,'0'.repeat(64)))],
    ['Verweis',zip(members({...blueprint,recipes:[{...blueprint.recipes[0],output:'fehlt'}]}))],
    ['Traversal',zip(members().map((entry,i)=>i?{...entry,name:'../blueprint.json'}:entry))],
    ['Doppelter Name',zip(members().map((entry,i)=>i?{...entry,name:'manifest.json'}:entry))],
    ['Symlink',zip(members().map((entry,i)=>i?{...entry,mode:0o120777}:entry))],
    ['Skript',zip(members().map((entry,i)=>i?{...entry,name:'start.js'}:entry))],
    ['Dateianzahl',zip([...members(),{name:'zusatz.json',bytes:Buffer.from('{}')}])],
    ['Dateibudget',zip(members().map((entry,i)=>i?{...entry,declared:256*1024+1}:entry))],
    ['Deflate-Budget',zip(members().map((entry,i)=>i?{...entry,declared:10}:entry))],
    ['Abgeschnitten',zip(members()).subarray(0,-1)]
  ]
  for(const [label,data] of cases){
    const response=await request.post('/api/dm/campaign-archives/preview',{headers,data})
    expect(response.status(),label).toBe(400)
    expect(await response.json(),label).toMatchObject({error:expect.any(String)})
  }
  const oversized=await request.post('/api/dm/campaign-archives/preview',{headers,data:Buffer.alloc(MAX_CAMPAIGN_ARCHIVE_BYTES+1)})
  expect(oversized.status()).toBe(413)
})

for(const expired of [false,true]){
test('ZIP-Bestätigung nach Antwortverlust wiederfinden '+(expired?'und neu anmelden':'nach Reload'),async({page,browser})=>{
  const key=readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8')
  const login=async()=>{
    await page.getByLabel('DM-Zugangsschlüssel').fill(key)
    await page.getByRole('button',{name:'Anmelden'}).click()
    await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  }
  await page.goto('/')
  await page.getByRole('link',{name:/DM Studio/}).click()
  await login()
  const origin=new URL(page.url()).origin
  const base=origin+'/api/dm/campaign-archives'
  const endpoint=base+'/import'
  const get=async(path:string)=>(await(await page.request.get(origin+path)).json())
  const plan={...blueprint,recipes:[{...blueprint.recipes[0],fee:expired?2:1}]}
  const archive=zip(members(plan))
  const changed=zip(members(plan).map((entry,i)=>i?{...entry,deflate:false}:entry))
  const title='Bestätigte Archivprobe '+(expired?'Sitzung':'Reload')
  const before=await get('/api/dm/campaigns')
  const upload=page.getByRole('region',{name:'ZIP-Vorprüfung'})
  const headers={origin,'content-type':'application/zip','x-campaign-name':encodeURIComponent(title)}
  const preview=await page.request.post(base+'/preview',{headers,data:archive})
  const {sha256,ticket}=await preview.json()
  const receipt=base+'/receipt/'+sha256+'/'+orderFingerprint(sha256,title)
  expect((await page.request.get(receipt)).status()).toBe(404)
  expect((await page.request.post(endpoint,{headers,data:archive})).status()).toBe(409)
  expect((await page.request.post(endpoint,{headers:{...headers,'x-archive-ticket':ticket},data:changed})).status()).toBe(409)
  const otherDm=await browser.newPage()
  try{
    expect((await otherDm.request.post(origin+'/api/login',{headers:{origin},data:{key}})).status()).toBe(204)
    expect((await otherDm.request.post(endpoint,{headers:{...headers,'x-archive-ticket':ticket},data:archive})).status()).toBe(409)
  }finally{await otherDm.close()}
  await upload.getByLabel('Kampagnenpaket ZIP').setInputFiles({name:'synthetisch.zip',mimeType:'application/zip',buffer:archive})
  await upload.getByRole('button',{name:'ZIP prüfen',exact:true}).click()
  await expect(upload.getByRole('status')).toContainText('Bauplan V2')
  expect(await get('/api/dm/campaigns')).toEqual(before)

  let firstId:string|undefined
  await page.route(endpoint,async route=>{
    const response=await route.fetch()
    firstId=(await response.json()).id
    if(expired){
      expect((await page.request.post(origin+'/api/logout',{headers:{origin}})).status()).toBe(204)
      await route.fulfill({status:401,body:''})
    }else await route.abort()
  })
  await upload.getByLabel('Kampagnenname für ZIP').fill(' '+title+' ')
  await upload.getByRole('button',{name:'ZIP-Übernahme bestätigen',exact:true}).click()
  await expect(upload.getByRole('alert')).toContainText(expired?'DM-Sitzung abgelaufen.':'Bestätigung fehlt.')
  expect(await page.evaluate(()=>sessionStorage.getItem('spieltisch:zip-confirmation'))).toBe(sha256+'/'+orderFingerprint(sha256,title))
  await page.unroute(endpoint)
  if(expired){
    expect((await page.request.get(receipt)).status()).toBe(401)
    await upload.getByRole('link',{name:'Erneut anmelden'}).click()
    await login()
  }else await page.reload()
  await expect(upload.getByRole('status').filter({hasText:'Kampagne gespeichert.'})).toBeVisible()
  expect(await page.evaluate(()=>sessionStorage.getItem('spieltisch:zip-confirmation'))).toBeNull()
  expect((await get('/api/dm/campaigns')).filter((row:{name:string})=>row.name===title)).toEqual([{id:firstId,name:title}])
  expect(await(await page.request.get(receipt)).json()).toEqual({id:firstId})

  const newTicket=(await(await page.request.post(base+'/preview',{headers,data:archive})).json()).ticket
  expect(await(await page.request.post(endpoint,{headers:{...headers,'x-archive-ticket':newTicket},data:archive})).json()).toEqual({id:firstId})
  const changedTicket=(await(await page.request.post(base+'/preview',{headers,data:changed})).json()).ticket
  expect((await page.request.post(endpoint,{headers:{...headers,'x-archive-ticket':changedTicket},data:changed})).status()).toBe(409)
  expect((await page.request.post(endpoint,{headers:{...headers,'x-archive-ticket':newTicket,'x-campaign-name':'Zweiter%20Name'},data:archive})).status()).toBe(409)
  const otherPlan=zip(members({...plan,recipes:[{...plan.recipes[0],fee:77}]}))
  const otherTicket=(await(await page.request.post(base+'/preview',{headers,data:otherPlan})).json()).ticket
  expect((await page.request.post(endpoint,{headers:{...headers,'x-archive-ticket':otherTicket},data:otherPlan})).status()).toBe(409)

  const prefix='/api/dm/campaigns/'+firstId
  const items=(await get(prefix+'/items')).items
  expect(items).toEqual(expect.arrayContaining(blueprint.items.map(i=>expect.objectContaining({blueprintId:i.id,name:i.name,value:i.value,rarity:i.rarity}))))
  expect(items).toHaveLength(2)
  expect((await get(prefix+'/shop')).recipes).toMatchObject([{inputName:'Rohstein',outputName:'Synthetischer Probestab',open:false}])
  await page.getByLabel('Gegenstand vergeben').selectOption({label:'Synthetischer Probestab'})
  await page.getByLabel('Details zu Synthetischer Probestab').click()
  await expect(page.getByText('6 Gold',{exact:true})).toBeVisible()
  const player=await browser.newPage({viewport:{width:390,height:844}}),display=await browser.newPage()
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  try{
    expect((await post(prefix+'/characters',{name:'Archivgast',hp:9})).status()).toBe(204)
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers:{origin},data:{code,name:'Archivgast'}})).status()).toBe(204)
    const table=await get(prefix)
    expect((await post(prefix+'/members/'+table.members[0].id,{character:table.characters[0].id})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect(player.getByRole('heading',{name:'Archivgast',exact:true})).toBeVisible()
    expect((await(await player.request.get(origin+'/api/player')).json()).inventory).toEqual([])
    const playerShop=await player.request.get(origin+'/api/player/shop')
    expect(playerShop.status()).toBe(200)
    expect((await playerShop.json()).recipes).toEqual([])
    await expect(player.getByText('Zurzeit keine offenen Rezepte.')).toBeVisible()
    await page.getByRole('button',{name:'Rezept Synthetischer Probestab freigeben'}).click()
    await expect(page.getByText('Rezept freigegeben.')).toBeVisible()
    await player.reload()
    await expect(player.getByRole('button',{name:'Synthetischer Probestab schmieden'})).toBeVisible()
    await page.getByRole('button',{name:'Beamer verbinden'}).click()
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    for(const role of [player,display]){
      expect((await role.request.post(endpoint,{headers:{...headers,'x-archive-ticket':newTicket},data:archive})).status()).toBe(401)
      expect((await role.request.get(receipt)).status()).toBe(401)
      expect((await role.request.get(origin+prefix+'/items')).status()).toBe(401)
    }
  }finally{await Promise.all([player.close(),display.close()])}
})
}

test('Abgewiesener ZIP-Auftrag für Kampagne B öffnet nach Reload nicht Kampagne A',async({page})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  const origin=new URL(page.url()).origin
  const base=origin+'/api/dm/campaign-archives'
  const endpoint=base+'/import'
  const archive=zip(members({...blueprint,recipes:[{...blueprint.recipes[0],fee:43}]}))
  const sha256=createHash('sha256').update(archive).digest('hex')
  const titleA='Synthetische Kampagne A',titleB='Synthetische Kampagne B'
  const upload=page.getByRole('region',{name:'ZIP-Vorprüfung'})
  const prepare=async(name:string)=>{
    await upload.getByLabel('Kampagnenpaket ZIP').setInputFiles({name:'synthetisch.zip',mimeType:'application/zip',buffer:archive})
    await upload.getByRole('button',{name:'ZIP prüfen',exact:true}).click()
    await upload.getByLabel('Kampagnenname für ZIP').fill(name)
  }
  const confirm=()=>upload.getByRole('button',{name:'ZIP-Übernahme bestätigen',exact:true}).click()
  const receiptB=base+'/receipt/'+sha256+'/'+orderFingerprint(sha256,titleB)
  await prepare(titleA)
  await confirm()
  await expect(upload.getByText('Kampagne gespeichert.',{exact:true})).toBeVisible()
  await upload.getByRole('button',{name:'Weiteres ZIP prüfen'}).click()

  // If even the rejection is lost, only a receipt for B could complete the attempt.
  await page.route(endpoint,async route=>{
    expect((await route.fetch()).status()).toBe(409)
    await route.abort()
  })
  await prepare(titleB)
  await confirm()
  await expect(upload.getByRole('alert')).toContainText('Bestätigung fehlt.')
  expect(await page.evaluate(()=>sessionStorage.getItem('spieltisch:zip-confirmation'))).toBe(sha256+'/'+orderFingerprint(sha256,titleB))
  await page.unroute(endpoint)
  const recovery=page.waitForResponse(response=>response.url()===receiptB)
  await page.reload()
  expect((await recovery).status()).toBe(404)
  await expect(upload.getByRole('alert')).toContainText('Noch keine Quittung')
  await expect(upload.getByText('Kampagne gespeichert.',{exact:true})).toHaveCount(0)
  await expect(page.getByLabel('Gegenstand vergeben')).toHaveCount(0)

  // A delivered rejection clears the pending attempt altogether.
  await prepare(titleB)
  const refused=page.waitForResponse(response=>response.url()===endpoint)
  await confirm()
  expect((await refused).status()).toBe(409)
  await expect(upload.getByRole('alert')).toContainText('bereits für eine ZIP-Übernahme verwendet')
  expect(await page.evaluate(()=>sessionStorage.getItem('spieltisch:zip-confirmation'))).toBeNull()
  await page.reload()
  await expect(upload.getByRole('heading',{name:'ZIP-Paket vorprüfen'})).toBeVisible()
  await expect(upload.getByText('Kampagne gespeichert.',{exact:true})).toHaveCount(0)
  await expect(page.getByLabel('Gegenstand vergeben')).toHaveCount(0)
  const rows=await(await page.request.get(origin+'/api/dm/campaigns')).json()
  expect(rows.filter((row:{name:string})=>[titleA,titleB].includes(row.name))).toEqual([{id:expect.any(String),name:titleA}])
})

test('V3 erhält Gegenstandsregeln und Preisarten, Spieler sehen nur persönlich zugewiesene Karten',async({page,browser})=>{
  const source={
    id:'Kit-04_B',name:'Synthetisches Lichtpulver',rarity:'Außergewöhnlich',kind:'Verbrauchsgegenstand',
    category:'Reisebedarf',slot:null,stats:[{label:'Reichweite',text:'Meter um den Träger',value:7}],
    requirements:['Nur bei freier Sicht verwenden.'],
    effect:{title:'Lichtquelle',text:'Leuchtet für eine Runde.\nDann erlischt das Licht.',sourceExecution:'Synthetische Quellregel'},
    timing:['Nach der Bewegung auswerten.'],
    prices:{baseGold:12,saleGoldAtRank0:5,printedBuyGold:14,offerGold:16,status:'Geprüft',upgradeAllowed:false,
      reference:'Synthetische private Preisreferenz',saleCardText:''},
    source:{catalogue:'Testkatalog',legacyId:'P-4',anchor:'Synthetische private Fundstelle'}
  }
  const plan={version:3,items:[source],recipes:[]}
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  expect((await post('/api/dm/blueprints/import',{source:JSON.stringify(plan),name:'JSON V3',requestId:randomUUID()})).status()).toBe(400)
  const base=origin+'/api/dm/campaign-archives'
  const headers={origin,'content-type':'application/zip'}
  for(const bad of [
    {...plan,items:[{...source,prices:{...source.prices,offerGold:'16'}}]},
    {...plan,items:[{...source,source:{...source.source,externalFile:'../private'}}]},
    {...plan,items:[source,{...source,name:'Doppelte ID'}]},
    {...plan,recipes:[{input:source.id,output:'Fehlende-ID',quantity:1,fee:0}]}
  ])expect((await page.request.post(base+'/preview',{headers,data:zip(members(bad))})).status()).toBe(400)

  const title='Synthetische V3-Karten'
  const buffer=zip(members(plan))
  const upload=page.getByRole('region',{name:'ZIP-Vorprüfung'})
  await upload.getByLabel('Kampagnenpaket ZIP').setInputFiles({name:'synthetisch.zip',mimeType:'application/zip',buffer})
  await upload.getByRole('button',{name:'ZIP prüfen',exact:true}).click()
  await expect(upload.getByRole('status')).toContainText('Bauplan V3')
  await upload.getByLabel('Kampagnenname für ZIP').fill(title)
  await upload.getByRole('button',{name:'ZIP-Übernahme bestätigen',exact:true}).click()
  await expect(upload.getByText('Kampagne gespeichert.',{exact:true})).toBeVisible()
  const campaigns=await(await page.request.get(origin+'/api/dm/campaigns')).json()
  const prefix='/api/dm/campaigns/'+campaigns.find((row:{name:string})=>row.name===title).id
  const {items}=await(await page.request.get(origin+prefix+'/items')).json()
  expect(items).toMatchObject([{name:source.name,card:source}])
  const persisted=await(await page.request.get(origin+prefix+'/blueprint')).json()
  expect(persisted).toEqual(plan)
  await page.getByLabel('Gegenstand vergeben').selectOption({label:source.name})
  await page.getByLabel('Details zu '+source.name).click()
  const card=page.getByLabel('Details zu '+source.name).locator('..')
  for(const value of ['12 Gold','5 Gold','14 Gold','16 Gold',source.rarity,source.id,source.source.anchor,'Wirkung am Spieltisch manuell auswerten.']){
    await expect(card.getByText(value,{exact:true})).toBeVisible()
  }
  expect((await post(prefix+'/characters',{name:'Synthetische Reisende',hp:9})).status()).toBe(204)
  const character=(await(await page.request.get(origin+prefix)).json()).characters[0]
  const player=await browser.newPage({viewport:{width:390,height:844}})
  const display=await browser.newPage({viewport:{width:1280,height:720}})
  try{
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers:{origin},data:{code,name:'Testgast'}})).status()).toBe(204)
    const member=(await(await page.request.get(origin+prefix)).json()).members[0]
    expect((await post(prefix+'/members/'+member.id,{character:character.id})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect(player.getByText('Dein Inventar ist leer.')).toBeVisible()
    const playerShop=await(await player.request.get(origin+'/api/player/shop')).json()
    expect(playerShop.offers).toEqual([])

    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByLabel('Gegenstand vergeben').selectOption({label:source.name})
    const granted=page.waitForResponse(response=>response.url()===origin+prefix+'/grants'&&response.request().method()==='POST')
    await page.getByRole('button',{name:'Gegenstand übergeben',exact:true}).click()
    expect((await granted).status()).toBe(204)
    await player.reload()
    const ownCard=player.getByLabel('Details zu '+source.name)
    await ownCard.click()
    const own=ownCard.locator('..')
    for(const value of ['12 Gold','5 Gold','14 Gold',source.rarity,'Wirkung am Spieltisch manuell auswerten.']){
      await expect(own.getByText(value,{exact:true})).toBeVisible()
    }
    const sheet=await(await player.request.get(origin+'/api/player')).json()
    expect(sheet.inventory).toHaveLength(1)
    const {card:owned}=sheet.inventory[0]
    expect(owned.effect).toEqual({title:source.effect.title,text:source.effect.text})
    expect(owned.stats).toEqual(source.stats)
    expect(owned.prices).toEqual({baseGold:12,saleGoldAtRank0:5,printedBuyGold:14})
    expect(owned).not.toHaveProperty('source')
    expect(owned).not.toHaveProperty('id')
    expect((await player.request.get(origin+prefix+'/items')).status()).toBe(401)

    await page.getByRole('button',{name:'Beamer verbinden'}).click()
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    expect((await display.request.get(origin+prefix+'/items')).status()).toBe(401)
  }finally{await Promise.all([player.close(),display.close()])}
})

test('V4 bindet Klassenquellen an Spezialisierungen und zeigt nur die zugewiesene Spielerreferenz',async({page,browser})=>{
  const klass={id:'Weg-H',name:'Synthetische Pfadkunde',origin:'Übungsklasse',startingLevel:1,
    attribute:{name:'Weisheit',primary:2,secondary:1},starting:{context:'Mit Ausrüstung, vor Zusatzmodifikator',values:[{key:'LP-Quelle',value:27}]},
    loadout:{gold:14,page:1,equipment:[{kind:'blueprint',itemId:'Gear-L'}],
      inventory:[{kind:'external',sourceId:'Gear-X',name:'Externe synthetische Quelle',quantity:2}]},
    abilities:[{id:'Light-A',name:'Übungslicht',timing:'Vor der Bewegung',text:'Manuell Licht auswerten.',execution:'Manuell'}],
    progression:[{level:2,text:'Heutige Regel am fiktiven Weg.',status:'Gültig',visibility:'player'},{level:4,text:'Spätere Übungsregel.',status:'Gültig',visibility:'player'}],
    source:{document:'Synthetischer Quellenbeleg',pages:[{page:1,text:'Private Quellseite der synthetischen Bibliothek.'}]}}
  const specialization={id:'Spec-I',classId:klass.id,name:'Fiktive Wegwacht',availableAtLevel:2,sourcePages:[1],execution:'Manuell',rules:[
    {level:2,text:'Spielerregel nur für die Wegwacht.',visibility:'player'},
    {level:4,text:'Spätere Regel der Wegwacht.',visibility:'player'},
    {level:2,text:'DM-Regel der Wegwacht.',visibility:'dm'}
  ]}
  const alternative={...specialization,id:'Spec-II',name:'Fiktive Talwacht',rules:[{level:2,text:'Spielerregel nur für die Talwacht.',visibility:'player'}]}
  const item={id:'Gear-L',name:'Synthetische Laterne',rarity:'Üblich',kind:'Werkzeug',category:'Reise',slot:null,stats:[],requirements:[],
    effect:{title:'',text:'',sourceExecution:'Manuell'},timing:[],
    prices:{baseGold:null,saleGoldAtRank0:null,printedBuyGold:null,offerGold:null,status:'Offen',upgradeAllowed:false,reference:'Synthetische Quelle',saleCardText:''},
    source:{catalogue:'Testkatalog',legacyId:'',anchor:''}}
  const plan={version:4,items:[item],recipes:[],classes:[klass],specializations:[specialization,alternative]}
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const zipEndpoint=origin+'/api/dm/campaign-archives'
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  const get=async(path:string)=>(await(await page.request.get(origin+path)).json())
  const preview=(raw:unknown)=>page.request.post(zipEndpoint+'/preview',{headers:{origin,'content-type':'application/zip'},data:zip(members(raw))})
  expect((await post('/api/dm/blueprints/import',{source:JSON.stringify(plan),name:'JSON V4',requestId:randomUUID()})).status()).toBe(400)
  for(const bad of [
    {...plan,specializations:[{...specialization,classId:'Foreign-Class'}]},
    {...plan,specializations:[{...specialization,sourcePages:[2]}]},
    {...plan,specializations:[specialization,specialization]},
    {...plan,classes:[{...klass,starting:{...klass.starting,context:''}}]},
    {...plan,items:[]},
    {...plan,classes:[{...klass,loadout:{...klass.loadout,inventory:[{kind:'blueprint',itemId:'Gear-X',quantity:2}]}}]},
    {...plan,classes:[{...klass,loadout:{...klass.loadout,equipment:[{sourceId:'Gear-X',name:'Unklassifizierter Verweis'}]}}]},
    {...plan,specializations:[{...specialization,rules:[{...specialization.rules[0],level:1}]}]}
  ])expect((await preview(bad)).status()).toBe(400)

  const {id:other}=await(await post('/api/dm/campaigns',{name:'Andere Klassenbibliothek'})).json()
  const otherPrefix='/api/dm/campaigns/'+other
  const {id:legacy}=await(await post(otherPrefix+'/class-profiles',{name:'Vorhandene Klasse',specialization:'Vorhandener Pfad',requestId:randomUUID()})).json()
  const beforeOther=await get(otherPrefix+'/class-profiles')
  const before=await get('/api/dm/campaigns')
  const name='Synthetische Klassenquellen'
  const upload=page.getByRole('region',{name:'ZIP-Vorprüfung'})
  await upload.getByLabel('Kampagnenpaket ZIP').setInputFiles({name:'synthetische-klassen.zip',mimeType:'application/zip',buffer:zip(members(plan))})
  await upload.getByRole('button',{name:'ZIP prüfen',exact:true}).click()
  await expect(upload.getByRole('status')).toContainText('1 Klassen · 2 Spezialisierungen')
  expect(await get('/api/dm/campaigns')).toEqual(before)
  await upload.getByLabel('Kampagnenname für ZIP').fill(name)
  await upload.getByRole('button',{name:'ZIP-Übernahme bestätigen',exact:true}).click()
  await expect(upload.getByText('Kampagne gespeichert.',{exact:true})).toBeVisible()
  const imported=(await get('/api/dm/campaigns')).filter((row:{name:string})=>row.name===name)
  expect(imported).toHaveLength(1)
  const prefix='/api/dm/campaigns/'+imported[0].id
  const {profiles}=await get(prefix+'/class-profiles')
  expect(profiles).toHaveLength(2)
  expect(profiles).toEqual(expect.arrayContaining([
    expect.objectContaining({features:{},reference:{class:klass,specialization}}),
    expect.objectContaining({features:{},reference:{class:klass,specialization:alternative}})
  ]))
  const selected=profiles.find((p:{specialization:string})=>p.specialization===specialization.name).id
  expect(await get(prefix+'/blueprint')).toEqual(plan)
  expect(await get(otherPrefix+'/class-profiles')).toEqual(beforeOther)
  expect((await get(prefix)).characters).toEqual([])

  const library=page.getByRole('region',{name:'Importierte Klassenbibliothek'})
  const summary=library.getByText(klass.name+' · '+specialization.name,{exact:true})
  await summary.click()
  const card=summary.locator('..')
  await expect(card.getByText(klass.starting.context,{exact:true})).toBeVisible()
  await expect(card.getByText('27',{exact:true})).toBeVisible()
  await expect(card.getByText('Bauplan-Gegenstand · Gear-L',{exact:true})).toBeVisible()
  await expect(card.getByText('2 × Externe Quelle · Externe synthetische Quelle (Gear-X)',{exact:true})).toBeVisible()
  await expect(card.getByText(specialization.rules[2].text,{exact:true})).toBeVisible()
  await card.getByText('Regeltext Seite 1',{exact:true}).click()
  await expect(card.getByText(klass.source.pages[0].text,{exact:true})).toBeVisible()

  expect((await post(prefix+'/characters',{name:'Testfigur',hp:9,maxHp:15,level:2,archetype:'Eigene Werte'})).status()).toBe(204)
  const hero=(await get(prefix)).characters[0]
  const player=await browser.newPage({viewport:{width:390,height:844}})
  const display=await browser.newPage({viewport:{width:1280,height:720}})
  try{
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers:{origin},data:{code,name:'Testgast'}})).status()).toBe(204)
    const member=(await get(prefix)).members[0]
    expect((await post(prefix+'/members/'+member.id,{character:hero.id})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect(player.getByRole('heading',{name:'Testfigur',exact:true})).toBeVisible()
    expect((await(await player.request.get(origin+'/api/player')).json()).classReference).toBeNull()

    const assignment=prefix+'/characters/'+hero.id+'/class-profile'
    expect((await post(assignment,{profileId:legacy,requestId:randomUUID()})).status()).toBe(404)
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    const picker=page.getByRole('combobox',{name:'Klassenvorlage für Testfigur',exact:true})
    await picker.selectOption(selected)
    const saved=page.waitForResponse(response=>response.url()===origin+assignment&&response.request().method()==='POST')
    await picker.locator('xpath=ancestor::form[1]').getByRole('button',{name:'Klassenprofil speichern'}).click()
    expect((await saved).status()).toBe(204)
    await player.reload()
    await expect(player.getByText(klass.name+' · '+specialization.name,{exact:true})).toBeVisible()
    await player.getByText('Importierte Klassenregeln',{exact:true}).click()
    await expect(player.getByText(klass.progression[0].text,{exact:true})).toBeVisible()
    await expect(player.getByText(klass.progression[1].text,{exact:true})).toHaveCount(0)
    await expect(player.getByText(klass.source.pages[0].text,{exact:true})).toHaveCount(0)
    const sheet=await(await player.request.get(origin+'/api/player')).json()
    expect(sheet).toMatchObject({archetype:'Eigene Werte',hp:9,maxHp:15,level:2,classFeatures:[],inventory:[],gold:0,
      classReference:{availableAtLevel:2,abilities:[{name:klass.abilities[0].name,timing:klass.abilities[0].timing,text:klass.abilities[0].text}],
        progression:[{level:2,text:klass.progression[0].text}],
        specializationRules:[{level:2,text:specialization.rules[0].text}]}})
    await expect(player.getByText(specialization.rules[0].text,{exact:true})).toBeVisible()
    for(const rule of [specialization.rules[1],specialization.rules[2],alternative.rules[0]]){
      expect(JSON.stringify(sheet)).not.toContain(rule.text)
      await expect(player.getByText(rule.text,{exact:true})).toHaveCount(0)
    }
    expect(JSON.stringify(sheet)).not.toContain('Gear-X')
    expect(JSON.stringify(sheet)).not.toContain('Gear-L')
    expect((await post(prefix+'/characters/'+hero.id,{name:'Testfigur',hp:9,maxHp:15,level:4,archetype:'Eigene Werte'})).status()).toBe(204)
    await expect(player.getByText(specialization.rules[1].text,{exact:true})).toBeVisible()
    expect((await post(assignment,{profileId:profiles.find((p:{specialization:string})=>p.specialization===alternative.name).id,requestId:randomUUID()})).status()).toBe(204)
    await expect(player.getByText(alternative.rules[0].text,{exact:true})).toBeVisible()
    await expect(player.getByText(specialization.rules[0].text,{exact:true})).toHaveCount(0)
    expect(sheet.classReference).not.toHaveProperty('starting')
    expect((await player.request.get(origin+prefix+'/class-profiles')).status()).toBe(401)
    await page.getByRole('button',{name:'Beamer verbinden'}).click()
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    expect((await display.request.get(origin+prefix+'/class-profiles')).status()).toBe(401)
  }finally{await Promise.all([player.close(),display.close()])}
})

test('Medien-ZIP ergänzt eine vorhandene Klasse; nur die gebundene Spielerfigur erhält das Porträt',async({page,browser})=>{
  const klass={id:'Portrait-Klasse',name:'Synthetische Wegkunst',origin:'Test',startingLevel:1,
    attribute:{name:'Weisheit',primary:1,secondary:1},starting:{context:'Synthetische Referenz',values:[{key:'LP',value:9}]},
    loadout:{gold:0,page:1,equipment:[],inventory:[]},abilities:[],progression:[],
    source:{document:'Testquelle',pages:[{page:1,text:'Synthetische Regelreferenz'}]}}
  const plan={version:4,items:[],recipes:[],classes:[klass],specializations:[
    {id:'Portrait-Pfad',classId:klass.id,name:'Testpfad',availableAtLevel:1,sourcePages:[1],execution:'Manuell',rules:[]}]}
  const header=Buffer.alloc(13)
  header.writeUInt32BE(4);header.writeUInt32BE(4,4);header[8]=8;header[9]=2
  const signature=Buffer.from([137,80,78,71,13,10,26,10]),pixels=Buffer.alloc(52,136)
  for(let row=0;row<4;row++)pixels[row*13]=0
  const idat=pngChunk('IDAT',deflateSync(pixels)),end=pngChunk('IEND',Buffer.alloc(0))
  const bitmap=Buffer.concat([signature,pngChunk('IHDR',header),idat,end])
  const media=(image=bitmap,classId=klass.id,sha=createHash('sha256').update(image).digest('hex'))=>{
    const manifest={format:'spieltisch-campaign',version:2,files:{'portrait.png':{bytes:image.length,sha256:sha}},
      media:{version:1,entries:[{id:'Portrait-Quelle',kind:'portrait',file:'portrait.png',classId}]}}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'portrait.png',bytes:image}])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin,'content-type':'application/zip'}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  const get=async(path:string)=>(await(await page.request.get(origin+path)).json())
  const buildUrl='/api/dm/campaign-archives'
  const raw=zip(members(plan))
  const {ticket}=await(await page.request.post(origin+buildUrl+'/preview',{headers,data:raw})).json()
  const name='Synthetischer Medienpilot'
  const {id}=await(await page.request.post(origin+buildUrl+'/import',{
    headers:{...headers,'x-archive-ticket':ticket,'x-campaign-name':encodeURIComponent(name)},data:raw})).json()
  const path='/api/dm/campaigns/'+id
  const {id:foreign}=await(await post('/api/dm/campaigns',{name:'Andere Medienkampagne'})).json()
  const before=await get('/api/dm/campaigns')
  const specBefore=await get(path+'/class-profiles')
  const mediaBase=origin+path+'/portrait-archives'
  const hugeHeader=Buffer.from(header)
  hugeHeader.writeUInt32BE(2049)
  const invalid=[media(bitmap,'Unbekannt'),media(bitmap,klass.id,'0'.repeat(64)),media(Buffer.concat([bitmap,Buffer.from([0])])),
    media(Buffer.concat([signature,pngChunk('IHDR',hugeHeader),idat,end])),media(Buffer.from('Kein PNG'))]
  for(const image of invalid)expect((await page.request.post(mediaBase+'/preview',{headers,data:image})).status()).toBe(400)
  const colorChunks=[pngChunk('sRGB',Buffer.from([0])),pngChunk('gAMA',Buffer.from([0,0,177,143]))]
  for(const colorChunk of colorChunks){
    const png=Buffer.concat([signature,pngChunk('IHDR',header),colorChunk,idat,end])
    const response=await page.request.post(mediaBase+'/preview',{headers,data:media(png)})
    expect(response.status()).toBe(400)
    expect((await response.json()).error).toMatch(/8-Bit-RGB\/RGBA.*pHYs.*sRGB und gAMA/)
  }
  const packaged=media()
  expect((await page.request.post(mediaBase+'/import',{headers,data:packaged})).status()).toBe(409)
  const mediaTicket=(await(await page.request.post(mediaBase+'/preview',{headers,data:packaged})).json()).ticket
  expect((await page.request.post(origin+'/api/dm/campaigns/'+foreign+'/portrait-archives/import',{
    headers:{...headers,'x-archive-ticket':mediaTicket},data:packaged})).status()).toBe(409)
  expect(await get(path+'/portraits')).toEqual({portraits:[]})

  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  const panel=page.getByRole('region',{name:'Porträts'})
  await panel.getByLabel('Porträtpaket ZIP').setInputFiles({name:'synthetisch.zip',mimeType:'application/zip',buffer:packaged})
  await panel.getByRole('button',{name:'Porträtpaket prüfen',exact:true}).click()
  await expect(panel.getByText(/Geprüft:.*4 × 4/)).toBeVisible()
  await panel.getByRole('button',{name:'Porträtimport bestätigen',exact:true}).click()
  const dmImage=panel.getByRole('img',{name:'Porträt zu '+klass.name})
  await expect(dmImage).toBeVisible()
  await expect.poll(()=>dmImage.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBe(4)
  const {portraits}=await get(path+'/portraits')
  expect(portraits).toHaveLength(1)
  const asset=portraits[0].id
  expect(await(await page.request.post(mediaBase+'/import',{headers:{...headers,'x-archive-ticket':mediaTicket},data:packaged})).json()).toEqual({id:asset})
  expect(await get('/api/dm/campaigns')).toEqual(before)
  expect(await get(path+'/class-profiles')).toEqual(specBefore)

  const owner=await browser.newPage({viewport:{width:390,height:844}}),other=await browser.newPage(),display=await browser.newPage()
  const playerUrl=origin+'/api/player/portrait/'+asset
  try{
    async function connect(client:typeof owner,actor:string){
      expect((await post(path+'/characters',{name:actor,hp:8})).status()).toBe(204)
      const {code}=await(await post(path+'/invite',{})).json()
      expect((await client.request.post(origin+'/api/player/join',{headers:{origin},data:{name:actor,code}})).status()).toBe(204)
      const table=await get(path)
      const character=table.characters.find((row:{name:string})=>row.name===actor)
      const member=table.members.find((row:{name:string})=>row.name===actor)
      expect((await post(path+'/members/'+member.id,{character:character.id})).status()).toBe(204)
      await client.goto(origin+'/player')
      await expect(client.getByRole('heading',{name:actor,exact:true})).toBeVisible()
    }
    await connect(owner,'Synthetische Bildfigur')
    await connect(other,'Anderer Testcharakter')
    expect((await owner.request.get(playerUrl)).status()).toBe(404)
    expect((await other.request.get(origin+path+'/portraits/'+asset)).status()).toBe(401)
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    const picker=panel.getByRole('combobox',{name:'Porträt für Synthetische Bildfigur',exact:true})
    await picker.selectOption(asset)
    await picker.locator('xpath=ancestor::form[1]').getByRole('button',{name:'Porträtzuweisung speichern'}).click()
    await expect(panel.getByText('Porträt für diese Figur freigegeben.',{exact:true})).toBeVisible()
    await owner.reload()
    const img=owner.getByRole('img',{name:'Porträt deiner Figur'})
    await expect(img).toBeVisible()
    await expect.poll(()=>img.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBe(4)
    expect((await owner.request.get(playerUrl)).headers()['cache-control']).toBe('no-store')
    expect((await other.request.get(playerUrl)).status()).toBe(404)
    await page.getByRole('button',{name:'Beamer verbinden'}).click()
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    expect((await display.request.get(playerUrl)).status()).toBe(404)
    expect((await display.request.get(origin+path+'/portraits/'+asset)).status()).toBe(401)
    await picker.selectOption('')
    await picker.locator('xpath=ancestor::form[1]').getByRole('button',{name:'Porträtzuweisung speichern'}).click()
    await expect(panel.getByText('Porträtfreigabe entfernt.',{exact:true})).toBeVisible()
    expect((await owner.request.get(playerUrl)).status()).toBe(404)
  }finally{await Promise.all([owner.close(),other.close(),display.close()])}
})

const card=(n:number)=>({
  id:'Stapel-'+n,name:'Mustergegenstand '+n,rarity:'gewöhnlich',kind:'Werkzeug',category:'Inventar',slot:null,
  stats:[{label:'Wert',text:'',value:n}],requirements:[],effect:{title:'',text:'',sourceExecution:'Manuell'},timing:[],
  prices:{baseGold:n,saleGoldAtRank0:null,printedBuyGold:null,offerGold:null,status:'Quelle',upgradeAllowed:false,reference:'Test',saleCardText:''},
  source:{catalogue:'Test',legacyId:'',anchor:''}
})

test('Ein V3-Stapel ergänzt 484 synthetische Vorlagen einmalig in einer vorhandenen Kampagne',async({page,browser})=>{
  const incoming=Array.from({length:484},(_,index)=>card(index+1))
  const batch=(items:typeof incoming)=>zip(members({version:3,items,recipes:[]}))
  const archive=batch(incoming),title='Synthetische bestehende Kampagne'
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin,'content-type':'application/zip'}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  const get=async(path:string)=>(await(await page.request.get(origin+path)).json())
  const {id}=await(await post('/api/dm/campaigns',{name:title})).json()
  const path='/api/dm/campaigns/'+id
  const {id:other}=await(await post('/api/dm/campaigns',{name:'Fremder Stapel'})).json()
  const old=await(await post(path+'/items',{name:'Vorhandener Katalogbestand',description:'',requestId:randomUUID()})).json()
  const startCampaigns=await get('/api/dm/campaigns')
  const endpoint=origin+path+'/item-archives'
  const validate=(bytes:Buffer)=>page.request.post(endpoint+'/preview',{headers,data:bytes})
  expect((await page.request.post(endpoint+'/import',{headers,data:archive})).status()).toBe(409)
  const {ticket}=await(await validate(archive)).json()
  expect((await page.request.post(origin+'/api/dm/campaigns/'+other+'/item-archives/import',{
    headers:{...headers,'x-archive-ticket':ticket},data:archive})).status()).toBe(409)
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  const panel=page.getByRole('region',{name:'Gegenstandsstapel'})
  await panel.getByLabel('Gegenstandspaket ZIP').setInputFiles({name:'synthetisch.zip',mimeType:'application/zip',buffer:archive})
  await panel.getByRole('button',{name:'Stapel prüfen'}).click()
  await expect(panel.getByText('484 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect((await get(path+'/items')).items).toHaveLength(1)
  await panel.getByRole('button',{name:'Stapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toHaveText('484 Vorlagen übernommen · 0 unverändert.')
  const select=page.getByLabel('Gegenstand vergeben')
  await select.selectOption({label:'Mustergegenstand 484'})
  await page.getByLabel('Details zu Mustergegenstand 484').click()
  await expect(page.getByText('484 Gold',{exact:true})).toBeVisible()
  const {items}=await get(path+'/items')
  expect(items).toHaveLength(485)
  expect(items).toEqual(expect.arrayContaining([expect.objectContaining({id:old.id}),expect.objectContaining({card:card(484)})]))
  const replay=await page.request.post(endpoint+'/import',{headers:{...headers,'x-archive-ticket':ticket},data:archive})
  expect(await replay.json()).toMatchObject({added:0,unchanged:484,conflicts:[]})
  const changed=batch([{...card(1),name:'Abweichende Vorlage'},card(485)])
  const conflict=await(await validate(changed)).json()
  expect(conflict).toMatchObject({added:1,unchanged:0,conflicts:['Stapel-1']})
  expect(conflict).not.toHaveProperty('ticket')
  expect((await get(path+'/items')).items).toEqual(items)
  expect((await get('/api/dm/campaigns/'+other+'/items')).items).toEqual([])
  expect(await get('/api/dm/campaigns')).toEqual(startCampaigns)
  expect((await get(path+'/shop')).offers).toEqual([])

  const player=await browser.newPage()
  try{
    expect((await post(path+'/characters',{name:'Testfigur im Stapel',hp:8})).status()).toBe(204)
    const {code}=await(await post(path+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers:{origin},data:{name:'Testgast',code}})).status()).toBe(204)
    const table=await get(path)
    expect((await post(path+'/members/'+table.members[0].id,{character:table.characters[0].id})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect(player.getByText('Dein Inventar ist leer.')).toBeVisible()
    expect((await player.request.post(endpoint+'/preview',{headers,data:archive})).status()).toBe(401)
  }finally{await player.close()}
})

test('Ein Bildstapel wird für vorhandene Gegenstände bestätigt und nur im DM-Katalog angezeigt',async({page,browser})=>{
  const png=(width:number,height:number)=>{
    const header=Buffer.alloc(13)
    header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),
      pngChunk('IDAT',deflateSync(Buffer.alloc((width*3+1)*height))),pngChunk('IEND',Buffer.alloc(0))])
  }
  const image=png(4,4)
  const webp=await sharp({create:{width:4,height:3,channels:4,background:{r:35,g:100,b:120,alpha:0.5}}}).webp().toBuffer()
  await expect(artworkWebp(webp,64,1)).rejects.toThrow()
  const nativeMedia=(raw:Buffer,file:string,replaceSha256?:string)=>{
    const entries=[{id:replaceSha256?'Bild-0':'Nativer-WebP-Quelltest',itemId:replaceSha256?'Stapel-1':'Stapel-33',
      file,bytes:raw.length,sha256:createHash('sha256').update(raw).digest('hex'),...(replaceSha256?{replaceSha256}:{})}]
    const manifest={version:1,format:'spieltisch-item-artwork',entries}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:file,bytes:raw}])
  }
  const artwork=(count:number,bitmap=image,missing=false,hash?:string)=>{
    const entries=Array.from({length:count},(_,index)=>({
      id:'Bild-'+index,itemId:'Stapel-'+(missing&&index===0?999:index+1),file:'images/bild-'+index+'.png',
      bytes:bitmap.length,sha256:hash??createHash('sha256').update(bitmap).digest('hex')
    }))
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify({version:1,format:'spieltisch-item-artwork',entries}))},
      ...entries.map(entry=>({name:entry.file,bytes:bitmap}))])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin,'content-type':'application/zip'}
  const name='Synthetische Bildbibliothek'
  const setup=await page.request.post(origin+'/api/dm/campaigns',{headers:{origin},data:{name}})
  expect(setup.status()).toBe(200)
  const {id}=await setup.json(),base=origin+'/api/dm/campaigns/'+id
  const postZip=(suffix:string,body:Buffer,ticket='')=>page.request.post(base+suffix,{headers:{...headers,'x-archive-ticket':ticket},data:body})
  const cards=zip(members({version:3,items:Array.from({length:33},(_,index)=>card(index+1)),recipes:[]}))
  const {ticket}=await (await postZip('/item-archives/preview',cards)).json()
  expect((await postZip('/item-archives/import',cards,ticket)).status()).toBe(200)
  const getArtwork=async()=>(await page.request.get(base+'/item-artwork')).json()
  const endpoint='/item-artwork-archives'
  expect((await postZip(endpoint+'/preview',artwork(33))).status()).toBe(400)
  const wrongHash=await postZip(endpoint+'/preview',artwork(1,image,false,'0'.repeat(64)))
  expect(wrongHash.status()).toBe(400)
  expect(await wrongHash.json()).toMatchObject({error:expect.stringContaining('SHA-256')})
  const overPixels=await postZip(endpoint+'/preview',artwork(5,png(2048,1024)))
  expect(overPixels.status()).toBe(400)
  expect(await overPixels.json()).toMatchObject({error:expect.stringContaining('Bildbudget')})
  const unknown=await postZip(endpoint+'/preview',artwork(2,image,true))
  expect(await unknown.json()).toEqual({added:1,unchanged:0,conflicts:['Stapel-999']})
  expect(await getArtwork()).toEqual({images:[]})
  const packageBytes=artwork(32)
  expect((await postZip(endpoint+'/import',packageBytes)).status()).toBe(409)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  const panel=page.getByRole('region',{name:'Gegenstandsbilder'})
  await panel.getByLabel('Bildpaket ZIP').setInputFiles({name:'bilder.zip',mimeType:'application/zip',buffer:packageBytes})
  await panel.getByRole('button',{name:'Bilder prüfen'}).click()
  await expect(panel.getByText('32 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect(await getArtwork()).toEqual({images:[]})
  await panel.getByRole('button',{name:'Bilder übernehmen'}).click()
  await expect(panel.getByRole('status')).toHaveText('32 Bilder übernommen · 0 unverändert.')
  const select=page.getByLabel('Gegenstandsbild anzeigen')
  await select.selectOption({label:'Mustergegenstand 32'})
  const picture=page.getByRole('img',{name:'Bild zu Mustergegenstand 32'})
  await expect.poll(()=>picture.evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBe(4)
  const url=origin+(await picture.getAttribute('src'))
  const replay=await (await postZip(endpoint+'/preview',packageBytes)).json()
  expect(await (await postZip(endpoint+'/import',packageBytes,replay.ticket)).json()).toEqual({added:0,unchanged:32,conflicts:[]})
  const changed=await (await postZip(endpoint+'/preview',artwork(1,png(3,3)))).json()
  expect(changed).toEqual({added:0,unchanged:0,conflicts:['Stapel-1']})
  expect((await getArtwork()).images).toHaveLength(32)
  expect((await postZip(endpoint+'/preview',nativeMedia(image,'images/nativ.webp'))).status()).toBe(400)
  const damaged=Buffer.from(webp.subarray(0,webp.length-2))
  damaged.writeUInt32LE(damaged.length-8,4)
  expect((await postZip(endpoint+'/preview',nativeMedia(damaged,'images/nativ.webp'))).status()).toBe(400)
  await panel.getByLabel('Bildpaket ZIP').setInputFiles({
    name:'nativ.zip',mimeType:'application/zip',buffer:nativeMedia(webp,'images/nativ.webp')
  })
  await panel.getByRole('button',{name:'Bilder prüfen'}).click()
  await expect(panel.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  await panel.getByRole('button',{name:'Bilder übernehmen'}).click()
  await expect(panel.getByRole('status')).toHaveText('1 Bilder übernommen · 0 unverändert.')
  await select.selectOption({label:'Mustergegenstand 33'})
  const webpPicture=page.getByRole('img',{name:'Bild zu Mustergegenstand 33'})
  await expect.poll(()=>webpPicture.evaluate((node:HTMLImageElement)=>node.naturalHeight)).toBe(3)
  const webpUrl=origin+(await webpPicture.getAttribute('src'))
  const downloaded=await page.request.get(webpUrl)
  expect(downloaded.headers()['content-type']).toBe('image/webp')
  expect(await downloaded.body()).toEqual(webp)
  const wrongBase=nativeMedia(webp,'images/nativ.webp','0'.repeat(64))
  expect(await (await postZip(endpoint+'/preview',wrongBase)).json()).toEqual({added:0,unchanged:0,conflicts:['Stapel-1']})
  const replacement=nativeMedia(webp,'images/nativ.webp',createHash('sha256').update(image).digest('hex'))
  const replacementPreview=await (await postZip(endpoint+'/preview',replacement)).json()
  expect(replacementPreview).toMatchObject({added:0,unchanged:0,replaced:1,conflicts:[]})
  await select.selectOption({label:'Mustergegenstand 1'})
  const selectedPicture=page.getByRole('img',{name:'Bild zu Mustergegenstand 1'})
  await expect.poll(()=>selectedPicture.evaluate((node:HTMLImageElement)=>node.naturalHeight)).toBe(4)
  const previousUrl=await selectedPicture.getAttribute('src')
  await panel.getByLabel('Bildpaket ZIP').setInputFiles({name:'ersetzung.zip',mimeType:'application/zip',buffer:replacement})
  await panel.getByRole('button',{name:'Bilder prüfen'}).click()
  await expect(panel.getByText('0 neu · 0 unverändert · 0 Konflikte · 1 ersetzen')).toBeVisible()
  await panel.getByRole('button',{name:'Bilder übernehmen'}).click()
  await expect(panel.getByRole('status')).toContainText('1 ersetzt.')
  await expect(selectedPicture).not.toHaveAttribute('src',previousUrl!)
  await expect.poll(()=>selectedPicture.evaluate((node:HTMLImageElement)=>node.naturalHeight)).toBe(3)
  expect(await (await postZip(endpoint+'/import',replacement,replacementPreview.ticket)).json())
    .toEqual({added:0,unchanged:1,conflicts:[]})
  const guest=await browser.newPage(),display=await browser.newPage()
  const dmPost=(suffix:string,data:object)=>page.request.post(base+suffix,{headers:{origin},data})
  try{
    const playerInvite=await (await dmPost('/invite',{})).json()
    expect((await guest.request.post(origin+'/api/player/join',{headers:{origin},data:{name:'Gast im Bildtest',...playerInvite}})).status()).toBe(204)
    await guest.goto(origin+'/player')
    expect((await guest.request.get(url)).status()).toBe(401)
    expect((await guest.request.get(webpUrl)).status()).toBe(401)
    const displayInvite=await (await dmPost('/projection',{action:'invite'})).json()
    expect((await display.request.post(origin+'/api/display/join',{headers:{origin},data:displayInvite})).status()).toBe(204)
    await display.goto(origin+'/display')
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    expect((await display.request.get(url)).status()).toBe(401)
    expect((await display.request.get(webpUrl)).status()).toBe(401)
  }finally{await Promise.all([guest.close(),display.close()])}
})

test('Ein Klassenstapel ergänzt acht Klassen und 16 Pfade ohne Kampagnenwechsel oder Überschreiben',async({page})=>{
  const classes=Array.from({length:8},(_,index)=>({
    id:'Klassenquelle-'+index,name:'Werkklasse '+index,origin:'Test',startingLevel:1,
    attribute:{name:'Weisheit',primary:1,secondary:1},starting:{context:'Mit Startausrüstung',values:[{key:'LP',value:9}]},
    loadout:{gold:3,page:1,equipment:[],inventory:[]},abilities:[],progression:[],
    source:{document:'Testheft',pages:[{page:1,text:'Synthetischer DM-Regeltext'}]}
  }))
  const specializations=classes.flatMap(klass=>[1,2].map(n=>({
    id:klass.id+'-Pfad-'+n,classId:klass.id,name:'Pfad '+n,availableAtLevel:n,sourcePages:[1],execution:'Manuell',rules:[]
  })))
  const classZip=(sources:unknown[])=>{
    const data=Buffer.from(JSON.stringify({version:1,classes:sources,specializations}))
    const manifest={format:'spieltisch-class-library',version:1,files:{'classes.json':{bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}}}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'classes.json',bytes:data,deflate:true}])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const create=(name:string)=>page.request.post(origin+'/api/dm/campaigns',{headers,data:{name}})
  const name='Kampagne für Klassenstapel'
  const {id}=await (await create(name)).json()
  const {id:other}=await (await create('Getrennte Kampagne für Klassenstapel')).json()
  const base=origin+'/api/dm/campaigns/'+id,otherBase=origin+'/api/dm/campaigns/'+other
  const profiles=async(url=base)=>(await (await page.request.get(url+'/class-profiles')).json()).profiles
  const postZip=(suffix:string,body:Buffer,ticket='',url=base)=>page.request.post(url+'/class-archives/'+suffix,{
    headers:{...headers,'content-type':'application/zip','x-archive-ticket':ticket},data:body
  })
  const archive=classZip(classes)
  expect((await postZip('import',archive)).status()).toBe(409)
  const {ticket}=await (await postZip('preview',archive)).json()
  expect((await postZip('import',archive,ticket,otherBase)).status()).toBe(409)
  const missing={...classes[0],loadout:{...classes[0].loadout,equipment:[{kind:'blueprint',itemId:'fehlende-Vorlage'}]}}
  expect((await postZip('preview',classZip([missing,...classes.slice(1)]))).status()).toBe(400)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  const panel=page.getByRole('region',{name:'Klassenstapel'})
  await panel.getByLabel('Klassenpaket ZIP').setInputFiles({name:'klassen.zip',mimeType:'application/zip',buffer:archive})
  await panel.getByRole('button',{name:'Klassenstapel prüfen'}).click()
  await expect(panel.getByText('24 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect(await profiles()).toEqual([])
  await panel.getByRole('button',{name:'Klassenstapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toHaveText('24 Klassen und Pfade übernommen · 0 unverändert.')
  await expect(page.getByRole('region',{name:'Importierte Klassenbibliothek'})).toBeVisible()
  const loaded=await profiles()
  expect(loaded).toHaveLength(16)
  expect(new Set(loaded.map((profile:{name:string})=>profile.name)).size).toBe(8)
  expect(await (await postZip('import',archive,ticket)).json()).toEqual({added:0,unchanged:24,conflicts:[]})
  const changed=classZip([{...classes[0],name:'Abweichender Name'},...classes.slice(1)])
  expect(await (await postZip('preview',changed)).json()).toEqual({added:0,unchanged:23,conflicts:[classes[0].id]})
  expect(await profiles()).toEqual(loaded)
  expect(await profiles(otherBase)).toEqual([])
})

test('Belohnungen ohne freigegebene Handelswerte bleiben vergebbar und handelsgesperrt',async({page})=>{
  const first=card(1),second=card(2),zero=card(3)
  const {upgradeAllowed:_,...firstPrices}=first.prices
  const restricted=[
    {...first,prices:{...firstPrices,baseGold:null,status:'Preis ungeklärt'}},
    {...second,prices:{...second.prices,baseGold:null,tradeMode:'not-tradable',upgradeAllowed:'not-applicable',status:'Nicht handelbar'}},
    {...zero,prices:{...zero.prices,baseGold:0,saleGoldAtRank0:0,printedBuyGold:0,tradeMode:'tradable',upgradeAllowed:true}}
  ]
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const name='Synthetische Belohnungen'
  const {id}=await (await page.request.post(origin+'/api/dm/campaigns',{headers,data:{name}})).json()
  const base=origin+'/api/dm/campaigns/'+id,archive=zip(members({version:3,items:restricted,recipes:[]}))
  const preview=await page.request.post(base+'/item-archives/preview',{headers:{...headers,'content-type':'application/zip'},data:archive})
  expect(preview.status()).toBe(200)
  const {ticket}=await preview.json()
  expect((await page.request.post(base+'/item-archives/import',{
    headers:{...headers,'content-type':'application/zip','x-archive-ticket':ticket},data:archive
  })).status()).toBe(200)
  const result=await (await page.request.get(base+'/items')).json()
  const imported=new Map<string,string>(result.items.map((row:{id:string,card:{id:string}})=>[row.card.id,row.id]))
  expect(result.items.find((row:{id:string})=>row.id===imported.get(first.id)).card.prices)
    .toMatchObject({upgradeAllowed:null,tradeMode:'unknown'})
  const post=(path:string,data:object)=>page.request.post(base+path,{headers,data})
  for(const key of [first.id,second.id]){
    const itemId=imported.get(key)
    for(const action of ['offer','buyback']){
      expect((await post('/shop',{action,itemId,requestId:randomUUID(),price:9,stock:1})).status()).toBe(422)
    }
    for(const [inputItemId,outputItemId] of [[itemId,imported.get(zero.id)],[imported.get(zero.id),itemId]]){
      expect((await post('/shop',{action:'recipe',inputItemId,outputItemId,inputQuantity:1,fee:0,requestId:randomUUID()})).status()).toBe(422)
    }
  }
  expect(await (await page.request.get(base+'/shop')).json()).toEqual({offers:[],recipes:[],buybacks:[]})
  expect((await post('/characters',{name:'Testfigur für Belohnungen',hp:8})).status()).toBe(204)
  const table=await (await page.request.get(base)).json()
  const granted=await post('/grants',{characterId:table.characters[0].id,itemId:imported.get(first.id),quantity:1,requestId:randomUUID()})
  expect(granted.status()).toBe(204)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  const picker=page.getByLabel('Gegenstand vergeben')
  const grantForm=picker.locator('xpath=ancestor::form[1]')
  await picker.selectOption({label:first.name})
  await grantForm.getByLabel('Details zu '+first.name).click()
  await expect(page.getByText('Keine Angabe',{exact:true})).toBeVisible()
  await expect(page.getByText('Ungeklärt · gesperrt',{exact:true})).toBeVisible()
  await picker.selectOption({label:zero.name})
  await grantForm.getByLabel('Details zu '+zero.name).click()
  await expect(page.getByText('0 Gold',{exact:true}).first()).toBeVisible()
})

test('Spielerkacheln zeigen ausschließlich ausdrücklich freigegebene Bilder eigener Gegenstände',async({page,browser})=>{
  const image=await sharp({create:{width:4,height:3,channels:3,background:'#345678'}}).webp().toBuffer()
  const item=card(1)
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const create=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const name='Synthetische Bildfreigabe'
  const {id}=await (await create('/api/dm/campaigns',{name})).json()
  const base='/api/dm/campaigns/'+id
  const get=async(path='')=>(await (await page.request.get(origin+base+path)).json())
  const zipPost=(path:string,bytes:Buffer,ticket='')=>page.request.post(origin+base+path,{
    headers:{...headers,'content-type':'application/zip','x-archive-ticket':ticket},data:bytes
  })
  const archive=zip(members({version:3,items:[item],recipes:[]}))
  let ticket=(await (await zipPost('/item-archives/preview',archive)).json()).ticket
  expect((await zipPost('/item-archives/import',archive,ticket)).status()).toBe(200)
  const {items:[registered]}=await get('/items')
  const revision=createHash('sha256').update(image).digest('hex')
  const entries=[{id:'Spielerbildreferenz',itemId:item.id,file:'images/test.webp',bytes:image.length,sha256:revision}]
  const media=zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify({version:1,format:'spieltisch-item-artwork',entries}))},
    {name:entries[0].file,bytes:image}])
  ticket=(await (await zipPost('/item-artwork-archives/preview',media)).json()).ticket
  expect((await zipPost('/item-artwork-archives/import',media,ticket)).status()).toBe(200)
  const imageUrl=origin+'/api/player/item-artwork/'+registered.id+'?v='+revision
  const first=await browser.newPage(),other=await browser.newPage(),beamer=await browser.newPage()
  async function assign(client:typeof first,heroName:string){
    expect((await create(base+'/characters',{name:heroName,hp:8})).status()).toBe(204)
    const {code}=await (await create(base+'/invite',{})).json()
    expect((await client.request.post(origin+'/api/player/join',{headers,data:{code,name:heroName}})).status()).toBe(204)
    const table=await get()
    const member=table.members.find((row:{name:string})=>row.name===heroName)
    const hero=table.characters.find((row:{name:string})=>row.name===heroName)
    expect((await create(base+'/members/'+member.id,{character:hero.id})).status()).toBe(204)
    await client.goto(origin+'/player')
    await expect(client.getByRole('heading',{name:heroName,exact:true})).toBeVisible()
    return {hero,member}
  }
  try{
    const owner=await assign(first,'Besitzende Testfigur')
    const nonOwner=await assign(other,'Andere Testfigur')
    expect((await create(base+'/grants',{characterId:owner.hero.id,itemId:registered.id,quantity:1,requestId:randomUUID()})).status()).toBe(204)
    const projection=await (await create(base+'/projection',{action:'invite'})).json()
    expect((await beamer.request.post(origin+'/api/display/join',{headers,data:projection})).status()).toBe(204)
    expect((await first.request.get(imageUrl)).status()).toBe(404)
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    const artwork=page.getByRole('region',{name:'Private Bildvorschau'})
    await artwork.getByRole('button',{name:'Bild für Besitzer freigeben'}).click()
    const target=first.getByRole('region',{name:'Inventar'}).getByRole('img',{name:'Bild zu '+item.name})
    await expect(target).toBeVisible()
    expect((await first.request.get(imageUrl)).headers()['content-type']).toBe('image/webp')
    expect((await other.request.get(imageUrl)).status()).toBe(404)
    expect((await beamer.request.get(imageUrl)).status()).toBe(404)
    expect((await create(base+'/item-artwork/'+registered.id+'/release',{expected:'0'.repeat(64),release:false})).status()).toBe(409)
    await artwork.getByRole('button',{name:'Bildfreigabe widerrufen'}).click()
    await expect(target).toHaveCount(0)
    expect((await first.request.get(imageUrl)).status()).toBe(404)
    await artwork.getByRole('button',{name:'Bild für Besitzer freigeben'}).click()
    await expect(target).toBeVisible()
    const alternative=await sharp({create:{width:4,height:3,channels:3,background:'#745638'}}).webp().toBuffer()
    const nextRevision=createHash('sha256').update(alternative).digest('hex')
    const replaceImage=async (bytes:Buffer,sha256:string,replaceSha256:string)=>{
      const entriesForRevision=[{...entries[0],bytes:bytes.length,sha256,replaceSha256}]
      const archiveForRevision=zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify({
        version:1,format:'spieltisch-item-artwork',entries:entriesForRevision
      }))},{name:entries[0].file,bytes}])
      const review=await (await zipPost('/item-artwork-archives/preview',archiveForRevision)).json()
      expect(review.replaced).toBe(1)
      expect((await zipPost('/item-artwork-archives/import',archiveForRevision,review.ticket)).status()).toBe(200)
    }
    await replaceImage(alternative,nextRevision,revision)
    expect((await first.request.get(imageUrl)).status()).toBe(404)
    await replaceImage(image,revision,nextRevision)
    expect((await first.request.get(imageUrl)).status()).toBe(404)
    expect((await create(base+'/item-artwork/'+registered.id+'/release',{expected:revision,release:true})).status()).toBe(204)
    await expect(target).toBeVisible()
    const buyback=await (await create(base+'/shop',{action:'buyback',requestId:randomUUID(),itemId:registered.id,price:1,stock:1})).json()
    const {buyerScope}=await (await first.request.get(origin+'/api/player/shop')).json()
    expect((await first.request.post(origin+'/api/player/shop/sell',{headers,data:{
      buyerScope,offerId:buyback.id,characterId:owner.hero.id,requestId:randomUUID(),expectedPrice:1
    }})).status()).toBe(204)
    expect((await first.request.get(imageUrl)).status()).toBe(404)
    expect((await other.request.get(imageUrl)).status()).toBe(404)
    expect(nonOwner.hero.id).not.toBe(owner.hero.id)
  }finally{await Promise.all([first.close(),other.close(),beamer.close()])}
})

test('Ein nativer Porträtstapel ergänzt Klassen und bleibt bis zur eigenen Figurenbindung privat',async({page,browser})=>{
  const sample=await sharp({create:{width:4,height:3,channels:3,background:'#345678'}}).jpeg({progressive:false}).toBuffer()
  const webp=await sharp({create:{width:3,height:4,channels:3,background:'#785634'}}).webp().toBuffer()
  const klass={id:'Muster-Klasse',name:'Synthetische Klasse für Porträts',origin:'Test',startingLevel:1,
    attribute:{name:'Weisheit',primary:1,secondary:1},starting:{context:'Startwerte',values:[{key:'LP',value:8}]},
    loadout:{gold:0,page:1,equipment:[],inventory:[]},abilities:[],progression:[],
    source:{document:'Testquelle',pages:[{page:1,text:'Synthetische Regel'}]}}
  const blueprint={version:4,items:[],recipes:[],classes:[klass],specializations:[
    {id:'Muster-Pfad',classId:klass.id,name:'Testpfad',availableAtLevel:1,sourcePages:[1],execution:'Manuell',rules:[]}]}
  const imageZip=(jpeg=sample,classId=klass.id)=>{
    const files=[{name:'images/erste.jpeg',bytes:jpeg},{name:'images/zweite.webp',bytes:webp}]
    const entries=files.map((file,index)=>({id:'Portraetstapel-'+index,classId,file:file.name,bytes:file.bytes.length,
      sha256:createHash('sha256').update(file.bytes).digest('hex')}))
    const manifest={format:'spieltisch-portrait-library',version:1,entries}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},...files])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},zipHeaders={origin,'content-type':'application/zip'}
  const name='Synthetischer Porträtstapel',template=zip(members(blueprint))
  const preview=await (await page.request.post(origin+'/api/dm/campaign-archives/preview',{headers:zipHeaders,data:template})).json()
  const {id}=await (await page.request.post(origin+'/api/dm/campaign-archives/import',{
    headers:{...zipHeaders,'x-archive-ticket':preview.ticket,'x-campaign-name':encodeURIComponent(name)},data:template
  })).json()
  const base=origin+'/api/dm/campaigns/'+id,endpoint=base+'/portrait-library-archives'
  const post=(path:string,data:object)=>page.request.post(base+path,{headers,data})
  const get=async(path='')=>(await (await page.request.get(base+path)).json())
  const portraitArchive=imageZip()
  const mismatched=await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:imageZip(webp)})
  expect(mismatched.status()).toBe(400)
  const missing=await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:imageZip(sample,'fehlend')})).json()
  expect(missing.conflicts).toHaveLength(2)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  const panel=page.getByRole('region',{name:'Porträtstapel'})
  await panel.getByLabel('Porträtstapel ZIP').setInputFiles({name:'portraets.zip',mimeType:'application/zip',buffer:portraitArchive})
  await panel.getByRole('button',{name:'Porträtstapel prüfen'}).click()
  await expect(panel.getByText('2 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect(await get('/portraits')).toEqual({portraits:[]})
  await panel.getByRole('button',{name:'Porträtstapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toHaveText('2 Porträts übernommen · 0 unverändert.')
  const {portraits:[asset]}=await get('/portraits')
  const retrieved=await page.request.get(base+'/portraits/'+asset.id)
  expect(retrieved.headers()['content-type']).toBe('image/jpeg')
  expect(await retrieved.body()).toEqual(sample)
  const player=await browser.newPage()
  const playerUrl=origin+'/api/player/portrait/'+asset.id
  try{
    const heroName='Synthetische Testfigur Porträtstapel'
    expect((await post('/characters',{name:heroName,hp:8})).status()).toBe(204)
    const {code}=await (await post('/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name:'Porträtgast'}})).status()).toBe(204)
    const table=await get()
    expect((await post('/members/'+table.members[0].id,{character:table.characters[0].id})).status()).toBe(204)
    expect((await player.request.get(playerUrl)).status()).toBe(404)
    expect((await post('/characters/'+table.characters[0].id+'/portrait',{asset:asset.id,expected:null})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect.poll(()=>player.getByRole('img',{name:'Porträt deiner Figur'}).evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBe(4)
    expect((await player.request.get(playerUrl)).headers()['content-type']).toBe('image/jpeg')
  }finally{await player.close()}
})

test('Ein NSC-Stapel ergänzt private Dialogprofile, ohne spätere DM-Änderungen zu überschreiben',async({page,browser})=>{
  const reference=(index:number)=>({
    id:'NSC-Quelle-'+index,name:'Test-NSC '+index,kind:'Rolle',description:'Beschreibung '+index,roles:['Kontakt'],
    region:'Testgebiet',chapter:1,locations:['Testort'],availability:'Tagsüber',dialogue:'Geschützter Testdialog '+index,
    topics:['Gerücht'],notes:['Nur DM'],quantity:null,species:null,appearance:null,portraitReference:'Originalquelle',
    combatReference:null,questReferences:['Offener-Verweis'],sources:[{label:'Dokument',reference:'Seite 4'}]
  })
  const archive=(records:ReturnType<typeof reference>[])=>{
    const data=Buffer.from(JSON.stringify({version:1,npcs:records}))
    const manifest={format:'spieltisch-npc-library',version:1,files:{'npcs.json':{bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}}}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'npcs.json',bytes:data}])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},zipHeaders={origin,'content-type':'application/zip'}
  const name='Synthetische Bibliothek für NSC'
  const create=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const {id}=await (await create('/api/dm/campaigns',{name})).json()
  const base='/api/dm/campaigns/'+id,endpoint=origin+base+'/npc-archives'
  const records=Array.from({length:42},(_,index)=>reference(index+1))
  const bytes=archive(records)
  const get=async()=>(await (await page.request.get(origin+base+'/npcs')).json()).npcs
  expect((await page.request.post(endpoint+'/import',{headers:zipHeaders,data:bytes})).status()).toBe(409)
  const invalid=await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:archive([records[0],records[0]])})
  expect(invalid.status()).toBe(400)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  const panel=page.getByRole('region',{name:'NSC-Stapel'})
  await panel.getByLabel('NSC-Paket ZIP').setInputFiles({name:'npcs.zip',mimeType:'application/zip',buffer:bytes})
  await panel.getByRole('button',{name:'NSC-Stapel prüfen'}).click()
  await expect(panel.getByText('42 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect(await get()).toEqual([])
  await panel.getByRole('button',{name:'NSC-Stapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toHaveText('42 NSC übernommen · 0 unverändert.')
  const directory=page.getByRole('region',{name:'NSC-Verzeichnis'})
  const edit=directory.getByRole('button',{name:'Test-NSC 1 bearbeiten',exact:true})
  const row=edit.locator('xpath=ancestor::li[1]')
  await row.getByText('Importierte NSC-Referenz',{exact:true}).click()
  await expect(row.getByText(records[0].dialogue,{exact:true})).toBeVisible()
  await edit.click()
  await directory.getByLabel('NSC-Rolle').fill('Persönliche DM-Änderung')
  await directory.getByLabel('DM-Notiz').fill('Lokale Beschreibung')
  await directory.getByRole('button',{name:'NSC speichern',exact:true}).click()
  await expect(directory.getByText('NSC gespeichert.',{exact:true})).toBeVisible()
  const sourceCard=row.locator('details')
  if((await sourceCard.getAttribute('open'))===null)await row.getByText('Importierte NSC-Referenz',{exact:true}).click()
  await expect(sourceCard.getByText(records[0].description,{exact:true})).toBeVisible()
  const prior=await get()
  expect(prior).toHaveLength(42)
  expect(prior.find((row:{name:string})=>row.name==='Test-NSC 1')).toMatchObject({role:'Persönliche DM-Änderung',revision:2})
  await panel.getByRole('button',{name:'NSC-Stapel prüfen'}).click()
  await expect(panel.getByText('0 neu · 42 unverändert · 0 Konflikte')).toBeVisible()
  await panel.getByRole('button',{name:'NSC-Stapel übernehmen'}).click()
  expect(await get()).toEqual(prior)
  const alternate=await (await page.request.post(endpoint+'/preview',{
    headers:zipHeaders,data:archive([{...records[0],dialogue:'Neue Quellrevision'}])
  })).json()
  expect(alternate).toEqual({added:0,unchanged:0,conflicts:[records[0].id]})
  const guest=await browser.newPage()
  try{
    const {code}=await (await create(base+'/invite',{})).json()
    expect((await guest.request.post(origin+'/api/player/join',{headers,data:{code,name:'Testgast im NSC-Test'}})).status()).toBe(204)
    expect((await guest.request.get(origin+base+'/npcs')).status()).toBe(401)
  }finally{await guest.close()}
})

test('Importierte Gegner bleiben private Varianten mit editierbaren Startwerten und physischer Initiative',async({page,browser})=>{
  const enemy={id:'Muster-Gegner',name:'Synthetische Wache',kind:'Wache',region:'Testbezirk',location:null,status:'Entwurf',
    mechanics:['Nur am Spieltisch behandeln'],execution:'Manuell',portraitReference:null,sources:[],
    variants:[{partySize:4,hp:18,armor:12,values:[{label:'Block',reference:'2'}]},
      {partySize:5,hp:24,armor:null,values:[{label:'Verteidigung laut Vorlage',reference:'Quelle prüfen'}]}]}
  const data=Buffer.from(JSON.stringify({version:1,enemies:[enemy,{...enemy,id:'Zweiter-Gegner'}]}))
  const manifest={format:'spieltisch-enemy-library',version:1,files:{'enemies.json':{bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}}}
  const archive=zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'enemies.json',bytes:data}])
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},zipHeaders={origin,'content-type':'application/zip'}
  const name='Synthetische Gegnerbibliothek'
  const {id}=await (await page.request.post(origin+'/api/dm/campaigns',{headers,data:{name}})).json()
  const base=origin+'/api/dm/campaigns/'+id,endpoint=base+'/enemy-archives'
  const api=(path:string,data:object)=>page.request.post(base+path,{headers,data})
  const get=async(path:string)=>(await (await page.request.get(base+path)).json())
  expect((await page.request.post(endpoint+'/import',{headers:zipHeaders,data:archive})).status()).toBe(409)
  for(let i=1;i<=5;i++)expect((await api('/characters',{name:'Testfigur '+i,hp:10})).status()).toBe(204)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  await page.getByText('Gegnerbibliothek',{exact:true}).click()
  const panel=page.getByRole('region',{name:'Gegnerstapel'})
  await panel.getByLabel('Gegnerpaket ZIP').setInputFiles({name:'gegner.zip',mimeType:'application/zip',buffer:archive})
  await panel.getByRole('button',{name:'Gegnerstapel prüfen'}).click()
  await expect(panel.getByText('2 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect(await get('/enemy-library')).toEqual({enemies:[]})
  await panel.getByRole('button',{name:'Gegnerstapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toHaveText('2 Gegnerprofile übernommen · 0 unverändert.')
  const image=await sharp({create:{width:4,height:3,channels:3,background:'#345678'}}).webp().toBuffer()
  const file='images/testgegner.webp'
  const imageArchive=(enemyId:string)=>zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify({
    format:'spieltisch-enemy-portrait',version:1,entries:[{id:'Portraet-Testgegner',enemyId,file,bytes:image.length,sha256:createHash('sha256').update(image).digest('hex')}]
  }))},{name:file,bytes:image}])
  const images=page.getByRole('region',{name:'Gegnerporträts'})
  const noTarget=await page.request.post(base+'/enemy-portrait-archives/preview',{headers:zipHeaders,data:imageArchive('unbekannt')})
  expect((await noTarget.json()).conflicts).toEqual(['unbekannt'])
  await images.getByLabel('Gegnerporträt-ZIP').setInputFiles({name:'gegnerportraet.zip',mimeType:'application/zip',buffer:imageArchive(enemy.id)})
  await images.getByRole('button',{name:'Gegnerporträts prüfen'}).click()
  await expect(images.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect((await page.request.get(base+'/enemy-library/'+enemy.id+'/portrait')).status()).toBe(404)
  await images.getByRole('button',{name:'Gegnerporträts übernehmen'}).click()
  await expect(images.getByRole('status')).toContainText('1 Gegnerporträts übernommen')
  const selector=page.getByRole('combobox',{name:'Gegnervorlage',exact:true})
  await selector.selectOption({label:'Synthetische Wache · 4 Helden · Muster-Gegner'})
  await expect(page.getByLabel('Gegner-LP',{exact:true})).toHaveValue('18')
  const portrait=page.getByRole('img',{name:'Gegnerporträt zu '+enemy.name,exact:true})
  await expect.poll(()=>portrait.evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBe(4)
  const url=base+'/enemy-library/'+enemy.id+'/portrait'
  const downloaded=await page.request.get(url)
  expect(downloaded.headers()['content-type']).toBe('image/webp')
  expect(await downloaded.body()).toEqual(image)
  await expect(page.getByLabel('Gegner-Rüstungsklasse',{exact:true})).toHaveValue('12')
  await selector.selectOption({label:'Synthetische Wache · 5 Helden · Muster-Gegner'})
  await expect(page.getByLabel('Gegner-LP',{exact:true})).toHaveValue('24')
  await expect(page.getByLabel('Gegner-Rüstungsklasse',{exact:true})).toHaveValue('')
  await page.getByText('Private Gegnerregeln',{exact:true}).click()
  await expect(page.getByText('Nur am Spieltisch behandeln',{exact:true})).toBeVisible()
  await page.getByLabel('Gegner-Rüstungsklasse',{exact:true}).fill('13')
  await page.getByLabel('Initiative Gegner',{exact:true}).fill('17')
  for(let i=0;i<3;i++)await page.getByRole('button',{name:'Held hinzufügen'}).click()
  await page.getByRole('button',{name:'Begegnung beginnen',exact:true}).click()
  await expect.poll(async()=>(await get('/battle')).battle?.fighters?.length).toBe(6)
  expect((await get('/battle')).battle.fighters.find((f:{hero:boolean})=>!f.hero))
    .toMatchObject({name:enemy.name,hp:24,armor:13,initiative:17,enemyTemplate:{sourceId:enemy.id,partySize:5}})
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  const rules=page.getByText('Gegnerregeln für Synthetische Wache',{exact:true})
  await rules.click()
  await expect(page.getByText('Synthetische Wache · 5 Helden · Muster-Gegner',{exact:true})).toBeVisible()
  await expect(page.getByText('Nur am Spieltisch behandeln',{exact:true})).toBeVisible()
  await expect.poll(()=>page.locator('.fighter-portrait img').evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBe(4)
  const replay=await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:archive})).json()
  expect(replay).toMatchObject({added:0,unchanged:2,conflicts:[]})
  const guest=await browser.newPage()
  try{
    const {code}=await (await api('/invite',{})).json()
    expect((await guest.request.post(origin+'/api/player/join',{headers,data:{code,name:'Gast im Gegnertest'}})).status()).toBe(204)
    expect((await guest.request.get(base+'/enemy-library')).status()).toBe(401)
    expect((await guest.request.get(url)).status()).toBe(401)
  }finally{await guest.close()}
})

test('Importierte Begegnung, Kampfobjekte und Händlerlimit greifen zusammen',async({page,browser})=>{
  const enemy={id:'Begegnungs-Wache',name:'Synthetische Wache',kind:'Wache',region:'Testbezirk',location:null,status:'Entwurf',
    mechanics:['Manuelle Regel'],execution:'Manuell',portraitReference:null,sources:[],
    variants:[{partySize:null,hp:12,armor:11,values:[]},{partySize:5,hp:20,armor:14,values:[]}]}
  const encounter={id:'Test-Begegnung',name:'Synthetisches Tor',region:'Testbezirk',location:'Tor',trigger:'Manuell',
    notes:'Private Vorbereitungsnotiz',status:'Vorlage',mapSource:'Map-Test',sourcePage:2,
    variants:[{partySize:4,roster:[{enemyId:enemy.id,count:1}]},{partySize:5,roster:[{enemyId:enemy.id,count:2}]}],
    objects:[{id:'Objekt-Test',name:'Testkristall',hp:6,armor:12,count:2,mode:'maximum',activation:'Manuell',effect:'Privater Testeffekt'}]}
  const pack=(kind:string,key:string,content:unknown)=>{
    const data=Buffer.from(JSON.stringify({version:1,[key]:[content]})),file=key+'.json'
    const manifest={format:'spieltisch-'+kind+'-library',version:1,files:{[file]:{bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}}}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:file,bytes:data}])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},zipHeaders={origin,'content-type':'application/zip'}
  const name='Synthetische Begegnungsbibliothek'
  const {id}=await (await page.request.post(origin+'/api/dm/campaigns',{headers,data:{name}})).json()
  const base=origin+'/api/dm/campaigns/'+id,api=(path:string,data:object)=>page.request.post(base+path,{headers,data})
  const get=async(path:string)=>(await (await page.request.get(base+path)).json())
  const bytes=pack('encounter','encounters',encounter)
  expect((await (await page.request.post(base+'/encounter-archives/preview',{headers:zipHeaders,data:bytes})).json()).conflicts)
    .toEqual([encounter.id])
  const enemies=pack('enemy','enemies',enemy)
  const ticket=(await (await page.request.post(base+'/enemy-archives/preview',{headers:zipHeaders,data:enemies})).json()).ticket
  expect((await page.request.post(base+'/enemy-archives/import',{headers:{...zipHeaders,'x-archive-ticket':ticket},data:enemies})).status()).toBe(200)
  const mapImage=await sharp({create:{width:24,height:16,channels:3,background:'#345675'}}).webp().toBuffer()
  const mapHash=createHash('sha256').update(mapImage).digest('hex')
  const mapItem={id:encounter.mapSource,title:'Taktischer Testplan',region:'Testbezirk',order:1,mode:'map',
    image:mapHash,thumbnail:mapHash,animationGround:null,width:24,height:16,imageHasGrid:false,
    grid:{columns:4,rows:4,cellWidthPixels:6,cellHeightPixels:4,origin:'oben links',kind:'orthogonal',coordinates:'Zellen'},
    gridClip:null,motion:[]}
  const mapFile='images/'+mapHash+'.webp'
  const mapManifest={format:'spieltisch-scene-image',version:1,entries:[{id:mapHash,file:mapFile,sha256:mapHash,bytes:mapImage.length}]}
  for(const [kind,data] of [
    ['scene',pack('scene','scenes',mapItem)],
    ['scene-image',zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(mapManifest))},{name:mapFile,bytes:mapImage}])]
  ] as const){
    const endpoint=base+'/'+kind+'-archives'
    const plan=await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data})).json()
    expect(plan).toMatchObject({added:1,ticket:expect.any(String)})
    expect((await page.request.post(endpoint+'/import',{headers:{...zipHeaders,'x-archive-ticket':plan.ticket},data})).status()).toBe(200)
  }
  for(let i=1;i<=5;i++)expect((await api('/characters',{name:'Testfigur '+i,hp:10})).status()).toBe(204)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  await page.getByText('Begegnungsbibliothek',{exact:true}).click()
  const panel=page.getByRole('region',{name:'Begegnungsstapel'})
  await panel.getByLabel('Begegnungspaket ZIP').setInputFiles({name:'begegnung.zip',mimeType:'application/zip',buffer:bytes})
  await panel.getByRole('button',{name:'Begegnungsstapel prüfen'}).click()
  await expect(panel.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  await panel.getByRole('button',{name:'Begegnungsstapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toContainText('1 Begegnungen übernommen')
  for(let i=0;i<3;i++)await page.getByRole('button',{name:'Held hinzufügen'}).click()
  await page.getByRole('combobox',{name:'Begegnungsvorlage',exact:true}).selectOption(encounter.id)
  const setupMap=page.getByRole('button',{name:'Begegnungskarte vorbereiten',exact:true})
  await setupMap.click()
  await expect(page.getByText('Begegnungskarte als privater Entwurf vorbereitet.',{exact:true})).toBeVisible()
  expect(await get('/projection')).toMatchObject({draft:mapItem.title,black:1,published:null,mapSources:{draft:mapItem.id,live:null}})

  const encounterSelection=page.getByRole('combobox',{name:'Begegnungsvorlage',exact:true})
  await encounterSelection.selectOption('')
  await expect(page.getByText('Begegnungskarte als privater Entwurf vorbereitet.',{exact:true})).toHaveCount(0)
  await encounterSelection.selectOption(encounter.id)
  await page.getByRole('button',{name:'Variante für 5 Helden übernehmen'}).click()
  await page.getByLabel('Testkristall · Auswahl bis 2').fill('1')
  await expect(page.getByLabel('Gegner-LP',{exact:true})).toHaveValue('20')
  await expect(page.getByLabel('Gegner-LP 2',{exact:true})).toHaveValue('20')
  await page.getByLabel('Initiative Gegner',{exact:true}).fill('17')
  await page.getByRole('button',{name:'Begegnung beginnen',exact:true}).click()
  await expect.poll(async()=>(await get('/battle')).battle?.fighters?.length).toBe(7)
  await page.getByText('Begegnungskarte',{exact:true}).click()
  await setupMap.click()
  await expect(page.getByText('Begegnungskarte als privater Entwurf vorbereitet.',{exact:true})).toBeVisible()
  expect(await get('/projection')).toMatchObject({draft:mapItem.title,black:1,published:null,mapSources:{draft:mapItem.id,live:null}})
  const objects=page.getByRole('region',{name:'Kampfobjekte'})
  await expect(objects.getByText('RK 12 · 6 von 6 LP')).toBeVisible()
  await objects.getByLabel('Neue LP für Testkristall 1').fill('2')
  await objects.getByLabel('Grund',{exact:true}).fill('Physische Probe')
  await objects.getByRole('button',{name:'Objekt-LP speichern'}).click()
  await expect(objects.getByText('RK 12 · 2 von 6 LP')).toBeVisible()
  const battle=(await get('/battle')).battle
  expect(battle.encounter).toMatchObject({sourceId:encounter.id,partySize:5,objects:[{hp:2,hpMax:6}]})
  const invalid=await api('/battle',{action:'object-hp',requestId:randomUUID(),revision:battle.revision,target:battle.encounter.objects[0].instance,amount:7,reason:'Obergrenze'})
  expect(invalid.status()).toBe(400)
  const sourceNpc={id:'Markt-Nsc-Test',name:'Testweberin',kind:'Händler',description:'Testbeschreibung',roles:['Handel'],
    region:'Testbezirk',chapter:1,locations:['Tor'],availability:'Tagsüber',dialogue:'Geschützt',
    topics:[],notes:[],quantity:null,species:null,appearance:null,portraitReference:null,
    combatReference:null,questReferences:[],sources:[]}
  const importBatch=async(kind:string,buffer:Buffer)=>{
    const endpoint=base+'/'+kind+'-archives'
    const plan=await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:buffer})).json()
    expect(plan).toMatchObject({conflicts:[],ticket:expect.any(String)})
    expect((await page.request.post(endpoint+'/import',{headers:{...zipHeaders,'x-archive-ticket':plan.ticket},data:buffer})).status()).toBe(200)
  }
  await importBatch('npc',pack('npc','npcs',sourceNpc))
  const items=[1,2,3].map(card)
  await importBatch('item',zip(members({version:3,items,recipes:[]})))
  const offers=items.map((item,index)=>({id:'Quelle:Testangebot-'+index,itemId:item.id,price:2,stock:2,availability:'',
    groupId:index?'Kauflimit':null,condition:index?'Freigabe nach Begegnung':null,legacyIds:['Historisch:'+index]}))
  const merchant={id:'Markt-Test',name:'Teststand',npcId:sourceNpc.id,sceneId:encounter.mapSource,services:['Manueller Testdienst'],
    upgrades:[{fromRank:0,toRank:1,feeGold:3,materialId:items[0].id,materialCount:1}],
    groups:[{id:'Kauflimit',afterEncounter:encounter.id,maximum:1}],offers}
  const marketArchive=pack('merchant','merchants',merchant)
  const guest=await browser.newPage()
  try{
    const {code}=await (await api('/invite',{})).json()
    expect((await guest.request.post(origin+'/api/player/join',{headers,data:{code,name:'Gast im Begegnungstest'}})).status()).toBe(204)
    expect((await guest.request.get(base+'/encounter-library')).status()).toBe(401)
    const state=await get('')
    const characterId=state.characters[0].id
    expect((await api('/members/'+state.members[0].id,{character:characterId})).status()).toBe(204)
    for(const action of ['gold-add','gold-give'])expect((await api('/treasury',{action,requestId:randomUUID(),quantity:8,
      ...(action==='gold-give'?{characterId}:{})})).status()).toBe(204)
    const shop=async()=>(await (await guest.request.get(origin+'/api/player/shop')).json())
    await page.getByText('Händlerbibliothek',{exact:true}).click()
    const market=page.getByRole('region',{name:'Händlerstapel'})
    const file=market.getByLabel('Händlerpaket ZIP')
    await file.setInputFiles({name:'haendler.zip',mimeType:'application/zip',
      buffer:pack('merchant','merchants',{...merchant,npcId:'Keine-Vorlage'})})
    await market.getByRole('button',{name:'Händlerstapel prüfen'}).click()
    await expect(market.getByText('0 neu · 0 unverändert · 1 Konflikte')).toBeVisible()
    await file.setInputFiles({name:'haendler.zip',mimeType:'application/zip',buffer:marketArchive})
    await market.getByRole('button',{name:'Händlerstapel prüfen'}).click()
    await expect(market.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
    expect((await get('/shop')).offers).toEqual([])
    await market.getByRole('button',{name:'Händlerstapel übernehmen'}).click()
    await expect(market.getByRole('status')).toContainText('1 Händler übernommen')
    await expect(page.getByText('Teststand · 3 Angebote',{exact:true})).toBeVisible()
    await page.getByText('Teststand · 3 Angebote',{exact:true}).click()
    await expect(page.getByText('Manueller Testdienst',{exact:true})).toBeVisible()
    expect((await guest.request.get(base+'/merchant-library')).status()).toBe(401)
    expect((await shop()).offers).toEqual([])
    await page.getByRole('button',{name:'Verfügbare Angebote freigeben'}).click()
    await expect.poll(async()=>(await shop()).offers.length).toBe(1)
    expect((await shop()).offers[0]).toMatchObject({name:items[0].name,merchant:merchant.name})
    expect((await api('/battle',{action:'finish',requestId:randomUUID(),revision:battle.revision})).status()).toBe(200)
    await page.getByRole('button',{name:'Verfügbare Angebote freigeben'}).click()
    await expect.poll(async()=>(await shop()).offers.length).toBe(3)
    const {buyerScope,offers:openOffers}=await shop()
    const gated=openOffers.filter((entry:{name:string})=>entry.name!==items[0].name)
    expect(gated.map((entry:{stock:number})=>entry.stock)).toEqual([1,1])
    const orders=gated.map((entry:{id:string})=>({characterId,buyerScope,offerId:entry.id,expectedPrice:2,requestId:randomUUID()}))
    const purchase=(data:typeof orders[number])=>guest.request.post(origin+'/api/player/shop/buy',{headers,data})
    const results=await Promise.all(orders.map(purchase))
    expect(results.map(r=>r.status()).sort()).toEqual([204,409])
    expect((await purchase(orders[results.findIndex(r=>r.status()===204)])).status()).toBe(204)
    expect((await shop()).gold).toBe(6)
    expect((await shop()).offers).toHaveLength(1)
    const retry=await (await page.request.post(base+'/merchant-archives/preview',{headers:zipHeaders,data:marketArchive})).json()
    expect(retry).toMatchObject({added:0,unchanged:1,conflicts:[]})
    expect((await get('/shop')).offers).toHaveLength(3)
  }finally{await guest.close()}
})

test('Szenenstapel bewahrt Raster und Bewegung privat, auch mit verbundenem Beamer',async({page,browser})=>{
  const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex')
  const image=await sharp({create:{width:800,height:450,channels:3,background:'#345675'}}).webp().toBuffer()
  const wrongDimensions=await sharp({create:{width:10,height:10,channels:3,background:'#492226'}}).webp().toBuffer()
  const rows=[
    {id:'Test-Karte',title:'Private Testbrücke',region:'Testbezirk',order:2,mode:'map',
      image:hash(image),thumbnail:hash('Test-Miniatur'),animationGround:hash('Test-Untergrund'),
      width:800,height:450,imageHasGrid:false,gridClip:'Manueller Rasterausschnitt',
      grid:{columns:12,rows:7,cellWidthPixels:66,cellHeightPixels:64.25,origin:'oben links',kind:'orthogonal',coordinates:'Zellen'},
      motion:[{kind:'Testwasser',areas:[[[1,2],[4,2],[4,8]],{paths:[[1,2]],width:4}],strength:0.65,asset:hash('Ebene')}]},
    {id:'Test-Landschaft',title:'Privater Testhimmel',region:'Testbezirk',order:1,mode:'atmosphere',
      image:hash(wrongDimensions),thumbnail:hash('Test-Himmel-Miniatur'),animationGround:null,width:800,height:450,imageHasGrid:false,
      grid:{columns:0,rows:0,cellWidthPixels:0,cellHeightPixels:0,origin:'oben links',kind:'Aus',coordinates:'Aus'},
      gridClip:null,motion:[]}
  ]
  function pack(records:unknown){
    const data=Buffer.from(JSON.stringify({version:1,scenes:records}))
    const manifest={format:'spieltisch-scene-library',version:1,files:{'scenes.json':{bytes:data.length,
      sha256:createHash('sha256').update(data).digest('hex')}}}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'scenes.json',bytes:data}])
  }
  function imagePack(bytes:Buffer,sha=hash(bytes)){
    const file='images/'+sha+'.webp'
    const manifest={format:'spieltisch-scene-image',version:1,entries:[{id:sha,file,sha256:sha,bytes:bytes.length}]}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:file,bytes}])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},zipHeaders={origin,'content-type':'application/zip'}
  const name='Szenenstapel-Testkampagne'
  const create=(value:string)=>page.request.post(origin+'/api/dm/campaigns',{headers,data:{name:value}})
  const {id}=await (await create(name)).json(),other=await (await create('Getrennte Szenen-Testkampagne')).json()
  const base=origin+'/api/dm/campaigns/'+id,projection=base+'/projection',endpoint=base+'/scene-archives'
  const data=pack(rows)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  await page.getByRole('button',{name:'Beamer verbinden'}).click()
  const display=await browser.newPage({viewport:{width:1280,height:720}})
  const player=await browser.newPage({viewport:{width:390,height:844}})
  try{
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    const before=await (await page.request.get(projection)).json()
    expect((await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:pack([
      {...rows[0],motion:[{kind:'Test',asset:'https://example.invalid/asset'}]}
    ])})).status()).toBe(400)
    expect((await page.request.post(endpoint+'/import',{headers:zipHeaders,data})).status()).toBe(409)
    await page.getByText('Szenenbibliothek',{exact:true}).click()
    const section=page.getByRole('region',{name:'Szenenstapel'})
    await section.getByLabel('Szenenpaket ZIP').setInputFiles({name:'szenen.zip',mimeType:'application/zip',buffer:data})
    await section.getByRole('button',{name:'Szenenstapel prüfen'}).click()
    await expect(section.getByText('2 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
    expect(await (await page.request.get(base+'/scene-library')).json()).toEqual({scenes:[]})
    await section.getByRole('button',{name:'Szenenstapel übernehmen'}).click()
    await expect(section.getByRole('status')).toContainText('2 Szenen übernommen')
    await page.getByText('Private Testbrücke · Taktische Karte',{exact:true}).click()
    await expect(page.getByText('12 × 7 Felder · 66 × 64.25 Pixel je Feld',{exact:true})).toBeVisible()
    await expect(page.getByText('Bewegungsebenen: Testwasser',{exact:true})).toBeVisible()
    expect(await (await page.request.get(base+'/scene-library')).json()).toEqual({scenes:[rows[1],rows[0]]})
    expect(await (await page.request.get(origin+'/api/dm/campaigns/'+other.id+'/scene-library')).json()).toEqual({scenes:[]})
    const asset=base+'/scene-media/'+hash(image),images=base+'/scene-image-archives'
    const file=imagePack(image)
    const preview=(data:Buffer)=>page.request.post(images+'/preview',{headers:zipHeaders,data})
    expect((await preview(imagePack(image,'c'.repeat(64)))).status()).toBe(400)
    expect(await (await preview(imagePack(wrongDimensions))).json()).toMatchObject({added:0,conflicts:[hash(wrongDimensions)]})
    expect((await page.request.post(images+'/import',{headers:zipHeaders,data:file})).status()).toBe(409)
    const pictures=page.getByRole('region',{name:'Szenenbilder'})
    await pictures.getByLabel('Szenenbildpaket ZIP').setInputFiles({name:'szenenbilder.zip',mimeType:'application/zip',buffer:file})
    await pictures.getByRole('button',{name:'Szenenbilder prüfen'}).click()
    await expect(pictures.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
    expect((await page.request.get(asset)).status()).toBe(404)
    await pictures.getByRole('button',{name:'Szenenbilder übernehmen'}).click()
    await expect(pictures.getByRole('status')).toContainText('1 Bilder übernommen')
    await expect.poll(()=>page.getByRole('img',{name:'Vorschau zu Private Testbrücke',exact:true})
      .evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBe(800)
    const native=await page.request.get(asset)
    expect(await native.body()).toEqual(image)
    expect(native.headers()['cache-control']).toBe('private, no-store')
    const conflict=pack([{...rows[0],id:'Konflikt-Groesse',width:799}])
    expect(await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:conflict})).json())
      .toMatchObject({added:0,conflicts:['Konflikt-Groesse']})
    const scratch=caseDir(),snapshot=join(scratch,'szenen.sqlite'),restored=join(scratch,'wiederhergestellt')
    execFileSync(process.execPath,['server/backup.ts','backup',process.env.PW_DATA!,snapshot],{stdio:'pipe'})
    execFileSync(process.execPath,['server/backup.ts','restore',snapshot,restored],{stdio:'pipe'})
    expect(existsSync(join(restored,'spieltisch.sqlite'))).toBe(true)
    const malformed=Buffer.from('Synthetische Nicht-Bilddatei')
    const fakeHash=hash(malformed)
    const fixture=new DatabaseSync(snapshot)
    try{
      fixture.prepare("UPDATE scene_import_sources SET content=json_set(content,'$.image',?) WHERE campaign=? AND source_id=?").run(fakeHash,id,rows[0].id)
      fixture.prepare('UPDATE scene_media SET source_hash=?,body=? WHERE campaign=? AND source_hash=?').run(fakeHash,malformed,id,hash(image))
    }finally{fixture.close()}
    const refused=join(scratch,'abgewiesen')
    const attempt=spawnSync(process.execPath,['server/backup.ts','restore',snapshot,refused],{encoding:'utf8'})
    expect(attempt.status).not.toBe(0)
    expect(attempt.stderr).toContain('Ungültiges Szenen-WebP')
    expect(existsSync(join(refused,'spieltisch.sqlite'))).toBe(false)

    expect((await page.request.get(origin+'/api/dm/campaigns/'+other.id+'/scene-media/'+hash(image))).status()).toBe(404)
    expect((await display.request.get(asset)).status()).toBe(401)
    expect(await (await page.request.get(projection)).json()).toEqual(before)
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    expect((await display.request.get(base+'/scene-library')).status()).toBe(401)
    const {code}=await (await page.request.post(base+'/invite',{headers,data:{}})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name:'Testgast'}})).status()).toBe(204)
    expect((await player.request.get(base+'/scene-library')).status()).toBe(401)
    expect((await player.request.get(asset)).status()).toBe(401)
    const reordered=pack([{...rows[0],motion:[{...rows[0].motion[0],areas:[[[1,2],[4,2],[4,8]],{width:4,paths:[[1,2]]}]}]},rows[1]])
    const again=await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:reordered})).json()
    expect(again).toMatchObject({added:0,unchanged:2,conflicts:[]})
    await page.getByRole('button',{name:'Als taktische Karte vorbereiten'}).click()
    await expect(page.getByText('Taktische Karte als privater Entwurf vorbereitet.',{exact:false})).toBeVisible()
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    const activeMap=display.getByRole('img',{name:'Importierte taktische Karte',exact:true})
    await expect(activeMap).toBeVisible()
    const grid=display.locator('.catalogue-map-surface .grid')
    await expect(grid).toBeVisible()
    const fractions=await grid.evaluate(node=>getComputedStyle(node).backgroundSize.split(',')[0].split(' ').map(value=>parseFloat(value)))
    expect(fractions[0]).toBeCloseTo(8.25)
    expect(fractions[1]).toBeCloseTo(14.2778)
    const source=(path:string)=>display.request.get(origin+path)
    const pixel=async()=>{
      const frame=await source((await activeMap.getAttribute('src'))!)
      if(frame.status()===404)return null
      expect(frame.status()).toBe(200)
      return Array.from((await sharp(await frame.body()).raw().toBuffer()).subarray(0,3))
    }
    await expect.poll(pixel).toEqual([24,27,28])
    const mapControls=page.getByText('Karte importieren und aufdecken',{exact:true})
    await page.getByText('Szenenentwurf und Raster',{exact:true}).click()
    await mapControls.click()
    await page.getByRole('button',{name:'A1',exact:true}).click()
    const visiblePixel=Array.from((await sharp(image).removeAlpha().raw().toBuffer()).subarray(0,3))
    await expect.poll(pixel).toEqual(visiblePixel)
    const previousUrl=(await activeMap.getAttribute('src'))!
    const visibleFrame=await (await source(previousUrl)).body()
    const second={...rows[0],id:'Test-Karte-Kopie',order:3}
    const extra=pack([second])
    const extraPlan=await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:extra})).json()
    expect(extraPlan).toMatchObject({added:1,ticket:expect.any(String)})
    expect((await page.request.post(endpoint+'/import',{headers:{...zipHeaders,'x-archive-ticket':extraPlan.ticket},data:extra})).status()).toBe(200)
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByText('Szenenbibliothek',{exact:true}).click()
    await page.getByText(second.title+' · Taktische Karte',{exact:true}).last().click()
    await page.getByRole('button',{name:'Als taktische Karte vorbereiten'}).click()
    await expect(page.getByText('Taktische Karte als privater Entwurf vorbereitet.',{exact:false})).toBeVisible()
    await expect(activeMap).toHaveAttribute('src',previousUrl)
    const prepared=await (await page.request.get(projection)).json()
    const blocked=await page.request.post(projection,{headers,data:{action:'grid',mode:'map',grid:50,
      expectedGrid:prepared.grid,expectedRevision:prepared.projectionRevision,source:rows[0].id}})
    expect(blocked.status()).toBe(409)
    await expect(grid).toHaveCSS('background-size',/^8.25% /)
    const stale=await page.request.post(projection,{headers,data:{action:'publish',mode:'map',title:second.title,source:rows[0].id,
      asset:prepared.layers.asset,expectedRevision:prepared.projectionRevision}})
    expect(stale.status()).toBe(409)
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    await expect(activeMap).not.toHaveAttribute('src',previousUrl)
    await expect.poll(pixel).toEqual([24,27,28])
    expect((await source(previousUrl)).status()).toBe(404)
    const sealed=await (await page.request.get(projection)).json()
    expect((await page.request.post(projection,{headers,data:{action:'grid',mode:'map',grid:50,
      expectedGrid:sealed.grid,expectedRevision:sealed.projectionRevision,source:second.id}})).status()).toBe(204)
    await expect(grid).toHaveCSS('background-size',/^6.25% /)
    const mapBackup=join(scratch,'karte.sqlite'),mapRestore=join(scratch,'karte-neu')
    execFileSync(process.execPath,['server/backup.ts','backup',process.env.PW_DATA!,mapBackup],{stdio:'pipe'})
    const mapFixture=new DatabaseSync(mapBackup)
    try{
      mapFixture.prepare('UPDATE map_layers SET rendered=? WHERE campaign=?').run(visibleFrame,id)
    }finally{mapFixture.close()}
    execFileSync(process.execPath,['server/backup.ts','restore',mapBackup,mapRestore],{stdio:'pipe'})
    const restoredMap=new DatabaseSync(join(mapRestore,'spieltisch.sqlite'),{readOnly:true})
    try{
      const cached=restoredMap.prepare('SELECT mask,rendered FROM map_layers WHERE campaign=?').get(id)
      expect(cached?.mask).toBe(0)
      const png=await sharp(Buffer.from(cached?.rendered as Uint8Array)).raw().toBuffer()
      expect(Array.from(png.subarray(0,3))).toEqual([24,27,28])
      expect(png.includes(Buffer.from(visiblePixel))).toBe(false)
    }finally{restoredMap.close()}
    const handout={title:'Testkarte pausiert',text:'Synthetischer Hinweis.'}
    const saved=await (await page.request.post(base+'/handout',{headers,data:{action:'save',revision:0,...handout}})).json()
    expect((await page.request.post(projection,{headers,data:{action:'handout',revision:saved.revision,...handout}})).status()).toBe(204)
    const handoutState=await (await page.request.get(projection)).json()
    expect((await page.request.post(projection,{headers,data:{action:'grid',mode:'map',grid:55,expectedGrid:50,
      expectedRevision:handoutState.projectionRevision,source:second.id}})).status()).toBe(409)
    await expect(display.getByRole('heading',{name:handout.title,exact:true})).toBeVisible()


  }finally{await Promise.all([display.close(),player.close()])}
})

test('Importierte Atmosphäre bleibt bis zur ausdrücklichen Beamer-Freigabe privat',async({page,browser})=>{
  const image=await sharp({create:{width:24,height:16,channels:3,background:'#345675'}}).webp().toBuffer()
  const sha=createHash('sha256').update(image).digest('hex')
  const template={id:'Abend-Test',title:'Private Abendprobe',region:'Testbezirk',order:1,mode:'atmosphere',
    image:sha,thumbnail:sha,animationGround:null,width:24,height:16,imageHasGrid:false,
    grid:{columns:0,rows:0,cellWidthPixels:0,cellHeightPixels:0,origin:'oben links',kind:'Aus',coordinates:'Aus'},
    gridClip:null,motion:[]}
  const metadata=Buffer.from(JSON.stringify({version:1,scenes:[template]}))
  const manifest={format:'spieltisch-scene-library',version:1,files:{'scenes.json':{bytes:metadata.length,
    sha256:createHash('sha256').update(metadata).digest('hex')}}}
  const pack=zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'scenes.json',bytes:metadata}])
  const file='images/'+sha+'.webp'
  const assetManifest={format:'spieltisch-scene-image',version:1,entries:[{id:sha,file,sha256:sha,bytes:image.length}]}
  const images=zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(assetManifest))},{name:file,bytes:image}])
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},zipHeaders={origin,'content-type':'application/zip'}
  const name='Privater Atmosphärenfreigabetest'
  const {id}=await (await page.request.post(origin+'/api/dm/campaigns',{headers,data:{name}})).json()
  const base=origin+'/api/dm/campaigns/'+id
  for(const [kind,data] of [['scene',pack],['scene-image',images]] as const){
    const endpoint=base+'/'+kind+'-archives'
    const result=await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data})).json()
    expect(result).toMatchObject({added:1,ticket:expect.any(String)})
    expect((await page.request.post(endpoint+'/import',{headers:{...zipHeaders,'x-archive-ticket':result.ticket},data})).status()).toBe(200)
  }
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  await page.getByRole('button',{name:'Beamer verbinden'}).click()
  const display=await browser.newPage({viewport:{width:1920,height:1080}})
  const visitor=await browser.newPage({viewport:{width:390,height:844}})
  try{
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    await page.getByText('Szenenbibliothek',{exact:true}).click()
    await page.getByText(template.title+' · Atmosphäre',{exact:true}).click()
    await page.getByRole('button',{name:'Als Atmosphäre vorbereiten'}).click()
    const projectedImage=page.getByRole('img',{name:'Importierte Atmosphäre: '+template.title,exact:true})
    await expect(projectedImage).toBeVisible()
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    expect((await display.request.get(base+'/scene-media/'+sha)).status()).toBe(401)
    const state=async()=>await (await page.request.get(base+'/projection')).json()
    const old=(await state()).projectionRevision
    const release={action:'publish',mode:'atmosphere',title:template.title,asset:sha,expectedRevision:old}
    const project=(data:object)=>page.request.post(base+'/projection',{headers,data})
    const stale=await project({...release,asset:null})
    expect(stale.status()).toBe(409)
    await page.getByRole('button',{name:'Schwarzbild'}).click()
    expect((await project(release)).status()).toBe(409)
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    const handout={title:'Testaushang',text:'Ein öffentlicher Testhinweis ohne private Figuren.'}
    const stored=await (await page.request.post(base+'/handout',{headers,data:{action:'save',revision:0,...handout}})).json()
    const beforeHandout=(await state()).projectionRevision
    expect((await project({action:'handout',revision:stored.revision,...handout})).status()).toBe(204)
    expect((await project({...release,expectedRevision:beforeHandout})).status()).toBe(409)
    await expect(display.getByRole('heading',{name:handout.title,exact:true})).toBeVisible()
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    const live=display.getByRole('img',{name:'Importierte Atmosphäre: '+template.title,exact:true})
    await expect(live).toBeVisible()
    const first=await live.getAttribute('src')
    expect(first).toMatch(/^\/api\/display\/atmosphere\/[a-f0-9-]+$/)
    expect(await (await display.request.get(origin+first)).body()).toEqual(image)
    const {code}=await (await page.request.post(base+'/invite',{headers,data:{}})).json()
    expect((await visitor.request.post(origin+'/api/player/join',{headers,data:{code,name:'Testgast'}})).status()).toBe(204)
    expect((await visitor.request.get(origin+first)).status()).toBe(404)
    await display.reload()
    await expect(live).toBeVisible()
    await page.getByRole('button',{name:'Schwarzbild'}).click()
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    expect((await display.request.get(origin+first)).status()).toBe(404)
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    await expect(live).toBeVisible()
    expect(await live.getAttribute('src')).not.toBe(first)
    expect((await display.request.get(origin+first)).status()).toBe(404)
  }finally{await Promise.all([display.close(),visitor.close()])}
})

test('Kapitelstapel bleibt privat, speichert Fortschritt und legt optionale Quests nur als Entwurf an',async({page,browser})=>{
  const hash=(message:string)=>createHash('sha256').update(message).digest('hex')
  const scene={id:'Szene-Test',title:'Testlichtung',region:'Testbezirk',order:1,mode:'atmosphere',
    image:hash('Testbild'),thumbnail:hash('Testbild'),animationGround:null,width:24,height:16,imageHasGrid:false,
    grid:{columns:0,rows:0,cellWidthPixels:0,cellHeightPixels:0,origin:'oben links',kind:'Aus',coordinates:'Aus'},
    gridClip:null,motion:[]}
  const chapter={id:'Kapitel-Eins',name:'Erstes Testkapitel',enterLevel:1,milestoneLevel:2,entrySceneId:scene.id,sceneIds:[scene.id],
    gmPages:[{page:4,text:'Vertraulicher Beispieltext der Spielleitung.'}]}
  const quest={id:'Option-Test',chapterId:chapter.id,title:'Optionaler Testauftrag',optional:true,publishableByDefault:false,
    encounterId:null,gmSourcePages:[4],npcIds:[],sceneIds:[scene.id]}
  const object={id:'Objekt-Test',name:'Testbrief',type:'Dokument',inventoryType:'Handlungsobjekt',releaseState:'Privat',
    sceneId:scene.id,sourceRef:'Testseiten 4–5',text:'Ein privater Text für den Test.'}
  const story={id:'Handlung-Test',title:'Private Testhandlung',chapters:[chapter,{...chapter,id:'Kapitel-Zwei',name:'Zweites Testkapitel'}],
    optionalQuests:[quest],storyObjects:[object],compendiumText:[{page:1,text:'Privater synthetischer Hintergrund.'}]}
  const pack=(kind:string,key:string,value:unknown)=>{
    const data=Buffer.from(JSON.stringify({version:1,[key]:value})),file=key+'.json'
    const manifest={format:'spieltisch-'+kind+'-library',version:1,files:{[file]:{bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}}}
    return zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:file,bytes:data}])
  }
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel',{exact:true}).fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},zipHeaders={origin,'content-type':'application/zip'}
  const name='Kapitelstapel Testkampagne'
  const {id}=await (await page.request.post(origin+'/api/dm/campaigns',{headers,data:{name}})).json()
  const base=origin+'/api/dm/campaigns/'+id,api=(path:string,data:object)=>page.request.post(base+path,{headers,data})
  const bytes=pack('story','story',story),endpoint=base+'/story-archives'
  expect(await (await page.request.post(endpoint+'/preview',{headers:zipHeaders,data:bytes})).json())
    .toMatchObject({added:0,conflicts:['Szene '+scene.id]})
  const scenePack=pack('scene','scenes',[scene])
  const prep=await (await page.request.post(base+'/scene-archives/preview',{headers:zipHeaders,data:scenePack})).json()
  expect((await page.request.post(base+'/scene-archives/import',{headers:{...zipHeaders,'x-archive-ticket':prep.ticket},data:scenePack})).status()).toBe(200)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  await page.getByRole('link',{name:'Handlung',exact:true}).click()
  await page.getByText('Kapitelbibliothek',{exact:true}).click()
  const panel=page.getByRole('region',{name:'Kapitelstapel'})
  await panel.getByLabel('Kapitelpaket ZIP').setInputFiles({name:'kapitel.zip',mimeType:'application/zip',buffer:bytes})
  await panel.getByRole('button',{name:'Kapitelstapel prüfen'}).click()
  await expect(panel.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  expect((await (await page.request.get(base+'/story-library')).json()).stories).toEqual([])
  await panel.getByRole('button',{name:'Kapitelstapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toContainText('1 Kapitelpakete übernommen')
  await page.getByText(chapter.name,{exact:true}).click()
  await page.getByRole('button',{name:'Als aktuelles Kapitel setzen'}).click()
  await expect(page.getByText(chapter.name+' · Aktives Kapitel',{exact:true})).toBeVisible()
  expect((await api('/story-library/'+story.id+'/chapter',{chapter:'Kapitel-Zwei',revision:0})).status()).toBe(409)
  const activeChapter=page.getByText(chapter.name+' · Aktives Kapitel',{exact:true}).locator('..')
  await activeChapter.getByText('Spielleitungsseite 4',{exact:true}).click()
  await expect(activeChapter.getByText(chapter.gmPages[0].text,{exact:true})).toBeVisible()
  await page.getByText(quest.title,{exact:true}).click()
  await page.getByRole('button',{name:'Privaten Questentwurf anlegen'}).click()
  await expect(page.getByRole('region',{name:'Questverwaltung'}).getByRole('button',{name:quest.title+' bearbeiten'})).toBeVisible()
  const repeat=await api('/story-library/'+story.id+'/quests/'+quest.id+'/draft',{})
  expect(repeat.ok()).toBe(true)
  expect((await (await page.request.get(base+'/quests')).json()).quests)
    .toEqual([expect.objectContaining({id:(await repeat.json()).id,title:quest.title,text:'',published:null})])
  const player=await browser.newPage({viewport:{width:390,height:844}})
  try{
    await api('/characters',{name:'Testfigur',hp:12})
    const invite=await (await api('/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{name:'Testgast',code:invite.code}})).status()).toBe(204)
    const session=await (await page.request.get(base)).json()
    expect((await api('/members/'+session.members[0].id,{character:session.characters[0].id})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect(player.getByRole('heading',{name:'Testfigur',exact:true})).toBeVisible()
    await expect(player.getByText(quest.title,{exact:true})).toHaveCount(0)
    expect((await player.request.get(base+'/story-library')).status()).toBe(401)
    const found=card(27),foundId='Fund-Test'
    const loot={sceneId:scene.id,summary:'Privater Testfund',introText:[],markers:[{number:1,xPercent:25,yPercent:35}],
      finds:[{id:foundId,title:'Testfundkiste',text:'Manuelle Auswahl der Menge.',order:1,marker:1,itemIds:[found.id]}]}
    const lootPackage=pack('loot','loot',[loot])
    expect(await (await page.request.post(base+'/loot-archives/preview',{headers:zipHeaders,data:lootPackage})).json())
      .toMatchObject({added:0,conflicts:[scene.id]})
    const itemZip=zip(members({version:3,items:[found],recipes:[]}))
    const itemPlan=await (await page.request.post(base+'/item-archives/preview',{headers:zipHeaders,data:itemZip})).json()
    expect((await page.request.post(base+'/item-archives/import',{headers:{...zipHeaders,'x-archive-ticket':itemPlan.ticket},data:itemZip})).status()).toBe(200)
    await api('/characters',{name:'Zweite Testfigur',hp:12})
    const characters=await (await page.request.get(base)).json().then(data=>data.characters)
    const second=characters.find((row:{name:string})=>row.name==='Zweite Testfigur')
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByRole('link',{name:'Funde',exact:true}).click()
    await page.getByText('Fundbibliothek',{exact:true}).click()
    const lootPanel=page.getByRole('region',{name:'Fundstapel'})
    await lootPanel.getByLabel('Fundpaket ZIP').setInputFiles({name:'fund.zip',mimeType:'application/zip',buffer:lootPackage})
    await lootPanel.getByRole('button',{name:'Fundstapel prüfen'}).click()
    await expect(lootPanel.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
    await lootPanel.getByRole('button',{name:'Fundstapel übernehmen'}).click()
    await expect(lootPanel.getByRole('status')).toContainText('1 Szenenblöcke übernommen')
    await page.getByText(scene.title+' · 1 Funde · '+scene.id,{exact:true}).click()
    await page.getByText('Testfundkiste',{exact:true}).click()
    await expect(page.getByText('Manuelle Auswahl der Menge.',{exact:true})).toBeVisible()
    expect((await player.request.get(base+'/loot-library')).status()).toBe(401)
    const award='/loot-library/'+foundId+'/award'
    const largest={requestId:randomUUID(),allocations:Array.from({length:24},(_,index)=>({
      characterId:'A'+String(index).padStart(95,'0'),itemId:'B'+String(index).padStart(95,'0'),quantity:9999
    }))}
    expect(Buffer.byteLength(JSON.stringify(largest))).toBeGreaterThan(4096)
    expect((await api(award,largest)).status()).toBe(422)
    expect((await api(award,{requestId:randomUUID(),allocations:[{characterId:session.characters[0].id,itemId:'Falscher-Gegenstand',quantity:1}]})).status()).toBe(422)
    const form=page.getByRole('form',{name:'Verteilung Testfundkiste'})
    await form.getByRole('combobox',{name:'Figur 1',exact:true}).selectOption(session.characters[0].id)
    await form.getByRole('combobox',{name:'Gegenstand 1',exact:true}).selectOption(found.id)
    await form.getByLabel('Menge 1',{exact:true}).fill('2')
    await form.getByRole('button',{name:'Zuteilung hinzufügen'}).click()
    await form.getByRole('combobox',{name:'Figur 2',exact:true}).selectOption(second.id)
    await form.getByRole('combobox',{name:'Gegenstand 2',exact:true}).selectOption(found.id)
    await form.getByLabel('Menge 2',{exact:true}).fill('3')
    const sent=page.waitForRequest(request=>request.url()===base+award)
    await form.getByRole('button',{name:'Fund einmalig verteilen'}).click()
    const order=(await sent).postDataJSON()
    await expect(page.getByText('Testfundkiste · Verteilt',{exact:true})).toBeVisible()
    await expect(page.getByText('2 × '+found.name+' · Testfigur',{exact:true})).toBeVisible()
    await expect(page.getByText('3 × '+found.name+' · Zweite Testfigur',{exact:true})).toBeVisible()
    expect((await api(award,{...order,allocations:[...order.allocations].reverse()})).status()).toBe(204)
    expect((await api(award,{...order,requestId:randomUUID(),allocations:[{characterId:second.id,itemId:found.id,quantity:4}]})).status()).toBe(409)
    const own=await (await player.request.get(origin+'/api/player')).json()
    expect(own.inventory).toEqual([expect.objectContaining({name:found.name,quantity:2})])
    expect(JSON.stringify(own)).not.toContain('Testfundkiste')
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByText('Kapitelbibliothek',{exact:true}).click()
    await expect(page.getByText(chapter.name+' · Aktives Kapitel',{exact:true})).toBeVisible()
    const scratch=caseDir(),snapshot=join(scratch,'handlung.sqlite'),restored=join(scratch,'wiederhergestellt')
    execFileSync(process.execPath,['server/backup.ts','backup',process.env.PW_DATA!,snapshot],{stdio:'pipe'})
    execFileSync(process.execPath,['server/backup.ts','restore',snapshot,restored],{stdio:'pipe'})
    const restoredStory=new DatabaseSync(join(restored,'spieltisch.sqlite'),{readOnly:true})
    try{expect(restoredStory.prepare('SELECT chapter,revision FROM story_progress WHERE campaign=?').get(id))
      .toEqual({chapter:chapter.id,revision:1})}finally{restoredStory.close()}
    const fixture=new DatabaseSync(snapshot)
    try{
      expect(()=>fixture.prepare('UPDATE story_progress SET revision=1.5 WHERE campaign=?').run(id)).toThrow()
      fixture.exec('PRAGMA ignore_check_constraints=ON')
      fixture.prepare('UPDATE story_progress SET revision=1.5 WHERE campaign=?').run(id)
    }finally{fixture.close()}
    const refusal=spawnSync(process.execPath,['server/backup.ts','restore',snapshot,join(scratch,'abgewiesen')],{encoding:'utf8'})
    expect(refusal.status).not.toBe(0)
    expect(existsSync(join(scratch,'abgewiesen','spieltisch.sqlite'))).toBe(false)
  }finally{await player.close()}
})

test('Talentstapel prüft Mindeststufe und zeigt nur die zugewiesene private Regel',async({page,browser})=>{
  const sample={id:'Talent-Test',name:'Synthetisches Testtalent',text:'Manuelle Regel für die Spielleitung.',minimumLevel:4,execution:'manual'}
  const data=Buffer.from(JSON.stringify({version:1,talents:[sample]}))
  const manifest={format:'spieltisch-talent-library',version:1,files:{'talents.json':{bytes:data.length,
    sha256:createHash('sha256').update(data).digest('hex')}}}
  const archive=zip([{name:'manifest.json',bytes:Buffer.from(JSON.stringify(manifest))},{name:'talents.json',bytes:data}])
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel',{exact:true}).fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const name='Talent-Testkampagne'
  const {id}=await (await page.request.post(origin+'/api/dm/campaigns',{headers,data:{name}})).json()
  const base=origin+'/api/dm/campaigns/'+id,api=(path:string,data:object)=>page.request.post(base+path,{headers,data})
  const state=()=>page.request.get(base).then(r=>r.json())
  for(const entry of [{name:'Erfahrene Figur',level:4},{name:'Junge Figur',level:1}]){
    expect((await api('/characters',{...entry,hp:12})).status()).toBe(204)
  }
  const {characters}=await state()
  const high=characters.find((row:{level:number})=>row.level===4)
  const low=characters.find((row:{level:number})=>row.level===1)
  await page.reload()
  await page.getByRole('button',{name,exact:true}).click()
  await page.getByText('Talentbibliothek',{exact:true}).click()
  const panel=page.getByRole('region',{name:'Talentstapel'})
  await panel.getByLabel('Talentpaket ZIP').setInputFiles({name:'talent.zip',mimeType:'application/zip',buffer:archive})
  await panel.getByRole('button',{name:'Talentstapel prüfen'}).click()
  await expect(panel.getByText('1 neu · 0 unverändert · 0 Konflikte')).toBeVisible()
  await panel.getByRole('button',{name:'Talentstapel übernehmen'}).click()
  await expect(panel.getByRole('status')).toContainText('1 Talente übernommen')
  await page.getByText(sample.name,{exact:true}).click()
  const target=page.getByRole('combobox',{name:'Figur für Talentzuweisung',exact:true})
  const assign={characterId:high.id,talentId:sample.id,assign:true,revision:0}
  const path='/talent-library/assignment'
  expect((await api(path,{...assign,characterId:low.id})).status()).toBe(422)
  await target.selectOption(low.id)
  await expect(page.getByRole('button',{name:'Talent zuweisen',exact:true})).toBeDisabled()
  await target.selectOption(high.id)
  await page.getByRole('button',{name:'Talent zuweisen',exact:true}).click()
  await expect(page.getByText(sample.name+' · Zugewiesen',{exact:true})).toBeVisible()
  expect((await api(path,assign)).status()).toBe(204)
  const player=await browser.newPage({viewport:{width:390,height:844}})
  try{
    const {code}=await (await api('/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{name:'Gast im Talenttest',code}})).status()).toBe(204)
    const {members}=await state()
    expect((await api('/members/'+members[0].id,{character:high.id})).status()).toBe(204)
    await player.goto(origin+'/player')
    await expect(player.getByText(sample.name,{exact:true})).toBeVisible()
    await player.getByText(sample.name,{exact:true}).click()
    await expect(player.getByText(sample.text,{exact:true})).toBeVisible()
    expect((await player.request.get(base+'/talent-library')).status()).toBe(401)
    const dto=()=>player.request.get(origin+'/api/player').then(r=>r.json())
    expect((await dto()).talents).toEqual([{name:sample.name,text:sample.text,minimumLevel:4,execution:'manual'}])
    expect((await api('/characters/'+high.id,{name:high.name,hp:12,level:3})).status()).toBe(204)
    await expect.poll(async()=>(await dto()).talents).toEqual([])
    expect((await api('/characters/'+high.id,{name:high.name,hp:12,level:4})).status()).toBe(204)
    expect((await dto()).talents).toHaveLength(1)
    await page.getByRole('button',{name:'Zuweisung aufheben',exact:true}).click()
    await expect.poll(async()=>(await dto()).talents).toEqual([])
    expect((await api(path,assign)).status()).toBe(409)
    expect((await dto()).talents).toEqual([])
    await target.selectOption(low.id)
    await expect(page.getByText('Talentzuweisung aufgehoben.',{exact:true})).toHaveCount(0)
  }finally{await player.close()}
})
