import {test,expect} from '@playwright/test'
import {spawn} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import Fastify from 'fastify'
import {sheets} from '../server/sheets.ts'
import {inventory} from '../server/inventory.ts'

test('Nur die freigegebene Szene erreicht den Beamer beim Moduswechsel und Reconnect',async({page,browser})=>{
  const privateMap='Verdeckter Seitenpfad',privateScene='DM-Notiz im Mondwald'
  const mapTitle='Brücke zur Furt',sceneTitle='Abend am Fluss'
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const post=(path:string,data:object)=>page.request.post(origin+path,{headers:{origin},data})
  const {id}=await(await post('/api/dm/campaigns',{name:'Zwei Perspektiven'})).json()
  const campaign='/api/dm/campaigns/'+id
  const player=await browser.newPage()
  const display=await browser.newPage()
  try{
    await post(campaign+'/characters',{name:'Mira',hp:14})
    const {code}=await(await post(campaign+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers:{origin},data:{code,name:'Gast'}})).status()).toBe(204)
    const detail=await(await page.request.get(campaign)).json()
    await post(campaign+'/members/'+detail.members[0].id,{character:detail.characters[0].id})
    await player.goto(origin+'/player')
    await expect(player.getByRole('heading',{name:'Mira'})).toBeVisible()

    const events:Record<string,unknown>[]=[]
    const network=await display.context().newCDPSession(display)
    await network.send('Network.enable')
    network.on('Network.eventSourceMessageReceived',message=>{
      if(message.eventName==='message')events.push(JSON.parse(message.data))
    })
    await page.reload()
    await page.getByRole('button',{name:'Zwei Perspektiven'}).click()
    await page.getByRole('button',{name:'Beamer verbinden'}).click()
    await display.goto(await page.getByLabel('Beamerlink').inputValue())
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    const title=page.getByLabel('Szenentitel')
    const mode=page.getByLabel('Szenentyp')
    const projectionPost=()=>page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===campaign+'/projection')
    const save=async(name:string)=>{
      await title.fill(name)
      const result=projectionPost()
      await page.getByRole('button',{name:'Entwurf speichern',exact:true}).click()
      expect((await result).ok()).toBe(true)
    }
    const choose=async(value:string)=>{
      const result=projectionPost()
      await mode.selectOption(value)
      expect((await result).ok()).toBe(true)
    }
    await save(mapTitle)
    await page.getByLabel('Rasterweite in Pixeln').fill('68')
    await page.getByRole('button',{name:'Raster übernehmen'}).click()
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    await expect(display.getByText(mapTitle,{exact:true})).toBeVisible()
    await expect(display.locator('.grid')).toHaveCSS('background-size','68px 68px, 68px 68px')

    await choose('atmosphere')
    await save(privateScene)
    await expect(page.locator('.atmosphere').getByText(privateScene,{exact:true})).toBeVisible()
    await expect(display.getByText(mapTitle,{exact:true})).toBeVisible()
    await save(sceneTitle)
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    await expect(display.locator('.atmosphere').getByText(sceneTitle,{exact:true})).toBeVisible()
    await expect(display.locator('.grid')).toHaveCount(0)

    await choose('map')
    await expect(title).toHaveValue(mapTitle)
    await save(privateMap)
    await display.reload()
    await expect(display.locator('.atmosphere').getByText(sceneTitle,{exact:true})).toBeVisible()
    expect((await display.request.get(origin+campaign+'/projection')).status()).toBe(401)
    expect((await player.request.get(origin+campaign+'/projection')).status()).toBe(401)
    expect((await player.request.get(origin+'/api/display/events',{timeout:2000})).status()).toBe(401)
    const playerData=JSON.stringify(await(await player.request.get(origin+'/api/player')).json())
    for(const name of [mapTitle,sceneTitle,privateScene,privateMap])expect(playerData).not.toContain(name)
    await save(mapTitle)
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    await expect(display.locator('.map').getByText(mapTitle,{exact:true})).toBeVisible()
    await expect(display.locator('.grid')).toHaveCSS('background-size','68px 68px, 68px 68px')
    await page.getByRole('button',{name:'Schwarzbild',exact:true}).click()
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    await expect.poll(()=>events[events.length-1]).toEqual({black:true})
    expect(events.some(e=>e.mode==='map')).toBe(true)
    expect(events.some(e=>e.mode==='atmosphere')).toBe(true)
    for(const event of events){
      if(event.black){expect(event).toEqual({black:true});continue}
      if(event.mode==='map'){expect(event).toEqual({black:0,published:mapTitle,mode:'map',grid:68});continue}
      expect(event).toEqual({black:0,published:sceneTitle,mode:'atmosphere'})
    }
  }finally{await Promise.all([player.close(),display.close()])}
})

