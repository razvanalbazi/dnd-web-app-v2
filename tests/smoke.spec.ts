import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
test('Rollenwechsel, geschützter Zugang und Abmeldung',async ({page,request})=>{
  await page.goto('/')
  for(const [name,heading] of [['Player Companion','Player Companion'],['Battlefield Display','Battlefield Display'],['DM Studio','DM Studio']]){
    await page.getByRole('link',{name:new RegExp(name)}).click()
    await expect(page.getByRole('heading',{name:heading})).toBeVisible()
    if(name!=='DM Studio') await page.goBack()
  }
  expect((await request.get('/api/dm')).status()).toBe(401)
  await page.getByLabel('DM-Zugangsschlüssel').fill('falsch')
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('status')).toHaveText('Zugangsschlüssel ungültig.')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  await page.reload()
  await page.getByRole('button',{name:'Abmelden'}).click()
  await expect(page.getByLabel('DM-Zugangsschlüssel')).toBeVisible()
  expect((await page.request.get('/api/dm')).status()).toBe(401)
})
