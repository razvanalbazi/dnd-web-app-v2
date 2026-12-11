import {test,expect,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Zwei Fähigkeiten teilen einen Pool bei Angriffen, Wiederverbindung und Rast',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(p:Page,path:string,data:object)=>p.request.post(origin+path,{headers,data})
  const name='Runde am Kliff '+randomUUID().slice(0,6)
  const {id}=await(await post(page,'/api/dm/campaigns',{name})).json()
  const prefix='/api/dm/campaigns/'+id
  const dm=(path:string,data:object)=>post(page,prefix+path,data)
  const state=async()=>(await page.request.get(origin+prefix)).json()
  const battle=async()=>(await(await page.request.get(origin+prefix+'/battle')).json()).battle
  const command=async(fields:object)=>expect((await dm('/battle',{requestId:randomUUID(),revision:(await battle()).revision,...fields})).ok()).toBe(true)
  const player=await browser.newPage(),other=await browser.newPage()
  async function assign(p:Page,hero:string){
    expect((await dm('/characters',{name:hero,hp:12})).ok()).toBe(true)
    const {code}=await(await dm('/invite',{})).json()
    expect((await post(p,'/api/player/join',{code,name:hero})).status()).toBe(204)
    const dto=await state()
    const character=dto.characters.find((v:{name:string})=>v.name===hero).id as string
    const member=dto.members.find((v:{name:string})=>v.name===hero).id
    expect((await dm('/members/'+member,{character})).ok()).toBe(true)
    await p.goto(origin+'/player')
    return character
  }
  try{
    const hero=await assign(player,'Talvi')
    await assign(other,'Aru')
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByText('Charakterbogen · Talvi',{exact:true}).click()
    const sheet=page.locator('details').filter({has:page.locator('summary').filter({hasText:'Charakterbogen · Talvi'})}).last()
    await sheet.getByRole('button',{name:'Ressourcenpool ergänzen'}).click()
    await sheet.getByLabel('Poolname').fill('Kliffkraft')
    await sheet.getByLabel('Poolmaximum').fill('2')
    await sheet.getByLabel('Verfügbarer Poolstand').fill('2')
    await sheet.getByLabel('Pool-Erholung').selectOption('long')
    for(const [i,ability] of ['Wellenstoß','Brandung'].entries()){
      await sheet.getByRole('button',{name:'Fähigkeit ergänzen'}).click()
      await sheet.getByLabel('Name der Fähigkeit').nth(i).fill(ability)
      await sheet.getByLabel('Ressourcenquelle').nth(i).selectOption({label:'Kliffkraft'})
    }
    const endpoint=prefix+'/characters/'+hero+'/sheet'
    const save=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST')
    await sheet.getByRole('button',{name:'Bogen speichern'}).click()
    expect((await save).ok()).toBe(true)
    const playerSheet=async(p:Page)=>(await(await p.request.get(origin+'/api/player')).json()).details
    const count=async()=>(await playerSheet(player)).pools[0].remaining
    expect(await count()).toBe(2)
    expect(JSON.stringify(await playerSheet(other))).not.toContain('Kliffkraft')
    expect((await post(other,endpoint,{action:'long',revision:1})).status()).toBe(401)
    expect((await dm('/battle',{action:'start',revision:0,requestId:randomUUID(),heroes:[hero],initiatives:[19,3],enemies:[{name:'Wache',hp:20,armor:25,initiative:3}]})).ok()).toBe(true)
    await command({action:'player-actions',enabled:true})
    const path='/api/player/turn',turn=async()=>(await player.request.get(origin+path)).json()
    const attack=(t:Awaited<ReturnType<typeof turn>>,ability:number)=>({action:'attack',actor:t.actor,revision:t.revision,sheetRevision:t.sheetRevision,target:t.targets[0].id,roll:2,ability,requestId:randomUUID()})
    const ready=await turn()
    expect((await post(other,path,attack(ready,1))).ok()).toBe(false)
    await player.getByLabel('Gegnerziel').selectOption({label:'Wache'})
    await player.getByLabel('Physischer Angriffswurf').fill('2')
    await player.getByLabel('Fähigkeit einsetzen').selectOption('0')
    const result=player.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST')
    await player.getByRole('button',{name:'Angriff senden'}).click()
    const response=await result
    expect(response.ok()).toBe(true)
    const submitted=response.request().postDataJSON()
    expect(submitted.ability).toBe(0)
    expect(await count()).toBe(1)
    expect((await post(player,path,submitted)).ok()).toBe(true)
    expect(await count()).toBe(1)
    const nextRound=async()=>{await command({action:'next'});await command({action:'next'})}
    await nextRound()
    const last=await turn()
    expect(last.abilities.map((v:{remaining:number})=>v.remaining)).toEqual([1,1])
    const requests=[attack(last,0),attack(last,1)]
    const race=await Promise.all(requests.map(ticket=>post(player,path,ticket)))
    expect(race.map(r=>r.status()).sort()).toEqual([200,409])
    expect(await count()).toBe(0)
    expect((await post(player,path,requests[race.findIndex(r=>r.ok())])).ok()).toBe(true)
    await player.reload()
    await expect(player.getByRole('heading',{name:'Talvi'})).toBeVisible()
    expect(await count()).toBe(0)
    await nextRound()
    const empty=await turn(),revision=(await battle()).revision
    for(const i of [0,1])expect((await post(player,path,attack(empty,i))).ok()).toBe(false)
    expect((await battle()).revision).toBe(revision)
    expect((await turn()).phase).toBe('attack')
    await page.reload()
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByText('Charakterbogen · Talvi',{exact:true}).click()
    for(const [label,expected] of [['Kurze Rast',0],['Lange Rast',2]] as const){
      const rest=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST')
      await sheet.getByRole('button',{name:label}).click()
      expect((await rest).ok()).toBe(true)
      expect(await count()).toBe(expected)
    }
    expect((await turn()).abilities.map((v:{remaining:number})=>v.remaining)).toEqual([2,2])
  }finally{
    await Promise.all([player.close(),other.close()])
  }
})
