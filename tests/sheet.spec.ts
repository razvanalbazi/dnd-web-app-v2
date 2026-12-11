import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Attribute, Einsatz und Rast aktualisieren den eigenen Bogen',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const post=(url:string,data:object)=>page.request.post(url,{headers:{origin},data})
  const {id}=await(await post('/api/dm/campaigns',{name:'Fähigkeitenrunde'})).json()
  const url='/api/dm/campaigns/'+id
  await post(url+'/characters',{name:'Linde',hp:13})
  const {code}=await(await post(url+'/invite',{})).json()
  const player=await browser.newPage({viewport:{width:390,height:844}})
  try{
    await player.goto(origin+'/player#'+code)
    await player.getByLabel('Dein Spielername').fill('Mira')
    await player.getByRole('button',{name:'Speichern'}).click()
    await expect(player.getByText('Die Spielleitung weist dir einen Charakter zu.')).toBeVisible()
    const state=await(await page.request.get(url)).json(),hero=state.characters[0]
    await post(url+'/members/'+state.members[0].id,{character:hero.id})
    await page.reload()
    await page.getByRole('button',{name:'Fähigkeitenrunde'}).click()
    await page.getByText('Charakterbogen · Linde').click()
    await page.getByLabel('Weisheit').fill('16')
    await page.getByRole('button',{name:'Fähigkeit ergänzen'}).click()
    await page.getByLabel('Name der Fähigkeit').fill('Wachblick')
    await page.getByLabel('Angriffsbonus').fill('2')
    await page.getByLabel('Erholung').selectOption('long')
    await page.getByRole('button',{name:'Bogen speichern'}).click()
    await expect(player.getByText('Angriffsbonus +2')).toBeVisible()
    await expect(player.getByText('16 (+3)')).toBeVisible()
    await page.getByRole('button',{name:'Wachblick einsetzen (1/1)'}).click()
    await expect(player.getByText(/Wachblick · 0\/1/)).toBeVisible()
    await page.getByRole('button',{name:'Kurze Rast'}).click()
    await expect(page.getByRole('button',{name:'Wachblick einsetzen (0/1)'})).toBeDisabled()
    await page.getByRole('button',{name:'Lange Rast'}).click()
    await expect(player.getByText(/Wachblick · 1\/1/)).toBeVisible()
    const endpoint=url+'/characters/'+hero.id+'/sheet'
    expect((await post(endpoint,{action:'use',index:0,revision:0})).status()).toBe(409)
    expect((await player.request.post(endpoint,{headers:{origin},data:{action:'long',revision:4}})).status()).toBe(401)
    await page.getByLabel('Weisheit').fill('18')
    const snapshot=await(await page.request.get(url)).json()
    const revision=snapshot.characters[0].details.revision
    expect((await post(endpoint,{action:'short',revision})).status()).toBe(200)
    await page.getByRole('button',{name:'Bogen speichern'}).click()
    await expect(page.getByText('Eine neuere Version liegt vor. Dein Entwurf ist noch sichtbar.')).toBeVisible()
    await expect(page.getByLabel('Weisheit')).toHaveValue('18')
    await page.getByRole('button',{name:'Entwurf durch aktuellen Bogen ersetzen'}).click()
    await expect(page.getByLabel('Weisheit')).toHaveValue('16')
  }finally{await player.close()}
})
