import {expect,test} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Private Zustände verändern die Zielrüstung für DM und Spieler bis zum Entfernen',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const name='Rüstungsprobe '+randomUUID().slice(0,6)
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const {id}=await(await post('/api/dm/campaigns',{name})).json()
  const prefix='/api/dm/campaigns/'+id,battlePath=prefix+'/battle'
  const battle=async()=>(await(await page.request.get(origin+battlePath)).json()).battle
  const command=async(data:object)=>post(battlePath,{revision:(await battle()).revision,requestId:randomUUID(),...data})
  const run=async(data:object)=>expect((await command(data)).ok()).toBe(true)
  const player=await browser.newPage(),display=await browser.newPage()
  try{
    expect((await post(prefix+'/characters',{name:'Mira',hp:10})).ok()).toBe(true)
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{name:'Gast',code}})).ok()).toBe(true)
    const details=await(await page.request.get(origin+prefix)).json(),hero=details.characters[0].id
    expect((await post(prefix+'/members/'+details.members[0].id,{character:hero})).ok()).toBe(true)
    expect((await post(battlePath,{action:'start',revision:0,requestId:randomUUID(),heroes:[hero],initiatives:[18,2],enemies:[{name:'Hüter',hp:20,armor:18,initiative:2}]})).ok()).toBe(true)
    const target=(await battle()).fighters.find((f:{name:string})=>f.name==='Hüter').id
    await run({action:'player-actions',enabled:true})
    const neutral='Neutrale DM-Notiz',marked='Verborgene Rüstungslücke',reinforced='Geheime Verstärkung'
    await run({action:'condition-add',target,condition:neutral})
    for(const armorDelta of [-6,6,0.5]){
      const revision=(await battle()).revision
      expect((await command({action:'condition-add',target,condition:'Ungültiger Zustand',armorDelta})).ok()).toBe(false)
      expect((await battle()).revision).toBe(revision)
    }
    const dmAttack=async(roll:number,modifier:number,hit:boolean)=>{
      await run({action:'attack',target,roll,modifier})
      expect((await battle()).playerAttack.hit).toBe(hit)
    }
    await dmAttack(17,0,false)
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByText('Zustände',{exact:true}).click()
    await page.getByLabel('Teilnehmer für Zustand').selectOption(target)
    await page.getByLabel('Zustandsname').fill(marked)
    await page.getByLabel('Rüstungsklassenänderung').fill('-5')
    const observe=()=>page.waitForResponse(r=>new URL(r.url()).pathname===battlePath&&r.request().method()==='POST')
    const added=observe()
    await page.getByRole('button',{name:'Zustand hinzufügen'}).click()
    expect((await added).ok()).toBe(true)
    await page.getByLabel('Ziel',{exact:true}).selectOption(target)
    await page.getByLabel('Physischer Angriffswurf').fill('13')
    const attack=observe()
    await page.getByRole('button',{name:'Angriff auswerten'}).click()
    expect((await attack).ok()).toBe(true)
    expect((await battle()).playerAttack.hit).toBe(true)
    await dmAttack(12,0,false)
    await dmAttack(1,20,false)
    const freshTurn=async()=>{await run({action:'next'});await run({action:'next'})}
    await freshTurn()
    await player.goto(origin+'/player')
    const turn=async()=>(await player.request.get(origin+'/api/player/turn')).json()
    const publicTurn=await turn()
    expect(publicTurn.targets).toEqual([{id:target,name:'Hüter'}])
    expect(Object.keys(publicTurn).sort()).toEqual(['abilities','actor','modifier','phase','revision','sheetRevision','targets'].sort())
    await player.getByLabel('Gegnerziel').selectOption(target)
    await player.getByLabel('Physischer Angriffswurf').fill('13')
    const sent=player.waitForResponse(r=>new URL(r.url()).pathname==='/api/player/turn'&&r.request().method()==='POST')
    await player.getByRole('button',{name:'Angriff senden'}).click()
    expect(await(await sent).json()).toEqual({phase:'damage',actor:hero,revision:(await battle()).revision,pendingTarget:{id:target,name:'Hüter'}})
    const frames:unknown[]=[]
    const cdp=await display.context().newCDPSession(display)
    await cdp.send('Network.enable')
    cdp.on('Network.eventSourceMessageReceived',e=>{if(e.eventName==='message')frames.push(JSON.parse(e.data))})
    const screen=await(await post(prefix+'/projection',{action:'invite'})).json()
    await display.goto(origin+'/display#'+screen.code)
    await expect.poll(()=>frames.length).toBeGreaterThan(0)
    expect(frames[0]).toEqual({black:true})
    for(const action of ['draft','publish'])expect((await post(prefix+'/projection',{action,mode:'map',title:'Furt'})).ok()).toBe(true)
    await expect.poll(()=>frames.at(-1)).toEqual({black:0,published:'Furt',mode:'map',grid:48})
    const sheet=await(await player.request.get(origin+'/api/player')).json()
    const snapshot=JSON.stringify([publicTurn,sheet,frames])
    for(const secret of [neutral,marked,'armorDelta','conditionArmor','"armor"',reinforced])expect(snapshot.includes(secret)).toBe(false)
    expect((await player.request.get(origin+battlePath)).status()).toBe(401)
    expect((await display.request.get(origin+battlePath)).status()).toBe(401)
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByText('Zustände',{exact:true}).click()
    const removed=observe()
    await page.getByRole('button',{name:marked+' bei Hüter entfernen'}).click()
    expect((await removed).ok()).toBe(true)
    const attackAsPlayer=async(roll:number,hit:boolean)=>{
      await freshTurn()
      const t=await turn()
      const reply=await player.request.post(origin+'/api/player/turn',{headers,data:{action:'attack',actor:t.actor,target,revision:t.revision,sheetRevision:t.sheetRevision,roll,requestId:randomUUID()}})
      expect(reply.ok()).toBe(true)
      expect((await reply.json()).phase).toBe(hit?'damage':'done')
      expect((await battle()).playerAttack.hit).toBe(hit)
    }
    await attackAsPlayer(13,false)
    await attackAsPlayer(18,true)
    await run({action:'condition-add',target,condition:reinforced,armorDelta:5})
    await attackAsPlayer(19,false)
    await attackAsPlayer(20,true)
    await dmAttack(20,-20,true)
    await run({action:'condition-remove',target,condition:reinforced})
    await dmAttack(18,0,true)
    expect((await battle()).fighters.find((f:{id:string})=>f.id===target).conditions).toEqual([neutral])
  }finally{await Promise.all([player.close(),display.close()])}
})
