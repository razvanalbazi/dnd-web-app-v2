import {expect,test,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Ein körperlich gewürfelter Zauber nutzt sein Attribut ohne Waffenbonus',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const title='Zauberprobe '+randomUUID().slice(0,6)
  const {id}=await(await post('/api/dm/campaigns',{name:title})).json()
  const prefix='/api/dm/campaigns/'+id
  const dm=(p:string,data:object)=>post(prefix+p,data)
  const player=await browser.newPage(),other=await browser.newPage()
  async function member(p:Page,name:string){
    expect((await dm('/characters',{name,hp:15})).ok()).toBe(true)
    const {code}=await(await dm('/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{code,name}})).status()).toBe(204)
    const dto=await(await page.request.get(origin+prefix)).json()
    const character=dto.characters.find((row:{name:string})=>row.name===name).id
    const memberId=dto.members.find((row:{name:string})=>row.name===name).id
    expect((await dm('/members/'+memberId,{character})).ok()).toBe(true)
    await p.goto(origin+'/player')
    return character
  }
  try{
    const hero=await member(player,'Iva')
    await member(other,'Miro')
    const {id:itemId}=await(await dm('/items',{name:'Prüfklinge',description:'',requestId:randomUUID(),equipment:{slot:'hand',bonus:4,minLevel:1}})).json()
    expect((await dm('/grants',{requestId:randomUUID(),itemId,characterId:hero,quantity:1})).status()).toBe(204)
    expect((await dm('/treasury',{action:'equip',requestId:randomUUID(),itemId,characterId:hero,equipped:true})).status()).toBe(204)
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    const summary=page.getByText('Charakterbogen · Iva',{exact:true})
    await summary.click()
    const editor=summary.locator('..')
    await editor.getByLabel('Stärke',{exact:true}).fill('8')
    await editor.getByLabel('Intelligenz',{exact:true}).fill('16')
    await editor.getByRole('button',{name:'Fähigkeit ergänzen'}).click()
    await editor.getByLabel('Name der Fähigkeit').fill('Lichtpfeil')
    await editor.getByLabel('Zauberattribut').selectOption('Intelligenz')
    await editor.getByLabel('Angriffsbonus').fill('1')
    await editor.getByLabel('Maximale Einsätze').fill('2')
    await editor.getByLabel('Verfügbare Einsätze').fill('2')
    await editor.getByLabel('Erholung',{exact:true}).selectOption('long')
    await editor.getByRole('button',{name:'Fähigkeit ergänzen'}).click()
    await editor.getByLabel('Name der Fähigkeit').nth(1).fill('Stoß')
    const sheetPath=prefix+'/characters/'+hero+'/sheet'
    const save=page.waitForResponse(r=>new URL(r.url()).pathname===sheetPath&&r.request().method()==='POST')
    await editor.getByRole('button',{name:'Bogen speichern'}).click()
    expect((await save).ok()).toBe(true)
    const battle=async()=>(await(await page.request.get(origin+prefix+'/battle')).json()).battle
    const command=async(fields:object)=>expect((await dm('/battle',{...fields,requestId:randomUUID(),revision:(await battle()).revision})).ok()).toBe(true)
    expect((await dm('/battle',{action:'start',revision:0,requestId:randomUUID(),heroes:[hero],initiatives:[18,2],enemies:[{name:'Wachtposten',hp:20,armor:16,initiative:2}]})).ok()).toBe(true)
    await command({action:'player-actions',enabled:true})
    const path=origin+'/api/player/turn'
    const turn=async()=>(await player.request.get(path)).json()
    const play=(p:Page,data:object)=>p.request.post(path,{headers,data})
    const next=async()=>{await command({action:'next'});await command({action:'next'})}
    const ready=await turn()
    expect(ready.modifier).toBe(3)
    expect(ready.abilities[0]).toMatchObject({name:'Lichtpfeil',spellAttribute:'Intelligenz',modifier:4,remaining:2})
    const target=ready.targets[0].id
    const ticket=async(roll:number,ability:number)=>{
      const t=await turn()
      return {action:'attack',actor:hero,target,roll,ability,requestId:randomUUID(),revision:t.revision,sheetRevision:t.sheetRevision}
    }
    expect((await play(other,await ticket(12,0))).status()).toBe(403)
    await player.getByLabel('Gegnerziel').selectOption(target)
    await player.getByLabel('Fähigkeit einsetzen').selectOption('0')
    await player.getByLabel('Physischer Angriffswurf').fill('12')
    const played=player.waitForResponse(r=>r.url()===path&&r.request().method()==='POST')
    await player.getByRole('button',{name:'Angriff senden'}).click()
    const hit=await played
    expect((await hit.json()).phase).toBe('damage')
    expect((await play(player,hit.request().postDataJSON())).ok()).toBe(true)
    await next()
    expect((await turn()).abilities[0].remaining).toBe(1)
    expect(await(await play(player,await ticket(11,0))).json()).toMatchObject({phase:'done',hit:false})
    await next()
    const exhausted=await turn()
    expect(exhausted.abilities[0].remaining).toBe(0)
    expect((await play(player,await ticket(12,0))).status()).toBe(409)
    expect((await turn()).revision).toBe(exhausted.revision)
    expect(await(await play(player,await ticket(12,1))).json()).toMatchObject({phase:'done',hit:false})
    await next()
    const rest=async(action:string)=>{
      const {details}=await(await player.request.get(origin+'/api/player')).json()
      expect((await post(sheetPath,{action,revision:details.revision})).ok()).toBe(true)
    }
    await rest('short')
    expect((await turn()).abilities[0].remaining).toBe(0)
    await rest('long')
    expect((await turn()).abilities[0].remaining).toBe(2)
    expect(await(await play(player,await ticket(13,1))).json()).toMatchObject({phase:'damage'})
    const otherSheet=await(await other.request.get(origin+'/api/player')).json()
    expect(JSON.stringify(otherSheet)).not.toContain('Lichtpfeil')
  }finally{await Promise.all([player.close(),other.close()])}
})
