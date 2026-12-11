import {test,expect,type APIRequestContext,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

type Campaign = {characters:{id:string,name:string,details:{abilities:{remaining:number}[]}}[],members:{id:string,name:string}[]}
type Fighter = {id:string,name:string,hp:number}
type Battle = {fighters:Fighter[],turn:number,revision:number,log:string[]}

test('Fünf zugewiesene Figuren, zwei Gegner und ein serverbestätigter Spielerzug',async({page,browser})=>{
  const players:Page[]=[]
  const names=['Farn','Moos','Eibe','Erle','Esche']
  const memberIds:string[]=[]
  const privateNote='Verborgene Schwachstelle'
  await page.setViewportSize({width:1180,height:820})
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const post=(client:APIRequestContext,path:string,data:object)=>client.post(origin+path,{headers:{origin},data})
  const campaignResponse=await post(page.request,'/api/dm/campaigns',{name:'Sieben an der Furt'})
  expect(campaignResponse.ok()).toBe(true)
  const {id}=await campaignResponse.json()
  const campaignPath='/api/dm/campaigns/'+id
  const dmPost=async(path:string,data:object)=>{
    const response=await post(page.request,campaignPath+path,data)
    expect(response.ok()).toBe(true)
    return response
  }
  const campaign=async():Promise<Campaign>=>(await page.request.get(campaignPath)).json()
  const battle=async():Promise<Battle>=>(await(await page.request.get(campaignPath+'/battle')).json()).battle
  const command=async(data:object)=>dmPost('/battle',{revision:(await battle()).revision,requestId:randomUUID(),...data})
  try {
    for(const name of names)await dmPost('/characters',{name,hp:20})
    const heroes=(await campaign()).characters
    const first=heroes.find(hero=>hero.name===names[0])!
    await dmPost('/characters/'+first.id+'/sheet',{
      action:'edit',revision:0,
      scores:{'Stärke':16,'Geschicklichkeit':16,'Konstitution':12,'Intelligenz':10,'Weisheit':10,'Charisma':10},
      abilities:[{name:'Furtstoß',description:'Ein konzentrierter Angriff.',maximum:2,remaining:2,recovery:'short',attackBonus:2}]
    })
    for(const name of names) {
      const player=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
      players.push(player)
      const {code}=await(await dmPost('/invite',{})).json()
      const joined=await post(player.request,'/api/player/join',{code,name:'Gast '+name})
      expect(joined.status()).toBe(204)
      const member=(await campaign()).members.find(m=>m.name==='Gast '+name)!
      memberIds.push(member.id)
      await dmPost('/members/'+member.id,{character:heroes.find(h=>h.name===name)!.id})
      await player.goto(origin+'/player')
      await expect(player.getByRole('heading',{name,exact:true})).toBeVisible()
    }
    const enemies=[{name:'Hüter',hp:24,armor:15,initiative:13},{name:'Späher',hp:17,armor:12,initiative:7}]
    await dmPost('/battle',{
      action:'start',revision:0,requestId:randomUUID(),heroes:names.map(name=>heroes.find(h=>h.name===name)!.id),
      initiatives:[19,17,14,11,4,...enemies.map(e=>e.initiative)],enemies
    })
    const started=await battle()
    expect(started.fighters.map(f=>f.name)).toEqual(['Farn','Moos','Eibe','Hüter','Erle','Späher','Esche'])
    const enemy=started.fighters.find(f=>f.name==='Hüter')!
    await command({action:'condition-add',target:enemy.id,condition:privateNote})
    await page.reload()
    await page.getByRole('button',{name:'Sieben an der Furt'}).click()
    await expect(page.getByText('Runde 1 · Farn am Zug')).toBeVisible()
    const active=players[0],other=players[1]
    const endpoint='/api/player/turn'
    const turn=async(player:Page)=>(await player.request.get(origin+endpoint)).json()
    const rejected=async(player:Page,data:object)=>{
      const response=await post(player.request,endpoint,data)
      expect(response.status()).toBeGreaterThanOrEqual(400)
      expect(response.status()).toBeLessThan(500)
    }
    expect((await turn(active)).phase).not.toBe('attack')
    await command({action:'player-actions',enabled:true})
    const ready=await turn(active)
    expect(ready.phase).toBe('attack')
    expect(ready.modifier).toBe(3)
    expect(ready.targets.map((t:{name:string})=>t.name).sort()).toEqual(['Hüter','Späher'])
    for(const t of ready.targets)expect(Object.keys(t).sort()).toEqual(['id','name'])
    expect(JSON.stringify(ready)).not.toContain(privateNote)
    for(const waiting of players.slice(1)) {
      const dto=await turn(waiting)
      expect(dto.phase).not.toBe('attack')
      expect(JSON.stringify(dto)).not.toContain(enemy.name)
      expect(JSON.stringify(dto)).not.toContain(privateNote)
      expect((await waiting.request.get(origin+campaignPath+'/battle')).status()).toBe(401)
    }
    const attack={
      action:'attack',actor:ready.actor,revision:ready.revision,sheetRevision:ready.sheetRevision,
      requestId:randomUUID(),target:enemy.id,roll:10,ability:0
    }
    const otherHero=heroes.find(h=>h.name===names[1])!
    await rejected(active,{...attack,modifier:99})
    await rejected(other,attack)
    await rejected(other,{...attack,actor:otherHero.id,requestId:randomUUID()})
    await rejected(active,{...attack,requestId:randomUUID(),actor:heroes.find(h=>h.name==='Moos')!.id})
    await rejected(active,{...attack,requestId:randomUUID(),target:first.id})
    expect((await battle()).revision).toBe(ready.revision)

    const resource=async()=>(await campaign()).characters.find(h=>h.id===first.id)!.details.abilities[0].remaining
    expect(await resource()).toBe(2)
    await active.getByLabel('Gegnerziel').selectOption({label:enemy.name})
    await active.getByLabel('Physischer Angriffswurf').fill('10')
    const abilitySelect=active.getByLabel('Fähigkeit einsetzen')
    const abilityValue=await abilitySelect.getByRole('option',{name:/Furtstoß/}).getAttribute('value')
    expect(abilityValue).not.toBeNull()
    await abilitySelect.selectOption(abilityValue!)
    const capture=()=>active.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname===endpoint)
    const attackSent=capture()
    await active.getByRole('button',{name:'Angriff senden'}).click()
    const submitted=(await attackSent).postDataJSON()
    await expect(active.getByLabel('Physisch gewürfelter Schaden')).toBeVisible()
    // The physical 10 reaches AC 15 only with Strength +3 and the stored ability bonus +2.
    expect((await turn(active)).phase).toBe('damage')
    expect(await resource()).toBe(1)
    const afterAttack=await battle()
    expect((await post(active.request,endpoint,submitted)).status()).toBe(200)
    expect(await resource()).toBe(1)
    expect((await battle()).revision).toBe(afterAttack.revision)

    await active.reload()
    await active.getByLabel('Physisch gewürfelter Schaden').fill('4')
    const damageSent=capture()
    await active.getByRole('button',{name:'Schaden senden'}).click()
    const damage=(await damageSent).postDataJSON()
    await expect.poll(async()=>(await battle()).fighters.find(f=>f.id===enemy.id)?.hp).toBe(20)
    const afterDamage=await battle()
    expect((await post(active.request,endpoint,damage)).status()).toBe(200)
    expect((await battle()).revision).toBe(afterDamage.revision)
    expect((await battle()).fighters.find(f=>f.id===enemy.id)?.hp).toBe(20)
    await rejected(active,{...submitted,requestId:randomUUID(),revision:afterDamage.revision})
    expect(await resource()).toBe(1)
    await command({action:'next'})
    expect((await turn(active)).phase).not.toBe('attack')
    expect((await turn(other)).phase).toBe('attack')
    const beforePause=await turn(other)
    await command({action:'player-actions',enabled:false})
    await rejected(other,{action:'attack',actor:beforePause.actor,revision:(await battle()).revision,sheetRevision:beforePause.sheetRevision,requestId:randomUUID(),target:enemy.id,roll:20})
    expect((await turn(other)).phase).not.toBe('attack')
    await command({action:'player-actions',enabled:true})
    const next=await turn(other)
    await dmPost('/members/'+memberIds[1]+'/revoke',{})
    expect((await other.request.get(origin+endpoint)).status()).toBe(401)
    await rejected(other,{action:'attack',actor:next.actor,revision:next.revision,sheetRevision:next.sheetRevision,requestId:randomUUID(),target:enemy.id,roll:20})
    await active.reload()
    await expect(active.getByRole('heading',{name:'Farn',exact:true})).toBeVisible()
    await expect(active.getByText(privateNote)).toHaveCount(0)
  } finally {
    await Promise.all(players.map(p=>p.close()))
  }
})
