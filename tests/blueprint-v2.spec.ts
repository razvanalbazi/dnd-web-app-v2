import {test,expect,type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

async function login(page:Page){
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await page.getByRole('link',{name:'Content Studio',exact:true}).click()
  return new URL(page.url()).origin
}
const imports='/api/dm/blueprints/import'
const campaigns='/api/dm/campaigns'

test('Eigene V2-Gegenstände und ein Rezept reisen per JSON-Datei in eine getrennte Kampagne',async({page,browser},info)=>{
  const origin=await login(page),headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  await page.getByLabel('Bauplanversion').selectOption('2')
  const items=[
    {id:'blauglas',name:'Blauglas',rarity:'uncommon',value:19},
    {id:'sternlinse',name:'Sternlinse',rarity:'rare',value:299}
  ]
  for(const item of items){
    await page.getByLabel('Gegenstandsschlüssel').fill(item.id)
    await page.getByLabel('Name des Gegenstands').fill(item.name)
    await page.getByLabel('Seltenheit').selectOption(item.rarity)
    await page.getByLabel('Basiswert in Gold').fill(String(item.value))
    await page.getByRole('button',{name:'Gegenstand hinzufügen'}).click()
  }
  await page.getByLabel('Rezeptmaterial').selectOption('blauglas')
  await page.getByLabel('Rezepterzeugnis').selectOption('sternlinse')
  await page.getByLabel('Material je Auftrag').fill('3')
  await page.getByLabel('Gebühr je Auftrag').fill('7')
  await page.getByRole('button',{name:'Rezept hinzufügen'}).click()
  const pending=page.waitForEvent('download')
  await page.getByRole('button',{name:'Bauplan herunterladen',exact:true}).click()
  const file=await pending,path=info.outputPath('v2-sternlinse.json')
  await file.saveAs(path)
  const source=readFileSync(path,'utf8')
  const expected={version:2,items,recipes:[{input:'blauglas',output:'sternlinse',quantity:3,fee:7}]}
  expect(JSON.parse(source)).toEqual(expected)
  await page.getByLabel('Bauplandatei').setInputFiles(path)
  await expect(page.getByText('Importvorschau',{exact:true}).first()).toBeVisible()
  await page.getByLabel('Name der neuen Kampagne').fill('Sternwarte')
  const imported=page.waitForResponse(r=>new URL(r.url()).pathname===imports&&r.request().method()==='POST')
  await page.getByRole('button',{name:'Als neue Kampagne anlegen'}).click()
  const res=await imported
  expect(res.ok()).toBe(true)
  const {id}=await res.json(),prefix=campaigns+'/'+id
  const get=async(path:string)=>(await page.request.get(origin+path)).json()
  expect((await get(prefix+'/items')).items).toEqual(items.map(item=>expect.objectContaining({blueprintId:item.id,name:item.name,value:item.value,rarity:item.rarity})))
  expect((await get(prefix+'/shop')).recipes).toMatchObject([{inputName:'Blauglas',outputName:'Sternlinse',inputQuantity:3,fee:7}])
  const replay=await post(imports,res.request().postDataJSON())
  expect(await replay.json()).toEqual({id})
  const {id:foreignId}=await(await post(campaigns,{name:'Nachbarstadt'})).json()
  const foreign=campaigns+'/'+foreignId
  expect((await post(foreign+'/items',{name:'Nur in Nachbarstadt',description:'',requestId:randomUUID()})).ok()).toBe(true)
  expect((await post(prefix+'/characters',{name:'Private Testfigur',hp:8})).ok()).toBe(true)
  expect(await get(prefix+'/blueprint')).toEqual(expected)
  const player=await browser.newPage(),display=await browser.newPage()
  try{
    const {code}=await(await post(foreign+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{name:'Gast',code}})).ok()).toBe(true)
    const screen=await(await post(prefix+'/projection',{action:'invite'})).json()
    expect((await display.request.post(origin+'/api/display/join',{headers,data:screen})).ok()).toBe(true)
    for(const role of [display,player]){
      expect((await role.request.get(origin+prefix+'/blueprint')).status()).toBe(401)
      expect((await role.request.post(origin+imports,{headers,data:{requestId:randomUUID(),name:'Gastimport',source}})).status()).toBe(401)
      expect((await role.request.post(origin+'/api/dm/blueprints/export',{headers,data:{source}})).status()).toBe(401)
    }
  }finally{
    await Promise.all([player.close(),display.close()])
  }
})

