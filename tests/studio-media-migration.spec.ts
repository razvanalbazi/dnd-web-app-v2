import {expect,test} from '@playwright/test'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {caseDir,startTestServer} from './test-environment.ts'

test('Gemeinsamer Start übernimmt Schema 30 und ergänzt Medien in einem bestehenden Auth-Schema 31',async({playwright})=>{
  const dir=caseDir(),port=43198,origin='http://127.0.0.1:'+port,headers={origin}
  const scope='media-migration'
  let child=await startTestServer(dir,port,undefined,scope)
  const request=await playwright.request.newContext({baseURL:origin})
  async function stop(){
    if(child.exitCode!==null||child.signalCode!==null)return
    const exited=once(child,'exit');child.kill();await exited
  }
  async function login(){
    expect((await request.post('/api/login',{headers,data:{key:readFileSync(join(dir,'dm-key'),'utf8')}})).status()).toBe(204)
  }
  const databasePath=join(dir,'spieltisch.sqlite')
  try{
    await login()
    const {id}=await(await request.post('/api/dm/campaigns',{headers,data:{name:'Migrationsprobe für Medien'}})).json()
    await stop()
    // Synthetic baseline of the released media schema before personal login.
    let db=new DatabaseSync(databasePath)
    try{
      db.prepare('INSERT INTO blueprint_class_sources(campaign,source_id,content) VALUES (?,?,?)')
        .run(id,'Klasse-Migration',JSON.stringify({name:'Synthetische Klasse'}))
      db.exec('ALTER TABLE campaign_media DROP COLUMN mime')
      db.prepare("INSERT INTO campaign_media VALUES(?,?,?,?,?,'portrait',1,1,?)")
        .run(id,'synthetisches-asset','Quelle-Migration','Klasse-Migration','synthetischer-hash',Buffer.from([1,2,3]))
      db.exec('DROP TABLE IF EXISTS character_talents; DROP TABLE IF EXISTS talent_import_sources; DROP TABLE IF EXISTS scene_loot_allocations; DROP TABLE IF EXISTS scene_loot_awards; DROP TABLE IF EXISTS scene_loot_finds; DROP TABLE IF EXISTS scene_loot_sources; DROP TABLE IF EXISTS story_quest_links; DROP TABLE IF EXISTS story_progress; DROP TABLE IF EXISTS story_import_sources; DROP TABLE IF EXISTS catalogue_map_projection; DROP TABLE IF EXISTS atmosphere_projection; ALTER TABLE scenes DROP COLUMN projection_revision; DROP TABLE IF EXISTS scene_media; DROP TABLE scene_import_sources; DROP TABLE merchant_offer_sources; DROP TABLE merchant_offer_groups; DROP TABLE merchant_import_sources; DROP TABLE encounter_import_sources; DROP TABLE enemy_portraits; DROP TABLE enemy_import_sources; DROP TABLE npc_import_sources; DROP INDEX npcs_campaign_id; DROP TABLE item_artwork_releases; DROP TABLE item_artwork; DROP TABLE dm_devices; DROP TABLE dm_credential; DROP TABLE dm_attempts; PRAGMA user_version=30;')
    }finally{db.close()}
    child=await startTestServer(dir,port,undefined,scope)
    expect(await (await request.get('/api/dm/campaigns/'+id+'/portraits')).json()).toEqual({
      portraits:[{id:'synthetisches-asset',sourceId:'Quelle-Migration',className:'Synthetische Klasse'}]
    })
    expect((await request.post('/api/dm/credential',{headers,data:{secret:'024681'}})).status()).toBe(204)
    await stop()
    // Synthetic Auth-only schema 31 from the independent Login branch.
    db=new DatabaseSync(databasePath)
    try{
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(47)
      db.exec('DROP TABLE IF EXISTS character_talents; DROP TABLE IF EXISTS talent_import_sources; DROP TABLE IF EXISTS scene_loot_allocations; DROP TABLE IF EXISTS scene_loot_awards; DROP TABLE IF EXISTS scene_loot_finds; DROP TABLE IF EXISTS scene_loot_sources; DROP TABLE IF EXISTS story_quest_links; DROP TABLE IF EXISTS story_progress; DROP TABLE IF EXISTS story_import_sources; DROP TABLE IF EXISTS catalogue_map_projection; DROP TABLE IF EXISTS atmosphere_projection; ALTER TABLE scenes DROP COLUMN projection_revision; DROP TABLE IF EXISTS scene_media; DROP TABLE IF EXISTS scene_import_sources; DROP TABLE IF EXISTS merchant_offer_sources; DROP TABLE IF EXISTS merchant_offer_groups; DROP TABLE IF EXISTS merchant_import_sources; DROP TABLE IF EXISTS encounter_import_sources; DROP TABLE IF EXISTS enemy_portraits; DROP TABLE IF EXISTS enemy_import_sources; DROP TABLE IF EXISTS npc_import_sources; DROP INDEX IF EXISTS npcs_campaign_id; DROP TABLE IF EXISTS item_artwork_releases; DROP TABLE IF EXISTS item_artwork; DROP TABLE character_portraits; DROP TABLE campaign_media; PRAGMA user_version=31;')
    }finally{db.close()}
    child=await startTestServer(dir,port,undefined,scope)
    expect((await request.get('/api/dm')).status()).toBe(200)
    expect(await (await request.get('/api/dm/campaigns/'+id+'/portraits')).json()).toEqual({portraits:[]})
    expect((await request.post('/api/login',{headers,data:{key:'024681'}})).status()).toBe(204)
    const verify=new DatabaseSync(databasePath,{readOnly:true})
    try{
      expect(verify.prepare('PRAGMA user_version').get()?.user_version).toBe(47)
      const npcKey=verify.prepare('PRAGMA foreign_key_list(npc_import_sources)').all().filter(row=>row.table==='npcs')
      expect(npcKey.map(row=>[row.from,row.to])).toEqual([['campaign','campaign'],['npc','id']])
      expect(new Set(npcKey.map(row=>row.id)).size).toBe(1)
      expect(verify.prepare('SELECT count(*) AS total FROM blueprint_class_sources').get()?.total).toBe(1)
      expect(verify.prepare('SELECT count(*) AS total FROM dm_credential').get()?.total).toBe(1)
    }finally{verify.close()}
  }finally{await stop();await request.dispose()}
})
