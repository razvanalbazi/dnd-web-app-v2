import type {DatabaseSync} from 'node:sqlite'
import {eligibleFor,type EquipmentProfile} from '../shared/equipment.ts'
import {loadDetails} from './sheets.ts'

export function migrateEquipment(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==17)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===17){
      db.exec(`CREATE TABLE item_equipment (
        campaign TEXT NOT NULL,item TEXT NOT NULL,profile TEXT NOT NULL CHECK(json_valid(profile)),
        PRIMARY KEY(campaign,item), FOREIGN KEY(campaign,item) REFERENCES items(campaign,id)
      );`)
      // Changing bonuses invalidates pending rolls. A committed hit remains in the battle state.
      const bump=(character:string)=>`UPDATE battles SET state=json_set(state,'$.revision',json_extract(state,'$.revision')+1)
        WHERE campaign=(SELECT campaign FROM characters WHERE id=${character})
        AND EXISTS(SELECT 1 FROM json_each(battles.state,'$.fighters') f WHERE json_extract(f.value,'$.id')=${character});`
      const hasProfile=(character:string)=>`EXISTS(SELECT 1 FROM treasury t JOIN item_equipment e ON e.campaign=t.campaign AND e.item=t.item
        WHERE t.character=${character} AND t.action='equip' AND t.equipped=1
        AND t.rowid=(SELECT MAX(u.rowid) FROM treasury u WHERE u.character=t.character AND u.item=t.item AND u.action='equip'))`
      db.exec(`CREATE TRIGGER equipment_changed AFTER INSERT ON treasury WHEN NEW.action='equip' AND
        EXISTS(SELECT 1 FROM item_equipment WHERE campaign=NEW.campaign AND item=NEW.item)
        BEGIN ${bump('NEW.character')} END;
        CREATE TRIGGER equipment_scores_changed AFTER UPDATE OF contents ON character_details
        WHEN json_extract(NEW.contents,'$.scores') IS NOT json_extract(OLD.contents,'$.scores') AND ${hasProfile('NEW.character')}
        BEGIN ${bump('NEW.character')} END;
        CREATE TRIGGER equipment_scores_created AFTER INSERT ON character_details WHEN ${hasProfile('NEW.character')}
        BEGIN ${bump('NEW.character')} END;
        CREATE TRIGGER equipment_level_changed AFTER UPDATE OF level ON characters
        WHEN NEW.level<>OLD.level AND ${hasProfile('NEW.id')}
        BEGIN ${bump('NEW.id')} END;
        PRAGMA user_version=18;`)
    }
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}
export function equippedProfiles(db:DatabaseSync,character:string){
  return db.prepare(`SELECT e.item,e.profile FROM item_equipment e
    WHERE (SELECT t.equipped FROM treasury t WHERE t.campaign=e.campaign AND t.character=? AND t.item=e.item AND t.action='equip'
      ORDER BY t.rowid DESC LIMIT 1)=1
    AND (SELECT SUM(quantity) FROM inventory_changes g WHERE g.campaign=e.campaign AND g.character=? AND g.item=e.item)>0
    AND e.campaign=(SELECT campaign FROM characters WHERE id=?)`).all(character,character,character)
    .map(r=>({id:String(r.item),profile:JSON.parse(String(r.profile)) as EquipmentProfile}))
}
export function equipmentEligibility(db:DatabaseSync,character:string){
  const level=Number(db.prepare('SELECT level FROM characters WHERE id=?').get(character)?.level??0)
  const {scores}=loadDetails(db,character)
  return (p:EquipmentProfile)=>eligibleFor(p,level,scores)
}
export function combatGear(db:DatabaseSync,fighter:{id:string,hero:boolean}){
  const totals={equipmentAttack:0,equipmentArmor:0}
  if(!fighter.hero)return totals
  const profiles=equippedProfiles(db,fighter.id)
  if(!profiles.length)return totals
  const eligible=equipmentEligibility(db,fighter.id)
  for(const {profile} of profiles){
    if(eligible(profile))totals[profile.slot==='hand'?'equipmentAttack':'equipmentArmor']+=profile.bonus
  }
  return totals
}
