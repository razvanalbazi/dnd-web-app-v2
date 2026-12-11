import {test,expect} from '@playwright/test'
import {DatabaseSync} from 'node:sqlite'
import {migrateEquipment} from '../server/equipment.ts'

test('Schema 17 behält Altbestand und Treffer; nur aktuell belegte Profilslots entwerten Würfe bei Stufenwechsel',()=>{
  const db=new DatabaseSync(':memory:')
  try{
    // Relevant columns and ledger rows from a running schema-17 encounter.
    db.exec(`CREATE TABLE characters(id TEXT PRIMARY KEY,campaign TEXT,level INTEGER);
      CREATE TABLE items(id TEXT PRIMARY KEY,campaign TEXT, UNIQUE(campaign,id));
      CREATE TABLE treasury(campaign TEXT,character TEXT,item TEXT,action TEXT,equipped INTEGER);
      CREATE TABLE character_details(character TEXT PRIMARY KEY,contents TEXT);
      CREATE TABLE battles(campaign TEXT PRIMARY KEY,state TEXT);
      INSERT INTO characters VALUES('hero','c',2);
      INSERT INTO items VALUES('legacy','c'),('sword','c'),('coat','c');
      INSERT INTO treasury VALUES('c','hero','legacy','equip',1);
      PRAGMA user_version=17;`)
    const original={revision:9,fighters:[{id:'hero'}],pending:'hero',playerAttack:{hit:true}}
    db.prepare('INSERT INTO battles VALUES(?,?)').run('c',JSON.stringify(original))
    migrateEquipment(db)
    migrateEquipment(db)
    const encounter=()=>JSON.parse(String(db.prepare('SELECT state FROM battles').get()?.state))
    const level=db.prepare("UPDATE characters SET level=? WHERE id='hero'")
    const equip=db.prepare("INSERT INTO treasury VALUES('c','hero',?,'equip',?)")
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(18)
    expect(encounter()).toEqual(original)
    expect(db.prepare('SELECT equipped FROM treasury').get()?.equipped).toBe(1)
    level.run(3)
    expect(encounter().revision).toBe(9)
    const profile=db.prepare("INSERT INTO item_equipment VALUES('c',?,?)")
    profile.run('sword',JSON.stringify({slot:'hand',minLevel:3,bonus:1}))
    profile.run('coat',JSON.stringify({slot:'body',minLevel:3,bonus:1}))
    equip.run('sword',1)
    equip.run('coat',1)
    equip.run('sword',0)
    const worn=encounter().revision
    level.run(2)
    expect(encounter().revision).toBe(worn+1)
    equip.run('coat',0)
    const removed=encounter().revision
    level.run(3)
    expect(encounter()).toEqual({...original,revision:removed})
    equip.run('sword',1)
    const reequipped=encounter().revision
    level.run(2)
    expect(encounter().revision).toBe(reequipped+1)
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  }finally{db.close()}
})
