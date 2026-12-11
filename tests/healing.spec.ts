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
    const battle=async()=>(await get(prefix+'/battle')).battle
    const command=async(data:object)=>expect((await dm('/battle',{revision:(await battle()).revision,requestId:randomUUID(),...data})).ok()).toBe(true)
    expect((await dm('/battle',{action:'start',revision:0,requestId:randomUUID(),heroes:[healer,friend],initiatives:[18,10,2],
      enemies:[{name:'Trainingswache',hp:20,armor:12,initiative:2}]})).ok()).toBe(true)
    await command({action:'player-actions',enabled:true})
    await command({action:'correct',target:friend,amount:13,reason:'Synthetischer Testschaden'})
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
    await expect(player.getByText(/Heilung angewendet: \+2 LP/)).toBeVisible()
    await expect(page.getByText('Heilung abgeschlossen · Taro +2 LP',{exact:true})).toBeVisible()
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
  }finally{
    await Promise.all([player.close(),ally.close()])
  }
})
