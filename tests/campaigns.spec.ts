import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
test('Kampagnen, Einladung, Zuweisung und Widerruf',async({page,browser})=>{
 await page.goto('/dm')
 await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
 await page.getByRole('button',{name:'Anmelden'}).click()
 const save=async(label:string,name:string)=>{
  const input=page.getByLabel(label,{exact:true})
  await input.fill(name)
  await input.locator('xpath=ancestor::form').getByRole('button').click()
 }
 await save('Neue Kampagne','Nord');await expect(page.getByRole('heading',{name:'Nord'})).toBeVisible()
 await page.getByLabel('Klasse',{exact:true}).fill('Pfadfinder')
 await page.getByLabel('Stufe',{exact:true}).fill('3')
 await save('Neuer Charakter','Farn');await expect(page.getByLabel('Charakter: Farn')).toBeVisible()
 await save('Neue Kampagne','Süd');await expect(page.getByRole('heading',{name:'Süd'})).toBeVisible()
 await expect(page.getByLabel('Charakter: Farn')).toHaveCount(0)
 await page.getByRole('button',{name:'Nord',exact:true}).click()
 let release!:()=>void
 const gate=new Promise<void>(resolve=>{release=resolve})
 await page.route('**/invite',async route=>{const response=await route.fetch();await gate;await route.fulfill({response})},{times:1})
 const sent=page.waitForRequest('**/invite')
 await page.getByRole('button',{name:'Einladung erstellen'}).click()
 await sent
 await page.getByRole('button',{name:'Süd',exact:true}).click()
 await expect(page.getByRole('heading',{name:'Süd'})).toBeVisible()
 const done=page.waitForResponse('**/invite')
 release();await done
 await expect(page.getByLabel('Einladungslink')).toHaveCount(0)
 await page.getByRole('button',{name:'Nord',exact:true}).click()
 await page.getByRole('button',{name:'Einladung erstellen'}).click()
 const link=await page.getByLabel('Einladungslink').inputValue()
 const player=await browser.newPage()
 try{
  await player.goto(link)
  await player.getByLabel('Dein Spielername').fill('Ada')
  await player.getByRole('button',{name:'Speichern'}).click()
  await expect(player.getByText('Die Spielleitung weist dir einen Charakter zu.')).toBeVisible()
  await page.getByRole('button',{name:'Teilnehmer aktualisieren'}).click()
  await page.getByRole('combobox',{name:'Ada'}).selectOption({label:'Farn'})
  await expect.poll(async()=>(await (await player.request.get('/api/player')).json()).hero).toBe('Farn')
  await player.reload()
  await expect(player.getByText('Pfadfinder · Stufe 3')).toBeVisible()
  await expect(player.getByText('10 Lebenspunkte')).toBeVisible()
  expect((await player.request.get('/api/dm/campaigns')).status()).toBe(401)
  const origin=new URL(link).origin
  expect((await player.request.post('/api/player/join',{headers:{origin},data:{code:new URL(link).hash.slice(1),name:'Bob'}})).status()).toBe(403)
  const campaigns=await(await page.request.get('/api/dm/campaigns')).json()
  const north=campaigns.find((c:{name:string})=>c.name==='Nord'),south=campaigns.find((c:{name:string})=>c.name==='Süd')
  const details=await(await page.request.get('/api/dm/campaigns/'+north.id)).json()
  expect((await page.request.post('/api/dm/campaigns/'+south.id+'/characters/'+details.characters[0].id,{headers:{origin},data:{name:'Fremd',hp:1}})).status()).toBe(404)
  await player.goto(origin+'/player#werte')
  await expect(player.getByRole('heading',{name:'Farn'})).toBeVisible()
  await player.goto(link)
  await expect(player.getByLabel('Dein Spielername')).toBeVisible()
  await expect(player.getByRole('heading',{name:'Farn'})).toHaveCount(0)
  const originalSession=await page.context().browser()!.newContext({storageState:await player.context().storageState(),baseURL:origin})
  const newInvite=async()=>{const r=await page.request.post('/api/dm/campaigns/'+north.id+'/invite',{headers:{origin},data:{}});return (await r.json()).code}
  const first=await newInvite(),second=await newInvite()
  let unblock!:()=>void
  const hold=new Promise<void>(resolve=>{unblock=resolve})
  await player.route('**/api/player/join',async route=>{const response=await route.fetch();await hold;await route.fulfill({response})},{times:1})
  await player.goto(origin+'/player#'+first)
  await player.getByLabel('Dein Spielername').fill('Mira')
  const sending=player.waitForRequest('**/api/player/join')
  await player.getByRole('button',{name:'Speichern'}).click();await sending
  await player.goto(origin+'/player#'+second)
  const handled=player.waitForResponse('**/api/player/join');unblock();await handled
  await expect(player.getByRole('button',{name:'Speichern'})).toBeEnabled()
  expect(new URL(player.url()).hash.slice(1)===second).toBe(true)
  await page.getByRole('button',{name:'Zugang widerrufen'}).click()
  await expect.poll(async()=>(await originalSession.request.get('/api/player')).status()).toBe(401)
  await originalSession.close()
 }finally{await player.close()}
})
