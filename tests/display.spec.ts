import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
test('Beamer empfängt Freigabe, Raster und Schwarzbild',async({page,browser,request})=>{
 expect((await request.get('/api/display/events')).status()).toBe(401)
 await page.goto('/dm');await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'));await page.getByRole('button',{name:'Anmelden'}).click()
 const campaign=page.getByLabel('Neue Kampagne');await campaign.fill('Furt');await campaign.locator('xpath=ancestor::form').getByRole('button').click()
 const title=page.getByLabel('Szenentitel');await title.fill('Hinterhalt');await page.getByRole('button',{name:'Entwurf speichern'}).click()
 await page.getByRole('button',{name:'Beamer verbinden'}).click()
 const display=await browser.newPage()
 try{await display.goto(await page.getByLabel('Beamerlink').inputValue())
 await expect(display.getByLabel('Schwarzbild')).toBeVisible()
 await expect(display.getByText('Hinterhalt')).toHaveCount(0)
 await page.getByRole('button',{name:'Szene freigeben'}).click()
 await expect(display.getByText('Hinterhalt')).toBeVisible()
 await title.fill('Verborgene Szene');await page.getByRole('button',{name:'Entwurf speichern'}).click()
 const origin=new URL(page.url()).origin
 const campaigns=await(await page.request.get('/api/dm/campaigns')).json()
 const id=campaigns.find((c:{name:string})=>c.name==='Furt').id
 expect((await page.request.post('/api/dm/campaigns/'+id+'/projection',{headers:{origin},data:{action:'publish',title:'Hinterhalt'}})).status()).toBe(409)
 await page.getByLabel('Rasterweite in Pixeln').fill('72');await page.getByRole('button',{name:'Raster übernehmen'}).click()
 await expect(display.locator('.grid')).toHaveCSS('background-size','72px 72px, 72px 72px')
 await display.reload();await expect(display.getByText('Hinterhalt')).toBeVisible();await expect(display.getByText('Verborgene Szene')).toHaveCount(0)
 expect((await display.request.get('/api/dm/campaigns')).status()).toBe(401)
 await page.getByRole('button',{name:'Schwarzbild',exact:true}).click();await expect(display.getByLabel('Schwarzbild')).toBeVisible()
 await page.getByRole('button',{name:'Szene freigeben'}).click();await expect(display.getByText('Verborgene Szene')).toBeVisible()
 await display.goto(origin+'/display#ungueltig')
 await expect(display.getByText('Beamerlink ungültig.')).toBeVisible();await expect(display.getByText('Verborgene Szene')).toHaveCount(0)
 }finally{await display.close()}
})
