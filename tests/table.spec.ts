import {test,expect,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
test('Ein Tisch mit DM, fünf Spielern und Beamer',async({page,browser})=>{
 const clients:Page[]=[]
 try{
  await page.goto('/dm');await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const post=(url:string,data:object)=>page.request.post(url,{headers:{origin},data})
  const {id}=await(await post('/api/dm/campaigns',{name:'Fünfergruppe'})).json()
  const url='/api/dm/campaigns/'+id
  for(let i=1;i<=5;i++){
   const name='Held '+i
   await post(url+'/characters',{name,hp:10+i})
   const {code}=await(await post(url+'/invite',{})).json()
   const player=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
   clients.push(player);await player.goto(origin+'/player#'+code)
   await player.getByLabel('Dein Spielername').fill('Gast '+i);await player.getByRole('button',{name:'Speichern'}).click()
   await expect(player.getByText('Die Spielleitung weist dir einen Charakter zu.')).toBeVisible()
   const detail=await(await page.request.get(url)).json()
   const hero=detail.characters.find((h:{name:string})=>h.name===name),member=detail.members.find((m:{name:string})=>m.name==='Gast '+i)
   await post(url+'/members/'+member.id,{character:hero.id})
  }
  const {code}=await(await post(url+'/projection',{action:'invite'})).json()
  const display=await browser.newPage();clients.push(display);await display.goto(origin+'/display#'+code)
  await expect(display.getByLabel('Schwarzbild')).toBeVisible()
  await post(url+'/projection',{action:'draft',title:'Flussfurt'});await post(url+'/projection',{action:'publish',title:'Flussfurt'})
  await expect(display.getByText('Flussfurt')).toBeVisible()
  for(let i=0;i<5;i++){await expect(clients[i].getByText((11+i)+' Lebenspunkte')).toBeVisible();await expect(clients[i].getByRole('heading',{name:'Held '+(i+1)})).toBeVisible()}
  await display.reload();await expect(display.getByText('Flussfurt')).toBeVisible()
 }finally{await Promise.all(clients.map(p=>p.close()))}
})
