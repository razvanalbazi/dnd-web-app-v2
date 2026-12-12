import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {SCENE_MEDIA_SCHEMA_VERSION} from './scene-media.ts'
import type {SceneTemplate} from '../shared/scene-template.ts'

export const ATMOSPHERE_PROJECTION_SCHEMA_VERSION=43

export function migrateAtmosphereProjection(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==SCENE_MEDIA_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===SCENE_MEDIA_SCHEMA_VERSION)db.exec(`
      ALTER TABLE scenes ADD COLUMN projection_revision TEXT NOT NULL DEFAULT 'initial';
      CREATE TABLE atmosphere_projection(
        campaign TEXT PRIMARY KEY REFERENCES campaigns(id), draft_source TEXT, live_source TEXT, revision TEXT,
        FOREIGN KEY(campaign,draft_source) REFERENCES scene_import_sources(campaign,source_id),
        FOREIGN KEY(campaign,live_source) REFERENCES scene_import_sources(campaign,source_id),
        CHECK((live_source IS NULL)=(revision IS NULL))
      );
      PRAGMA user_version=${ATMOSPHERE_PROJECTION_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function prepareAtmosphere(db:DatabaseSync,campaign:string,source:string){
  const row=db.prepare(`SELECT s.content FROM scene_import_sources s
    JOIN scene_media m ON m.campaign=s.campaign AND m.source_hash=json_extract(s.content,'$.image')
    WHERE s.campaign=? AND s.source_id=? AND json_extract(s.content,'$.mode')='atmosphere'`).get(campaign,source)
  if(!row)return false
  const scene=JSON.parse(String(row.content)) as SceneTemplate
  db.exec('BEGIN IMMEDIATE')
  try{
    db.prepare("UPDATE scenes SET mode='atmosphere',atmosphere=?,projection_revision=? WHERE campaign=?").run(scene.title.trim(),randomUUID(),campaign)
    db.prepare(`INSERT INTO atmosphere_projection(campaign,draft_source) VALUES(?,?)
      ON CONFLICT(campaign) DO UPDATE SET draft_source=excluded.draft_source`).run(campaign,source)
    db.exec('COMMIT')
    return true
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

export function clearAtmosphereDraft(db:DatabaseSync,campaign:string){
  db.prepare('UPDATE atmosphere_projection SET draft_source=NULL WHERE campaign=?').run(campaign)
}

export function publishAtmosphere(db:DatabaseSync,campaign:string,expected:unknown){
  const current=atmosphereAssets(db,campaign)
  if(current.draft!==null&&expected!==current.draft)return false
  if(current.draft===null&&expected!==undefined&&expected!==null)return false
  db.prepare('UPDATE atmosphere_projection SET live_source=draft_source,revision=CASE WHEN draft_source IS NOT NULL THEN ? END WHERE campaign=?')
    .run(randomUUID(),campaign)
  return true
}

export function atmosphereAssets(db:DatabaseSync,campaign:string){
  const row=db.prepare(`SELECT json_extract(d.content,'$.image') AS draft,json_extract(l.content,'$.image') AS live,a.revision
    FROM atmosphere_projection a
    LEFT JOIN scene_import_sources d ON d.campaign=a.campaign AND d.source_id=a.draft_source
    LEFT JOIN scene_import_sources l ON l.campaign=a.campaign AND l.source_id=a.live_source
    WHERE a.campaign=?`).get(campaign)
  return {draft:typeof row?.draft==='string'?row.draft:null,live:typeof row?.live==='string'?row.live:null,
    revision:typeof row?.revision==='string'?row.revision:null}
}

export function atmosphereMedia(app:FastifyInstance,db:DatabaseSync){
  app.get<{Params:{revision:string}}>('/api/display/atmosphere/:revision',(req,res)=>{
    const token=req.headers.cookie?.match(/(?:^|;\s*)display=([\w-]+)/)?.[1]??''
    const row=db.prepare(`SELECT media.body FROM scenes current
      JOIN atmosphere_projection a ON a.campaign=current.campaign
      JOIN scene_import_sources s ON s.campaign=a.campaign AND s.source_id=a.live_source
      JOIN scene_media media ON media.campaign=s.campaign AND media.source_hash=json_extract(s.content,'$.image')
      WHERE current.session=? AND current.sessionExpires>? AND current.black=0 AND current.published_mode='atmosphere'
        AND a.revision=? AND NOT EXISTS(SELECT 1 FROM display_handouts h WHERE h.campaign=current.campaign)`)
      .get(createHash('sha256').update(token).digest('hex'),Date.now(),req.params.revision)
    if(!row?.body)return res.code(404).send()
    return res.type('image/webp').header('X-Content-Type-Options','nosniff').header('Cache-Control','private, no-store').send(Buffer.from(row.body as Uint8Array))
  })
}
