import {expect,test,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Klassenvorlagen bleiben kampagnenbezogen und ergänzen den freien Klassennamen',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const campaign=async(name:string)=>'/api/dm/campaigns/'+(await(await post('/api/dm/campaigns',{name})).json()).id
  const own=await campaign('Hof der Klassen'),foreign=await campaign('Fremder Hof')
  async function assigned(p:Page,prefix:string,name:string){
    expect((await post(prefix+'/characters',{name,hp:9,archetype:'Freier Pfad',level:2})).ok()).toBe(true)
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{name,code}})).ok()).toBe(true)
    const state=await(await page.request.get(origin+prefix)).json()
    const id=state.characters.find((row:{name:string})=>row.name===name).id as string
    const member=state.members.find((row:{name:string})=>row.name===name).id
    expect((await post(prefix+'/members/'+member,{character:id})).ok()).toBe(true)
    await p.goto(origin+'/player')
    await expect(p.getByText('Freier Pfad · Stufe 2')).toBeVisible()
    return id
  }
  const player=await browser.newPage(),other=await browser.newPage(),outsider=await browser.newPage()
  try{
    const actor=await assigned(player,own,'Malea')
    await assigned(other,own,'Noro')
    const stranger=await assigned(outsider,foreign,'Werin')
    await page.reload()
    await page.getByRole('button',{name:'Hof der Klassen',exact:true}).click()
    const path=own+'/class-profiles'
    const selected='Wolkenleser',specialization='Nordhimmel'
    await page.getByLabel('Klassenname',{exact:true}).fill(selected)
    await page.getByLabel('Spezialisierung',{exact:true}).fill(specialization)
    await page.getByText('Rüstungsmerkmale konfigurieren',{exact:true}).click()
    await page.getByLabel('Klassenmerkmal · Name',{exact:true}).fill('Wolkenmantel')
    await page.getByLabel('Klassenmerkmal · ab Stufe',{exact:true}).fill('3')
    await page.getByLabel('Klassenmerkmal · RK-Bonus',{exact:true}).fill('2')
    await page.getByLabel('Spezialisierungsmerkmal · Name',{exact:true}).fill('Polarwacht')
    await page.getByLabel('Spezialisierungsmerkmal · ab Stufe',{exact:true}).fill('5')
    const creation=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST')
    await page.getByRole('button',{name:'Klassenvorlage anlegen'}).click()
    const created=await creation
    expect(created.ok()).toBe(true)
    const ticket=created.request().postDataJSON()
    expect((await post(path,{...ticket,requestId:randomUUID(),specialization:''})).status()).toBe(400)
    expect((await post(path,{...ticket,requestId:randomUUID(),features:{class:{name:'Ungültig',armor:6,level:1}}})).status()).toBe(400)
    expect((await post(path,{...ticket,features:{...ticket.features,class:{...ticket.features.class,armor:1}}})).status()).toBe(409)
    const profiles=await(await page.request.get(origin+path)).json()
    expect(profiles.profiles).toHaveLength(1)
    const profileId=profiles.profiles[0].id
    const repeated=await post(path,ticket)
    expect(repeated.ok()).toBe(true)
    expect(await repeated.json()).toEqual({id:profileId})
    expect((await post(path,{...ticket,specialization:'Südhimmel'})).status()).toBe(409)
    expect(profiles.profiles).toEqual([{id:profileId,name:selected,specialization,features:ticket.features}])
    await page.getByLabel('Klassenname',{exact:true}).fill(selected)
    await page.getByLabel('Spezialisierung',{exact:true}).fill(specialization)
    await page.getByLabel('Klassenmerkmal · Name',{exact:true}).fill('Wolkenmantel')
    await page.getByLabel('Klassenmerkmal · ab Stufe',{exact:true}).fill('4')
    await page.getByLabel('Klassenmerkmal · RK-Bonus',{exact:true}).fill('4')
    await page.getByRole('button',{name:'Klassenvorlage anlegen'}).click()
    const control=page.getByRole('combobox',{name:'Klassenvorlage für Malea',exact:true})
    await expect(control.getByRole('option',{name:/Wolkenleser.*Wolkenmantel ab Stufe 3 \(RK \+2\)/})).toHaveCount(1)
    await expect(control.getByRole('option',{name:/Wolkenleser.*Wolkenmantel ab Stufe 4 \(RK \+4\)/})).toHaveCount(1)
    await control.selectOption(profileId)
    const target=own+'/characters/'+actor+'/class-profile'
    const assignment=page.waitForResponse(r=>new URL(r.url()).pathname===target&&r.request().method()==='POST')
    await control.locator('xpath=ancestor::form[1]').getByRole('button',{name:'Klassenprofil speichern'}).click()
    const assignedProfile=await assignment
    expect(assignedProfile.status()).toBe(204)
    const attachment=assignedProfile.request().postDataJSON()
    expect((await post(target,attachment)).status()).toBe(204)
    expect((await post(target,{...attachment,profileId:null})).status()).toBe(409)
    await expect(player.getByText(new RegExp(specialization))).toBeVisible()
    const ownSheet=await(await player.request.get(origin+'/api/player')).json()
    expect(ownSheet).toMatchObject({archetype:'Freier Pfad',classProfile:{name:selected,specialization}})
    expect(ownSheet.classProfile).toEqual({name:selected,specialization})
    await expect(player.getByText(/Wolkenmantel.*Ab Stufe 3/)).toBeVisible()
    await expect(player.getByText(/Polarwacht.*Ab Stufe 5/)).toBeVisible()
    await expect(player.getByText(/Rüstungsklasse 10/)).toBeVisible()
    const levelPath=own+'/characters/'+actor
    expect((await post(levelPath,{name:'Malea',hp:9,level:3})).status()).toBe(204)
    await expect(player.getByText(/Rüstungsklasse 12/)).toBeVisible()
    expect((await post(levelPath,{name:'Malea',hp:9,level:5})).status()).toBe(204)
    await expect(player.getByText(/Rüstungsklasse 13/)).toBeVisible()
    expect((await post(levelPath,{name:'Malea',hp:9,level:2})).status()).toBe(204)
    await expect(player.getByText(/Rüstungsklasse 10/)).toBeVisible()
    expect((await post(levelPath,{name:'Malea',hp:9,level:5})).status()).toBe(204)

    const battlePath=own+'/battle'
    const started=await post(battlePath,{action:'start',requestId:randomUUID(),revision:0,
      heroes:[actor],initiatives:[2,18],enemies:[{name:'Trainingswache',hp:10,armor:10,initiative:18}]})
    expect(started.ok()).toBe(true)
    const before=(await started.json()).battle
    const readBattle=async(path=battlePath)=>(await(await page.request.get(origin+path)).json()).battle
    const foreignBattle=foreign+'/battle'
    const foreignStart=await post(foreignBattle,{action:'start',requestId:randomUUID(),revision:0,
      heroes:[stranger],initiatives:[2,18],enemies:[{name:'Andere Wache',hp:10,armor:10,initiative:18}]})
    expect(foreignStart.ok()).toBe(true)
    const foreignBefore=(await foreignStart.json()).battle
    await expect(page.getByText('RK gesamt 13',{exact:true})).toBeVisible()
    expect((await post(levelPath,{name:'Malea',hp:9,level:2})).status()).toBe(409)
    expect((await readBattle()).revision).toBe(before.revision)
    expect(before.fighters.find((f:{id:string})=>f.id===actor).classArmor).toBe(3)
    const attack={action:'attack',target:actor,roll:12,modifier:0,requestId:randomUUID(),revision:before.revision}
    const missed=(await(await post(battlePath,attack)).json()).battle
    expect(missed.playerAttack.hit).toBe(false)
    expect((await(await post(battlePath,attack)).json()).battle.revision).toBe(missed.revision)

    for(const p of [other,outsider]){
      const sheet=await(await p.request.get(origin+'/api/player')).json()
      expect(sheet.classProfile).toBeNull()
      expect(sheet.classFeatures).toEqual([])
      expect(JSON.stringify(sheet)).not.toContain(specialization)
      expect((await p.request.get(origin+path)).status()).toBe(401)
      expect((await p.request.post(origin+target,{headers,data:attachment})).status()).toBe(401)
    }
    expect((await post(own+'/characters/'+stranger+'/class-profile',{requestId:randomUUID(),profileId})).status()).toBe(404)
    expect((await post(foreign+'/characters/'+stranger+'/class-profile',{requestId:randomUUID(),profileId})).status()).toBe(404)
    const removal={requestId:randomUUID(),profileId:null}
    expect((await post(target,removal)).status()).toBe(204)
    expect((await post(target,removal)).status()).toBe(204)
    expect((await post(target,attachment)).status()).toBe(204)
    expect((await post(target,{requestId:randomUUID(),profileId:null})).status()).toBe(204)
    const revised=await readBattle()
    expect(revised.revision).toBe(missed.revision+1)
    expect(await readBattle(foreignBattle)).toEqual(foreignBefore)
    await expect(page.getByText('RK gesamt 10',{exact:true})).toBeVisible()
    const stale={...attack,requestId:randomUUID(),revision:missed.revision}
    expect((await post(battlePath,stale)).status()).toBe(409)
    const hit=(await(await post(battlePath,{...stale,revision:revised.revision})).json()).battle
    expect(hit.playerAttack.hit).toBe(true)
    expect((await post(target,{requestId:randomUUID(),profileId})).status()).toBe(204)
    const withProfile=await readBattle()
    expect(withProfile.revision).toBe(hit.revision+1)
    expect(withProfile.playerAttack).toEqual(hit.playerAttack)
    expect((await post(target,{requestId:randomUUID(),profileId:null})).status()).toBe(204)
    await expect(player.getByText('Freier Pfad · Stufe 5')).toBeVisible()
    await expect(player.getByText(/Rüstungsklasse 10/)).toBeVisible()
    await expect(player.getByText(new RegExp(specialization))).toHaveCount(0)
    const cleared=await(await player.request.get(origin+'/api/player')).json()
    expect(cleared.classProfile).toBeNull()
    expect(cleared.archetype).toBe('Freier Pfad')
  }finally{
    await Promise.all([player.close(),other.close(),outsider.close()])
  }
})
