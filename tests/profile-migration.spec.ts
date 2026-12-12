import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

test('Bestehende Figur migrieren und Profil bei altem Schreibformat erhalten', async ({request}) => {
  const dir = mkdtempSync(join(tmpdir(), 'spieltisch-profil-'))
  const db = new DatabaseSync(join(dir, 'spieltisch.sqlite'))
  // The v4 tables needed for this fixture match the original campaign migration.
  db.exec(`CREATE TABLE campaigns(id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE characters(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),name TEXT NOT NULL,hp INTEGER NOT NULL);
    CREATE TABLE sessions(token TEXT PRIMARY KEY,expires INTEGER NOT NULL);
    CREATE TABLE scenes(campaign TEXT PRIMARY KEY REFERENCES campaigns(id),draft TEXT NOT NULL DEFAULT '',published TEXT,grid INTEGER NOT NULL DEFAULT 48,black INTEGER NOT NULL DEFAULT 1,invite TEXT,expires INTEGER,sessionExpires INTEGER,session TEXT);
    CREATE TABLE battles(campaign TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE battle_requests(campaign TEXT NOT NULL,request TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(campaign,request));
    INSERT INTO campaigns VALUES ('alt','Alte Runde');
    INSERT INTO characters VALUES ('figur','alt','Runa',17);
    PRAGMA user_version=4;`)
  db.close()
  const origin = 'http://127.0.0.1:43176'
  const child = spawn(process.execPath,['server/start.ts'],{
    env:{...process.env, PORT:'43176',DATA_DIR:dir,BUILD_DIR:'.test-dist'},stdio:'ignore'
  })
  try {
    await expect.poll(async()=>{try{return (await request.get(origin)).status()}catch{return 0}}).toBe(200)
    const post=(url:string,data:object)=>request.post(origin+url,{headers:{origin},data})
    await post('/api/login',{key:readFileSync(join(dir,'dm-key'),'utf8')})
    const url='/api/dm/campaigns/alt/characters/figur'
    const reader=new DatabaseSync(join(dir,'spieltisch.sqlite'),{readOnly:true})
    try {
      const view=()=>reader.prepare('SELECT name,hp,max_hp,archetype,level FROM characters WHERE id=?').get('figur')
      expect(view()).toMatchObject({name:'Runa',hp:17,max_hp:17,archetype:'',level:1})
      expect((await post(url,{name:'Runa',hp:17,archetype:'Späherin',level:4})).status()).toBe(204)
      expect((await post(url,{name:'Runa',hp:15})).status()).toBe(204)
      expect((await post(url,{name:'Runa',hp:12,level:21})).status()).toBe(400)
      expect(view()).toMatchObject({hp:15,max_hp:17,archetype:'Späherin',level:4})
      const oldAbility={name:'Wachblick',description:'',maximum:3,remaining:2,recovery:'short'}
      const scores={Stärke:10,Geschicklichkeit:11,Konstitution:12,Intelligenz:13,Weisheit:14,Charisma:15}
      const writer=new DatabaseSync(join(dir,'spieltisch.sqlite'))
      try {
        writer.prepare('INSERT INTO character_details(character,contents) VALUES (?,?)').run('figur',JSON.stringify({abilities:[oldAbility],scores,revision:7}))
      } finally { writer.close() }
      const spent=await post(url+'/sheet',{action:'use',revision:7,index:0})
      expect(spent.ok()).toBe(true)
      expect(await spent.json()).toMatchObject({revision:8,pools:[],scores,abilities:[{...oldAbility,remaining:1}]})
      const rested=await post(url+'/sheet',{action:'short',revision:8})
      expect(await rested.json()).toMatchObject({revision:9,pools:[],abilities:[{...oldAbility,remaining:3}]})
    } finally { reader.close() }
  } finally {
    if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}
  }
})
