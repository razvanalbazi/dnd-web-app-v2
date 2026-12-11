import {expect,test,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Voraussetzungen und Ausrüstungsplätze beeinflussen die tatsächliche Kampfauswertung',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const title='Probeausstattung '+randomUUID().slice(0,6)
  const {id}=await(await post('/api/dm/campaigns',{name:title})).json(),prefix='/api/dm/campaigns/'+id
  const dm=(p:string,data:object)=>post(prefix+p,data)
  const name='Lichtklinge',armor='Blaumantel',spare='Zweitklinge'
  async function joinHero(p:Page,hero:string){
    expect((await dm('/characters',{name:hero,hp:10,level:1})).ok()).toBe(true)
    const {code}=await(await dm('/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{name:hero,code}})).ok()).toBe(true)
    const state=await(await page.request.get(origin+prefix)).json()
    const character=state.characters.find((r:{name:string})=>r.name===hero).id as string
    const member=state.members.find((r:{name:string})=>r.name===hero).id
    expect((await dm('/members/'+member,{character})).ok()).toBe(true)
    await p.goto(origin+'/player')
    return character
  }
  const player=await browser.newPage(),other=await browser.newPage()
  try{
    const hero=await joinHero(player,'Elva')
    await joinHero(other,'Nuri')
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    await expect(player.getByText(/Rüstungsklasse 10/)).toBeVisible()
    await page.getByLabel('Basis-Rüstungsklasse der Figuren').fill('13')
    const profileSaved=page.waitForResponse(r=>new URL(r.url()).pathname===prefix+'/rule-profile'&&r.request().method()==='POST')
    await page.getByRole('button',{name:'Regelprofil speichern'}).click()
    const response=await profileSaved
    expect(response.status()).toBe(200)
    await expect(page.getByText('Regelprofil gespeichert.',{exact:true})).toBeVisible()
    expect((await(await page.request.get(origin+prefix)).json()).ruleProfile).toEqual({baseArmor:13,revision:1})
    await expect(page.getByText('Helden beginnen mit Basis-Rüstungsklasse 13 plus Boni aus aktiver Ausrüstung und freigeschalteten Klassenmerkmalen.',{exact:false})).toBeVisible()
    const ruleOrder=response.request().postDataJSON()
    expect(await(await dm('/rule-profile',ruleOrder)).json()).toEqual({baseArmor:13,revision:1})
    expect((await dm('/rule-profile',{baseArmor:12,revision:0})).status()).toBe(409)
    expect((await dm('/rule-profile',{baseArmor:51,revision:1})).status()).toBe(400)
    expect((await player.request.post(origin+prefix+'/rule-profile',{headers,data:ruleOrder})).status()).toBe(401)
    const {id:another}=await(await post('/api/dm/campaigns',{name:'Regelvergleich'})).json()
    expect((await(await page.request.get(origin+'/api/dm/campaigns/'+another)).json()).ruleProfile).toEqual({baseArmor:10,revision:0})
    expect((await post('/api/dm/campaigns/'+randomUUID()+'/rule-profile',ruleOrder)).status()).toBe(404)
    const observe=(path:string)=>page.waitForResponse(r=>new URL(r.url()).pathname===prefix+path&&r.request().method()==='POST')
    await page.getByLabel('Gegenstandsname').fill(name)
    await page.getByLabel('Ausrüstungsart').selectOption('weapon')
    await page.getByLabel('Waffenbonus',{exact:true}).fill('3')
    await page.getByLabel('Mindeststufe').fill('2')
    await page.getByLabel('Vorausgesetztes Attribut').selectOption('Weisheit')
    await page.getByLabel('Mindestattributwert').fill('12')
    const sent=observe('/items')
    await page.getByRole('button',{name:'Vorlage speichern'}).click()
    const created=await sent
    expect(created.ok()).toBe(true)
    const {id:weapon}=await created.json(),payload=created.request().postDataJSON()
    expect(payload.equipment).toEqual({slot:'hand',bonus:3,minLevel:2,attribute:'Weisheit',minScore:12})
    expect(await(await dm('/items',payload)).json()).toEqual({id:weapon})
    const make=async(label:string,slot:string,bonus:number)=>(await(await dm('/items',{requestId:randomUUID(),name:label,description:'',equipment:{slot,bonus,minLevel:1}})).json()).id as string
    const body=await make(armor,'body',2),alternate=await make(spare,'hand',1)
    const grant=page.getByLabel('Gegenstand vergeben').locator('xpath=ancestor::form[1]')
    await grant.getByLabel('Gegenstand vergeben').selectOption(weapon)
    await grant.getByLabel('Empfänger').selectOption(hero)
    const awarded=observe('/grants')
    await grant.getByRole('button',{name:'Gegenstand übergeben'}).click()
    expect((await awarded).status()).toBe(204)
    for(const itemId of [body,alternate])expect((await dm('/grants',{requestId:randomUUID(),itemId,characterId:hero,quantity:1})).status()).toBe(204)
    const equip=(itemId:string,equipped:boolean)=>({action:'equip',requestId:randomUUID(),characterId:hero,itemId,equipped})
    const row=async()=>((await(await player.request.get(origin+'/api/player')).json()).inventory as {name:string,eligible:boolean,active:boolean,equipped:boolean}[]).find(r=>r.name===name)
    const level=(n:number)=>dm('/characters/'+hero,{name:'Elva',hp:10,level:n})
    expect((await dm('/treasury',equip(weapon,true))).status()).toBe(409)
    expect((await level(2)).ok()).toBe(true)
    expect((await dm('/treasury',equip(weapon,true))).status()).toBe(409)
    const sheet=(await(await player.request.get(origin+'/api/player')).json()).details
    expect((await dm('/characters/'+hero+'/sheet',{action:'edit',revision:sheet.revision,scores:{...sheet.scores,Weisheit:12},abilities:[],pools:[]})).ok()).toBe(true)
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByLabel('Figur ausstatten').selectOption(hero)
    const wearing=observe('/treasury')
    await page.getByRole('button',{name:name+' ausrüsten',exact:true}).click()
    const receipt=await wearing
    expect(receipt.status()).toBe(204)
    expect((await dm('/treasury',receipt.request().postDataJSON())).status()).toBe(204)
    expect(await row()).toMatchObject({equipped:true,eligible:true,active:true})
    expect((await dm('/treasury',equip(alternate,true))).status()).toBe(409)
    expect((await dm('/treasury',equip(body,true))).status()).toBe(204)
    expect((await other.request.post(origin+prefix+'/treasury',{headers,data:equip(weapon,false)})).status()).toBe(401)
    expect((await(await other.request.get(origin+'/api/player')).json()).inventory).toEqual([])
    const {id:profileId}=await(await dm('/class-profiles',{name:'Wache',specialization:'',requestId:randomUUID(),features:{class:{name:'Feldschutz',level:1,armor:1}}})).json()
    expect((await dm('/characters/'+hero+'/class-profile',{profileId,requestId:randomUUID()})).status()).toBe(204)
    await expect(player.getByText(/Rüstungsklasse 16/)).toBeVisible()
    await expect(player.getByText('Basis aus Kampagnenregeln 13 · Ausrüstung +2 · Klassenmerkmale +1')).toBeVisible()
    const battle=async()=>(await(await page.request.get(origin+prefix+'/battle')).json()).battle
    const command=async(data:object)=>expect((await dm('/battle',{revision:(await battle()).revision,requestId:randomUUID(),...data})).ok()).toBe(true)
    expect((await dm('/battle',{action:'start',revision:0,requestId:randomUUID(),heroes:[hero],initiatives:[18,2],enemies:[{name:'Wache',hp:20,armor:15,initiative:2}]})).ok()).toBe(true)
    const locked=await dm('/rule-profile',{baseArmor:14,revision:1})
    expect(locked.status()).toBe(409)
    expect(await locked.json()).toMatchObject({reason:'battle',profile:{baseArmor:13,revision:1}})
    await command({action:'player-actions',enabled:true})
    const enemy=(await battle()).fighters.find((f:{hero:boolean})=>!f.hero).id
    await player.getByLabel('Gegnerziel').selectOption(enemy)
    await player.getByLabel('Physischer Angriffswurf').fill('12')
    const shot=player.waitForResponse(r=>new URL(r.url()).pathname==='/api/player/turn'&&r.request().method()==='POST')
    await player.getByRole('button',{name:'Angriff senden'}).click()
    expect((await(await shot).json()).phase).toBe('damage')
    const dmAttack=async(target:string,roll:number,hit:boolean)=>{
      await command({action:'attack',target,roll,modifier:0})
      expect((await battle()).playerAttack.hit).toBe(hit)
    }
    await dmAttack(enemy,12,true)
    await command({action:'next'})
    await dmAttack(hero,15,false)
    await dmAttack(hero,16,true)
    expect((await dm('/treasury',equip(body,false))).status()).toBe(204)
    await dmAttack(hero,14,true)
    const currentSheet=(await(await player.request.get(origin+'/api/player')).json()).details
    expect((await dm('/characters/'+hero+'/sheet',{action:'edit',revision:currentSheet.revision,scores:{...currentSheet.scores,Weisheit:10},abilities:[],pools:[]})).ok()).toBe(true)
    expect(await row()).toMatchObject({equipped:true,eligible:false,active:false})
    await command({action:'next'})
    const turn=await(await player.request.get(origin+'/api/player/turn')).json()
    expect(turn.modifier).toBe(0)
    const miss=await player.request.post(origin+'/api/player/turn',{headers,data:{action:'attack',actor:hero,target:enemy,roll:12,requestId:randomUUID(),revision:turn.revision,sheetRevision:turn.sheetRevision}})
    expect(await miss.json()).toMatchObject({phase:'done',hit:false})
    await dmAttack(enemy,12,false)
    expect((await dm('/treasury',equip(weapon,false))).status()).toBe(204)
    expect((await dm('/treasury',equip(alternate,true))).status()).toBe(204)
  }finally{await Promise.all([player.close(),other.close()])}
})
