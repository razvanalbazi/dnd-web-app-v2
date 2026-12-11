import {expect,test} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Private NSC bleiben revisionssicher im Verzeichnis ihrer Kampagne',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const make=async(name:string)=>'/api/dm/campaigns/'+(await(await post('/api/dm/campaigns',{name})).json()).id
  const title='NSC-Probe '+randomUUID().slice(0,6),own=await make(title),foreign=await make('Fremdes Archiv')
  const path=own+'/npcs',otherPath=foreign+'/npcs'
  const directory=async(path:string)=>(await(await page.request.get(origin+path)).json()).npcs
  const name='Synthetische Botin',role='Vertraute',note='Synthetische private DM-Notiz',updated='Geheime zweite Fassung'
  const open=async()=>{
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByRole('link',{name:'NSC-Verzeichnis',exact:true}).click()
  }
  await open()
  await page.getByLabel('NSC-Name').fill(name)
  await page.getByLabel('NSC-Rolle').fill(role)
  await page.getByLabel('DM-Notiz').fill(note)
  const response=()=>page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST')
  const creating=response()
  await page.getByRole('button',{name:'NSC anlegen'}).click()
  const created=await creating
  expect(created.status()).toBe(200)
  const createTicket=created.request().postDataJSON(),receipt=await created.json(),id=receipt.id
  expect(receipt.revision).toBe(1)
  await page.getByRole('button',{name:name+' bearbeiten'}).click()
  await page.getByLabel('DM-Notiz').fill(updated)
  const updating=response()
  await page.getByRole('button',{name:'NSC speichern'}).click()
  const saved=await updating
  expect(saved.status()).toBe(200)
  const ticket=saved.request().postDataJSON(),second=await saved.json()
  expect(second).toEqual({id,revision:2})
  expect(await(await post(path,createTicket)).json()).toEqual(receipt)
  expect(await(await post(path,ticket)).json()).toEqual(second)
  expect((await post(path,{...ticket,note:'Abweichender Beleg'})).status()).toBe(409)
  expect(await directory(path)).toEqual([{id,name,role,note:updated,revision:2}])
  expect(await directory(otherPath)).toEqual([])
  expect((await post(otherPath,{...ticket,requestId:randomUUID(),revision:2})).status()).toBe(404)
  await open()
  await page.getByRole('button',{name:name+' bearbeiten'}).click()
  await expect(page.getByLabel('DM-Notiz')).toHaveValue(updated)
  const remote='Zweite DM-Sitzung',local='Lokaler nicht gespeicherter Entwurf'
  expect((await post(path,{...ticket,revision:2,note:remote,requestId:randomUUID()})).ok()).toBe(true)
  await page.getByLabel('DM-Notiz').fill(local)
  const conflicting=response()
  await page.getByRole('button',{name:'NSC speichern'}).click()
  expect((await conflicting).status()).toBe(409)
  await expect(page.getByLabel('DM-Notiz')).toHaveValue(local)
  await page.getByRole('button',{name:'Aktuellen Stand laden'}).click()
  await expect(page.getByLabel('DM-Notiz')).toHaveValue(remote)
  expect(await directory(path)).toEqual([{id,name,role,note:remote,revision:3}])
  const player=await browser.newPage(),display=await browser.newPage()
  try{
    const {code}=await(await post(own+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{name:'Gast',code}})).ok()).toBe(true)
    expect((await post(own+'/characters',{name:'Lina',hp:12})).ok()).toBe(true)
    const state=await(await page.request.get(origin+own)).json()
    expect((await post(own+'/members/'+state.members[0].id,{character:state.characters[0].id})).ok()).toBe(true)
    await player.goto(origin+'/player')
    await expect(player.getByRole('heading',{name:'Lina'})).toBeVisible()
    const screen=await(await post(own+'/projection',{action:'invite'})).json()
    const cdp=await display.context().newCDPSession(display)
    const frames:unknown[]=[]
    await cdp.send('Network.enable')
    cdp.on('Network.eventSourceMessageReceived',e=>{if(e.eventName==='message')frames.push(JSON.parse(e.data))})
    await display.goto(origin+'/display#'+screen.code)
    await expect.poll(()=>frames.length).toBeGreaterThan(0)
    for(const action of ['draft','publish'])expect((await post(own+'/projection',{action,mode:'map',title:'Öffentliche Furt'})).ok()).toBe(true)
    await expect.poll(()=>frames.at(-1)).toEqual({black:0,mode:'map',published:'Öffentliche Furt',grid:48})
    for(const p of [player,display]){
      expect((await p.request.get(origin+path)).status()).toBe(401)
      expect((await p.request.post(origin+path,{headers,data:createTicket})).status()).toBe(401)
    }
    const publicData=JSON.stringify([frames,await(await player.request.get(origin+'/api/player')).json(),await(await player.request.get(origin+'/api/player/turn')).json(),await player.locator('main').innerText()])
    for(const value of [id,name,role,note,updated,remote,local])expect(publicData.includes(value)).toBe(false)
  }finally{await Promise.all([player.close(),display.close()])}
})

