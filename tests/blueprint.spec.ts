import {expect,test,type Locator} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {catalog} from '../shared/blueprint.ts'

test('Content Studio überträgt ausschließlich ausgewählte Vorlagen in eine neue Kampagne',async({page,browser},testInfo)=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await page.getByRole('link',{name:'Content Studio',exact:true}).click()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const get=async(path:string)=>(await page.request.get(origin+path)).json()
  const imports='/api/dm/blueprints/import',exports='/api/dm/blueprints/export'
  const campaigns='/api/dm/campaigns'
  const name='Kupferschmiede '+randomUUID().slice(0,8)
  const marker={dm:'Synthetischer Entwurf '+randomUUID(),hero:'Testheld '+randomUUID(),foreign:'Fremdmarkt '+randomUUID()}
  const itemNames=[catalog.iron.name,catalog.hook.name]
  for(const [key,item] of Object.entries(catalog)){
    await page.getByRole('checkbox',{name:item.name,exact:true}).setChecked(key==='iron'||key==='hook')
  }
  await page.getByLabel('Rezeptmaterial').selectOption('iron')
  await page.getByLabel('Rezepterzeugnis').selectOption('hook')
  await page.getByLabel('Material je Auftrag').fill('3')
  await page.getByLabel('Gebühr je Auftrag').fill('2')
  await page.getByRole('button',{name:'Rezept hinzufügen'}).click()
  async function download(button:Locator,filename:string){
    const event=page.waitForEvent('download')
    await button.click()
    const file=await event
    expect(await file.failure()).toBeNull()
    const path=testInfo.outputPath(filename)
    await file.saveAs(path)
    return {source:readFileSync(path,'utf8'),path}
  }
  const first=await download(page.getByRole('button',{name:'Bauplan herunterladen',exact:true}),'vorlage.json')
  const manifest=JSON.parse(first.source)
  expect([...manifest.items].sort()).toEqual(['hook','iron'])
  expect(manifest).toEqual({version:1,items:manifest.items,recipes:[{input:'iron',output:'hook',quantity:3,fee:2}]})
  await page.getByLabel('Bauplandatei').setInputFiles(first.path)
  await expect(page.getByText('Importvorschau',{exact:true}).first()).toBeVisible()
  await page.getByLabel('Name der neuen Kampagne').fill(name)
  const response=page.waitForResponse(r=>new URL(r.url()).pathname===imports&&r.request().method()==='POST')
  await page.getByRole('button',{name:'Als neue Kampagne anlegen'}).click()
  const result=await response
  expect(result.ok()).toBe(true)
  const request=result.request().postDataJSON(),{id}=await result.json()
  const campaign=campaigns+'/'+id
  expect(await get(campaign)).toMatchObject({name,characters:[],members:[]})
  expect(await get(campaign+'/treasury')).toEqual({gold:0,loot:[],characters:[]})
  expect(await get(campaign+'/shop')).toMatchObject({offers:[],buybacks:[]})
  const items=(await get(campaign+'/items')).items
  expect(items.map((v:{name:string})=>v.name).sort()).toEqual([...itemNames].sort())
  const {recipes}=await get(campaign+'/shop')
  expect(recipes).toHaveLength(1)
  expect(recipes[0]).toMatchObject({inputName:catalog.iron.name,outputName:catalog.hook.name,inputQuantity:3,fee:2})
  const originalCampaigns=await get(campaigns)
  const retries=await Promise.all([post(imports,request),post(imports,{...request,source:JSON.stringify(manifest,null,2),name:' '+name+' '})])
  for(const replay of retries){
    expect(replay.status()).toBe(200)
    expect(await replay.json()).toEqual({id})
  }
  expect((await post(imports,{...request,name:name+' geändert'})).status()).toBe(409)
  expect((await post(imports,{...request,source:JSON.stringify({...manifest,recipes:[]})})).status()).toBe(409)
  const invalid=[
    JSON.stringify({...manifest,notes:'Zusatzfeld'}),
    JSON.stringify({...manifest,version:2}),
    JSON.stringify({...manifest,items:['iron','iron']}),
    JSON.stringify({...manifest,recipes:[...manifest.recipes,{input:'chain',output:'hook',quantity:1,fee:0}]}),
    JSON.stringify({...manifest,recipes:[{...manifest.recipes[0],extra:1}]}),
    '{"version":1,"\\u0076ersion":1,"items":["iron"],"recipes":[]}',
    first.source+' '.repeat(4097)
  ]
  for(const source of invalid){
    const rejected=await post(imports,{source,name,requestId:randomUUID()})
    expect([400,413]).toContain(rejected.status())
    expect([400,413]).toContain((await post(exports,{source})).status())
  }
  const duplicateEnvelope='{"source":'+JSON.stringify(first.source)+',"source":'+JSON.stringify(first.source)+'}'
  expect((await page.request.post(origin+exports,{headers:{...headers,'content-type':'application/json'},data:duplicateEnvelope})).status()).toBe(400)
  expect(await get(campaigns)).toEqual(originalCampaigns)
  const {id:foreignId}=await(await post(campaigns,{name:marker.foreign})).json()
  expect((await post(campaigns+'/'+foreignId+'/items',{name:marker.foreign,description:'',requestId:randomUUID()})).ok()).toBe(true)
  expect((await post(campaign+'/characters',{name:marker.hero,hp:12})).ok()).toBe(true)
  expect((await post(campaign+'/projection',{action:'draft',mode:'map',title:marker.dm})).ok()).toBe(true)
  const second=await download(page.getByRole('button',{name:'Gespeicherten Bauplan herunterladen'}),'gespeichert.json')
  expect(JSON.parse(second.source)).toEqual(manifest)
  for(const value of Object.values(marker))expect(second.source).not.toContain(value)
  const player=await browser.newPage(),screen=await browser.newPage()
  try{
    const {code}=await(await post(campaign+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name:'Testgast'}})).status()).toBe(204)
    const invite=await(await post(campaign+'/projection',{action:'invite'})).json()
    expect((await screen.request.post(origin+'/api/display/join',{headers,data:invite})).ok()).toBe(true)
    const persisted=await download(page.getByRole('button',{name:'Gespeicherten Bauplan herunterladen'}),'nach-beitritt.json')
    expect(persisted.source).toBe(second.source)
    const playerCookie=(await player.context().cookies()).find(c=>c.name==='player')
    expect(playerCookie).toBeDefined()
    for(const privateValue of [code,invite.code,playerCookie!.value,id,name,'Testgast'])expect(persisted.source.includes(privateValue)).toBe(false)
    for(const role of [player,screen]){
      expect((await role.request.get(origin+campaign+'/blueprint')).status()).toBe(401)
      expect((await role.request.post(origin+exports,{headers,data:{source:first.source}})).status()).toBe(401)
      expect((await role.request.post(origin+imports,{headers,data:{...request,requestId:randomUUID()}})).status()).toBe(401)
    }
  }finally{
    await Promise.all([player.close(),screen.close()])
  }
})
