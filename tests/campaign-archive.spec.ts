import {expect,test} from '@playwright/test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {crc32,deflateRawSync} from 'node:zlib'
import {MAX_CAMPAIGN_ARCHIVE_BYTES} from '../shared/campaign-archive.ts'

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
