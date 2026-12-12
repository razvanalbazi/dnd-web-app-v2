import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {sourceItemId} from '../shared/blueprint-item.ts'
import {readStoryTemplate,type StoryTemplate} from '../shared/story-template.ts'
import {CATALOGUE_MAP_SCHEMA_VERSION} from './catalogue-map.ts'

export const STORY_LIBRARY_SCHEMA_VERSION=45

export function migrateStoryLibrary(db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version!==CATALOGUE_MAP_SCHEMA_VERSION)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===CATALOGUE_MAP_SCHEMA_VERSION)db.exec(`
      CREATE TABLE story_import_sources(
        campaign TEXT NOT NULL REFERENCES campaigns(id), source_id TEXT NOT NULL, content TEXT NOT NULL CHECK(json_valid(content)),
        PRIMARY KEY(campaign,source_id)
      );
      CREATE TABLE story_progress(
        campaign TEXT PRIMARY KEY, library TEXT NOT NULL, chapter TEXT NOT NULL, revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision BETWEEN 1 AND 9007199254740991),
        FOREIGN KEY(campaign,library) REFERENCES story_import_sources(campaign,source_id)
      );
      CREATE TABLE story_quest_links(
        campaign TEXT NOT NULL, library TEXT NOT NULL, source_id TEXT NOT NULL, quest TEXT NOT NULL UNIQUE,
        PRIMARY KEY(campaign,library,source_id),
        FOREIGN KEY(campaign,library) REFERENCES story_import_sources(campaign,source_id),
        FOREIGN KEY(campaign,quest) REFERENCES quests(campaign,id)
      );
      PRAGMA user_version=${STORY_LIBRARY_SCHEMA_VERSION};`)
    db.exec('COMMIT')
  }finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

function missingStoryReferences(db:DatabaseSync,campaign:string,story:StoryTemplate){
  const scene=db.prepare('SELECT 1 FROM scene_import_sources WHERE campaign=? AND source_id=?')
  const encounter=db.prepare('SELECT 1 FROM encounter_import_sources WHERE campaign=? AND source_id=?')
  const npc=db.prepare('SELECT 1 FROM npc_import_sources WHERE campaign=? AND source_id=?')
  const scenes=[...story.chapters.flatMap(chapter=>chapter.sceneIds),
    ...story.optionalQuests.flatMap(quest=>quest.sceneIds),...story.storyObjects.map(object=>object.sceneId)]
  const missing=[
    ...scenes.filter(id=>!scene.get(campaign,id)).map(id=>'Szene '+id),
    ...story.optionalQuests.flatMap(quest=>quest.npcIds).filter(id=>!npc.get(campaign,id)).map(id=>'NSC '+id),
    ...story.optionalQuests.flatMap(quest=>quest.encounterId&&!encounter.get(campaign,quest.encounterId)?['Begegnung '+quest.encounterId]:[])
  ]
  return [...new Set(missing)]
}

export function storyImportBatch(db:DatabaseSync,campaign:string,story:StoryTemplate,confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const saved=db.prepare('SELECT content FROM story_import_sources WHERE campaign=? AND source_id=?').get(campaign,story.id)
    const body=JSON.stringify(story)
    const conflicts=missingStoryReferences(db,campaign,story)
    if(saved&&saved.content!==body)conflicts.push(story.id)
    if(!saved&&Number(db.prepare('SELECT count(*) AS n FROM story_import_sources WHERE campaign=?').get(campaign)?.n)>=8)conflicts.push('Bibliotheksgrenze erreicht')
    if(confirm&&!conflicts.length){
      if(!saved)db.prepare('INSERT INTO story_import_sources(campaign,source_id,content) VALUES(?,?,?)').run(campaign,story.id,body)
      db.exec('COMMIT')
    }
    return {added:saved||conflicts.length?0:1,unchanged:saved&&!conflicts.length?1:0,conflicts}
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}

function readStory(db:DatabaseSync,campaign:string,source:string){
  const row=db.prepare('SELECT content FROM story_import_sources WHERE campaign=? AND source_id=?').get(campaign,source)
  return row?JSON.parse(String(row.content)) as StoryTemplate:null
}

