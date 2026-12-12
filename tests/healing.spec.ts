import {expect,test,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Physische Heilung respektiert Ziel, LP-Grenze, Zug und gemeinsamen Ressourcenpool',async({page,browser})=>{
  await page.goto('/')
  await page.getByRole('link',{name:/DM Studio/}).click()
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const title='Heilprobe '+randomUUID().slice(0,6)
  const campaign=async(name:string)=>'/api/dm/campaigns/'+(await(await post('/api/dm/campaigns',{name})).json()).id
  const prefix=await campaign(title),foreign=await campaign('Fremder Spieltisch')
  const get=async(path:string)=>(await(await page.request.get(origin+path)).json())
  const dm=(path:string,data:object)=>post(prefix+path,data)
  async function character(name:string,base=prefix){
    expect((await post(base+'/characters',{name,hp:15})).status()).toBe(204)
    return (await get(base)).characters.find((h:{name:string})=>h.name===name).id as string
  }
  const player=await browser.newPage({viewport:{width:390,height:844}}),ally=await browser.newPage()
  async function joinAs(p:Page,id:string,name:string){
    const {code}=await(await dm('/invite',{})).json()
    await p.goto(origin+'/player#'+code)
    await p.getByLabel('Dein Spielername').fill(name)
    await p.getByRole('button',{name:'Speichern',exact:true}).click()
    await expect(p.getByText('Die Spielleitung weist dir einen Charakter zu.')).toBeVisible()
    const member=(await get(prefix)).members.find((m:{name:string})=>m.name===name)
    expect((await dm('/members/'+member.id,{character:id})).status()).toBe(204)
    await expect(p.getByRole('heading',{name,exact:true})).toBeVisible()
  }
  try{
    const healer=await character('Mira'),friend=await character('Taro'),stranger=await character('Fremde Figur',foreign)
    await joinAs(player,healer,'Mira')
    await joinAs(ally,friend,'Taro')
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    const summary=page.getByText('Charakterbogen · Mira',{exact:true})
    await summary.click()
    const editor=summary.locator('xpath=..')
    await editor.getByRole('button',{name:'Ressourcenpool ergänzen'}).click()
    await editor.getByLabel('Poolname').fill('Kraft')
    await editor.getByLabel('Poolmaximum').fill('2')
    await editor.getByLabel('Verfügbarer Poolstand').fill('2')
    await editor.getByRole('button',{name:'Fähigkeit ergänzen'}).click()
    await editor.getByLabel('Name der Fähigkeit').fill('Wundverband')
    await editor.getByLabel('Wirkung').selectOption('heal')
    await editor.getByLabel('Heilziel').selectOption('party')
    await editor.getByLabel('Ressourcenquelle').selectOption({label:'Kraft'})
    await editor.getByRole('button',{name:'Bogen speichern'}).click()
    await expect(editor.getByText('Gespeichert.',{exact:true})).toBeVisible()
    const profile=async(p:Page)=>(await(await p.request.get(origin+'/api/player')).json())
    const initial=(await profile(player)).details
    const sheetPath='/characters/'+healer+'/sheet'
    const second={...initial.abilities[0],name:'Eigener Verband',healing:{target:'self',maxRoll:8}}
    expect((await dm(sheetPath,{...initial,action:'edit',editorVersion:3,abilities:[...initial.abilities,second]})).status()).toBe(200)
    expect((await dm(sheetPath,{...initial,revision:initial.revision+1,action:'edit',editorVersion:2,abilities:[]})).status()).toBe(409)
    await expect(player.getByText(/Heilung · Selbst oder verbündete Figur · Physisches Ergebnis bis 8/)).toBeVisible()
    const friendEditor=page.getByLabel('Charakter: Taro',{exact:true}).locator('xpath=ancestor::form[1]')
    await friendEditor.getByLabel('Lebenspunkte',{exact:true}).fill('8')
    await friendEditor.getByLabel('LP-Maximum',{exact:true}).fill('15')
    const changed=page.waitForResponse(r=>r.url()===origin+prefix+'/characters/'+friend&&r.request().method()==='POST')
    await friendEditor.getByRole('button',{name:'Speichern',exact:true}).click()
    expect((await changed).status()).toBe(204)
    const battle=async()=>(await get(prefix+'/battle')).battle
    const command=async(data:object)=>expect((await dm('/battle',{revision:(await battle()).revision,requestId:randomUUID(),...data})).ok()).toBe(true)
    expect((await dm('/battle',{action:'start',revision:0,requestId:randomUUID(),heroes:[healer,friend],initiatives:[18,10,2],
      enemies:[{name:'Trainingswache',hp:20,armor:12,initiative:2}]})).ok()).toBe(true)
    await command({action:'player-actions',enabled:true})
    expect((await battle()).fighters.find((f:{id:string})=>f.id===friend)).toMatchObject({hp:8,startingHp:8,maxHp:15})
    await command({action:'correct',target:healer,amount:9,reason:'Synthetischer Testschaden'})
    const path=origin+'/api/player/turn'
    const turn=async()=>(await(await player.request.get(path)).json())
    const play=(p:Page,data:object)=>p.request.post(path,{headers,data})
    const first=await turn()
    const order={action:'heal',actor:healer,target:friend,amount:8,ability:0,revision:first.revision,sheetRevision:first.sheetRevision,requestId:randomUUID()}
    const enemy=first.targets[0].id
    expect((await play(ally,order)).status()).toBe(403)
    for(const patch of [{target:stranger},{target:enemy},{ability:1},{amount:9}]){
      expect((await play(player,{...order,...patch})).status()).toBe(400)
    }
    expect((await play(player,{...order,action:'attack',target:enemy,roll:20,amount:undefined})).status()).toBe(409)
    expect((await profile(player)).details.pools[0].remaining).toBe(2)
    const form=player.getByRole('group',{name:'Heilung',exact:true})
    await form.getByLabel('Heilfähigkeit').selectOption('0')
    await form.getByLabel('Verletztes Heilziel').selectOption(friend)
    await form.getByLabel('Physisch gewürfelte Heilung').fill('8')
    const sent=player.waitForResponse(r=>r.url()===path&&r.request().method()==='POST')
    await form.getByRole('button',{name:'Heilung senden'}).click()
    const healed=await sent
    expect(healed.status()).toBe(200)
    expect((await play(player,healed.request().postDataJSON())).status()).toBe(200)
    await expect(player.getByText(/Heilung angewendet: \+7 LP/)).toBeVisible()
    await expect(page.getByText('Heilung abgeschlossen · Taro +7 LP',{exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'Angriff auswerten'})).toBeDisabled()
    expect((await profile(ally)).hp).toBe(15)
    expect((await profile(player)).details.pools[0].remaining).toBe(1)
    const finished=await turn()
    expect((await play(player,{...order,requestId:randomUUID(),revision:finished.revision,sheetRevision:first.sheetRevision+1})).status()).toBe(409)

    await command({action:'next'});await command({action:'next'});await command({action:'next'})
    const next=await turn()
    expect(next.heals[1].targets).toEqual([{id:healer,name:'Mira'}])
    expect((await play(player,{...order,requestId:randomUUID(),revision:next.revision,sheetRevision:next.sheetRevision})).status()).toBe(400)
    await form.getByLabel('Heilfähigkeit').selectOption('1')
    await form.getByLabel('Physisch gewürfelte Heilung').fill('4')
    await form.getByRole('button',{name:'Heilung senden'}).click()
    await expect(player.getByText(/Heilung angewendet: \+4 LP/)).toBeVisible()
    const final=await profile(player)
    expect(final.hp).toBe(13)
    expect(final.details.pools[0].remaining).toBe(0)
    await command({action:'correct',target:friend,amount:10,reason:'Verletztes Ziel für Datenschutzprüfung'})
    await command({action:'next'});await command({action:'next'});await command({action:'next'})
    const depleted=await turn()
    expect(depleted.heals).toMatchObject([{remaining:0,targets:[]},{remaining:0,targets:[]}])
    expect(JSON.stringify(depleted)).not.toContain(friend)
    expect(JSON.stringify(depleted)).not.toContain('Taro')
  }finally{
    await Promise.all([player.close(),ally.close()])
  }
})

