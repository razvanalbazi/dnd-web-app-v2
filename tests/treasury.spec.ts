import {test, expect, type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Gruppenkasse, Beute und Ausrüstung sind je Kampagne und Figur getrennt',async({page,browser})=>{
  const players:Page[]=[]
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const get=async(path:string)=>(await page.request.get(origin+path)).json()
  const campaign=async(name:string)=>{
    const res=await post('/api/dm/campaigns',{name})
    expect(res.ok()).toBe(true)
    return '/api/dm/campaigns/'+(await res.json()).id
  }
  const own=await campaign('Schatz der Furt'),foreign=await campaign('Fremde Schatzkammer')
  const endpoint=own+'/treasury'
  const grant=(action:string,fields:object={})=>post(endpoint,{action,requestId:randomUUID(),...fields})
  const ids:string[]=[]
  const itemName='Silberne Spange'
  const template=await post(own+'/items',{requestId:randomUUID(),name:itemName,description:'Eine Gewandspange.'})
  const {id:itemId}=await template.json()
  try {
    expect((await post(foreign+'/characters',{name:'Fremde Figur',hp:7})).ok()).toBe(true)
    const stranger=(await get(foreign)).characters[0].id
    for(const name of ['Morna','Elin']){
      expect((await post(own+'/characters',{name,hp:15})).ok()).toBe(true)
      const {code}=await(await post(own+'/invite',{})).json()
      const player=await browser.newPage({viewport:{width:390,height:844}})
      players.push(player)
      expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name}})).status()).toBe(204)
      const state=await get(own)
      const id=state.characters.find((h:{name:string})=>h.name===name).id
      ids.push(id)
      const member=state.members.find((m:{name:string})=>m.name===name)
      expect((await post(own+'/members/'+member.id,{character:id})).ok()).toBe(true)
      await player.goto(origin+'/player')
      await expect(player.getByRole('heading',{name,exact:true})).toBeVisible()
    }

    await page.reload()
    await page.getByRole('button',{name:'Schatz der Furt',exact:true}).click()
    const submit=async(label:string)=>{
      const wait=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===endpoint)
      await page.getByRole('button',{name:label,exact:true}).click()
      const response=await wait
      expect(response.status()).toBe(204)
      return response.request().postDataJSON()
    }
    const booking=page.getByRole('combobox',{name:'Buchung',exact:true})
    const quantity=page.getByLabel('Buchungsmenge')
    await booking.selectOption({label:'Gold einbuchen'})
    await quantity.fill('12')
    const credit=await submit('Buchung bestätigen')
    expect((await post(endpoint,credit)).status()).toBe(204)
    expect((await post(endpoint,{...credit,quantity:13})).status()).toBe(409)
    expect((await post(endpoint,{action:['gold-add'],quantity:1,requestId:randomUUID()})).status()).toBe(400)
    expect((await get(endpoint)).gold).toBe(12)

    await booking.selectOption({label:'Gegenstand einbuchen'})
    await page.getByLabel('Beutegegenstand').selectOption(itemId)
    await quantity.fill('2')
    const stock=await submit('Buchung bestätigen')
    expect((await post(endpoint,stock)).status()).toBe(204)
    expect((await get(endpoint)).loot).toMatchObject([{id:itemId,quantity:2}])
    expect((await grant('loot-give',{itemId,characterId:ids[0],quantity:3})).status()).toBe(409)
    expect((await grant('gold-give',{characterId:ids[0],quantity:13})).status()).toBe(409)
    expect((await grant('equip',{itemId,characterId:ids[1],equipped:true})).status()).toBe(409)

    await booking.selectOption({label:'Gegenstand verteilen'})
    await page.getByLabel('Beutegegenstand').selectOption(itemId)
    await page.getByLabel('Beuteempfänger').selectOption(ids[0])
    await quantity.fill('1')
    const handed=await submit('Buchung bestätigen')
    expect((await post(endpoint,handed)).status()).toBe(204)
    await page.getByLabel('Figur ausstatten').selectOption(ids[0])
    const equipped=await submit(itemName+' ausrüsten')
    expect((await post(endpoint,equipped)).status()).toBe(204)
    expect((await post(endpoint,{...equipped,equipped:false})).status()).toBe(409)

    await booking.selectOption({label:'Gold verteilen'})
    await page.getByLabel('Beuteempfänger').selectOption(ids[0])
    await quantity.fill('5')
    const transfer=await submit('Buchung bestätigen')
    expect((await post(endpoint,transfer)).status()).toBe(204)
    const [recipient,other]=players
    await expect(recipient.getByText('Gold: 5',{exact:true})).toBeVisible()
    await expect(recipient.getByText(itemName,{exact:true})).toBeVisible()
    await expect(recipient.getByText('Ausgerüstet',{exact:true})).toBeVisible()
    await expect(other.getByText('Gold: 0',{exact:true})).toBeVisible()
    await expect(other.getByText(itemName,{exact:true})).toHaveCount(0)
    expect((await get(endpoint)).gold).toBe(7)
    expect((await get(endpoint)).loot).toMatchObject([{id:itemId,quantity:1}])

    expect((await grant('loot-give',{itemId,characterId:stranger,quantity:1})).status()).toBe(404)
    expect((await post(foreign+'/treasury',{action:'loot-add',itemId,quantity:1,requestId:randomUUID()})).status()).toBe(404)
    expect((await get(foreign+'/treasury')).loot).toEqual([])
    expect((await get(foreign+'/treasury')).gold).toBe(0)
    expect((await other.request.get(origin+endpoint)).status()).toBe(401)
    expect((await other.request.post(origin+endpoint,{headers,data:{...transfer,requestId:randomUUID()}})).status()).toBe(401)
    const ownSheet=await(await other.request.get(origin+'/api/player')).json()
    expect(ownSheet.inventory).toEqual([])
    expect(ownSheet.gold).toBe(0)
    expect(ownSheet).not.toHaveProperty('loot')
    expect(ownSheet).not.toHaveProperty('characters')

    // Another DM empties precisely the selected second stack while the form stays open.
    const lastItem=await post(own+'/items',{requestId:randomUUID(),name:'Zweiter Stapel',description:''})
    const lastItemId=(await lastItem.json()).id
    expect((await grant('loot-add',{itemId:lastItemId,quantity:1})).status()).toBe(204)
    await page.getByRole('button',{name:'Bestand aktualisieren'}).click()
    await booking.selectOption({label:'Gegenstand verteilen'})
    const selectedItem=page.getByLabel('Beutegegenstand')
    await selectedItem.selectOption(lastItemId)
    await page.getByLabel('Beuteempfänger').selectOption(ids[0])
    await quantity.fill('1')
    await expect(page.getByRole('button',{name:'Buchung bestätigen'})).toBeEnabled()
    const secondDm=await browser.newContext()
    try {
      const login=await secondDm.request.post(origin+'/api/login',{headers,data:{key:readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8')}})
      expect(login.status()).toBe(204)
      expect((await secondDm.request.post(origin+endpoint,{headers,data:{
        action:'loot-give',itemId:lastItemId,characterId:ids[1],quantity:1,requestId:randomUUID()
      }})).status()).toBe(204)
    } finally {await secondDm.close()}
    await page.getByRole('button',{name:'Bestand aktualisieren'}).click()
    await expect(selectedItem).toHaveValue('')
    await expect(page.getByRole('button',{name:'Buchung bestätigen'})).toBeDisabled()
    const remaining=await get(endpoint)
    expect(remaining.loot).toMatchObject([{id:itemId,quantity:1}])
    expect(remaining.characters.find((c:{id:string})=>c.id===ids[0]).inventory).toMatchObject([{id:itemId,quantity:1}])
    await selectedItem.selectOption(itemId)
    await expect(page.getByRole('button',{name:'Buchung bestätigen'})).toBeEnabled()

    // Distinct requests racing for the last seven coins must not overdraw the pool.
    const competing=await Promise.all([
      grant('gold-give',{characterId:ids[1],quantity:6}),
      grant('gold-give',{characterId:ids[1],quantity:6})
    ])
    expect(competing.map(response=>response.status()).sort()).toEqual([204,409])
    expect((await get(endpoint)).gold).toBe(1)
    await other.reload()
    await expect(other.getByText('Gold: 6',{exact:true})).toBeVisible()
    await submit(itemName+' ablegen')
    await expect(recipient.getByText('Ausgerüstet',{exact:true})).toHaveCount(0)
    await expect(recipient.getByText(itemName,{exact:true})).toBeVisible()
  }finally{
    await Promise.all(players.map(p=>p.close()))
  }
})
