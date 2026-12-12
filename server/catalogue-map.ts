import type {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {ATMOSPHERE_PROJECTION_SCHEMA_VERSION} from './atmosphere-projection.ts'
import {MAX_SCENE_IMAGE_PIXELS} from './scene-media.ts'
import {mapDraft,saveMapDraft} from './map-images.ts'
import type {SceneTemplate} from '../shared/scene-template.ts'

export const CATALOGUE_MAP_SCHEMA_VERSION=44

export function migrateCatalogueMaps(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==ATMOSPHERE_PROJECTION_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===ATMOSPHERE_PROJECTION_SCHEMA_VERSION)db.exec(`
      CREATE TABLE catalogue_map_projection(
        campaign TEXT PRIMARY KEY REFERENCES campaigns(id), draft_source TEXT, draft_asset TEXT, live_source TEXT, live_asset TEXT,
        grid_override INTEGER CHECK(grid_override BETWEEN 8 AND 240),
        FOREIGN KEY(campaign,draft_source) REFERENCES scene_import_sources(campaign,source_id),
        FOREIGN KEY(campaign,live_source) REFERENCES scene_import_sources(campaign,source_id),
        CHECK((draft_source IS NULL)=(draft_asset IS NULL)), CHECK((live_source IS NULL)=(live_asset IS NULL))
      );
      PRAGMA user_version=${CATALOGUE_MAP_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

let decoding=false
export async function prepareCatalogueMap(db:DatabaseSync,campaign:string,source:string,validSession:()=>boolean){
  if(decoding)return 'busy'
  const record=db.prepare(`SELECT s.content,m.body FROM scene_import_sources s
    JOIN scene_media m ON m.campaign=s.campaign AND m.source_hash=json_extract(s.content,'$.image')
    WHERE s.campaign=? AND s.source_id=? AND json_extract(s.content,'$.mode')='map'`).get(campaign,source)
  if(!record)return 'missing'
  const scene=JSON.parse(String(record.content)) as SceneTemplate
  const sceneDraft=db.prepare('SELECT mode,draft,projection_revision FROM scenes WHERE campaign=?')
  const baseline=JSON.stringify(sceneDraft.get(campaign)),previous=mapDraft(db,campaign).asset,previousSource=catalogueMapSources(db,campaign).draft
  if(scene.width*scene.height>MAX_SCENE_IMAGE_PIXELS)return 'invalid'
  decoding=true
  try{
    let pixels:Buffer
    try{
      const {data,info}=await sharp(Buffer.from(record.body as Uint8Array),{failOn:'warning',limitInputPixels:MAX_SCENE_IMAGE_PIXELS})
        .timeout({seconds:3}).flatten({background:'#181b1c'}).toColourspace('srgb').removeAlpha()
        .raw().toBuffer({resolveWithObject:true})
      if(info.width!==scene.width||info.height!==scene.height||info.channels!==3)return 'invalid'
      pixels=data
    }catch{return 'invalid'}
    if(!validSession())return 'forbidden'
    const asset=createHash('sha256').update(scene.width+'x'+scene.height+':').update(pixels).digest('hex')
    db.exec('BEGIN IMMEDIATE')
    try{
      if(JSON.stringify(sceneDraft.get(campaign))!==baseline||mapDraft(db,campaign).asset!==previous||catalogueMapSources(db,campaign).draft!==previousSource)return 'changed'
      saveMapDraft(db,campaign,asset,scene.width,scene.height,pixels)
      db.prepare("UPDATE scenes SET mode='map',draft=?,projection_revision=? WHERE campaign=?").run(scene.title.trim(),randomUUID(),campaign)
      db.prepare(`INSERT INTO catalogue_map_projection(campaign,draft_source,draft_asset) VALUES(?,?,?)
        ON CONFLICT(campaign) DO UPDATE SET draft_source=excluded.draft_source,draft_asset=excluded.draft_asset`)
        .run(campaign,source,asset)
      db.exec('COMMIT')
      return 'prepared'
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  }finally{decoding=false}
}

export function catalogueMapSources(db:DatabaseSync,campaign:string){
  const row=db.prepare('SELECT draft_source AS draft,live_source AS live FROM catalogue_map_projection WHERE campaign=?').get(campaign)
  return {draft:typeof row?.draft==='string'?row.draft:null,live:typeof row?.live==='string'?row.live:null}
}
export function publishCatalogueMap(db:DatabaseSync,campaign:string,asset:string|null){
  db.prepare(`UPDATE catalogue_map_projection SET
    grid_override=CASE WHEN draft_source=live_source AND draft_asset=live_asset AND draft_asset=? THEN grid_override ELSE NULL END,
    live_source=CASE WHEN draft_asset=? THEN draft_source END,
    live_asset=CASE WHEN draft_asset=? THEN draft_asset END
    WHERE campaign=?`).run(asset,asset,asset,campaign)
}

export function catalogueMapGrid(db:DatabaseSync,campaign:string,published:boolean){
  const source=published?'live_source':'draft_source',asset=published?'live_asset':'draft_asset',layer=published?'live':'draft'
  const row=db.prepare(`SELECT s.content,p.grid_override,p.draft_source,p.live_source FROM catalogue_map_projection p
    JOIN scene_import_sources s ON s.campaign=p.campaign AND s.source_id=p.${source}
    JOIN map_layers l ON l.campaign=p.campaign AND l.${layer}=p.${asset} WHERE p.campaign=?`).get(campaign)
  if(!row)return null
  const scene=JSON.parse(String(row.content)) as SceneTemplate
  const override=published||row.draft_source===row.live_source?row.grid_override:null
  return {width:scene.width,height:scene.height,cellWidth:typeof override==='number'?override:scene.grid.cellWidthPixels,
    cellHeight:typeof override==='number'?override:scene.grid.cellHeightPixels,embedded:scene.imageHasGrid}
}
