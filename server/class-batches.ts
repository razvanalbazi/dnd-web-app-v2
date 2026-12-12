import type {DatabaseSync} from 'node:sqlite'
import {readClassReferences} from '../shared/blueprint-class.ts'
import {insertClassReferences} from './class-profiles.ts'

export class InvalidClassBatch extends Error {}

export function classBatch(db:DatabaseSync,campaign:string,classes:unknown,specializations:unknown,confirm:boolean){
  if(confirm)db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(campaign))return null
    const sources=db.prepare(`
      SELECT source FROM (
        SELECT json_extract(card,'$.id') AS source FROM blueprint_item_cards WHERE campaign=?
        UNION ALL SELECT slug FROM blueprint_items WHERE campaign=?
      ) GROUP BY source HAVING count(*)=1`).all(campaign,campaign)
    let incoming:ReturnType<typeof readClassReferences>
    try{incoming=readClassReferences(classes,specializations,new Set(sources.map(row=>String(row.source))))}
    catch{throw new InvalidClassBatch('Klassen, Spezialisierungen oder ihre Verweise sind ungültig. Verlinkte Gegenstände müssen eindeutig in dieser Kampagne vorhanden sein.')}
    const classSource=db.prepare('SELECT content FROM blueprint_class_sources WHERE campaign=? AND source_id=?')
    const specializationSource=db.prepare('SELECT content FROM blueprint_specialization_sources WHERE campaign=? AND source_id=?')
    const conflicts:string[]=[]
    let unchanged=0
    const addedClasses=incoming.classes.filter(row=>{
      const stored=classSource.get(campaign,row.id)
      if(!stored)return true
      if(stored.content===JSON.stringify(row))unchanged++
      else conflicts.push(row.id)
      return false
    })
    const addedSpecializations=incoming.specializations.filter(row=>{
      const stored=specializationSource.get(campaign,row.id)
      if(!stored)return true
      if(stored.content===JSON.stringify(row))unchanged++
      else conflicts.push(row.id)
      return false
    })
    const result={added:addedClasses.length+addedSpecializations.length,unchanged,conflicts}
    if(confirm&&!conflicts.length){
      insertClassReferences(db,campaign,addedClasses,addedSpecializations,incoming.classes)
      db.exec('COMMIT')
    }
    return result
  }finally{if(confirm&&db.isTransaction)db.exec('ROLLBACK')}
}
