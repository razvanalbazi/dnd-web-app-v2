import {test,expect} from '@playwright/test'
import {spawn,execFileSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {once} from 'node:events'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('Kampagne und Charakter überstehen Serverneustart',async({request})=>{
 const dir=mkdtempSync(join(tmpdir(),'spieltisch-restart-')),origin='http://127.0.0.1:43173'
 const start=(dataDir=dir)=>spawn(process.execPath,['server/start.ts'],{env:{...process.env,DATA_DIR:dataDir,BUILD_DIR:'.test-dist',PORT:'43173'},stdio:['ignore','pipe','inherit']})
 let child=start()
 async function ready(){await expect.poll(async()=>{try{return(await request.get(origin)).status()}catch{return 0}}).toBe(200)}
 async function stop(){if(child.exitCode===null&&child.signalCode===null){const ended=once(child,'exit');child.kill();await ended}}
 try{
  await ready()
  expect((await request.post(origin+'/api/login',{headers:{origin},data:{key:readFileSync(join(dir,'dm-key'),'utf8')}})).status()).toBe(204)
  const {id}=await(await request.post(origin+'/api/dm/campaigns',{headers:{origin},data:{name:'Archiv'}})).json()
  const url=origin+'/api/dm/campaigns/'+id
  expect((await request.post(url+'/characters',{headers:{origin},data:{name:'Enna',hp:12,maxHp:17}})).status()).toBe(204)
  const post=(path:string,data:object)=>request.post(origin+path,{headers:{origin},data})
  const prefix='/api/dm/campaigns/'+id
  expect(await(await post(prefix+'/rule-profile',{baseArmor:14,revision:0})).json()).toEqual({baseArmor:14,revision:1})
  const profileOrder={name:'Wegkundige',specialization:'Passwacht',features:{class:{name:'Kiespanzer',level:1,armor:2}},requestId:crypto.randomUUID()}
  const {id:profileId}=await(await post(prefix+'/class-profiles',profileOrder)).json()
  const demoOrder={requestId:crypto.randomUUID(),partySize:5}
  const demoResponse=await post('/api/dm/demo/ferry',demoOrder)
  expect(demoResponse.ok()).toBe(true)
  const demoReceipt=await demoResponse.json()
  const demoPath='/api/dm/campaigns/'+demoReceipt.id
  const demoEntry={requestId:crypto.randomUUID(),title:'Überfahrt beendet',text:'Die fünf Figuren erreichen das andere Ufer.'}
  const demoEntryReceipt=await(await post(demoPath+'/chronicle',demoEntry)).json()
  const demoBefore=await(await request.get(origin+demoPath+'/chronicle')).json()
  expect(demoBefore.entries).toEqual(expect.arrayContaining([expect.objectContaining({id:demoEntryReceipt.id,title:demoEntry.title})]))
  const journalOrder={requestId:crypto.randomUUID(),title:'Erste Überfahrt',text:'Eine synthetische Reiseetappe.'}
  const journalReceipt=await(await post(prefix+'/chronicle',journalOrder)).json()
  expect(journalReceipt.id).toEqual(expect.any(String))
  const questOrder={action:'create',requestId:crypto.randomUUID(),title:'Flussfahrt',text:'Die Furt ansehen.',status:'open'}
  const {id:questId}=await(await post(prefix+'/quests',questOrder)).json()
  const releaseQuest={action:'publish',id:questId,revision:1,requestId:crypto.randomUUID()}
  expect((await post(prefix+'/quests',releaseQuest)).ok()).toBe(true)
  const npcOrder={requestId:crypto.randomUUID(),name:'Ira',role:'Lotsin',note:'Synthetischer Archivvermerk'}
  const npcReceipt=await(await post(prefix+'/npcs',npcOrder)).json()
  expect(npcReceipt.revision).toBe(1)
  const first=await(await post(prefix+'/invite',{})).json()
  await post('/api/player/join',{name:'Testgast',code:first.code})
  const detail=await(await request.get(url)).json()
  await post(prefix+'/members/'+detail.members[0].id,{character:detail.characters[0].id})
  const classRoute=prefix+'/characters/'+detail.characters[0].id+'/class-profile'
  const assignment={profileId,requestId:crypto.randomUUID()}
  expect((await post(classRoute,assignment)).status()).toBe(204)
  const unused=await(await post(prefix+'/invite',{})).json()
  const screen=await(await post(prefix+'/projection',{action:'invite'})).json()
  await post('/api/display/join',screen)
  const lampProfile={slot:'hand',bonus:1,minLevel:1,attribute:'Weisheit',minScore:10}
  const {id:itemId}=await(await post(prefix+'/items',{requestId:crypto.randomUUID(),name:'Messinglaterne',description:'Eine kleine Reiselaterne.',equipment:lampProfile})).json()
  const grant={requestId:crypto.randomUUID(),itemId,characterId:detail.characters[0].id,quantity:2}
  expect((await post(prefix+'/grants',grant)).status()).toBe(204)
  const characterId=grant.characterId
  const armorSource={recordedArmor:17,includedArmor:2}
  expect((await post(prefix+'/characters/'+characterId+'/armor-profile',{source:armorSource,revision:0})).status()).toBe(200)
  const treasury=(data:object)=>post(prefix+'/treasury',data)
  const goldPayment={requestId:crypto.randomUUID(),action:'gold-give',characterId,quantity:3}
  for(const operation of [
   {requestId:crypto.randomUUID(),action:'gold-add',quantity:8},goldPayment,
   {requestId:crypto.randomUUID(),action:'loot-add',itemId,quantity:4},
   {requestId:crypto.randomUUID(),action:'equip',itemId,characterId,equipped:true}
  ])expect((await treasury(operation)).status()).toBe(204)
  const handout={title:'Am Fluss',text:'Die Brücke ist passierbar.'}
  expect((await post(prefix+'/handout',{action:'save',revision:0,...handout})).status()).toBe(200)
  expect((await post(prefix+'/handout',{action:'publish',revision:1,...handout})).status()).toBe(200)
  const map=await request.post(url+'/map?width=4&height=4',{headers:{origin,'Content-Type':'application/octet-stream'},data:Buffer.alloc(48,77)})
  expect(map.status()).toBe(200)
  const {asset}=await map.json()
  await post(prefix+'/projection',{action:'draft',mode:'map',title:'Flusskarte'})
  expect((await post(prefix+'/projection',{action:'publish',mode:'map',title:'Flusskarte',asset})).status()).toBe(204)
  const offer=await post(prefix+'/shop',{action:'offer',requestId:crypto.randomUUID(),itemId,price:2,stock:2})
  expect(offer.ok()).toBe(true)
  const {id:offerId}=await offer.json()
  const {buyerScope}=await(await request.get(origin+'/api/player/shop')).json()
  const purchase={requestId:crypto.randomUUID(),buyerScope,characterId,offerId,expectedPrice:2}
  expect((await post('/api/player/shop/buy',purchase)).status()).toBe(204)
  const {id:outputItemId}=await(await post(prefix+'/items',{requestId:crypto.randomUUID(),name:'Reiselicht',description:''})).json()
  const {id:buybackId}=await(await post(prefix+'/shop',{action:'buyback',requestId:crypto.randomUUID(),itemId,price:3,stock:2})).json()
  const {id:recipeId}=await(await post(prefix+'/shop',{action:'recipe',requestId:crypto.randomUUID(),inputItemId:itemId,inputQuantity:1,outputItemId,fee:2})).json()
  const sale={requestId:crypto.randomUUID(),buyerScope,characterId,offerId:buybackId,expectedPrice:3}
  const craft={requestId:crypto.randomUUID(),buyerScope,characterId,offerId:recipeId,expectedPrice:2}
  expect((await post('/api/player/shop/sell',sale)).status()).toBe(204)
  expect((await post('/api/player/shop/craft',craft)).status()).toBe(204)
  const blueprint={version:1,items:['iron','ingot'],recipes:[{input:'iron',output:'ingot',quantity:2,fee:1}]}
  const importOrder={source:JSON.stringify(blueprint),name:'Vorlage im Archiv',requestId:crypto.randomUUID()}
  const imported=await post('/api/dm/blueprints/import',importOrder)
  expect(imported.ok()).toBe(true)
  const {id:importId}=await imported.json()
  const original=await(await request.get(origin+'/api/dm/campaigns/'+importId+'/blueprint')).json()
  expect(original.recipes).toEqual(blueprint.recipes)
  const customPlan={version:2,items:[{id:'amethyst',name:'Amethyst',rarity:'rare',value:17}],recipes:[]}
  const customOrder={source:JSON.stringify(customPlan),name:'Edelsteinarchiv',requestId:crypto.randomUUID()}
  const customImport=await post('/api/dm/blueprints/import',customOrder)
  expect(customImport.ok()).toBe(true)
  const {id:customId}=await customImport.json()
  const sheetPath=prefix+'/characters/'+characterId+'/sheet'
  const poolId=crypto.randomUUID()
  const pool={id:poolId,name:'Wegzeichen',maximum:3,remaining:2,recovery:'long'}
  const abilities=['Spur lesen','Spur verdecken'].map(name=>({name,description:'',maximum:0,remaining:0,recovery:'none',poolId}))
  const sheet=detail.characters[0].details
  expect((await post(sheetPath,{action:'edit',revision:sheet.revision,scores:sheet.scores,pools:[pool],abilities})).ok()).toBe(true)
  const beforeBackup=await(await request.get(origin+'/api/player')).json()
  expect(beforeBackup.details.pools).toEqual([pool])
  const snapshot=join(dir,'sicherung.sqlite'),restored=join(dir,'restored')
  execFileSync(process.execPath,['server/backup.ts','backup',dir,snapshot])
  execFileSync(process.execPath,['server/backup.ts','restore',snapshot,restored])
  expect(()=>execFileSync(process.execPath,['server/backup.ts','restore',snapshot,restored],{stdio:'pipe'})).toThrow()
  const recovered=new DatabaseSync(join(restored,'spieltisch.sqlite'),{readOnly:true})
  try{expect(recovered.prepare('SELECT name,hp FROM characters').get()).toMatchObject({name:'Enna',hp:12});expect(recovered.prepare('SELECT count(*) AS n FROM sessions').get()?.n).toBe(0)}finally{recovered.close()}
  await stop();child=start();await ready()
  expect(await(await request.get(url)).json()).toMatchObject({name:'Archiv',characters:[{name:'Enna',hp:12}]})
  await stop();child=start(restored);await ready()
  expect((await request.get(url)).status()).toBe(401)
  expect((await request.get(origin+'/api/player')).status()).toBe(401)
  expect((await request.get(origin+'/api/display/events')).status()).toBe(401)
  expect((await post('/api/player/join',{name:'Veraltet',code:unused.code})).status()).toBe(403)
  await post('/api/login',{key:readFileSync(join(restored,'dm-key'),'utf8')})
  expect(await(await request.get(origin+'/api/dm/campaigns/'+importId+'/blueprint')).json()).toEqual(original)
  expect(await(await post('/api/dm/demo/ferry',demoOrder)).json()).toEqual(demoReceipt)
  expect(await(await request.get(origin+demoPath+'/chronicle')).json()).toEqual(demoBefore)
  expect(await(await post(demoPath+'/chronicle',demoEntry)).json()).toEqual(demoEntryReceipt)
  const customCampaign=origin+'/api/dm/campaigns/'+customId
  expect(await(await request.get(customCampaign+'/blueprint')).json()).toEqual(customPlan)
  const customInventory=await(await request.get(customCampaign+'/items')).json()
  expect(customInventory.items).toMatchObject([{blueprintId:'amethyst',rarity:'rare',value:17}])
  expect(await(await post('/api/dm/blueprints/import',customOrder)).json()).toEqual({id:customId})
  const replay=await post('/api/dm/blueprints/import',importOrder)
  expect(replay.ok()).toBe(true)
  expect((await replay.json()).id).toBe(importId)
  const copies=(await(await request.get(origin+'/api/dm/campaigns')).json()).filter((row:{name:string})=>row.name===importOrder.name)
  expect(copies).toHaveLength(1)
  expect(await(await post(prefix+'/class-profiles',profileOrder)).json()).toEqual({id:profileId})
  expect((await post(classRoute,assignment)).status()).toBe(204)
  expect(await(await post(prefix+'/npcs',npcOrder)).json()).toEqual(npcReceipt)
  expect(await(await post(prefix+'/chronicle',journalOrder)).json()).toEqual(journalReceipt)
  const restoredJournal=await(await request.get(url+'/chronicle')).json()
  expect(restoredJournal.entries).toMatchObject([{id:journalReceipt.id,title:journalOrder.title,text:journalOrder.text}])
  const restoredIndex=await(await request.get(url+'/compendium?q=Flussfahrt&type=quest')).json()
  expect(restoredIndex.results).toMatchObject([{id:questId,label:'Flussfahrt',type:'quest'}])
  const restoredDirectory=await(await request.get(url+'/npcs')).json()
  expect(restoredDirectory.npcs).toEqual([{id:npcReceipt.id,name:'Ira',role:'Lotsin',note:npcOrder.note,revision:1}])
  const renewed=await(await post(prefix+'/members/'+detail.members[0].id+'/reinvite',{})).json()
  expect((await post('/api/player/join',{name:'Testgast',code:renewed.code})).status()).toBe(204)
  expect(await(await request.get(origin+'/api/player')).json()).toMatchObject({hero:'Enna',hp:12,classProfile:{name:'Wegkundige',specialization:'Passwacht'},inventory:[{name:'Messinglaterne',quantity:1},{name:'Reiselicht',quantity:1}]})
  expect((await post(prefix+'/grants',grant)).status()).toBe(204)
  const restoredSheet=await(await request.get(origin+'/api/player')).json()
  expect(restoredSheet.maxHp).toBe(17)
  expect(restoredSheet.baseArmor).toBe(14)
  expect(restoredSheet.armorSource).toEqual(armorSource)
  expect(restoredSheet.classFeatures).toEqual([{name:'Kiespanzer',level:1,armor:2,scope:'class',active:true}])
  expect(restoredSheet.quests).toEqual([{id:questId,title:questOrder.title,text:questOrder.text,status:'open'}])
  expect((await post(prefix+'/quests',releaseQuest)).ok()).toBe(true)
  expect(restoredSheet.details).toEqual(beforeBackup.details)
  expect(restoredSheet.inventory.find((item:{id:string})=>item.id===itemId)).toMatchObject({equipped:true,equipment:lampProfile})
  expect(restoredSheet).toMatchObject({handout})
  expect((await(await request.get(url+'/projection')).json()).layers).toMatchObject({asset,liveAsset:asset,mask:0})
  expect((await request.get(url+'/map/'+asset)).headers()['content-type']).toContain('image/png')
  expect((await treasury(goldPayment)).status()).toBe(204)
  expect(await(await request.get(url+'/treasury')).json()).toMatchObject({gold:5,loot:[{id:itemId,quantity:4}]})
  expect((await post('/api/player/shop/buy',purchase)).status()).toBe(204)
  expect((await(await request.get(url+'/shop')).json()).offers).toMatchObject([{id:offerId,stock:1}])
  expect((await post('/api/player/shop/sell',sale)).status()).toBe(204)
  expect((await post('/api/player/shop/craft',craft)).status()).toBe(204)
  expect(await(await request.get(url+'/shop')).json()).toMatchObject({buybacks:[{id:buybackId,stock:1}],recipes:[{id:recipeId,open:true}]})
  expect(await(await request.get(origin+'/api/player')).json()).toMatchObject({gold:2,inventory:[{name:'Messinglaterne',quantity:1,equipped:true},{name:'Reiselicht',quantity:1,equipped:false}]})
 }finally{await stop()}
})
