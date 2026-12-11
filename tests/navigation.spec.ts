import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

test('Tastatur öffnet die Rollen und bedient die Studio-Navigation', async ({page})=>{
  await page.setViewportSize({width:1180,height:820})
  await page.goto('/')
  await page.keyboard.press('Tab')
  const role=page.getByRole('link',{name:/DM Studio/})
  await expect(role).toBeFocused()
  await page.keyboard.press('Enter')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.keyboard.press('Enter')
  const toggle=page.getByRole('button',{name:'Navigation einklappen'})
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(toggle.or(page.getByRole('button',{name:'Navigation ausklappen'}))).toHaveAttribute('aria-expanded','false')
  await page.keyboard.press('Space')
  await expect(toggle).toHaveAttribute('aria-expanded','true')
  await page.getByRole('link',{name:'Kampagnen',exact:true}).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#dm-library$/)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
