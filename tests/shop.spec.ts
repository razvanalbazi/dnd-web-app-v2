import {test,expect,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Ein Händlerkauf bucht Gold, Ware und Angebotsbestand gemeinsam',async({page,browser})=>{
  const clients:Page[]=[]
  const itemName='Rote Weglaterne'
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(p:string,data:object)=>page.request.post(origin+p,{headers,data})
  const campaign=async(name:string)=>{
    const r=await post('/api/dm/campaigns',{name})
    expect(r.ok()).toBe(true)
    return '/api/dm/campaigns/'+(await r.json()).id
  }
  const own=await campaign('Markt am Fluss'),foreign=await campaign('Markt im Wald')
  async function participant(prefix:string,name:string,coins:number){
    const p=await browser.newPage({viewport:{width:390,height:844}})
    clients.push(p)
    expect((await post(prefix+'/characters',{name,hp:12})).ok()).toBe(true)
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{code,name:'Gast '+name}})).status()).toBe(204)
    const state=await(await page.request.get(origin+prefix)).json()
    const character=state.characters.find((h:{name:string})=>h.name===name).id
    const member=state.members.find((m:{name:string})=>m.name==='Gast '+name).id
    expect((await post(prefix+'/members/'+member,{character})).ok()).toBe(true)
    if(coins){
      const book=(action:string,fields:object)=>post(prefix+'/treasury',{action,requestId:randomUUID(),quantity:coins,...fields})
      expect((await book('gold-add',{})).status()).toBe(204)
      expect((await book('gold-give',{characterId:character})).status()).toBe(204)
    }
    await p.goto(origin+'/player')
    await expect(p.getByRole('heading',{name,exact:true})).toBeVisible()
    return {p,character,member}
  }
  try{
    const buyer=await participant(own,'Jara',12),rival=await participant(own,'Elin',12)
    const poor=await participant(own,'Lio',0),outsider=await participant(foreign,'Dorn',12)
    const item=await post(own+'/items',{requestId:randomUUID(),name:itemName,description:'Eine Laterne mit rotem Glas.'})
    expect(item.ok()).toBe(true)
    const {id:itemId}=await item.json()
    await page.reload()
    await page.getByRole('button',{name:'Markt am Fluss',exact:true}).click()
    const dm=page.getByRole('region',{name:'Händler',exact:true})
    await dm.getByLabel('Handelsware').selectOption(itemId)
    await dm.getByLabel('Preis in Gold',{exact:true}).fill('3')
    await dm.getByLabel('Angebotsbestand').fill('2')
    await dm.getByRole('button',{name:'Angebot eröffnen'}).click()
    const offer=buyer.p.getByRole('region',{name:'Händlerangebote'}).getByRole('button',{name:itemName+' kaufen'})
    await expect(offer).toBeEnabled()
    const shop=async(p:Page)=>(await p.request.get(origin+'/api/player/shop')).json()
    const dto=async(p:Page)=>(await p.request.get(origin+'/api/player')).json()
    const path=own+'/shop'
    const offers=async()=>(await(await page.request.get(origin+path)).json()).offers as {id:string,itemId:string,price:number,stock:number,open:boolean}[]
    const live=(await offers()).find(row=>row.itemId===itemId)!
    expect(live).toMatchObject({price:3,stock:2,open:true})
    const purchase=async(p:Page,data:object)=>p.request.post(origin+'/api/player/shop/buy',{
      headers,data:{buyerScope:(await shop(p)).buyerScope,...data}
    })
    const buyAs=(id:string)=>({requestId:randomUUID(),offerId:live.id,characterId:id,expectedPrice:3})
    expect((await poor.p.request.post(origin+'/api/player/shop/buy',{headers,data:buyAs(poor.character)})).status()).toBe(400)
    expect((await purchase(poor.p,buyAs(poor.character))).status()).toBe(409)
    expect((await purchase(rival.p,buyAs(buyer.character))).status()).toBe(403)
    expect((await purchase(outsider.p,buyAs(outsider.character))).status()).toBe(404)
    expect((await purchase(buyer.p,{...buyAs(buyer.character),expectedPrice:2})).status()).toBe(409)
    expect((await outsider.p.request.get(origin+path)).status()).toBe(401)
    expect((await shop(outsider.p)).offers).toEqual([])
    expect((await dto(poor.p)).inventory).toEqual([])
    expect((await offers()).find(o=>o.id===live.id)?.stock).toBe(2)

    // Deliver the first purchase to the server, then interrupt only its response.
    await buyer.p.route('**/api/player/shop/buy',async route=>{
      expect((await route.fetch()).status()).toBe(204)
      await route.abort('connectionreset')
    },{times:1})
    const capture=()=>buyer.p.waitForRequest(r=>new URL(r.url()).pathname==='/api/player/shop/buy'&&r.method()==='POST')
    const buying=capture()
    await offer.click()
    const bought=(await buying).postDataJSON()
    const retrying=capture()
    await buyer.p.getByRole('button',{name:'Kauf erneut bestätigen'}).click()
    expect((await retrying).postDataJSON()).toEqual(bought)
    const bag=buyer.p.getByRole('region',{name:'Inventar',exact:true})
    await expect(bag.getByText(itemName,{exact:true})).toBeVisible()
    await expect(bag.getByText('Menge 1',{exact:true})).toBeVisible()
    await expect(bag.getByText('Gold: 9',{exact:true})).toBeVisible()
    expect((await purchase(buyer.p,{...bought,expectedPrice:4})).status()).toBe(409)
    expect((await offers()).find(o=>o.id===live.id)?.stock).toBe(1)

    // Both have enough money, but only one unit remains.
    const attempts=await Promise.all([purchase(buyer.p,buyAs(buyer.character)),purchase(rival.p,buyAs(rival.character))])
    expect(attempts.map(r=>r.status()).sort()).toEqual([204,409])
    const buyerWins=attempts[0].status()===204
    const ownAfter=await dto(buyer.p),rivalAfter=await dto(rival.p)
    expect(ownAfter.gold).toBe(buyerWins?6:9)
    expect(rivalAfter.gold).toBe(buyerWins?12:9)
    expect(ownAfter.inventory).toMatchObject([{name:itemName,quantity:buyerWins?2:1}])
    expect(rivalAfter.inventory).toHaveLength(buyerWins?0:1)
    if(!buyerWins)expect(rivalAfter.inventory[0]).toMatchObject({name:itemName,quantity:1})
    expect((await offers()).find(o=>o.id===live.id)?.stock).toBe(0)
    expect((await purchase(buyer.p,bought)).status()).toBe(204)
    expect((await shop(buyer.p)).offers).toEqual([])
    await buyer.p.reload()
    await expect(buyer.p.getByRole('region',{name:'Inventar'}).getByText('Gold: '+(buyerWins?6:9),{exact:true})).toBeVisible()

    // Close an available offer. A player who still has its ID must not buy it.
    const salt=await post(own+'/items',{requestId:randomUUID(),name:'Reisesalz',description:''})
    const {id:saltId}=await salt.json()
    const stocked=await post(path,{action:'offer',requestId:randomUUID(),itemId:saltId,price:1,stock:4})
    expect(stocked.ok()).toBe(true)
    const {id:withdrawn}=await stocked.json()
    await page.reload()
    await page.getByRole('button',{name:'Markt am Fluss',exact:true}).click()
    await dm.getByRole('button',{name:'Reisesalz schließen'}).click()
    await expect.poll(async()=>(await offers()).find(o=>o.id===withdrawn)?.open).toBe(false)
    expect((await purchase(rival.p,{requestId:randomUUID(),characterId:rival.character,offerId:withdrawn,expectedPrice:1})).status()).toBe(409)
    expect((await offers()).find(o=>o.id===withdrawn)?.stock).toBe(4)
    expect((await dto(rival.p)).gold).toBe(rivalAfter.gold)
    expect((await shop(rival.p)).offers).toEqual([])
    expect((await dto(outsider.p)).inventory).toEqual([])
    expect((await dto(outsider.p)).gold).toBe(12)
  }finally{
    await Promise.all(clients.map(p=>p.close()))
  }
})

