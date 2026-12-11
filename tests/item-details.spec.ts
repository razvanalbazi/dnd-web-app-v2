import {test,expect,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Echte Gegenstandswerte erscheinen in DM und eigenem Inventar; freie Altvorlagen bleiben ohne Werte',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const title='Inventarprüfung '+randomUUID().slice(0,8),name='Silberkompass',old='Wanderstab'
  const source=JSON.stringify({version:2,items:[{id:'silberkompass',name,rarity:'rare',value:0}],recipes:[]})
  const imported=await post('/api/dm/blueprints/import',{requestId:randomUUID(),name:title,source})
  expect(imported.ok()).toBe(true)
  const prefix='/api/dm/campaigns/'+(await imported.json()).id
  expect((await post(prefix+'/items',{requestId:randomUUID(),name:old,description:'Ein schlichter Stab.'})).ok()).toBe(true)
  async function joinHero(p:Page,hero:string){
    expect((await post(prefix+'/characters',{name:hero,hp:10})).ok()).toBe(true)
    const {code}=await(await post(prefix+'/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{name:hero,code}})).ok()).toBe(true)
    const state=await(await page.request.get(origin+prefix)).json()
    const member=state.members.find((r:{name:string})=>r.name===hero).id
    const character=state.characters.find((r:{name:string})=>r.name===hero).id
    expect((await post(prefix+'/members/'+member,{character})).ok()).toBe(true)
    await p.goto(origin+'/player')
    return character
  }
  const player=await browser.newPage(),other=await browser.newPage()
  try{
    const recipient=await joinHero(player,'Silva')
    await joinHero(other,'Neri')
    await page.reload()
    await page.getByRole('button',{name:title,exact:true}).click()
    const grant=page.getByRole('combobox',{name:'Gegenstand vergeben',exact:true}).locator('xpath=ancestor::form[1]')
    for(const item of [name,old]){
      await grant.getByLabel('Gegenstand vergeben').selectOption({label:item})
      if(item===name){
        const summary=grant.getByLabel('Details zu '+name)
        await summary.click()
        await expect(summary.locator('..').getByText('Selten',{exact:true})).toBeVisible()
        await expect(summary.locator('..').getByText('0 Gold',{exact:true})).toBeVisible()
      }
      await grant.getByLabel('Empfänger').selectOption(recipient)
      const done=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===prefix+'/grants')
      await grant.getByRole('button',{name:'Gegenstand übergeben'}).click()
      expect((await done).status()).toBe(204)
    }
    const checkCard=async(p:Page)=>{
      const scope=p===page?p.locator('li').filter({has:p.getByRole('button',{name:name+' ausrüsten'})}):p.getByRole('region',{name:'Inventar'})
      const toggle=scope.getByLabel('Details zu '+name,{exact:true})
      await expect(toggle).toBeVisible()
      const card=toggle.locator('..')
      if(await card.getAttribute('open')===null)await toggle.click()
      await expect(card.getByText('Selten',{exact:true})).toBeVisible()
      await expect(card.getByText('0 Gold',{exact:true})).toBeVisible()
    }
    await page.getByLabel('Figur ausstatten').selectOption(recipient)
    await checkCard(page)
    await player.reload()
    await checkCard(player)
    const legacy=player.locator('details').filter({has:player.locator('summary').filter({hasText:old})})
    await legacy.locator('summary').click()
    await expect(legacy.getByText('Ein schlichter Stab.',{exact:true})).toBeVisible()
    await expect(legacy.getByText(/Seltenheit|Basiswert|0 Gold/)).toHaveCount(0)
    const inventory=(await(await player.request.get(origin+'/api/player')).json()).inventory
    const modern=inventory.find((r:{name:string})=>r.name===name)
    expect(modern).toMatchObject({rarity:'rare',value:0})
    expect(modern).not.toHaveProperty('blueprintId')
    const plain=inventory.find((r:{name:string})=>r.name===old)
    expect(plain).not.toHaveProperty('value')
    expect(plain).not.toHaveProperty('rarity')
    await other.reload()
    const foreignSheet=await(await other.request.get(origin+'/api/player')).json()
    expect(foreignSheet.inventory).toEqual([])
    expect(JSON.stringify(foreignSheet)).not.toContain(name)
    await expect(other.getByRole('region',{name:'Inventar'}).getByText(name)).toHaveCount(0)
  }finally{
    await Promise.all([player.close(),other.close()])
  }
})
