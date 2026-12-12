import {randomUUID} from 'node:crypto'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {itemOperationAllowed,type ItemCardProfile} from '../shared/blueprint-item.ts'
import type {MerchantTemplate} from '../shared/merchant-template.ts'
import {ENCOUNTER_LIBRARY_SCHEMA_VERSION} from './encounter-library.ts'

export const MERCHANT_LIBRARY_SCHEMA_VERSION=40

export function migrateMerchants(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==ENCOUNTER_LIBRARY_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===ENCOUNTER_LIBRARY_SCHEMA_VERSION)db.exec(`
      CREATE TABLE merchant_import_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_id TEXT NOT NULL, content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,source_id)
      );
      CREATE TABLE merchant_offer_groups(
        campaign TEXT NOT NULL, source_id TEXT NOT NULL, merchant TEXT NOT NULL, maximum INTEGER NOT NULL CHECK(maximum>0),
        after_encounter TEXT NOT NULL,
        PRIMARY KEY(campaign,source_id), UNIQUE(campaign,merchant,source_id),
        FOREIGN KEY(campaign,merchant) REFERENCES merchant_import_sources(campaign,source_id),
        FOREIGN KEY(campaign,after_encounter) REFERENCES encounter_import_sources(campaign,source_id)
      );
      CREATE TABLE merchant_offer_sources(
        campaign TEXT NOT NULL, source_id TEXT NOT NULL, merchant TEXT NOT NULL, offer TEXT NOT NULL UNIQUE, limit_group TEXT,
        PRIMARY KEY(campaign,source_id), FOREIGN KEY(campaign,merchant) REFERENCES merchant_import_sources(campaign,source_id),
        FOREIGN KEY(campaign,offer) REFERENCES shop_offers(campaign,id),
        FOREIGN KEY(campaign,merchant,limit_group) REFERENCES merchant_offer_groups(campaign,merchant,source_id)
      );
      PRAGMA user_version=${MERCHANT_LIBRARY_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function remainingMerchantLimit(db:DatabaseSync,campaign:string,offer:string){
  const gate=db.prepare(`SELECT g.maximum,g.after_encounter,g.source_id FROM merchant_offer_sources m
    JOIN merchant_offer_groups g ON g.campaign=m.campaign AND g.source_id=m.limit_group
    WHERE m.campaign=? AND m.offer=?`).get(campaign,offer)
  if(!gate)return null
  const completed=db.prepare("SELECT 1 FROM battle_history WHERE campaign=? AND json_extract(state,'$.encounter.sourceId')=? LIMIT 1")
    .get(campaign,gate.after_encounter)
  if(!completed)return 0
  const purchases=db.prepare(`SELECT count(*) AS total FROM shop_purchases p JOIN merchant_offer_sources m ON m.campaign=p.campaign AND m.offer=p.offer
    WHERE m.campaign=? AND m.limit_group=?`).get(campaign,gate.source_id)
  return Math.max(0,Number(gate.maximum)-Number(purchases?.total))
}

export function merchantImportBatch(db:DatabaseSync,campaign:string,merchants:MerchantTemplate[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const saved=db.prepare('SELECT content FROM merchant_import_sources WHERE campaign=? AND source_id=?')
    const npc=db.prepare('SELECT 1 FROM npc_import_sources WHERE campaign=? AND source_id=?')
    const encounter=db.prepare('SELECT 1 FROM encounter_import_sources WHERE campaign=? AND source_id=?')
    const item=db.prepare("SELECT item,card FROM blueprint_item_cards WHERE campaign=? AND json_extract(card,'$.id')=? LIMIT 2")
    const groupOwner=db.prepare('SELECT merchant FROM merchant_offer_groups WHERE campaign=? AND source_id=?')
    const offerOwner=db.prepare('SELECT merchant FROM merchant_offer_sources WHERE campaign=? AND source_id=?')
    const pending:MerchantTemplate[]=[],conflicts:string[]=[]
    let unchanged=0
    const links=new Map<string,string>()
    for(const entry of merchants){
      const invalidGroup=entry.groups.some(g=>{
        const owner=groupOwner.get(campaign,g.id)?.merchant
        return !encounter.get(campaign,g.afterEncounter)||(owner!==undefined&&owner!==entry.id)
      })
      if(!npc.get(campaign,entry.npcId)||invalidGroup){conflicts.push(entry.id);continue}
      if(entry.upgrades.some(upgrade=>item.all(campaign,upgrade.materialId).length!==1)){
        conflicts.push(entry.id);continue
      }
      const invalidOffer=entry.offers.some(offer=>{
        const found=item.all(campaign,offer.itemId),owner=offerOwner.get(campaign,offer.id)?.merchant
        if(found.length!==1||(owner!==undefined&&owner!==entry.id)||!itemOperationAllowed(JSON.parse(String(found[0].card)) as ItemCardProfile,'trade'))return true
        links.set(offer.id,String(found[0].item))
        return false
      })
      if(invalidOffer){conflicts.push(entry.id);continue}
      const prior=saved.get(campaign,entry.id)
      if(!prior)pending.push(entry)
      else if(prior.content===JSON.stringify(entry))unchanged++
      else conflicts.push(entry.id)
    }
    if(confirm&&!conflicts.length){
      const vendor=db.prepare('INSERT INTO merchant_import_sources VALUES(?,?,?)')
      const group=db.prepare('INSERT INTO merchant_offer_groups VALUES(?,?,?,?,?)')
      const offer=db.prepare('INSERT INTO shop_offers(id,campaign,item,price,stock,open) VALUES(?,?,?,?,?,0)')
      const relation=db.prepare('INSERT INTO merchant_offer_sources VALUES(?,?,?,?,?)')
      for(const row of pending){
        vendor.run(campaign,row.id,JSON.stringify(row))
        for(const g of row.groups)group.run(campaign,g.id,row.id,g.maximum,g.afterEncounter)
        for(const o of row.offers){
          const id=randomUUID()
          offer.run(id,campaign,links.get(o.id)!,o.price,o.stock)
          relation.run(campaign,o.id,row.id,id,o.groupId)
        }
      }
      db.exec('COMMIT')
    }
    return {added:pending.length,unchanged,conflicts}
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function merchantLibrary(app:FastifyInstance,db:DatabaseSync){
  const url='/api/dm/campaigns/:campaign/merchant-library'
  app.get<{Params:{campaign:string}}>(url,(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare("SELECT content FROM merchant_import_sources WHERE campaign=? ORDER BY json_extract(content,'$.name') COLLATE NOCASE,source_id").all(campaign)
    return {merchants:rows.map(row=>JSON.parse(String(row.content)) as MerchantTemplate)}
  })
  app.post<{Params:{campaign:string,merchant:string},Body:{open:boolean}}>(url+'/:merchant/release',(req,res)=>{
    const {campaign,merchant}=req.params,b=req.body
    if(!b||Object.keys(b).length!==1||typeof b.open!=='boolean')return res.code(400).send()
    if(!db.prepare('SELECT 1 FROM merchant_import_sources WHERE campaign=? AND source_id=?').get(campaign,merchant))return res.code(404).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      const update=db.prepare('UPDATE shop_offers SET open=? WHERE campaign=? AND id=?')
      const rows=db.prepare('SELECT offer FROM merchant_offer_sources WHERE campaign=? AND merchant=?').all(campaign,merchant)
      let open=0
      for(const row of rows){
        const enabled=b.open&&remainingMerchantLimit(db,campaign,String(row.offer))!==0
        update.run(enabled?1:0,campaign,row.offer)
        if(enabled)open++
      }
      db.exec('COMMIT')
      return {open,total:rows.length}
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
}