test('481 Gegenstände und 962 Rezeptverweise werden atomar und wiederholbar importiert',async({page},info)=>{
  const origin=await login(page),headers={origin}
  const items=Array.from({length:481},(_,n)=>({
    id:'erz-'+String(n).padStart(3,'0'),name:'Erz '+String(n).padStart(3,'0'),rarity:'common',value:n
  }))
  const recipes=items.flatMap((item,n)=>[1,2].map(step=>({
    input:item.id,output:items[(n+step)%items.length].id,quantity:step,fee:n
  })))
  const manifest={version:2,items,recipes}
  const source=JSON.stringify(manifest)
  const payload={source,requestId:randomUUID(),name:'Großer Vorlagenkatalog'}
  const send=(data:object)=>page.request.post(origin+imports,{headers,data})
  const before=performance.now()
  const response=await send(payload)
  const elapsedMs=Math.round(performance.now()-before)
  expect(response.ok()).toBe(true)
  const {id}=await response.json()
  const metrics={items:items.length,recipes:recipes.length,sourceBytes:Buffer.byteLength(source),requestBytes:Buffer.byteLength(JSON.stringify(payload)),elapsedMs}
  await info.attach('Importmessung',{contentType:'application/json',body:JSON.stringify(metrics)})
  console.log('V2-Importmessung',JSON.stringify(metrics))
  const retry=await send(payload)
  expect(await retry.json()).toEqual({id})
  expect((await send({...payload,name:'Anderer Auftrag'})).status()).toBe(409)
  const prefix=origin+campaigns+'/'+id
  const records=(await(await page.request.get(prefix+'/items')).json()).items
  expect(records.map((r:{blueprintId:string})=>r.blueprintId).sort()).toEqual(items.map(i=>i.id))
  const actual=(await(await page.request.get(prefix+'/shop')).json()).recipes
  const refs=(rows:{inputName:string,outputName:string,inputQuantity:number,fee:number}[])=>rows.map(r=>[r.inputName,r.outputName,r.inputQuantity,r.fee].join('/')).sort()
  const names=new Map(items.map(item=>[item.id,item.name]))
  expect(refs(actual)).toEqual(refs(recipes.map(r=>({inputName:names.get(r.input)!,outputName:names.get(r.output)!,inputQuantity:r.quantity,fee:r.fee}))))
  const beforeInvalid=await(await page.request.get(origin+campaigns)).json()
  const first=items[0],last=items[items.length-1]
  const single={version:2,recipes:[]}
  const bad=[
    {...single,items:[first,{...last,id:first.id}]},
    {...single,items:[{...first,id:'erz/0'}]},
    {...single,items:[{...first,value:100000}]},
    {...single,items:[{...first,value:0.5}]},
    {...single,items:[{...first,rarity:'mythisch'}]},
    {...single,items:[{...first,privat:'Geheimer Testmarker'}]},
    {...manifest,recipes:[...recipes,{input:last.id,output:'unbekannt',quantity:1,fee:0}]},
    {...manifest,recipes:[...recipes,recipes[0]]},
    {...manifest,items:Array.from({length:513},(_,n)=>({...first,id:'probe-'+n,name:'Probe '+n})),recipes:[]},
    {...manifest,recipes:items.flatMap((item,n)=>[1,2,3].map(step=>({input:item.id,output:items[(n+step)%items.length].id,quantity:1,fee:0}))).slice(0,1025)}
  ]
  for(const body of bad){
    const result=await send({...payload,source:JSON.stringify(body),requestId:randomUUID()})
    expect(result.status()).toBe(400)
  }
  const oversized=source+' '.repeat(256*1024-Buffer.byteLength(source)+1)
  expect([400,413]).toContain((await send({...payload,source:oversized,requestId:randomUUID()})).status())
  expect(await(await page.request.get(origin+campaigns)).json()).toEqual(beforeInvalid)
})