test('Eine verlorene Heilquittung bleibt nach dem Zugwechsel nur für den Auftraggeber abrufbar',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const created=await post('/api/dm/campaigns',{name:'Quittungsprobe'})
  expect(created.status()).toBe(200)
  const {id}=await created.json()
  const prefix='/api/dm/campaigns/'+id
  const dm=(path:string,data:object)=>post(prefix+path,data)
  const detail=async()=>(await(await page.request.get(origin+prefix)).json())
  const healer=await browser.newPage(),friend=await browser.newPage()
  async function setup(p:Page,name:string,hp:number){
    expect((await dm('/characters',{name,hp,maxHp:15})).status()).toBe(204)
    const {code}=await(await dm('/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{code,name}})).status()).toBe(204)
    const {characters,members}=await detail()
    const character=characters.find((h:{name:string})=>h.name===name)
    const member=members.find((m:{name:string})=>m.name===name)
    expect((await dm('/members/'+member.id,{character:character.id})).status()).toBe(204)
    await p.goto(origin+'/player')
    return character
  }
  try{
    const a=await setup(healer,'Heilerin',12)
    const b=await setup(friend,'Gefährte',8)
    const healing={name:'Feldverband',description:'',maximum:1,remaining:1,recovery:'short',healing:{target:'party',maxRoll:8}}
    expect((await dm('/characters/'+a.id+'/sheet',{...a.details,action:'edit',editorVersion:3,abilities:[healing]})).status()).toBe(200)
    expect((await dm('/battle',{action:'start',revision:0,requestId:randomUUID(),heroes:[a.id,b.id],initiatives:[18,10,2],
      enemies:[{name:'Übungsgegner',hp:12,armor:12,initiative:2}]})).ok()).toBe(true)
    const battle=async()=>(await(await page.request.get(origin+prefix+'/battle')).json()).battle
    const command=async(data:object)=>expect((await dm('/battle',{revision:(await battle()).revision,requestId:randomUUID(),...data})).ok()).toBe(true)
    await command({action:'player-actions',enabled:true})
    const path=origin+'/api/player/turn'
    let originalOrder:Record<string,unknown>|undefined
    let originalReceipt:unknown,afterNext:number|undefined
    await healer.route(path,async route=>{
      if(route.request().method()!=='POST'||originalOrder){await route.continue();return}
      originalOrder=route.request().postDataJSON()
      const first=await route.fetch()
      const data=await first.json()
      originalReceipt=data.healingReceipt
      await command({action:'next'})
      afterNext=(await battle()).revision
      await route.abort()
    })
    const field=healer.getByRole('group',{name:'Heilung',exact:true})
    await field.getByLabel('Verletztes Heilziel').selectOption(b.id)
    await field.getByLabel('Physisch gewürfelte Heilung').fill('8')
    const retry=healer.waitForResponse(r=>r.url()===path&&r.request().method()==='POST'&&r.ok())
    await field.getByRole('button',{name:'Heilung senden'}).click()
    expect(await(await retry).json()).toEqual({phase:'waiting',healingReceipt:{amount:7}})
    await expect(healer.getByText('Heilung bestätigt: +7 LP.',{exact:true})).toBeVisible()
    expect(originalReceipt).toEqual({amount:7})
    expect((await battle()).revision).toBe(afterNext)
    expect((await detail()).characters).toEqual(expect.arrayContaining([
      expect.objectContaining({id:a.id,details:expect.objectContaining({abilities:[expect.objectContaining({remaining:0})]})}),
      expect.objectContaining({id:b.id,hp:15,maxHp:15})
    ]))
    const replay=(p:Page,data:object)=>p.request.post(path,{headers,data})
    expect((await replay(friend,originalOrder!)).status()).toBe(403)
    expect((await replay(healer,{...originalOrder,amount:4})).status()).toBe(409)

    await command({action:'correct',target:b.id,amount:12,reason:'Korrekturprobe'})
    const before=(await battle())
    const beforeCharacters=(await detail()).characters
    const enemy=before.fighters.find((f:{hero:boolean})=>!f.hero)
    const invalid=await dm('/battle',{action:'correct',target:enemy.id,amount:13,reason:'Test',requestId:randomUUID(),revision:before.revision})
    expect(invalid.status()).toBe(400)
    expect(await invalid.json()).toEqual({code:'hp-above-max',maxHp:12})

    await page.reload()
    await page.getByRole('button',{name:'Quittungsprobe',exact:true}).click()
    const summary=page.getByText('DM-Korrektur',{exact:true})
    await summary.click()
    const correction=summary.locator('xpath=..')
    const figure=correction.getByLabel('Figur',{exact:true})
    const input=correction.getByLabel('Korrigierte LP',{exact:true})
    await figure.selectOption(enemy.id)
    await expect(input).toHaveAttribute('max','12')
    await figure.selectOption(b.id)
    await expect(input).toHaveAttribute('max','15')
    await input.fill('20')
    expect(await input.evaluate(node=>(node as HTMLInputElement).validity.rangeOverflow)).toBe(true)
    // Exercise the server guard and its UI message even if client validation is bypassed.
    await input.evaluate(node=>node.removeAttribute('max'))
    await correction.getByLabel('Begründung').fill('Korrekturprobe aus Browser')
    const rejected=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===origin+prefix+'/battle')
    await correction.getByRole('button',{name:'Korrektur speichern'}).click()
    const rejection=await rejected
    expect(rejection.status()).toBe(400)
    await expect(page.getByText('Die korrigierten LP dürfen höchstens 15 betragen.',{exact:true})).toBeVisible()
    expect(await battle()).toEqual(before)
    expect((await detail()).characters).toEqual(beforeCharacters)
    expect(await(await replay(healer,originalOrder!)).json()).toEqual({phase:'waiting',healingReceipt:{amount:7}})

    await input.fill('15')
    const allowed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===origin+prefix+'/battle')
    await correction.getByRole('button',{name:'Korrektur speichern'}).click()
    expect((await allowed).status()).toBe(200)
    expect((await battle()).fighters.find((f:{id:string})=>f.id===b.id)).toMatchObject({hp:15,maxHp:15})
    expect((await detail()).characters.find((c:{id:string})=>c.id===b.id)).toMatchObject({hp:15,maxHp:15})
    await command({action:'finish'})
    expect(await(await replay(healer,originalOrder!)).json()).toEqual({phase:'inactive',healingReceipt:{amount:7}})
  }finally{
    await Promise.all([healer.close(),friend.close()])
  }
})