test('Eine neue Mitgliedschaft derselben Figur übernimmt keinen offenen Kaufbeleg',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const {id}=await(await post('/api/dm/campaigns',{name:'Markt beim Tor'})).json()
  const prefix='/api/dm/campaigns/'+id
  const state=async()=>(await page.request.get(origin+prefix)).json()
  expect((await post(prefix+'/characters',{name:'Lina',hp:10})).ok()).toBe(true)
  const characterId=(await state()).characters[0].id
  for(const action of ['gold-add','gold-give']){
    const target=action==='gold-give'?{characterId}:{}
    expect((await post(prefix+'/treasury',{action,quantity:12,requestId:randomUUID(),...target})).status()).toBe(204)
  }
  const {id:itemId}=await(await post(prefix+'/items',{name:'Zinnbecher',description:'',requestId:randomUUID()})).json()
  const {id:offerId}=await(await post(prefix+'/shop',{action:'offer',requestId:randomUUID(),itemId,price:3,stock:4})).json()
  const player=await browser.newPage()
  const buy=player.getByRole('button',{name:'Zinnbecher kaufen'})
  const retry=player.getByRole('button',{name:'Kauf erneut bestätigen'})
  const buyPath='/api/player/shop/buy'
  const capture=()=>player.waitForRequest(r=>new URL(r.url()).pathname===buyPath&&r.method()==='POST')
  async function enter(name:string){
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name}})).status()).toBe(204)
    const member=(await state()).members.find((row:{name:string})=>row.name===name).id
    expect((await post(prefix+'/members/'+member,{character:characterId})).ok()).toBe(true)
    await player.goto(origin+'/player')
    return member
  }
  async function balance(gold:number,quantity:number,stock:number){
    const profile=await(await player.request.get(origin+'/api/player')).json()
    expect(profile.gold).toBe(gold)
    expect(profile.inventory).toMatchObject([{name:'Zinnbecher',quantity}])
    const offers=(await(await page.request.get(origin+prefix+'/shop')).json()).offers
    expect(offers.find((row:{id:string})=>row.id===offerId).stock).toBe(stock)
  }
  try{
    const first=await enter('Erster Zugang')
    await player.route('**/api/player/shop/buy',async route=>{
      expect((await route.fetch()).status()).toBe(204)
      await route.abort('connectionreset')
    },{times:1})
    const firstRequest=capture()
    await buy.click()
    const ticket=(await firstRequest).postDataJSON()
    expect(ticket.buyerScope).toEqual(expect.any(String))
    await expect(retry).toBeVisible()
    await balance(9,1,3)
    expect((await post(prefix+'/members/'+first+'/revoke',{})).ok()).toBe(true)
    expect(await enter('Neuer Zugang')).not.toBe(first)
    await expect(buy).toBeEnabled()
    await expect(retry).toHaveCount(0)
    const {buyerScope}=await(await player.request.get(origin+'/api/player/shop')).json()
    expect(buyerScope).toEqual(expect.any(String))
    expect(buyerScope).not.toBe(ticket.buyerScope)
    const replay=(data:object)=>player.request.post(origin+buyPath,{headers,data})
    expect((await replay(ticket)).status()).toBe(403)
    expect((await replay({...ticket,buyerScope})).status()).toBe(409)
    await balance(9,1,3)
    const next=capture()
    await buy.click()
    const newTicket=(await next).postDataJSON()
    expect(newTicket.buyerScope).toBe(buyerScope)
    expect(newTicket.requestId).not.toBe(ticket.requestId)
    await expect(player.getByRole('region',{name:'Inventar'}).getByText('Gold: 6',{exact:true})).toBeVisible()
    await balance(6,2,2)
  }finally{
    await player.close()
  }
})
