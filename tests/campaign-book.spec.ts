import {expect,test} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Kampagnenbuch blättert in der Chronik und durchsucht nur den eigenen Bestand',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const create=async(name:string)=>'/api/dm/campaigns/'+(await(await post('/api/dm/campaigns',{name})).json()).id
  const title='Buchprobe '+randomUUID().slice(0,6),own=await create(title),foreign=await create('Buch der Nachbarn')
  const chronicle=own+'/chronicle',index=own+'/compendium'
  const marker='Furtprobe'
  async function seed(base:string,tag:string){
    const rows=[
      ['/items',{name:'Lampe '+tag,description:marker}],
      ['/class-profiles',{name:'Hüter '+tag,specialization:marker}],
      ['/npcs',{name:'Botin '+tag,role:marker,note:'Ein synthetischer Eintrag.'}],
      ['/quests',{action:'create',title:'Brücke '+tag,text:marker,status:'open'}]
    ] as const
    for(const [path,data] of rows)expect((await post(base+path,{...data,requestId:randomUUID()})).ok()).toBe(true)
  }
  await seed(own,'Nord')
  await seed(foreign,'Süd')
  for(let i=1;i<=21;i++){
    expect((await post(chronicle,{requestId:randomUUID(),title:'Tag '+String(i).padStart(2,'0'),text:'Synthetische Reiseetappe.'})).ok()).toBe(true)
  }
  const open=async()=>{
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
  }
  await open()
  const journal=page.getByRole('region',{name:'Chronik',exact:true})
  const catalog=page.getByRole('region',{name:'Kompendium',exact:true})
  const newest='Tag 22',entry='Ankunft am synthetischen Ziel.'
  await journal.getByLabel('Titel des Chronikeintrags').fill(newest)
  await journal.getByLabel('Chroniktext').fill(entry)
  await page.route(origin+chronicle,async route=>{
    expect((await route.fetch()).status()).toBe(200)
    await route.abort('connectionreset')
  },{times:1})
  const firstPost=page.waitForRequest(r=>new URL(r.url()).pathname===chronicle&&r.method()==='POST')
  await journal.getByRole('button',{name:'Chronikeintrag speichern'}).click()
  const submitted=(await firstPost).postDataJSON()
  await expect(journal.getByText(/Bestätigung fehlt/)).toBeVisible()
  const adding=page.waitForResponse(r=>new URL(r.url()).pathname===chronicle&&r.request().method()==='POST')
  await journal.getByRole('button',{name:'Chronikeintrag erneut bestätigen'}).click()
  const saved=await adding
  expect(saved.request().postDataJSON()).toEqual(submitted)
  expect(saved.status()).toBe(200)
  const ticket=saved.request().postDataJSON(),receipt=await saved.json()
  expect(await(await post(chronicle,ticket)).json()).toEqual(receipt)
  expect((await post(chronicle,{...ticket,text:'Abweichender Inhalt'})).status()).toBe(409)
  const get=async(path:string)=>(await page.request.get(origin+path)).json()
  const one=await get(chronicle+'?limit=15'),two=await get(chronicle+'?limit=15&before='+one.nextBefore)
  expect(two.nextBefore).toBeNull()
  const entries=[...one.entries,...two.entries]
  expect(entries.map(r=>r.title)).toEqual(Array.from({length:22},(_,i)=>'Tag '+String(22-i).padStart(2,'0')))
  expect(new Set(entries.map(r=>r.id)).size).toBe(22)
  for(let i=1;i<entries.length;i++)expect(entries[i].createdAt).toBeLessThanOrEqual(entries[i-1].createdAt)
  await open()
  await expect(journal.getByText(newest,{exact:true})).toBeVisible()
  await journal.getByRole('button',{name:'Ältere Einträge'}).click()
  await expect(journal.getByText(newest,{exact:true})).toHaveCount(0)
  await journal.getByRole('button',{name:'Neuere Einträge'}).click()
  await expect(journal.getByText(entry,{exact:true})).toBeVisible()
  const matches=[
    {type:'item',label:'Lampe Nord',fields:[['Beschreibung',marker]]},
    {type:'class',label:'Hüter Nord · '+marker,fields:[['Klassenname','Hüter Nord'],['Spezialisierung',marker]]},
    {type:'npc',label:'Botin Nord',fields:[['Rolle',marker],['Notiz','Ein synthetischer Eintrag.']]},
    {type:'quest',label:'Brücke Nord',fields:[['Text',marker],['Status','Offen']]}
  ]
  const q=catalog.getByLabel('Kompendium durchsuchen')
  await q.fill(marker.toLowerCase())
  await catalog.getByRole('button',{name:'Suchen',exact:true}).click()
  for(const match of matches)await expect(catalog.getByText(match.label,{exact:true})).toBeVisible()
  await expect(catalog.getByText(/Süd/)).toHaveCount(0)
  const indexed=await get(index+'?q='+marker)
  expect(indexed.results.map((r:{label:string})=>r.label)).toEqual(['Botin Nord','Brücke Nord','Hüter Nord · '+marker,'Lampe Nord'])
  const foreignResults=await get(foreign+'/compendium?q='+marker)
  expect(foreignResults.results).toHaveLength(4)
  expect(foreignResults.results.every((r:{label:string})=>r.label.includes('Süd'))).toBe(true)
  for(const match of matches){
    await catalog.getByLabel('Inhaltstyp').selectOption(match.type)
    await catalog.getByRole('button',{name:'Suchen',exact:true}).click()
    await expect(catalog.getByText(match.label,{exact:true})).toBeVisible()
    for(const excluded of matches.filter(r=>r!==match))await expect(catalog.getByText(excluded.label,{exact:true})).toHaveCount(0)
    const record=indexed.results.find((r:{type:string})=>r.type===match.type)
    const detailPath=index+'/'+match.type+'/'+record.id
    const opened=page.waitForResponse(r=>r.url()===origin+detailPath&&r.request().method()==='GET')
    await catalog.getByRole('button',{name:match.label+' nachschlagen',exact:true}).click()
    expect((await opened).status()).toBe(200)
    const detail=page.getByRole('region',{name:'Kompendiumdetail',exact:true})
    for(const [key,value] of match.fields){
      await expect(detail.getByText(key,{exact:true})).toBeVisible()
      await expect(detail.locator('dd').filter({hasText:value})).toBeVisible()
    }
    await detail.getByRole('button',{name:'Detail schließen'}).click()
    await expect(detail).toHaveCount(0)
    const foreignRecord=foreignResults.results.find((r:{type:string})=>r.type===match.type)
    expect((await page.request.get(origin+index+'/'+match.type+'/'+foreignRecord.id)).status()).toBe(404)
  }
  const player=await browser.newPage(),display=await browser.newPage()
  try{
    const {code}=await(await post(own+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name:'Testgast'}})).ok()).toBe(true)
    expect((await post(own+'/characters',{name:'Kira',hp:10})).ok()).toBe(true)
    const state=await get(own)
    expect((await post(own+'/members/'+state.members[0].id,{character:state.characters[0].id})).ok()).toBe(true)
    const invite=await(await post(own+'/projection',{action:'invite'})).json()
    expect((await display.request.post(origin+'/api/display/join',{headers,data:invite})).ok()).toBe(true)
    for(const role of [player,display]){
      const details=indexed.results.map((r:{type:string,id:string})=>index+'/'+r.type+'/'+r.id)
      for(const path of [chronicle,index+'?q='+marker,...details])expect((await role.request.get(origin+path)).status()).toBe(401)
      expect((await role.request.post(origin+chronicle,{headers,data:ticket})).status()).toBe(401)
    }
    const publicSheet=await(await player.request.get(origin+'/api/player')).json()
    for(const secret of [entry,marker,...matches.map(m=>m.label)])expect(JSON.stringify(publicSheet).includes(secret)).toBe(false)
  }finally{await Promise.all([player.close(),display.close()])}
})