test('Verlorene NSC-Antwort nach Neuladen per Beleg prüfen',async({page})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,title='Belegprüfung '+randomUUID().slice(0,8)
  const {id}=await(await page.request.post(origin+'/api/dm/campaigns',{headers:{origin},data:{name:title}})).json()
  const path='/api/dm/campaigns/'+id+'/npcs'
  const key='spieltisch.npcs.pending.'+id
  const visit=async()=>{
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByRole('link',{name:'NSC-Verzeichnis',exact:true}).click()
  }
  const posts:string[]=[]
  page.on('request',r=>{if(new URL(r.url()).pathname===path&&r.method()==='POST')posts.push(r.postDataJSON().requestId)})
  await visit()
  const name='Vertraute am Pass',role='Synthetische Botin',note='Private Notiz '+randomUUID()
  await page.getByLabel('NSC-Name').fill(name)
  await page.getByLabel('NSC-Rolle').fill(role)
  await page.getByLabel('DM-Notiz').fill(note)
  await page.route(origin+path,async route=>{
    const committed=await route.fetch()
    expect(committed.status()).toBe(200)
    await route.abort('connectionreset')
  },{times:1})
  await page.getByRole('button',{name:'NSC anlegen'}).click()
  await expect(page.getByText(/Bestätigung fehlt/)).toBeVisible()
  expect(posts).toHaveLength(1)
  const receipt=await page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!),key)
  expect(receipt).toEqual({requestId:posts[0],fingerprint:expect.stringMatching(/^[a-f0-9]{64}$/)})
  const contents=await page.evaluate(()=>JSON.stringify(sessionStorage))
  for(const text of [name,role,note])expect(contents.includes(text)).toBe(false)
  await visit()
  for(const label of ['NSC-Name','NSC-Rolle','DM-Notiz'])await expect(page.getByLabel(label)).toHaveValue('')
  await page.getByLabel('NSC-Name').fill('Andere Eingabe')
  await page.getByRole('button',{name:'NSC erneut bestätigen'}).click()
  await expect(page.getByText(/stimmen nicht mit dem offenen Vorgang überein/)).toBeVisible()
  const checked=page.waitForResponse(r=>r.url()===origin+path+'/requests/'+posts[0]&&r.request().method()==='GET')
  await page.getByRole('button',{name:'Speicherstand prüfen'}).click()
  expect((await checked).status()).toBe(200)
  await expect(page.getByText('Speicherung bestätigt.')).toBeVisible()
  expect(posts).toHaveLength(1)
  expect(await page.evaluate(key=>sessionStorage.getItem(key),key)).toBeNull()
  const rows=async()=>(await(await page.request.get(origin+path)).json()).npcs
  expect(await rows()).toEqual([{id:expect.any(String),name,role,note,revision:1}])
  await page.getByLabel('NSC-Name').fill('Zweiter Eintrag')
  await page.getByRole('button',{name:'NSC anlegen'}).click()
  await expect(page.getByRole('button',{name:'Zweiter Eintrag bearbeiten'})).toBeVisible()
  expect(posts).toHaveLength(2)
  expect(posts[1]).not.toBe(posts[0])
  expect(await rows()).toHaveLength(2)
})
