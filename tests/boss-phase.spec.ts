import {expect,test} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Beide Schadenswege lösen eine private Bossphase genau einmal aus',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin},title='Phasenprobe '+randomUUID().slice(0,6)
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const {id}=await(await post('/api/dm/campaigns',{name:title})).json(),base='/api/dm/campaigns/'+id,path=base+'/battle'
  const battle=async()=>(await(await page.request.get(origin+path)).json()).battle
  const command=async(fields:object)=>post(path,{...fields,revision:(await battle()).revision,requestId:randomUUID()})
  expect((await post(base+'/characters',{name:'Silva',hp:18})).ok()).toBe(true)
  const player=await browser.newPage(),display=await browser.newPage()
  const foes=['Torwache','Wegwache'],phases=['Synthetischer Nachtwall','Synthetischer Morgenwall']
  try{
    const {code}=await(await post(base+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name:'Gast'}})).ok()).toBe(true)
    const dto=await(await page.request.get(origin+base)).json()
    expect((await post(base+'/members/'+dto.members[0].id,{character:dto.characters[0].id})).ok()).toBe(true)
    await player.goto(origin+'/player')
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByLabel('Initiative Held 1').fill('19')
    await page.getByRole('button',{name:'Gegner hinzufügen'}).click()
    for(const [i,name] of foes.entries()){
      const suffix=i===0?'':' 2'
      const field=(label:string)=>page.getByLabel(label+suffix,{exact:true})
      await field('Gegnername').fill(name)
      await field('Gegner-LP').fill('10')
      await field('Gegner-Rüstungsklasse').fill('13')
      await field('Bossphase konfigurieren').check()
      await field('Phasenname').fill(phases[i])
      await field('LP-Schwelle').fill('6')
      await field('RK-Änderung der Phase').fill('3')
    }
    const click=async(button:string)=>{
      const result=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST')
      await page.getByRole('button',{name:button,exact:true}).click()
      const res=await result
      expect(res.ok()).toBe(true)
      return res.request().postDataJSON()
    }
    await click('Begegnung beginnen')
    const foe=async(name:string)=>(await battle()).fighters.find((f:{name:string})=>f.name===name)
    const first=(await foe(foes[0])).id
    await page.getByLabel('Ziel',{exact:true}).selectOption(first)
    async function dmDamage(amount:number){
      await page.getByLabel('Physischer Angriffswurf').fill('20')
      await click('Angriff auswerten')
      await page.getByLabel('Physisch gewürfelter Schaden').fill(String(amount))
      return click('Schaden anwenden')
    }
    await dmDamage(3)
    expect(await foe(foes[0])).toMatchObject({hp:7,bossPhase:{active:false,triggered:false}})
    const damage=await dmDamage(1)
    expect(await foe(foes[0])).toMatchObject({hp:6,bossPhase:{active:true,triggered:true}})
    const activated=await battle()
    expect((await post(path,damage)).status()).toBe(200)
    expect(await battle()).toEqual(activated)
    expect((await post(path,{...damage,requestId:randomUUID()})).status()).toBe(409)
    await page.getByLabel('Physischer Angriffswurf').fill('13')
    await click('Angriff auswerten')
    expect((await battle()).playerAttack.hit).toBe(false)
    await page.getByText('Bossphasen',{exact:true}).click()
    const disable=page.getByRole('button',{name:'Bossphase deaktivieren',exact:true})
    const reason='Synthetische DM-Korrektur'
    await disable.locator('xpath=ancestor::form[1]').getByLabel('Grund der Phasenkorrektur').fill(reason)
    const override=await click('Bossphase deaktivieren')
    expect((await post(path,override)).status()).toBe(200)
    expect((await player.request.post(origin+path,{headers,data:override})).status()).toBe(401)
    await dmDamage(1)
    expect(await foe(foes[0])).toMatchObject({hp:5,bossPhase:{active:false,triggered:true}})
    expect((await command({action:'player-actions',enabled:true})).ok()).toBe(true)
    for(let i=0;i<3;i++)expect((await command({action:'next'})).ok()).toBe(true)
    await player.getByLabel('Gegnerziel').selectOption({label:foes[1]})
    await player.getByLabel('Physischer Angriffswurf').fill('13')
    await player.getByRole('button',{name:'Angriff senden'}).click()
    await player.getByLabel('Physisch gewürfelter Schaden').fill('4')
    const playerPath='/api/player/turn'
    const pending=player.waitForResponse(r=>new URL(r.url()).pathname===playerPath&&r.request().method()==='POST')
    await player.getByRole('button',{name:'Schaden senden'}).click()
    const spent=await pending
    expect(spent.ok()).toBe(true)
    expect(await foe(foes[1])).toMatchObject({hp:6,bossPhase:{active:true,triggered:true}})
    const replay=await player.request.post(origin+playerPath,{headers,data:spent.request().postDataJSON()})
    expect(replay.ok()).toBe(true)
    expect((await foe(foes[1])).hp).toBe(6)
    const frames:unknown[]=[]
    const cdp=await display.context().newCDPSession(display)
    await cdp.send('Network.enable')
    cdp.on('Network.eventSourceMessageReceived',e=>{if(e.eventName==='message')frames.push(JSON.parse(e.data))})
    const invite=await(await post(base+'/projection',{action:'invite'})).json()
    await display.goto(origin+'/display#'+invite.code)
    await expect.poll(()=>frames.length).toBeGreaterThan(0)
    expect(frames[0]).toEqual({black:true})
    expect((await display.request.get(origin+path)).status()).toBe(401)
    for(let i=0;i<3;i++)expect((await command({action:'next'})).ok()).toBe(true)
    const ready=await(await player.request.get(origin+playerPath)).json()
    for(const target of ready.targets)expect(Object.keys(target).sort()).toEqual(['id','name'])
    const publicData=JSON.stringify([ready,await replay.json(),await(await player.request.get(origin+'/api/player')).json(),frames])
    for(const value of [...phases,reason,'bossPhase','armorDelta','threshold','triggered'])expect(publicData.includes(value)).toBe(false)
  }finally{await Promise.all([player.close(),display.close()])}
})

test('Voll besetzte Begegnung akzeptiert zwölf konfigurierte Bossphasen',async({request,baseURL})=>{
  const headers={origin:baseURL!}
  const post=(path:string,data:object)=>request.post(path,{headers,data})
  const key=readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8')
  expect((await post('/api/login',{key})).status()).toBe(204)
  const {id}=await(await post('/api/dm/campaigns',{name:'Große Begegnung'})).json()
  const path='/api/dm/campaigns/'+id
  for(let i=0;i<12;i++)expect((await post(path+'/characters',{name:'Held '+i,hp:20})).status()).toBe(204)
  const heroes=(await(await request.get(path)).json()).characters.map((h:{id:string})=>h.id)
  const enemies=Array.from({length:12},()=>({name:'界'.repeat(100),hp:100,armor:15,initiative:2,portrait:'wanderer',
    bossPhase:{name:'界'.repeat(48),threshold:50,armorDelta:3}}))
  const body={requestId:randomUUID(),action:'start',revision:0,heroes,heroPortraits:heroes.map(()=>'wanderer'),
    enemies,initiatives:[...heroes.map(()=>10),...enemies.map(e=>e.initiative)]}
  expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(4096)
  const result=await post(path+'/battle',body)
  expect(result.status()).toBe(200)
  expect((await result.json()).battle.fighters).toHaveLength(24)
})
