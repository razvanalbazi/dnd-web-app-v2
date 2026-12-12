import type {DatabaseSync} from 'node:sqlite'

export function migrateHealth(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==25)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===25)db.exec(`
      ALTER TABLE characters ADD COLUMN max_hp INTEGER CHECK(max_hp BETWEEN 0 AND 9999);
      UPDATE characters SET max_hp=MAX(hp,COALESCE((
        SELECT json_extract(f.value,'$.startingHp') FROM battles,json_each(battles.state,'$.fighters') AS f
        WHERE battles.campaign=characters.campaign AND json_extract(f.value,'$.id')=characters.id AND json_extract(f.value,'$.hero')=1
      ),hp));
      ALTER TABLE battle_requests ADD COLUMN healed_amount INTEGER CHECK(healed_amount BETWEEN 1 AND 99);
      PRAGMA user_version=26;`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

// Older encounters may predate stored enemy maxima. Preserve their known HP
// and freeze the inferred cap when an LP action next writes the participant.
export function enemyMaxHp(fighter:{maxHp?:number,startingHp?:number,hp:number}){
  return fighter.maxHp??Math.max(fighter.startingHp??0,fighter.hp)
}

export function heroMaxHp(db:DatabaseSync,campaign:string,fighter:{id:string,maxHp?:number}):number{
  if(fighter.maxHp!==undefined)return fighter.maxHp
  const row=db.prepare('SELECT COALESCE(max_hp,hp) AS maximum FROM characters WHERE campaign=? AND id=?').get(campaign,fighter.id)
  return Number(row?.maximum??0)
}
