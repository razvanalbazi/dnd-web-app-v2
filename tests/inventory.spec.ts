import {test,expect,type Page} from '@playwright/test'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('DM vergibt einen Gegenstand einmalig und nur an die gewählte Figur',async({page,browser})=>{
  const origin='http://127.0.0.1:43189'
  const dir=mkdtempSync(join(tmpdir(),'spieltisch-inventar-'))
  const start=()=>spawn(process.execPath,['server/start.ts'],{
    env:{...process.env,PORT:'43189',BUILD_DIR:'.test-dist',DATA_DIR:dir},stdio:'ignore'
  })
  let child=start()
  const players:Page[]=[]
  const stop=async()=>{
    if(child.exitCode!==null||child.signalCode!==null)return
    const ended=once(child,'exit')
    child.kill()
    await ended
  }
  const ready=()=>expect.poll(async()=>{
    try{return (await page.request.get(origin)).status()}catch{return 0}
  }).toBe(200)
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  const itemName='Laterne der Furt'
  try {
    await ready()
    await page.goto(origin+'/dm')
    await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(dir,'dm-key'),'utf8'))
    await page.getByRole('button',{name:'Anmelden'}).click()
    await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
    const createCampaign=async(name:string)=>{
      const response=await post('/api/dm/campaigns',{name})
      expect(response.ok()).toBe(true)
      return '/api/dm/campaigns/'+(await response.json()).id
    }
    const campaign=await createCampaign('Vergabe am Silberbach')
    const foreign=await createCampaign('Fremde Runde')
    const detail=async(path:string)=>(await page.request.get(origin+path)).json()
    expect((await post(foreign+'/characters',{name:'Tanne',hp:12})).ok()).toBe(true)
    const stranger=(await detail(foreign)).characters[0].id
    for(const name of ['Farn','Eibe']){
      expect((await post(campaign+'/characters',{name,hp:13})).ok()).toBe(true)
      const {code}=await(await post(campaign+'/invite',{})).json()
      const player=await browser.newPage({viewport:{width:390,height:844}})
      players.push(player)
      expect((await player.request.post(origin+'/api/player/join',{headers:{origin},data:{code,name}})).status()).toBe(204)
      const state=await detail(campaign)
      const hero=state.characters.find((row:{name:string})=>row.name===name)
      const member=state.members.find((row:{name:string})=>row.name===name)
      expect((await post(campaign+'/members/'+member.id,{character:hero.id})).ok()).toBe(true)
      await player.goto(origin+'/player')
      await expect(player.getByRole('heading',{name,exact:true})).toBeVisible()
    }
    await page.reload()
    await page.getByRole('button',{name:'Vergabe am Silberbach'}).click()
    // An ambiguous failure followed by a definitive rejection must unlock the form.
    const templatePost=()=>page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/items'))
    await page.getByLabel('Gegenstandsname').fill('Verworfener Entwurf')
    await page.route('**/items',route=>route.abort('connectionreset'),{times:1})
    const lost=templatePost()
    await page.getByRole('button',{name:'Vorlage speichern'}).click()
    const original=(await lost).postDataJSON()
    await page.route('**/items',route=>route.fulfill({status:404,body:''}),{times:1})
    const retried=templatePost()
    await page.getByRole('button',{name:'Vorlage erneut bestätigen'}).click()
    expect((await retried).postDataJSON()).toEqual(original)
    await expect(page.getByLabel('Gegenstandsname')).toBeEditable()
    await page.getByLabel('Gegenstandsname').fill(itemName)
    await page.getByLabel('Beschreibung der Vorlage').fill('Ein warmes Licht für die Furt.')
    const templateSent=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/items'))
    await page.getByRole('button',{name:'Vorlage speichern'}).click()
    const template=(await templateSent).postDataJSON()
    expect(template.requestId).not.toBe(original.requestId)
    const select=page.getByLabel('Gegenstand vergeben')
    const option=select.getByRole('option',{name:itemName})
    await expect(option).toHaveCount(1)
    const itemId=(await option.getAttribute('value'))!
    expect((await post(campaign+'/items',template)).ok()).toBe(true)
    expect((await post(campaign+'/items',{...template,name:'Geändert'})).status()).toBe(409)
    expect((await detail(campaign+'/items')).items).toHaveLength(1)
    const foreignList=await detail(foreign+'/items')
    expect(foreignList.items).toEqual([])

    const characterId=(await detail(campaign)).characters.find((h:{name:string})=>h.name==='Farn').id
    await select.selectOption(itemId)
    await page.getByLabel('Empfänger').selectOption(characterId)
    await page.getByLabel('Menge',{exact:true}).fill('2')
    // Simulate loss after the database commit. The visible retry must reuse the original ID.
    await page.route('**/grants',async route=>{
      const response=await route.fetch()
      expect(response.status()).toBe(204)
      await route.abort('connectionreset')
    },{times:1})
    const grantSent=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/grants'))
    await page.getByRole('button',{name:'Gegenstand übergeben'}).click()
    const grant=(await grantSent).postDataJSON()
    const retrySent=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/grants'))
    await page.getByRole('button',{name:'Übergabe erneut bestätigen'}).click()
    expect((await retrySent).postDataJSON()).toEqual(grant)
    const [recipient,other]=players
    await expect(recipient.getByText(itemName,{exact:true})).toBeVisible()
    await expect(recipient.getByText('Menge 2',{exact:true})).toBeVisible()
    expect((await post(campaign+'/grants',grant)).status()).toBe(204)
    expect((await post(campaign+'/grants',{...grant,quantity:3})).status()).toBe(409)
    const invalidRecipient=await post(campaign+'/grants',{...grant,requestId:randomUUID(),characterId:stranger})
    expect(invalidRecipient.status()).toBe(404)
    const invalidTemplate=await post(foreign+'/grants',{...grant,requestId:randomUUID(),characterId:stranger})
    expect(invalidTemplate.status()).toBe(404)
    expect((await other.request.get(origin+campaign+'/items')).status()).toBe(401)
    expect((await other.request.post(origin+campaign+'/grants',{headers:{origin},data:{...grant,requestId:randomUUID()}})).status()).toBe(401)
    expect((await(await other.request.get(origin+'/api/player')).json()).inventory).toEqual([])
    await expect(other.getByText(itemName,{exact:true})).toHaveCount(0)

    await stop()
    child=start()
    await ready()
    await recipient.reload()
    await expect(recipient.getByText(itemName,{exact:true})).toBeVisible()
    await expect(recipient.getByText('Menge 2',{exact:true})).toBeVisible()
    expect((await post(campaign+'/grants',grant)).status()).toBe(204)
    const restored=await(await recipient.request.get(origin+'/api/player')).json()
    expect(restored.inventory).toHaveLength(1)
    expect(restored.inventory[0]).toMatchObject({name:itemName,quantity:2})
  }finally{
    await Promise.all(players.map(p=>p.close()))
    await stop()
  }
})
