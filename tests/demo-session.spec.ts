import {expect,test,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

for(const size of [4,5]){
  test('Fährabend mit '+size+' getrennten Spielerzugängen',async({page,browser},info)=>{
    test.setTimeout(120_000)
    await page.goto('/')
    await page.getByRole('link',{name:/DM Studio/}).click()
    await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
    await page.getByRole('button',{name:'Anmelden'}).click()
    await page.getByLabel('Anzahl der Demofiguren').selectOption(String(size))
    const start=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/dm/demo/ferry'&&r.request().method()==='POST')
    await page.getByRole('button',{name:'Demo-Kampagne anlegen'}).click()
    const created=await start
    expect(created.ok()).toBe(true)
    const {id}=await created.json(),prefix='/api/dm/campaigns/'+id,origin=new URL(page.url()).origin
    const headers={origin}
    const post=(path:string,data:object)=>page.request.post(origin+prefix+path,{headers,data})
    const get=async(path:string)=>(await page.request.get(origin+prefix+path)).json()
    const guide=page.getByRole('region',{name:'Spielleitfaden'})
    await expect(guide).toBeVisible()
    const heroes=(await get('')).characters as {id:string,name:string}[]
    expect(heroes.map(h=>h.name)).toEqual(['Jora','Enno','Siva','Olin','Lume'].slice(0,size))
    const party:Page[]=[]
    const display=await browser.newPage()
    const profile=async(p:Page)=>(await p.request.get(origin+'/api/player')).json()
    try{
      for(const h of heroes){
        const p=await browser.newPage({viewport:{width:390,height:844}})
        party.push(p)
        const {code}=await(await post('/invite',{})).json()
        await p.goto(origin+'/player#'+code)
        await p.getByLabel('Dein Spielername').fill('Gast '+h.name)
        await p.getByRole('button',{name:'Speichern',exact:true}).click()
        await expect(p.getByText('Die Spielleitung weist dir einen Charakter zu.')).toBeVisible()
        const member=(await get('')).members.find((m:{name:string})=>m.name==='Gast '+h.name)
        expect((await post('/members/'+member.id,{character:h.id})).ok()).toBe(true)
        await expect(p.getByRole('heading',{name:h.name,exact:true})).toBeVisible()
        expect(await profile(p)).toMatchObject({characterId:h.id,gold:3,quests:[]})
        expect((await p.request.get(origin+prefix+'/demo')).status()).toBe(401)
      }
      const frames:unknown[]=[]
      const cdp=await display.context().newCDPSession(display)
      await cdp.send('Network.enable')
      let publishStarted=0,sceneSseMs=0,questStarted=0
      page.on('request',r=>{
        if(r.method()!=='POST')return
        const path=new URL(r.url()).pathname
        if(path===prefix+'/projection'&&r.postDataJSON()?.action==='publish')publishStarted=performance.now()
        if(path===prefix+'/quests'&&r.postDataJSON()?.action==='publish')questStarted=performance.now()
      })
      cdp.on('Network.eventSourceMessageReceived',e=>{
        if(e.eventName!=='message')return
        const frame=JSON.parse(e.data)
        frames.push(frame)
        if(!sceneSseMs&&publishStarted&&frame.mode==='atmosphere')sceneSseMs=Math.round(performance.now()-publishStarted)
      })
      await page.getByRole('button',{name:'Beamer verbinden'}).click()
      await display.goto(await page.getByLabel('Beamerlink').inputValue())
      await expect(display.getByLabel('Schwarzbild')).toBeVisible()
      expect((await display.request.get(origin+prefix+'/demo')).status()).toBe(401)
      await page.getByRole('button',{name:'Szene freigeben'}).click()
      await expect(display.getByText('Nebel über dem Wehr',{exact:true})).toBeVisible()
      await expect.poll(()=>frames.at(-1)).toEqual({black:0,mode:'atmosphere',published:'Nebel über dem Wehr'})
      const quest=page.getByRole('region',{name:'Questverwaltung'})
      await quest.getByRole('button',{name:'Die Kette der Fähre bearbeiten'}).click()
      await quest.getByRole('button',{name:'Gespeicherte Quest veröffentlichen'}).click()
      const questClientMs=await Promise.all(party.map(async p=>{
        await p.getByRole('region',{name:'Quests'}).getByText('Die Kette der Fähre',{exact:true}).waitFor({state:'visible'})
        return Math.round(performance.now()-questStarted)
      }))
      expect(publishStarted).toBeGreaterThan(0)
      expect(questStarted).toBeGreaterThan(0)
      const metrics={size,sceneSseMs,questClientMs,lastQuestClientMs:Math.max(...questClientMs)}
      await info.attach('Verteilzeiten',{contentType:'application/json',body:JSON.stringify(metrics)})
      console.log('Fährabend Verteilzeiten in ms',JSON.stringify(metrics))
      const chronicle=page.getByRole('region',{name:'Chronik',exact:true})
      await expect(chronicle.getByText('Die Glocke im Nebel',{exact:true})).toBeVisible()
      await chronicle.getByLabel('Titel des Chronikeintrags').fill('Überfahrt bestätigt')
      await chronicle.getByLabel('Chroniktext').fill('Die Gruppe erreicht das Wehr.')
      await chronicle.getByRole('button',{name:'Chronikeintrag speichern'}).click()
      await expect(chronicle.getByText('Überfahrt bestätigt',{exact:true})).toBeVisible()
      const stock=await get('/treasury')
      const rope=stock.loot.find((i:{name:string})=>i.name==='Bergeseil')
      expect(rope.quantity).toBe(2)
      expect((await post('/treasury',{action:'loot-give',characterId:heroes[0].id,itemId:rope.id,quantity:1,requestId:randomUUID()})).ok()).toBe(true)
      await party[1].getByRole('button',{name:'Fährkreide kaufen'}).click()
      await expect.poll(async()=>(await profile(party[1])).gold).toBe(1)
      expect((await profile(party[1])).inventory).toMatchObject([{name:'Fährkreide',quantity:1}])
      expect((await profile(party[0])).inventory).toMatchObject([{name:'Bergeseil',quantity:1}])
      expect((await get('/treasury')).loot.find((i:{name:string})=>i.name==='Bergeseil').quantity).toBe(1)
      expect((await get('/shop')).offers[0].stock).toBe(size-1)
      const threshold=size===4?12:15
      const initiatives=heroes.map((_,i)=>19-i)
      expect((await post('/battle',{action:'start',revision:0,requestId:randomUUID(),heroes:heroes.map(h=>h.id),initiatives:[...initiatives,2],enemies:[{name:'Wehrhüter',hp:threshold*2,armor:13,initiative:2,bossPhase:{name:'Steigendes Wasser',threshold,armorDelta:2}}]})).ok()).toBe(true)
      const battle=async()=>(await get('/battle')).battle
      expect((await battle()).fighters).toHaveLength(size+1)
      expect((await post('/battle',{action:'player-actions',enabled:true,revision:(await battle()).revision,requestId:randomUUID()})).ok()).toBe(true)
      const actor=party[0]
      for(const waiting of party.slice(1)){
        expect(await(await waiting.request.get(origin+'/api/player/turn')).json()).toEqual({phase:'waiting'})
      }
      await actor.getByLabel('Gegnerziel').selectOption({label:'Wehrhüter'})
      await actor.getByLabel('Fähigkeit einsetzen').selectOption('0')
      await actor.getByLabel('Physischer Angriffswurf').fill('9')
      await actor.getByRole('button',{name:'Angriff senden'}).click()
      await actor.getByLabel('Physisch gewürfelter Schaden').fill(String(threshold))
      await actor.getByRole('button',{name:'Schaden senden'}).click()
      await expect.poll(async()=>(await battle()).fighters.find((f:{name:string})=>f.name==='Wehrhüter').hp).toBe(threshold)
      expect((await battle()).fighters.find((f:{name:string})=>f.name==='Wehrhüter').bossPhase).toMatchObject({name:'Steigendes Wasser',threshold,armorDelta:2,active:true})
      expect((await post('/battle',{action:'finish',revision:(await battle()).revision,requestId:randomUUID()})).ok()).toBe(true)
      const own=await profile(actor)
      expect(own.details.pools[0].remaining).toBe(1)
      expect((await post('/characters/'+heroes[0].id+'/sheet',{action:'short',revision:own.details.revision})).ok()).toBe(true)
      await actor.reload()
      await expect(actor.getByRole('heading',{name:'Jora',exact:true})).toBeVisible()
      expect((await profile(actor)).details.pools[0].remaining).toBe(2)
      await quest.getByRole('button',{name:'Die Kette der Fähre bearbeiten'}).click()
      await quest.getByLabel('Queststatus').selectOption('done')
      await quest.getByRole('button',{name:'Quest speichern'}).click()
      await expect.poll(async()=>(await get('/quests')).quests[0].status).toBe('done')
      expect((await profile(actor)).quests[0].status).toBe('open')
      await quest.getByRole('button',{name:'Die Kette der Fähre bearbeiten'}).click()
      await quest.getByRole('button',{name:'Gespeicherte Quest veröffentlichen'}).click()
      await expect.poll(async()=>(await profile(actor)).quests[0].status).toBe('done')
      await page.getByRole('button',{name:'Schwarzbild',exact:true}).click()
      await expect(display.getByLabel('Schwarzbild')).toBeVisible()
      for(const p of party)expect(JSON.stringify(await profile(p))).not.toContain('Glockenschläge')
      expect(JSON.stringify(frames)).not.toContain('Wehrhüter')
    }finally{await Promise.all([...party,display].map(p=>p.close()))}
  })
}