test('Schema 8 behält den privaten Kartenentwurf und die bestehende Beamerfreigabe',async({request})=>{
  const dir=mkdtempSync(join(tmpdir(),'spieltisch-szenen-v8-'))
  const db=new DatabaseSync(join(dir,'spieltisch.sqlite'))
  const token=randomBytes(32).toString('base64url')
  try{
    db.exec(`CREATE TABLE campaigns(id TEXT PRIMARY KEY,name TEXT NOT NULL);
      CREATE TABLE sessions(token TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE scenes(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),draft TEXT NOT NULL DEFAULT '',published TEXT,grid INTEGER NOT NULL DEFAULT 48,black INTEGER NOT NULL DEFAULT 1,invite TEXT,expires INTEGER,sessionExpires INTEGER,session TEXT);
      INSERT INTO campaigns VALUES ('alt','Alte Furt');
      CREATE TABLE characters(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),name TEXT NOT NULL,hp INTEGER NOT NULL,archetype TEXT NOT NULL DEFAULT '',level INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE battles(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),state TEXT NOT NULL);
      CREATE TABLE battle_requests(campaign TEXT NOT NULL,request TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(campaign,request));
      PRAGMA user_version=5;`)
    const fixture=Fastify()
    sheets(fixture,db)
    inventory(fixture,db)
    await fixture.close()
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(8)
    db.prepare('INSERT INTO scenes(campaign,draft,published,grid,black,session,sessionExpires) VALUES (?,?,?,?,?,?,?)')
      .run('alt','Privater Hinterhalt','Freigegebene Furt',73,0,createHash('sha256').update(token).digest('hex'),Date.now()+600000)
  }finally{db.close()}
  const origin='http://127.0.0.1:43190'
  const child=spawn(process.execPath,['server/start.ts'],{
    env:{...process.env,PORT:'43190',DATA_DIR:dir,BUILD_DIR:'.test-dist'},stdio:'ignore'
  })
  try{
    await expect.poll(async()=>{try{return(await request.get(origin)).status()}catch{return 0}}).toBe(200)
    expect((await request.post(origin+'/api/login',{headers:{origin},data:{key:readFileSync(join(dir,'dm-key'),'utf8')}})).status()).toBe(204)
    const state=await(await request.get(origin+'/api/dm/campaigns/alt/projection')).json()
    expect(state).toMatchObject({mode:'map',drafts:{map:'Privater Hinterhalt',atmosphere:''},published:'Freigegebene Furt',publishedMode:'map',grid:73})
    const stream=await fetch(origin+'/api/display/events',{headers:{cookie:'display='+token},signal:AbortSignal.timeout(3000)})
    expect(stream.status).toBe(200)
    const reader=stream.body!.getReader()
    try{
      const decoder=new TextDecoder()
      let frame=''
      while(!frame.includes('\n\n')){
        const {done,value}=await reader.read()
        if(done)throw Error('Unvollständiger SSE-Snapshot')
        frame+=decoder.decode(value,{stream:true})
      }
      const data=frame.split('\n').find(line=>line.startsWith('data: '))!
      expect(JSON.parse(data.slice(6))).toEqual({black:0,published:'Freigegebene Furt',mode:'map',grid:73})
    }finally{await reader.cancel()}
  }finally{
    if(child.exitCode===null&&child.signalCode===null){const ended=once(child,'exit');child.kill();await ended}
  }
})
