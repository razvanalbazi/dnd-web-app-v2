import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('Neue Bogenrevision verwirft den Wurfentwurf; Antwortverlust bucht denselben Einsatz nur einmal',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const post=async(path:string,data:object)=>{
    const response=await page.request.post(origin+path,{headers:{origin},data})
    expect(response.ok()).toBe(true)
    return response
  }
  const {id}=await(await post('/api/dm/campaigns',{name:'Runde mit neuem Bogen'})).json()
  const campaign='/api/dm/campaigns/'+id
  const detail=async()=>(await page.request.get(campaign)).json()
  await post(campaign+'/characters',{name:'Mara',hp:20})
  const hero=(await detail()).characters[0]
  const ability=(name:string)=>({name,description:'',remaining:2,maximum:2,recovery:'long'})
  const saveSheet=async(revision:number,names:string[])=>post(campaign+'/characters/'+hero.id+'/sheet',{
    action:'edit',revision,scores:hero.details.scores,abilities:names.map(ability)
  })
  await saveSheet(0,['Fährte','Sprung'])
  const {code}=await(await post(campaign+'/invite',{})).json()
  const player=await browser.newPage()
  try{
    await player.goto(origin+'/player#'+code)
    await player.getByLabel('Dein Spielername').fill('Gast')
    await player.getByRole('button',{name:'Speichern'}).click()
    await expect(player.getByText('Die Spielleitung weist dir einen Charakter zu.')).toBeVisible()
    const member=(await detail()).members[0]
    await post(campaign+'/members/'+member.id,{character:hero.id})
    await post(campaign+'/battle',{action:'start',requestId:randomUUID(),revision:0,heroes:[hero.id],initiatives:[15,9],enemies:[{name:'Späher',hp:10,armor:10,initiative:9}]})
    await post(campaign+'/battle',{action:'player-actions',enabled:true,revision:1,requestId:randomUUID()})
    const roll=player.getByLabel('Physischer Angriffswurf')
    const select=player.getByLabel('Fähigkeit einsetzen')
    await roll.fill('20')
    await select.selectOption({label:'Fährte (2)'})
    await saveSheet(1,['Sprung','Fährte'])
    await expect(player.getByText('Spielstand geändert. Bitte die Eingabe erneut erfassen.')).toBeVisible()
    await expect(roll).toHaveValue('')
    await expect(select).toHaveValue('')
    await roll.fill('20')
    await select.selectOption({label:'Fährte (2)'})

    const submissions:string[]=[]
    await player.route('**/api/player/turn',async route=>{
      if(route.request().method()!=='POST')return route.continue()
      submissions.push(route.request().postData()!)
      if(submissions.length===1){
        const response=await route.fetch()
        expect(response.status()).toBe(200)
        return route.abort('connectionreset')
      }
      return route.continue()
    })
    await player.getByRole('button',{name:'Angriff senden'}).click()
    await expect(player.getByLabel('Physisch gewürfelter Schaden')).toBeVisible()
    expect(submissions).toHaveLength(2)
    expect(submissions[0]).toBe(submissions[1])
    expect((await detail()).characters[0].details.abilities.map((a:{remaining:number})=>a.remaining)).toEqual([2,1])
    await expect(player.getByText('Angriff bestätigt.')).toBeVisible()
    await post(campaign+'/battle',{action:'next',revision:3,requestId:randomUUID()})
    await expect(player.getByText('Warte auf deinen Zug.')).toBeVisible()
    await expect(player.getByText('Angriff bestätigt.')).toHaveCount(0)
  }finally{await player.close()}
})
