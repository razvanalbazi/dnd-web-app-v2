import {expect,test,type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('Questfreigaben zeigen nur die bestätigte Fassung bis zum Widerruf',async({page,browser})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin,headers={origin}
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers,data})
  const campaign=async(name:string)=>'/api/dm/campaigns/'+(await(await post('/api/dm/campaigns',{name})).json()).id
  const label='Furtrunde '+randomUUID().slice(0,6)
  const foreignLabel='Gegenrunde '+randomUUID().slice(0,6)
  const own=await campaign(label),foreign=await campaign(foreignLabel),path=own+'/quests'
  const title='Brief an der Furt',text='Bringt den Brief zum Tor.',secret='Privater Abschlussentwurf'
  const guest=await browser.newPage(),outsider=await browser.newPage(),unassigned=await browser.newPage(),display=await browser.newPage()
  async function joinHero(p:Page,base:string,name:string,assigned:boolean){
    const {code}=await(await post(base+'/invite',{})).json()
    expect((await p.request.post(origin+'/api/player/join',{headers,data:{name,code}})).ok()).toBe(true)
    if(assigned){
      expect((await post(base+'/characters',{name,hp:10})).ok()).toBe(true)
      const table=await(await page.request.get(origin+base)).json()
      const member=table.members.find((m:{name:string})=>m.name===name)
      const hero=table.characters.find((h:{name:string})=>h.name===name)
      expect((await post(base+'/members/'+member.id,{character:hero.id})).ok()).toBe(true)
    }
    await p.goto(origin+'/player')
  }
  const playerQuests=async(p:Page)=>(await(await p.request.get(origin+'/api/player')).json()).quests
  const list=async()=>(await(await page.request.get(origin+path)).json()).quests
  try{
    await joinHero(guest,own,'Silva',true)
    await joinHero(unassigned,own,'Wartender Gast',false)
    await joinHero(outsider,foreign,'Nora',true)
    const stream:unknown[]=[]
    const cdp=await display.context().newCDPSession(display)
    await cdp.send('Network.enable')
    cdp.on('Network.eventSourceMessageReceived',e=>{if(e.eventName==='message')stream.push(JSON.parse(e.data))})
    const invite=await(await post(own+'/projection',{action:'invite'})).json()
    await display.goto(origin+'/display#'+invite.code)
    await expect.poll(()=>stream.length).toBeGreaterThan(0)
    await page.reload()
    await page.getByRole('button',{name:label,exact:true}).click()
    const dm=page.getByRole('region',{name:'Questverwaltung'})
    const playerList=guest.getByRole('region',{name:'Quests',exact:true})
    async function submit(button:string){
      const captured=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST')
      await dm.getByRole('button',{name:button,exact:true}).click()
      const response=await captured
      expect(response.ok()).toBe(true)
      return response.request().postDataJSON()
    }
    await dm.getByLabel('Questtitel').fill(title)
    await dm.getByLabel('Questbeschreibung').fill(text)
    const creation=await submit('Quest anlegen')
    const first=(await list())[0]
    expect(first).toMatchObject({title,text,status:'open',revision:1,published:null})
    expect(await playerQuests(guest)).toEqual([])
    await guest.reload()
    await expect(guest.getByText(title,{exact:true})).toHaveCount(0)
    const edit=()=>dm.getByRole('button',{name:title+' bearbeiten',exact:true}).click()
    await edit()
    const publish=await submit('Gespeicherte Quest veröffentlichen')
    const published={id:first.id,title,text,status:'open'}
    expect(await playerQuests(guest)).toEqual([published])
    await expect(playerList.getByText(text,{exact:true})).toBeVisible()
    expect(await playerQuests(unassigned)).toEqual([])
    expect(await playerQuests(outsider)).toEqual([])
    for(const p of [guest,unassigned,outsider,display]){
      expect((await p.request.get(origin+path)).status()).toBe(401)
      expect((await p.request.post(origin+path,{headers,data:publish})).status()).toBe(401)
    }
    expect((await post(foreign+'/quests',{...publish,requestId:randomUUID()})).status()).toBe(404)
    await edit()
    await dm.getByLabel('Questbeschreibung').fill(secret)
    await dm.getByLabel('Queststatus').selectOption('done')
    const saved=await submit('Quest speichern')
    await expect(dm.getByText('Entwurf · Erledigt',{exact:true})).toBeVisible()
    await expect(dm.getByText('Spielerfassung · '+title+' · Offen',{exact:true})).toBeVisible()
    expect((await list())[0]).toMatchObject({text:secret,status:'done',published:{title,text,status:'open'}})
    expect(await playerQuests(guest)).toEqual([published])
    await guest.reload()
    await expect(playerList.getByText(text,{exact:true})).toBeVisible()
    await expect(guest.getByText(secret,{exact:true})).toHaveCount(0)
    expect((await post(path,{...saved,requestId:randomUUID(),text:'Veralteter Text'})).status()).toBe(409)
    expect((await post(path,{...saved,text:'Abweichender Beleg'})).status()).toBe(409)
    const revision=(await list())[0].revision
    for(const ticket of [creation,publish,saved]){
      const replay=await post(path,ticket)
      expect(replay.status()).toBe(200)
      expect(await replay.json()).toEqual({id:first.id})
    }
    expect((await list())[0].revision).toBe(revision)
    expect(await playerQuests(guest)).toEqual([published])
    await edit()
    const finalPublish=await submit('Gespeicherte Quest veröffentlichen')
    expect(await playerQuests(guest)).toEqual([{...published,text:secret,status:'done'}])
    await expect(playerList.getByText(secret,{exact:true})).toBeVisible()
    for(const action of ['draft','publish'])expect((await post(own+'/projection',{action,mode:'map',title:'Öffentliche Furt'})).ok()).toBe(true)
    await expect.poll(()=>stream.at(-1)).toEqual({black:0,mode:'map',published:'Öffentliche Furt',grid:48})
    const displayData=JSON.stringify([stream,await display.locator('main').innerText()])
    for(const value of [first.id,title,text,secret])expect(displayData.includes(value)).toBe(false)
    expect(await playerQuests(outsider)).toEqual([])
    expect(await playerQuests(unassigned)).toEqual([])
    await edit()
    await submit('Questfreigabe widerrufen')
    expect((await post(path,finalPublish)).status()).toBe(200)
    expect(await playerQuests(guest)).toEqual([])
    await guest.reload()
    await expect(guest.getByRole('heading',{name:'Silva'})).toBeVisible()
    await expect(guest.getByText(secret,{exact:true})).toHaveCount(0)
    await expect(dm.getByText('Entwurf · Erledigt',{exact:true})).toBeVisible()
    await expect(dm.getByText('Keine Spielerfreigabe',{exact:true})).toBeVisible()
    expect((await list())[0]).toMatchObject({text:secret,status:'done',published:null})
    // The server confirms a historic publish receipt after another DM has revoked it.
    await edit()
    await page.route(origin+path,async route=>{
      expect((await route.fetch()).ok()).toBe(true)
      await route.abort('connectionreset')
    },{times:1})
    await dm.getByRole('button',{name:'Gespeicherte Quest veröffentlichen'}).click()
    await expect(dm.getByRole('button',{name:'Quest erneut bestätigen'})).toBeVisible()
    const latest=(await list())[0]
    expect((await post(path,{action:'revoke',id:first.id,revision:latest.revision,requestId:randomUUID()})).ok()).toBe(true)
    await submit('Quest erneut bestätigen')
    await expect(dm.getByText('Auftrag bestätigt.',{exact:true})).toBeVisible()
    await expect(dm.getByText('Keine Spielerfreigabe',{exact:true})).toBeVisible()
    expect(await playerQuests(guest)).toEqual([])
    for(const target of [foreignLabel,label,foreignLabel,label]){
      await page.getByRole('button',{name:target,exact:true}).click()
      await expect(page.getByRole('heading',{name:target,exact:true})).toBeVisible()
      await expect(dm).toHaveCount(1)
      await expect(dm.getByLabel('Questbeschreibung',{exact:true})).toHaveCount(1)
      if(target===label)await expect(dm.getByText(title,{exact:true})).toBeVisible()
      else await expect(dm.getByText('Keine Quests angelegt.')).toBeVisible()
    }
  }finally{await Promise.all([guest.close(),unassigned.close(),outsider.close(),display.close()])}
})
