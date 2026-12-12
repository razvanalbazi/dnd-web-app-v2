import {createHash} from 'node:crypto'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {DM_AUTH_SCHEMA_VERSION} from './dm-auth.ts'
import {sendImage} from './image-response.ts'
import type {PortraitPng} from './png.ts'

export const ITEM_ARTWORK_SCHEMA_VERSION=32
export const ITEM_WEBP_SCHEMA_VERSION=33
export const PLAYER_ARTWORK_SCHEMA_VERSION=34
export type ItemArtwork=PortraitPng&{id:string,itemId:string,sha256:string,replaceSha256?:string,mime:'image/png'|'image/webp'}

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

export function migrateItemWebp(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==ITEM_ARTWORK_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===ITEM_ARTWORK_SCHEMA_VERSION)db.exec(`
      ALTER TABLE item_artwork ADD COLUMN mime TEXT NOT NULL DEFAULT 'image/png' CHECK(mime IN ('image/png','image/webp'));
      PRAGMA user_version=${ITEM_WEBP_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function migratePlayerArtwork(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==ITEM_WEBP_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===ITEM_WEBP_SCHEMA_VERSION)db.exec(`
      CREATE TABLE item_artwork_releases(
        campaign TEXT NOT NULL,item TEXT NOT NULL,revision TEXT NOT NULL,
        PRIMARY KEY(campaign,item),
        FOREIGN KEY(campaign,item) REFERENCES item_artwork(campaign,item)
      );
      PRAGMA user_version=${PLAYER_ARTWORK_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function itemArtworkBatch(db:DatabaseSync,campaign:string,images:ItemArtwork[],confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const lookup=db.prepare("SELECT item FROM blueprint_item_cards WHERE campaign=? AND json_extract(card,'$.id')=? LIMIT 2")
    const exists=db.prepare('SELECT item,source_id,source_hash,mime FROM item_artwork WHERE campaign=? AND (item=? OR source_id=?)')
    const writes:{item:string,image:ItemArtwork}[]=[],replacements:typeof writes=[],conflicts:string[]=[]
    let unchanged=0
    for(const image of images){
      const matches=lookup.all(campaign,image.itemId)
      if(matches.length!==1){conflicts.push(image.itemId);continue}
      const item=String(matches[0].item)
      const rows=exists.all(campaign,item,image.id)
      const prior=rows.length===1&&rows[0].item===item&&rows[0].source_id===image.id?rows[0]:null
      if(prior?.source_hash===image.sha256&&prior.mime===image.mime)unchanged++
      else if(prior&&image.replaceSha256===prior.source_hash)replacements.push({item,image})
      else if(!rows.length&&!image.replaceSha256)writes.push({item,image})
      else conflicts.push(image.itemId)
    }
    const result={added:writes.length,unchanged,conflicts,...(replacements.length?{replaced:replacements.length}:{})}
    if(confirm&&!conflicts.length){
      const update=db.prepare('INSERT INTO item_artwork(campaign,item,source_id,source_hash,width,height,body,mime) VALUES(?,?,?,?,?,?,?,?)')
      for(const {item,image} of writes)update.run(campaign,item,image.id,image.sha256,image.width,image.height,image.body,image.mime)
      const replace=db.prepare('UPDATE item_artwork SET source_hash=?,width=?,height=?,body=?,mime=? WHERE campaign=? AND item=?')
      const withdraw=db.prepare('DELETE FROM item_artwork_releases WHERE campaign=? AND item=?')
      for(const {item,image} of replacements){
        withdraw.run(campaign,item)
        replace.run(image.sha256,image.width,image.height,image.body,image.mime,campaign,item)
      }
      db.exec('COMMIT')
    }
    return result
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

export function itemArtworkRoutes(app:FastifyInstance,db:DatabaseSync){
  const base='/api/dm/campaigns/:campaign/item-artwork'
  const revision=/^[a-f0-9]{64}$/
  app.get<{Params:{campaign:string}}>(base,req=>({
    images:db.prepare([
      'SELECT a.item,i.name,a.source_hash AS revision,r.revision IS NOT NULL AS released',
      'FROM item_artwork a JOIN items i ON i.campaign=a.campaign AND i.id=a.item',
      'LEFT JOIN item_artwork_releases r ON r.campaign=a.campaign AND r.item=a.item AND r.revision=a.source_hash',
      'WHERE a.campaign=? ORDER BY i.name,a.item'
    ].join(' ')).all(req.params.campaign).map(row=>({...row,released:row.released===1}))
  }))
  app.get<{Params:{campaign:string,item:string}}>(base+'/:item',(req,res)=>sendImage(res,
    db.prepare('SELECT body,mime FROM item_artwork WHERE campaign=? AND item=?').get(req.params.campaign,req.params.item)))
  app.post<{Params:{campaign:string,item:string},Body:{expected:string,release:boolean}}>(base+'/:item/release',(req,res)=>{
    const {campaign,item}=req.params,body=req.body
    if(!body||Object.keys(body).length!==2||typeof body.expected!=='string'||!revision.test(body.expected)||typeof body.release!=='boolean')return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      const current=db.prepare('SELECT source_hash FROM item_artwork WHERE campaign=? AND item=?').get(campaign,item)
      if(!current)return res.code(404).send()
      if(current.source_hash!==body.expected)return res.code(409).send()
      if(body.release)db.prepare(`
        INSERT INTO item_artwork_releases(campaign,item,revision) VALUES(?,?,?)
        ON CONFLICT(campaign,item) DO UPDATE SET revision=excluded.revision
      `).run(campaign,item,body.expected)
      else db.prepare('DELETE FROM item_artwork_releases WHERE campaign=? AND item=?').run(campaign,item)
      db.exec('COMMIT')
      return res.code(204).send()
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
  app.get<{Params:{item:string},Querystring:{v?:string}}>('/api/player/item-artwork/:item',(req,res)=>{
    if(typeof req.query.v!=='string'||!revision.test(req.query.v))return res.code(404).send()
    const token=req.headers.cookie?.match(/(?:^|;\s*)player=([\w-]+)/)?.[1]??''
    const session=createHash('sha256').update(token).digest('hex')
    const row=db.prepare(`
      SELECT a.body,a.mime FROM members m
      JOIN item_artwork a ON a.campaign=m.campaign AND a.item=? AND a.source_hash=?
      JOIN item_artwork_releases r ON r.campaign=a.campaign AND r.item=a.item AND r.revision=a.source_hash
      WHERE m.session=? AND m.expires>? AND m.character IS NOT NULL AND COALESCE((
        SELECT SUM(g.quantity) FROM inventory_changes g WHERE g.character=m.character AND g.campaign=m.campaign AND g.item=a.item
      ),0)>0
    `).get(req.params.item,req.query.v,session,Date.now())
    return sendImage(res,row)
  })
}
