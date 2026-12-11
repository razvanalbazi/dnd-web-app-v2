import {expect,test,type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Verkauf und Schmiede buchen einmalig und schützen Ausrüstung und Zugangswechsel',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const campaign=async(name:string)=>'/api/dm/campaigns/'+(await(await post('/api/dm/campaigns',{name})).json()).id
  const own=await campaign('Markt der Schmiede'),foreign=await campaign('Markt am Pass')
  const item=async(name:string)=>(await(await post(own+'/items',{name,description:'',requestId:randomUUID()})).json()).id as string
  const material=await item('Kupferstab'),product=await item('Kupferreif')
  const client=await browser.newPage(),other=await browser.newPage()
  async function assign(p:Page,prefix:string,name:string,characterId?:string){
    if(!characterId)expect((await post(prefix+'/characters',{name,hp:10})).ok()).toBe(true)
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{code,name}})).status()).toBe(204)
    const state=await(await page.request.get(origin+prefix)).json()
    const character:string=characterId??state.characters.find((c:{name:string})=>c.name===name).id
    const member:string=state.members.find((m:{name:string})=>m.name===name).id
    expect((await post(prefix+'/members/'+member,{character})).ok()).toBe(true)
    return {member,character}
  }
  const catalog=async(p:Page)=>(await p.request.get(origin+'/api/player/shop')).json()
  const dmCatalog=async()=>(await page.request.get(origin+own+'/shop')).json()
  try{
    const {member,character}=await assign(client,own,'Sora')
    const stranger=await assign(other,foreign,'Vale')
    const book=(action:string,fields:object)=>post(own+'/treasury',{action,requestId:randomUUID(),...fields})
    expect((await book('gold-add',{quantity:12})).status()).toBe(204)
    expect((await book('gold-give',{characterId:character,quantity:12})).status()).toBe(204)
    expect((await post(own+'/grants',{requestId:randomUUID(),characterId:character,itemId:material,quantity:4})).status()).toBe(204)
    expect((await book('equip',{characterId:character,itemId:material,equipped:true})).status()).toBe(204)
    expect((await post(own+'/shop',{action:'offer',requestId:randomUUID(),itemId:material,price:2,stock:1})).ok()).toBe(true)
    await page.reload()
    await page.getByRole('button',{name:'Markt der Schmiede',exact:true}).click()
    await page.getByLabel('Ankaufsware').selectOption(material)
    await page.getByLabel('Ankaufspreis in Gold').fill('3')
    await page.getByLabel('Ankaufsmenge').fill('5')
    await page.getByRole('button',{name:'Ankauf eröffnen'}).click()
    await page.getByLabel('Material',{exact:true}).selectOption(material)
    await page.getByLabel('Materialmenge').fill('2')
    await page.getByLabel('Erzeugnis',{exact:true}).selectOption(product)
    await page.getByLabel('Schmiedekosten in Gold').fill('1')
    await page.getByRole('button',{name:'Rezept eröffnen'}).click()
    await client.goto(origin+'/player')
    await other.goto(origin+'/player')
    const foreignShop=await catalog(other)
    expect(foreignShop.buybacks).toEqual([])
    expect(foreignShop.recipes).toEqual([])
    await expect(other.getByRole('button',{name:'Kupferreif schmieden'})).toHaveCount(0)
    const act=(p:Page,verb:string,data:object)=>p.request.post(origin+'/api/player/shop/'+verb,{headers,data})
    const submit=async(label:string,verb:string)=>{
      const path='/api/player/shop/'+verb
      const reply=client.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST')
      await client.getByRole('button',{name:label,exact:true}).click()
      const response=await reply
      expect(response.status()).toBe(204)
      return response.request().postDataJSON()
    }
    async function balance(gold:number,input:number,output:number){
      const profile=await(await client.request.get(origin+'/api/player')).json()
      expect(profile.gold).toBe(gold)
      expect(profile.inventory.find((row:{id:string})=>row.id===material)).toMatchObject({quantity:input,equipped:true})
      expect(profile.inventory.find((row:{id:string})=>row.id===product)?.quantity??0).toBe(output)
    }
    const bought=await submit('Kupferstab kaufen','buy')
    await balance(10,5,0)
    const sale=await submit('Kupferstab verkaufen','sell')
    expect((await act(client,'sell',sale)).status()).toBe(204)
    await balance(13,4,0)
    const craft=await submit('Kupferreif schmieden','craft')
    expect((await act(client,'craft',craft)).status()).toBe(204)
    await balance(12,2,1)
    for(const [verb,ticket,requestId] of [['buy',bought,sale.requestId],['sell',sale,craft.requestId],['craft',craft,bought.requestId]] as const){
      expect((await act(client,verb,{...ticket,requestId})).status()).toBe(409)
    }
    await balance(12,2,1)
    for(const [verb,ticket] of [['sell',sale],['craft',craft]] as const){
      expect((await act(other,verb,{...ticket,requestId:randomUUID(),buyerScope:foreignShop.buyerScope,characterId:stranger.character})).status()).toBe(404)
      expect((await act(client,verb,{...ticket,requestId:randomUUID(),characterId:stranger.character})).status()).toBe(403)
    }
    expect((await act(client,'craft',{...craft,requestId:randomUUID()})).status()).toBe(409)
    const attempts=await Promise.all([randomUUID(),randomUUID()].map(requestId=>act(client,'sell',{...sale,requestId})))
    expect(attempts.map(r=>r.status()).sort()).toEqual([204,409])
    await balance(15,1,1)
    expect((await dmCatalog()).buybacks.find((r:{id:string})=>r.id===sale.offerId).stock).toBe(3)
    expect((await post(own+'/members/'+member+'/revoke',{})).ok()).toBe(true)
    await assign(client,own,'Neue Sora',character)
    const {buyerScope}=await catalog(client)
    for(const [verb,ticket] of [['sell',sale],['craft',craft]] as const){
      expect((await act(client,verb,ticket)).status()).toBe(403)
      expect((await act(client,verb,{...ticket,buyerScope})).status()).toBe(409)
    }
    expect((await post(own+'/grants',{requestId:randomUUID(),characterId:character,itemId:material,quantity:4})).status()).toBe(204)
    await page.getByRole('button',{name:'Ankauf Kupferstab schließen'}).click()
    await page.getByRole('button',{name:'Rezept Kupferreif schließen'}).click()
    await expect.poll(async()=>{const s=await catalog(client);return [s.buybacks.length,s.recipes.length]}).toEqual([0,0])
    expect((await act(client,'sell',{...sale,buyerScope,requestId:randomUUID()})).status()).toBe(409)
    expect((await act(client,'craft',{...craft,buyerScope,requestId:randomUUID()})).status()).toBe(409)
    await balance(15,5,1)
    const recipe=(fee:number)=>post(own+'/shop',{action:'recipe',requestId:randomUUID(),inputItemId:material,inputQuantity:1,outputItemId:product,fee})
    const expensive=await recipe(16)
    expect(expensive.ok()).toBe(true)
    expect((await act(client,'craft',{...craft,buyerScope,requestId:randomUUID(),offerId:(await expensive.json()).id,expectedPrice:16})).status()).toBe(409)
    await balance(15,5,1)
    const free=await recipe(0)
    expect(free.ok()).toBe(true)
    expect((await act(client,'craft',{...craft,buyerScope,requestId:randomUUID(),offerId:(await free.json()).id,expectedPrice:0})).status()).toBe(204)
    await balance(15,4,2)
    const cap=await post(own+'/shop',{action:'buyback',requestId:randomUUID(),itemId:material,price:2,stock:1})
    expect(cap.ok()).toBe(true)
    const capId=(await cap.json()).id
    const contenders=await Promise.all([randomUUID(),randomUUID()].map(requestId=>act(client,'sell',{requestId,characterId:character,buyerScope,offerId:capId,expectedPrice:2})))
    expect(contenders.map(r=>r.status()).sort()).toEqual([204,409])
    await balance(17,3,2)
    const outsider=await(await other.request.get(origin+'/api/player')).json()
    expect(outsider.inventory).toEqual([])
    expect(outsider.gold).toBe(0)
  }finally{
    await Promise.all([client.close(),other.close()])
  }
})
