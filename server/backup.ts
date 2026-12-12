import {TALENT_LIBRARY_SCHEMA_VERSION,verifyTalentBackup} from './talent-library.ts'
import {SCENE_LOOT_SCHEMA_VERSION,verifyLootBackup} from './loot-library.ts'
import {restoreMapVisiblePixels,verifyMapImagesBackup} from './map-images.ts'
import {STORY_LIBRARY_SCHEMA_VERSION,verifyStoryBackup} from './story-library.ts'
import {CATALOGUE_MAP_SCHEMA_VERSION} from './catalogue-map.ts'
import {ATMOSPHERE_PROJECTION_SCHEMA_VERSION} from './atmosphere-projection.ts'
import {readSceneTemplates} from '../shared/scene-template.ts'
import {SCENE_LIBRARY_SCHEMA_VERSION,MAX_SCENE_LIBRARY_ROWS,MAX_SCENE_LIBRARY_BYTES} from './scene-library.ts'
import {SCENE_MEDIA_SCHEMA_VERSION,verifySceneMediaBackup} from './scene-media.ts'
import {MERCHANT_LIBRARY_SCHEMA_VERSION} from './merchant-batches.ts'
import {ENCOUNTER_LIBRARY_SCHEMA_VERSION} from './encounter-library.ts'
import {ENEMY_PORTRAIT_SCHEMA_VERSION} from './enemy-portraits.ts'
import {ENEMY_LIBRARY_SCHEMA_VERSION} from './enemy-batches.ts'
import {NPC_LIBRARY_SCHEMA_VERSION} from './npc-batches.ts'
import {PORTRAIT_LIBRARY_SCHEMA_VERSION} from './portraits.ts'
import {ITEM_ARTWORK_SCHEMA_VERSION,ITEM_WEBP_SCHEMA_VERSION,PLAYER_ARTWORK_SCHEMA_VERSION} from './item-artwork.ts'
import {DM_AUTH_SCHEMA_VERSION} from './dm-auth.ts'
import {DatabaseSync,backup} from 'node:sqlite'
import {mkdirSync,chmodSync,existsSync,openSync,closeSync,linkSync,unlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {randomUUID} from 'node:crypto'
process.umask(0o077)
const [mode,source,destination]=process.argv.slice(2)
if(!source||!destination||!['backup','restore'].includes(mode))throw Error('Aufruf: npm run backup -- <Datenordner> <neue Sicherungsdatei> oder npm run restore -- <Sicherungsdatei> <neuer Datenordner>')
const input=resolve(mode==='backup'?join(source,'spieltisch.sqlite'):source)
const output=resolve(mode==='backup'?destination:join(destination,'spieltisch.sqlite'))
if(existsSync(mode==='backup'?output:destination))throw Error('Ziel existiert bereits.')
const original=new DatabaseSync(input,{readOnly:true})
async function verify(db:DatabaseSync,verifyCodec=false){
 const version=Number(db.prepare('PRAGMA user_version').get()?.user_version)
 if(db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||![4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,DM_AUTH_SCHEMA_VERSION,ITEM_ARTWORK_SCHEMA_VERSION,ITEM_WEBP_SCHEMA_VERSION,PLAYER_ARTWORK_SCHEMA_VERSION,PORTRAIT_LIBRARY_SCHEMA_VERSION,NPC_LIBRARY_SCHEMA_VERSION,ENEMY_LIBRARY_SCHEMA_VERSION,ENEMY_PORTRAIT_SCHEMA_VERSION,ENCOUNTER_LIBRARY_SCHEMA_VERSION,MERCHANT_LIBRARY_SCHEMA_VERSION,SCENE_LIBRARY_SCHEMA_VERSION,SCENE_MEDIA_SCHEMA_VERSION,ATMOSPHERE_PROJECTION_SCHEMA_VERSION,CATALOGUE_MAP_SCHEMA_VERSION,STORY_LIBRARY_SCHEMA_VERSION,SCENE_LOOT_SCHEMA_VERSION,TALENT_LIBRARY_SCHEMA_VERSION].includes(version))throw Error('Ungültige oder inkompatible Spieltisch-Datenbank.')
 if(version>=5)db.prepare('SELECT archetype,level FROM characters LIMIT 0').all()
 if(version>=6)db.prepare('SELECT character,contents FROM character_details LIMIT 0').all()
 if(version>=7){
  db.prepare('SELECT id,campaign,request,name,description FROM items LIMIT 0').all()
  db.prepare('SELECT campaign,request,character,item,quantity FROM inventory_grants LIMIT 0').all()
 }
 if(version>=8)db.prepare('SELECT campaign,request,action,character,item,quantity,equipped FROM treasury LIMIT 0').all()
 if(version>=9)db.prepare('SELECT draft,mode,atmosphere,published,published_mode,grid,black FROM scenes LIMIT 0').all()
 if(version>=10){
  db.prepare('SELECT campaign,id,width,height,rgb FROM map_images LIMIT 0').all()
  db.prepare('SELECT campaign,draft,live,mask,rendered,revision FROM map_layers LIMIT 0').all()
  verifyMapImagesBackup(db)
 }
 if(version>=11)db.prepare('SELECT campaign,title,body,revision,published_title,published_body FROM handouts LIMIT 0').all()
 if(version>=12)db.prepare('SELECT campaign,title,body FROM display_handouts LIMIT 0').all()
 if(version>=13){
  db.prepare('SELECT id,campaign,item,price,stock,open FROM shop_offers LIMIT 0').all()
  db.prepare('SELECT campaign,request,payload,offer FROM shop_commands LIMIT 0').all()
  db.prepare('SELECT campaign,member,request,character,offer,price FROM shop_purchases LIMIT 0').all()
 }
 if(version>=14){
  db.prepare('SELECT campaign,id,kind,input,quantity,output,price,stock,open FROM shop_services LIMIT 0').all()
  db.prepare('SELECT campaign,request,payload,offer FROM service_commands LIMIT 0').all()
  db.prepare('SELECT campaign,request,member,character,offer FROM service_orders LIMIT 0').all()
  db.prepare('SELECT member,character,offer,price,kind FROM shop_receipts LIMIT 0').all()
  db.prepare('SELECT character,item,quantity FROM inventory_changes LIMIT 0').all()
 }
 if(version>=15)db.prepare('SELECT campaign,request,name,manifest FROM campaign_blueprints LIMIT 0').all()
 if(version>=16)db.prepare('SELECT campaign,item,slug,rarity,value FROM blueprint_items LIMIT 0').all()
 if(version>=17){
  db.prepare('SELECT id,campaign,request,name,specialization FROM class_profiles LIMIT 0').all()
  db.prepare('SELECT campaign,character,profile FROM class_assignments LIMIT 0').all()
  db.prepare('SELECT campaign,character,request,profile FROM class_assignment_requests LIMIT 0').all()
 }
 if(version>=18){
  db.prepare('SELECT campaign,item,profile FROM item_equipment LIMIT 0').all()
  const triggers=db.prepare("SELECT COUNT(*) AS count FROM sqlite_schema WHERE type='trigger' AND name IN ('equipment_changed','equipment_scores_changed','equipment_scores_created','equipment_level_changed')").get()
  if(triggers?.count!==4)throw Error('Unvollständige Ausrüstungsregeln.')
 }
 if(version>=19){
  db.prepare('SELECT id,campaign,name,role,note,revision FROM npcs LIMIT 0').all()
  db.prepare('SELECT campaign,request,fingerprint,npc,revision FROM npc_requests LIMIT 0').all()
 }
 if(version>=20){
  db.prepare('SELECT id,campaign,title,body,status,revision,published_title,published_body,published_status FROM quests LIMIT 0').all()
  db.prepare('SELECT campaign,request,payload,quest FROM quest_requests LIMIT 0').all()
 }
 if(version>=21)db.prepare('SELECT seq,id,campaign,request,title,body,created_at FROM chronicle_entries LIMIT 0').all()
 const mediaTables=version>=30?Number(db.prepare("SELECT COUNT(*) AS count FROM sqlite_schema WHERE type='table' AND name IN ('campaign_media','character_portraits')").get()?.count):0
 if(version===30||version>=ITEM_ARTWORK_SCHEMA_VERSION||mediaTables!==0){
  db.prepare('SELECT campaign,id,source_id,class_source,source_hash,kind,width,height,body FROM campaign_media LIMIT 0').all()
  db.prepare('SELECT campaign,character,asset FROM character_portraits LIMIT 0').all()
 }
 if(version>=DM_AUTH_SCHEMA_VERSION){
  db.prepare('SELECT singleton,salt,verifier FROM dm_credential LIMIT 0').all()
  db.prepare('SELECT id,token,persistent,label,created FROM dm_devices LIMIT 0').all()
  db.prepare('SELECT scope,expires,uses FROM dm_attempts LIMIT 0').all()
 }
 if(version>=ITEM_ARTWORK_SCHEMA_VERSION){
  db.prepare('SELECT campaign,item,source_id,source_hash,width,height,body FROM item_artwork LIMIT 0').all()
 }
 if(version>=ITEM_WEBP_SCHEMA_VERSION)db.prepare('SELECT mime FROM item_artwork LIMIT 0').all()
 if(version>=PLAYER_ARTWORK_SCHEMA_VERSION)db.prepare('SELECT campaign,item,revision FROM item_artwork_releases LIMIT 0').all()
 if(version>=PORTRAIT_LIBRARY_SCHEMA_VERSION)db.prepare('SELECT mime FROM campaign_media LIMIT 0').all()
 if(version>=NPC_LIBRARY_SCHEMA_VERSION)db.prepare('SELECT campaign,source_id,npc,content FROM npc_import_sources LIMIT 0').all()
 if(version>=ENEMY_LIBRARY_SCHEMA_VERSION)db.prepare('SELECT campaign,source_id,content FROM enemy_import_sources LIMIT 0').all()
 if(version>=ENEMY_PORTRAIT_SCHEMA_VERSION)db.prepare('SELECT campaign,enemy,source_id,source_hash,mime,width,height,body FROM enemy_portraits LIMIT 0').all()
 if(version>=ENCOUNTER_LIBRARY_SCHEMA_VERSION)db.prepare('SELECT campaign,source_id,content FROM encounter_import_sources LIMIT 0').all()
 if(version>=MERCHANT_LIBRARY_SCHEMA_VERSION){
  db.prepare('SELECT campaign,source_id,content FROM merchant_import_sources LIMIT 0').all()
  db.prepare('SELECT campaign,source_id,merchant,maximum,after_encounter FROM merchant_offer_groups LIMIT 0').all()
  db.prepare('SELECT campaign,source_id,merchant,offer,limit_group FROM merchant_offer_sources LIMIT 0').all()
 }
 if(version>=SCENE_LIBRARY_SCHEMA_VERSION){
  if(db.prepare('SELECT 1 FROM scene_import_sources GROUP BY campaign HAVING count(*)>? OR sum(length(CAST(content AS BLOB)))>? LIMIT 1').get(MAX_SCENE_LIBRARY_ROWS,MAX_SCENE_LIBRARY_BYTES))throw Error('Szenensicherung überschreitet das Speicherbudget.')
  for(const row of db.prepare('SELECT source_id,content FROM scene_import_sources').iterate()){
   try{if(readSceneTemplates([JSON.parse(String(row.content))])[0].id!==row.source_id)throw Error()}
   catch{throw Error('Ungültige Szenenvorlage in der Sicherung.')}
  }
 }
 if(version>=SCENE_MEDIA_SCHEMA_VERSION)await verifySceneMediaBackup(db,verifyCodec)
 if(version>=ATMOSPHERE_PROJECTION_SCHEMA_VERSION){
  db.prepare('SELECT projection_revision FROM scenes LIMIT 0').all()
  db.prepare('SELECT campaign,draft_source,live_source,revision FROM atmosphere_projection LIMIT 0').all()
  const wrong=db.prepare(`SELECT 1 FROM atmosphere_projection a JOIN scene_import_sources s
    ON s.campaign=a.campaign AND (s.source_id=a.draft_source OR s.source_id=a.live_source)
    LEFT JOIN scene_media m ON m.campaign=s.campaign AND m.source_hash=json_extract(s.content,'$.image')
    WHERE json_extract(s.content,'$.mode')<>'atmosphere' OR m.source_hash IS NULL LIMIT 1`).get()
  if(wrong)throw Error('Ungültiger Atmosphärenentwurf in der Sicherung.')
 }
 if(version>=CATALOGUE_MAP_SCHEMA_VERSION){
  const rows=db.prepare(`SELECT p.campaign,p.draft_source,p.draft_asset,p.live_source,p.live_asset,
    l.draft,l.live,json_extract(d.content,'$.mode') AS draft_kind,json_extract(v.content,'$.mode') AS live_kind
    FROM catalogue_map_projection p LEFT JOIN map_layers l ON l.campaign=p.campaign
    LEFT JOIN scene_import_sources d ON d.campaign=p.campaign AND d.source_id=p.draft_source
    LEFT JOIN scene_import_sources v ON v.campaign=p.campaign AND v.source_id=p.live_source`).iterate()
  for(const row of rows)if((row.draft_source!==null&&(row.draft_kind!=='map'||row.draft_asset!==row.draft))||
    (row.live_source!==null&&(row.live_kind!=='map'||row.live_asset!==row.live)))throw Error('Ungültige Katalogkartenbindung in der Sicherung.')
 }
 if(version>=STORY_LIBRARY_SCHEMA_VERSION)verifyStoryBackup(db)
 if(version>=SCENE_LOOT_SCHEMA_VERSION)verifyLootBackup(db)
 if(version>=TALENT_LIBRARY_SCHEMA_VERSION)verifyTalentBackup(db)
 if(version>=29){
  db.prepare('SELECT campaign,source_id,content FROM blueprint_class_sources LIMIT 0').all()
  db.prepare('SELECT campaign,source_id,class_source,profile,content FROM blueprint_specialization_sources LIMIT 0').all()
 }
 if(version>=28)db.prepare('SELECT campaign,item,card FROM blueprint_item_cards LIMIT 0').all()
 if(version>=27)db.prepare('SELECT source_digest FROM campaign_blueprints LIMIT 0').all()
 if(version>=26){
  db.prepare('SELECT max_hp FROM characters LIMIT 0').all()
  db.prepare('SELECT healed_amount FROM battle_requests LIMIT 0').all()
 }
 if(version>=25)db.prepare('SELECT campaign,character,recorded_armor,included_armor,revision FROM character_armor LIMIT 0').all()
 if(version>=24)db.prepare('SELECT campaign,base_armor,revision FROM campaign_rules LIMIT 0').all()
 if(version>=23)db.prepare('SELECT features FROM class_profiles LIMIT 0').all()
 if(version>=22)db.prepare('SELECT request,party_size,campaign FROM ferry_demos LIMIT 0').all()
 for(const table of ['campaigns','characters','members','sessions','scenes','battles','battle_history','battle_requests'])if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))throw Error('Unvollständige Sicherung.')
 if(db.prepare('PRAGMA foreign_key_check').get())throw Error('Ungültige Datenverweise.')
}
try{
 await verify(original)
 if(mode==='restore')mkdirSync(destination,{mode:0o700})
 const temp=output+'.'+randomUUID()+'.tmp'
 closeSync(openSync(temp,'wx',0o600))
 try{
  await backup(original,temp)
  const copy=new DatabaseSync(temp)
  try{
   await verify(copy,mode==='restore')
   copy.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE;')
   for(const table of ['dm_devices','dm_credential','dm_attempts']){
    if(copy.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))copy.exec('DELETE FROM '+table)
   }
   if(mode==='restore'&&Number(copy.prepare('PRAGMA user_version').get()?.user_version)>=10)restoreMapVisiblePixels(copy)
   copy.exec("DELETE FROM sessions; DELETE FROM members WHERE name=''; UPDATE members SET session=NULL,invite=NULL,expires=0; UPDATE scenes SET session=NULL,invite=NULL,expires=NULL,sessionExpires=NULL; COMMIT; VACUUM;")
   await verify(copy)
  }finally{copy.close()}
  chmodSync(temp,0o600);linkSync(temp,output)
 }finally{unlinkSync(temp)}
 console.log(mode==='backup'?'Sicherung erstellt.':'Wiederherstellung abgeschlossen.')
}finally{original.close()}
