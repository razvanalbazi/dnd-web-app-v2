import {randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {ItemCardProfile} from '../shared/blueprint-item.ts'

export function insertItemCard(db:DatabaseSync,campaign:string,card:ItemCardProfile){
  const item=randomUUID()
  db.prepare('INSERT INTO items(id,campaign,request,name,description) VALUES(?,?,?,?,?)').run(item,campaign,randomUUID(),card.name,'')
  db.prepare('INSERT INTO blueprint_item_cards(campaign,item,card) VALUES(?,?,?)').run(campaign,item,JSON.stringify(card))
  return item
}

export function previewItemBatch(db:DatabaseSync,campaign:string,incoming:ItemCardProfile[]){
  if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
  const stores=db.prepare([
    "SELECT json_extract(card,'$.id') AS sourceId,card FROM blueprint_item_cards WHERE campaign=?",
    'UNION ALL SELECT slug AS sourceId,NULL AS card FROM blueprint_items WHERE campaign=?'
  ].join(' ')).all(campaign,campaign)
  const prior=new Map<string,string|null>()
  for(const row of stores){
    const id=String(row.sourceId)
    prior.set(id,prior.has(id)||typeof row.card!=='string'?null:row.card)
  }
  const added:ItemCardProfile[]=[],conflicts:string[]=[]
  let unchanged=0
  for(const card of incoming){
    if(!prior.has(card.id))added.push(card)
    else if(prior.get(card.id)===JSON.stringify(card))unchanged++
    else conflicts.push(card.id)
  }
  return {added,unchanged,conflicts}
}

export function applyItemBatch(db:DatabaseSync,campaign:string,incoming:ItemCardProfile[]){
  db.exec('BEGIN IMMEDIATE')
  try{
    const preview=previewItemBatch(db,campaign,incoming)
    if(!preview||preview.conflicts.length)return preview
    for(const card of preview.added)insertItemCard(db,campaign,card)
    db.exec('COMMIT')
    return preview
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}