export function verifyStoryBackup(db:DatabaseSync){
  db.prepare('SELECT campaign,library,chapter,revision FROM story_progress LIMIT 0').all()
  db.prepare('SELECT campaign,library,source_id,quest FROM story_quest_links LIMIT 0').all()
  if(db.prepare('SELECT 1 FROM story_import_sources GROUP BY campaign HAVING count(*)>8 OR sum(length(CAST(content AS BLOB)))>8388608 LIMIT 1').get())throw Error('Kapitelbibliothek überschreitet das Sicherungsbudget.')
  for(const row of db.prepare('SELECT campaign,source_id,content FROM story_import_sources').iterate()){
    const story=readStoryTemplate(JSON.parse(String(row.content)))
    const campaign=String(row.campaign),source=String(row.source_id)
    if(story.id!==source||missingStoryReferences(db,campaign,story).length)throw Error('Ungültiger Kapitelverweis in der Sicherung.')
    const progress=db.prepare('SELECT chapter,revision FROM story_progress WHERE campaign=? AND library=?').get(campaign,source)
    if(progress&&(typeof progress.revision!=='number'||!Number.isSafeInteger(progress.revision)||progress.revision<1||
      !story.chapters.some(chapter=>chapter.id===progress.chapter)))throw Error('Ungültiger Kapitelfortschritt in der Sicherung.')
    for(const item of db.prepare('SELECT source_id FROM story_quest_links WHERE campaign=? AND library=?').iterate(campaign,source))
      if(!story.optionalQuests.some(quest=>quest.id===item.source_id))throw Error('Ungültiger Questverweis in der Sicherung.')
  }
}

export function storyLibrary(app:FastifyInstance,db:DatabaseSync){
  const url='/api/dm/campaigns/:campaign/story-library'
  type Campaign={campaign:string}
  type Source=Campaign&{source:string}
  app.get<{Params:Campaign}>(url,(req,res)=>{
    const {campaign}=req.params
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return res.code(404).send()
    const rows=db.prepare('SELECT content FROM story_import_sources WHERE campaign=? ORDER BY source_id').all(campaign)
    const progress=db.prepare('SELECT library,chapter,revision FROM story_progress WHERE campaign=?').get(campaign)??null
    const links=db.prepare('SELECT library,source_id AS source,quest FROM story_quest_links WHERE campaign=?').all(campaign)
    return {stories:rows.map(row=>JSON.parse(String(row.content)) as StoryTemplate),progress,links}
  })
  app.post<{Params:Source,Body:{chapter:string,revision:number}}>(url+'/:source/chapter',(req,res)=>{
    const {campaign,source}=req.params,b=req.body
    if(!b||Object.keys(b).length!==2||!sourceItemId(b.chapter)||!Number.isSafeInteger(b.revision)||b.revision<0)return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      const data=readStory(db,campaign,source)
      if(!data?.chapters.some(chapter=>chapter.id===b.chapter))return res.code(404).send()
      const current=db.prepare('SELECT library,chapter,revision FROM story_progress WHERE campaign=?').get(campaign)
      const revision=Number(current?.revision??0)
      if(current?.library===source&&current.chapter===b.chapter)return {revision}
      if(b.revision!==revision||revision>=Number.MAX_SAFE_INTEGER)return res.code(409).send()
      db.prepare(`INSERT INTO story_progress(campaign,library,chapter,revision) VALUES(?,?,?,?)
        ON CONFLICT(campaign) DO UPDATE SET library=excluded.library,chapter=excluded.chapter,revision=excluded.revision`)
        .run(campaign,source,b.chapter,revision+1)
      db.exec('COMMIT')
      return {revision:revision+1}
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
  app.post<{Params:Source&{quest:string}}>(url+'/:source/quests/:quest/draft',(req,res)=>{
    const {campaign,source,quest}=req.params
    db.exec('BEGIN IMMEDIATE')
    try{
      const current=db.prepare('SELECT quest FROM story_quest_links WHERE campaign=? AND library=? AND source_id=?').get(campaign,source,quest)
      if(current)return {id:current.quest}
      const record=readStory(db,campaign,source)?.optionalQuests.find(item=>item.id===quest)
      if(!record)return res.code(404).send()
      const id=randomUUID()
      db.prepare("INSERT INTO quests(id,campaign,title,body,status,revision) VALUES(?,?,?,'','open',1)").run(id,campaign,record.title.trim())
      db.prepare('INSERT INTO story_quest_links(campaign,library,source_id,quest) VALUES(?,?,?,?)').run(campaign,source,quest,id)
      db.exec('COMMIT')
      return {id}
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
}
