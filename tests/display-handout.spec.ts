import {test,expect,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Beamer-Handout und Spielerfreigabe haben getrennte öffentliche Fassungen',async({page,browser})=>{
  test.setTimeout(60000)
  const clients:Page[]=[]
  const origin=String(new URL(test.info().project.use.baseURL as string).origin)
  const key=readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8')
  const headers={origin}
  const dmPost=(dm:Page,path:string,data:object)=>dm.request.post(origin+path,{headers,data})
  const client=async()=>{const p=await browser.newPage();clients.push(p);return p}
  const login=async(dm:Page)=>{
    await dm.goto(origin+'/dm')
    await dm.getByLabel('DM-Zugangsschlüssel').fill(key)
    await dm.getByRole('button',{name:'Anmelden'}).click()
    await expect(dm.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  }
  const frames:Record<string,unknown>[]=[]
  try{
    await login(page)
    const otherDm=await client();await login(otherDm)
    async function table(dm:Page,name:string,hero:string){
      const campaign=await dmPost(dm,'/api/dm/campaigns',{name})
      expect(campaign.ok()).toBe(true)
      const prefix='/api/dm/campaigns/'+(await campaign.json()).id
      const post=(path:string,data:object)=>dmPost(dm,prefix+path,data)
      await post('/characters',{name:hero,hp:11})
      const player=await client(),display=await client()
      const invitation=await(await post('/invite',{})).json()
      expect((await player.request.post(origin+'/api/player/join',{headers,data:{code:invitation.code,name:hero}})).status()).toBe(204)
      const detail=await(await dm.request.get(origin+prefix)).json()
      await post('/members/'+detail.members[0].id,{character:detail.characters[0].id})
      await player.goto(origin+'/player')
      await expect(player.getByRole('heading',{name:hero,exact:true})).toBeVisible()
      if(dm===page){
        const devtools=await display.context().newCDPSession(display)
        await devtools.send('Network.enable')
        devtools.on('Network.eventSourceMessageReceived',event=>{
          if(event.eventName==='message')frames.push(JSON.parse(event.data))
        })
      }
      const screen=await(await post('/projection',{action:'invite'})).json()
      await display.goto(origin+'/display#'+screen.code)
      await expect(display.getByLabel('Schwarzbild')).toBeVisible()
      return {prefix,post,player,display}
    }
    const first=await table(page,'Handout am Pass','Mira')
    const foreign=await table(otherDm,'Handout im Tal','Enno')
    const upload=await page.request.post(origin+first.prefix+'/map?width=16&height=16',{
      headers:{...headers,'content-type':'application/octet-stream'},data:Buffer.alloc(16*16*3,95)
    })
    expect(upload.ok()).toBe(true)
    const {asset}=await upload.json()
    const mapTitle='Passweg'
    await first.post('/projection',{action:'draft',mode:'map',title:mapTitle})
    expect((await first.post('/projection',{action:'publish',mode:'map',title:mapTitle,asset})).ok()).toBe(true)
    const map=first.display.locator('img[src*="/api/display/map/"]')
    await expect(map).toBeVisible()
    const oldMap=new URL((await map.getAttribute('src'))!,origin).href
    expect((await first.display.request.get(oldMap)).status()).toBe(200)
    await page.reload()
    await page.getByRole('button',{name:'Handout am Pass',exact:true}).click()

    const editor=page.getByRole('region',{name:'Text-Handout',exact:true})
    const playerDTO=async(p:Page)=>(await(await p.request.get(origin+'/api/player')).json()).handout
    const speaker='Aushang am Pass',body='Der Steg öffnet bei Tagesanbruch.\nFolgt dem Fluss.'
    const party='Brief an Mira',privateText='Nur für die zugewiesene Figur: Tor Nummer drei.'
    async function save(title:string,text:string){
      await editor.getByLabel('Handout-Titel').fill(title)
      await editor.getByLabel('Handout-Text').fill(text)
      const done=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===first.prefix+'/handout')
      await editor.getByRole('button',{name:'Handout-Entwurf speichern'}).click()
      expect((await done).ok()).toBe(true)
    }
    await save(speaker,body)
    await expect(first.display.getByText(speaker,{exact:true})).toHaveCount(0)
    expect(await playerDTO(first.player)).toBeNull()
    await page.getByRole('button',{name:'Handout auf Beamer zeigen'}).click()
    await expect(first.display.getByRole('heading',{name:speaker,exact:true})).toBeVisible()
    await expect(first.display.getByText(body,{exact:true})).toBeVisible()
    expect((await first.display.request.get(oldMap)).status()).toBe(404)
    expect(await playerDTO(first.player)).toBeNull()
    await expect(foreign.display.getByLabel('Schwarzbild')).toBeVisible()
    expect(await playerDTO(foreign.player)).toBeNull()

    await save(party,privateText)
    await editor.getByRole('button',{name:'Für zugewiesene Spieler freigeben'}).click()
    await expect(first.player.getByRole('heading',{name:party,exact:true})).toBeVisible()
    expect(await playerDTO(first.player)).toEqual({title:party,text:privateText})
    expect(await playerDTO(foreign.player)).toBeNull()
    await first.display.reload()
    await expect(first.display.getByRole('heading',{name:speaker,exact:true})).toBeVisible()
    await expect(first.display.getByText(privateText,{exact:true})).toHaveCount(0)
    expect((await first.display.request.get(oldMap)).status()).toBe(404)
    await page.getByRole('button',{name:'Schwarzbild',exact:true}).click()
    await expect(first.display.getByLabel('Schwarzbild')).toBeVisible()
    expect(await playerDTO(first.player)).toEqual({title:party,text:privateText})
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    await expect(map).toBeVisible()
    expect(new URL((await map.getAttribute('src'))!,origin).href).not.toBe(oldMap)
    expect((await first.display.request.get(oldMap)).status()).toBe(404)
    await expect(foreign.display.getByLabel('Schwarzbild')).toBeVisible()
    const handoutFrames=frames.filter(frame=>frame.mode==='handout')
    expect(handoutFrames.length).toBeGreaterThanOrEqual(2)
    for(const frame of handoutFrames){
      expect(frame).toEqual({black:0,mode:'handout',published:speaker,text:body})
    }
    for(const frame of frames){
      expect(JSON.stringify(frame)).not.toContain(privateText)
      expect(JSON.stringify(frame)).not.toContain(party)
    }
  }finally{await Promise.all(clients.map(p=>p.close()))}
})
