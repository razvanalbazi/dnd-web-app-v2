import { test, expect, type Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Handout privat entwerfen, gezielt veröffentlichen, nach Neustart widerrufen',async({page,browser})=>{
  test.setTimeout(60_000)
  const port='43294'
  const origin='http://127.0.0.1:'+port
  const dir=mkdtempSync(join(tmpdir(),'spieltisch-handout-test-'))
  const start=()=>spawn(process.execPath,['server/start.ts'],{
    env:{...process.env,PORT:port,DATA_DIR:dir,BUILD_DIR:'.test-dist'},stdio:'ignore'
  })
  let processUnderTest=start()
  const own=await browser.newPage({viewport:{width:390,height:844}})
  const other=await browser.newPage({viewport:{width:390,height:844}})
  async function ready(){
    await expect.poll(async()=>{
      if(processUnderTest.exitCode!==null)return 0
      try{return (await page.request.get(origin)).status()}catch{return 0}
    }).toBe(200)
  }
  async function stop(){
    if(processUnderTest.exitCode===null && processUnderTest.signalCode===null){
      const done=once(processUnderTest,'exit')
      processUnderTest.kill()
      await done
    }
  }
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  async function campaign(name:string){
    const response=await post('/api/dm/campaigns',{name})
    expect(response.ok()).toBe(true)
    return '/api/dm/campaigns/'+(await response.json()).id
  }
  async function member(prefix:string,client:Page,name:string){
    expect((await post(prefix+'/characters',{name,hp:12})).status()).toBe(204)
    const {code}=await(await post(prefix+'/invite',{})).json()
    await client.goto(origin+'/player#'+code)
    await client.getByLabel('Dein Spielername').fill(name+' am Tisch')
    await client.getByRole('button',{name:'Speichern'}).click()
    await expect(client.getByText('Die Spielleitung weist dir einen Charakter zu.')).toBeVisible()
    const detail=await(await page.request.get(origin+prefix)).json()
    return async()=>{
      const assigned=await post(prefix+'/members/'+detail.members[0].id,{character:detail.characters[0].id})
      expect(assigned.status()).toBe(204)
      await expect(client.getByRole('heading',{name,exact:true})).toBeVisible()
    }
  }
  const dto=async(client:Page)=>(await client.request.get(origin+'/api/player')).json()
  try{
    await ready()
    await page.goto(origin+'/dm')
    await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(dir,'dm-key'),'utf8'))
    await page.getByRole('button',{name:'Anmelden'}).click()
    await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
    const north=await campaign('Der nördliche Pass'),south=await campaign('Die Südfurt')
    const assignOwn=await member(north,own,'Enna')
    const assignOther=await member(south,other,'Farn')
    await assignOther()
    await page.reload()
    await page.getByRole('button',{name:'Der nördliche Pass',exact:true}).click()
    const editor=page.getByRole('region',{name:'Text-Handout',exact:true})
    const title='Nachricht vom Pass'
    const text='Am Tor steht <em>Silber</em>.\nBei Sonnenaufgang öffnen.'
    const secret='Nur für die Spielleitung: Rückweg über den Tunnel.'
    await editor.getByLabel('Handout-Titel').fill(title)
    await editor.getByLabel('Handout-Text').fill(text)
    await editor.getByRole('button',{name:'Handout-Entwurf speichern'}).click()
    await expect(editor.getByText('Entwurf gespeichert.')).toBeVisible()
    expect(JSON.stringify(await dto(own))).not.toContain(title)
    expect(JSON.stringify(await dto(other))).not.toContain(text)
    const endpoint=north+'/handout'
    const stored=await(await page.request.get(origin+endpoint)).json()
    expect((await post(endpoint,{action:'publish',revision:stored.revision,title,text:'Andere Fassung'})).status()).toBe(409)
    expect((await post(endpoint,{action:'publish',revision:stored.revision-1,title,text})).status()).toBe(409)
    await editor.getByRole('button',{name:'Für zugewiesene Spieler freigeben'}).click()
    await expect(editor.getByText('Handout freigegeben.')).toBeVisible()
    expect(JSON.stringify(await dto(own))).not.toContain(title) // noch keine Figur
    await assignOwn()
    const visible=own.getByRole('region',{name:'Freigegebenes Handout'})
    await expect(visible.getByRole('heading',{name:title})).toBeVisible()
    expect(await visible.locator('p').textContent()).toBe(text)
    await expect(visible.locator('em')).toHaveCount(0)
    expect(JSON.stringify(await dto(other))).not.toContain(title)
    expect((await own.request.get(origin+endpoint)).status()).toBe(401)
    const forbidden=await other.request.post(origin+endpoint,{headers:{origin},data:{action:'revoke',revision:2}})
    expect(forbidden.status()).toBe(401)
    await editor.getByLabel('Handout-Text').fill(secret)
    await editor.getByRole('button',{name:'Handout-Entwurf speichern'}).click()
    await expect(editor.getByText('Entwurf gespeichert.')).toBeVisible()
    expect(JSON.stringify(await dto(own))).not.toContain(secret)
    await stop();processUnderTest=start();await ready()
    const persisted=await(await page.request.get(origin+endpoint)).json()
    expect(persisted).toMatchObject({title,text:secret,published:{title,text}})
    expect((await dto(own)).handout).toEqual({title,text})
    await own.reload()
    await expect(visible.getByRole('heading',{name:title})).toBeVisible()
    await editor.getByRole('button',{name:'Handout-Freigabe widerrufen'}).click()
    await expect(editor.getByText('Freigabe widerrufen.')).toBeVisible()
    await expect(visible).toHaveCount(0)
    expect(JSON.stringify(await dto(own))).not.toContain(title)
    expect(JSON.stringify(await dto(other))).not.toContain(secret)
  }finally{await own.close();await other.close();await stop()}
})
