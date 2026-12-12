import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {DM_AUTH_SCHEMA_VERSION} from './dm-auth.ts'
import {sendPng} from './portraits.ts'
import type {PortraitPng} from './png.ts'

export const ITEM_ARTWORK_SCHEMA_VERSION=32
export type ItemArtwork=PortraitPng&{id:string,itemId:string,sha256:string}

export function migrateItemArtwork(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==DM_AUTH_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===DM_AUTH_SCHEMA_VERSION)db.exec(`
      CREATE TABLE item_artwork (
        campaign TEXT NOT NULL, item TEXT NOT NULL, source_id TEXT NOT NULL, source_hash TEXT NOT NULL,
        width INTEGER NOT NULL, height INTEGER NOT NULL, body BLOB NOT NULL,
        PRIMARY KEY(campaign,item), UNIQUE(campaign,source_id),
        FOREIGN KEY(campaign,item) REFERENCES blueprint_item_cards(campaign,item)
      );
      PRAGMA user_version=${ITEM_ARTWORK_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function itemArtworkBatch(db:DatabaseSync,campaign:string,images:ItemArtwork[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const lookup=db.prepare("SELECT item FROM blueprint_item_cards WHERE campaign=? AND json_extract(card,'$.id')=? LIMIT 2")
    const exists=db.prepare('SELECT item,source_id,source_hash FROM item_artwork WHERE campaign=? AND (item=? OR source_id=?)')
    const writes:{item:string,image:ItemArtwork}[]=[],conflicts:string[]=[]
    let unchanged=0
    for(const image of images){
      const matches=lookup.all(campaign,image.itemId)
      if(matches.length!==1){conflicts.push(image.itemId);continue}
      const item=String(matches[0].item)
      const rows=exists.all(campaign,item,image.id)
      if(!rows.length)writes.push({item,image})
      else if(rows.length===1&&rows[0].item===item&&rows[0].source_id===image.id&&rows[0].source_hash===image.sha256)unchanged++
      else conflicts.push(image.itemId)
    }
    const result={added:writes.length,unchanged,conflicts}
    if(confirm&&!conflicts.length){
      const update=db.prepare('INSERT INTO item_artwork(campaign,item,source_id,source_hash,width,height,body) VALUES(?,?,?,?,?,?,?)')
      for(const {item,image} of writes)update.run(campaign,item,image.id,image.sha256,image.width,image.height,image.body)
      db.exec('COMMIT')
    }
    return result
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function itemArtworkRoutes(app:FastifyInstance,db:DatabaseSync){
  const base='/api/dm/campaigns/:campaign/item-artwork'
  app.get<{Params:{campaign:string}}>(base,req=>({
    images:db.prepare([
      'SELECT a.item,i.name FROM item_artwork a JOIN items i ON i.campaign=a.campaign AND i.id=a.item',
      'WHERE a.campaign=? ORDER BY i.name,a.item'
    ].join(' ')).all(req.params.campaign)
  }))
  app.get<{Params:{campaign:string,item:string}}>(base+'/:item',(req,res)=>sendPng(res,
    db.prepare('SELECT body FROM item_artwork WHERE campaign=? AND item=?').get(req.params.campaign,req.params.item)))
}
