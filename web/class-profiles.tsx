import {ArchiveBatch} from './archive-batches.tsx'
import {useEffect,useRef,useState,type FormEvent} from 'react'

import type {AssignedClassReference,ClassReferencePair,GearReference} from '../shared/blueprint-class.ts'
import type {ClassFeatureStatus} from '../shared/combat.js'

export function ClassFeatureList({features}:{features:ClassFeatureStatus[]}){
 return <ul>{features.map(feature=><li key={feature.scope}>
  <strong>{feature.name}</strong> · {feature.scope==='class'?'Klasse':'Spezialisierung'} · RK +{feature.armor}
  {' · '}{feature.active?'Aktiv':'Ab Stufe '+feature.level}
 </li>)}</ul>
}

const scopes=[{id:'class',label:'Klassenmerkmal'},{id:'specialization',label:'Spezialisierungsmerkmal'}] as const
type Template={id:string,name:string,specialization:string}
type RuleTemplate=Template & {reference?:ClassReferencePair,features:Partial<Record<ClassFeatureStatus['scope'],Pick<ClassFeatureStatus,'name'|'level'|'armor'>>>}
function templateLabel(template:RuleTemplate){
 const rules=scopes.flatMap(({id,label})=>{
  const feature=template.features[id]
  return feature?[label+' '+feature.name+' ab Stufe '+feature.level+' (RK +'+feature.armor+')']:[]
 })
 return [template.name,template.specialization,template.reference?'Ab Stufe '+template.reference.specialization.availableAtLevel+' ('+template.reference.specialization.id+')':'',...rules].filter(Boolean).join(' · ')
}
type Hero={id:string,name:string,classProfile:Template|null,classFeatures:ClassFeatureStatus[]}

function GearSource({gear}:{gear:GearReference}){
 return gear.kind==='blueprint'?<>Bauplan-Gegenstand · {gear.itemId}</>:<>Externe Quelle · {gear.name} ({gear.sourceId})</>
}

function ClassReferenceDetails({reference}:{reference:ClassReferencePair}){
 const {class:c,specialization:s}=reference
 return <details className="item-card"><summary>{c.name} · {s.name}</summary>
  <p>Regelreferenz zur manuellen Auswertung. Bei einer Zuweisung bleiben die Werte und die Ausrüstung der Figur erhalten.</p>
  <dl>
   <div><dt>Klassen-Quell-ID</dt><dd>{c.id}</dd></div>
   <div><dt>Spezialisierungs-Quell-ID</dt><dd>{s.id}</dd></div>
   <div><dt>Herkunft</dt><dd>{c.origin}</dd></div>
   <div><dt>Einstiegsstufe</dt><dd>{c.startingLevel}</dd></div>
   <div><dt>Spezialisierung ab Stufe</dt><dd>{s.availableAtLevel}</dd></div>
   <div><dt>Primärattribut</dt><dd>{c.attribute.name}</dd></div>
   <div><dt>Primär-/Sekundärmodifikator laut Vorlage</dt><dd>{c.attribute.primary} / {c.attribute.secondary}</dd></div>
   <div><dt>Wertebasis</dt><dd>{c.starting.context}</dd></div>
   {c.starting.values.map(v=><div key={v.key}><dt>{v.key}</dt><dd>{v.value}</dd></div>)}
  </dl>
  <h5>Startausrüstung laut Vorlage</h5><p>Quellenangaben für die Spielleitung. Die Zuweisung bucht keine Gegenstände.</p>
  <ul>{c.loadout.equipment.map((g,i)=><li key={i}><GearSource gear={g}/></li>)}
   {c.loadout.inventory.map((g,i)=><li key={'inventory'+i}>{g.quantity} × <GearSource gear={g}/></li>)}
   <li>{c.loadout.gold} Gold · Seite {c.loadout.page}</li>
  </ul>
  <h5>Stufenregeln</h5>
  {c.progression.map((p,i)=><div key={i}><strong>Stufe {p.level} · {p.status} · {p.visibility==='player'?'Spielerfreigabe':'DM-intern'}</strong><p className="item-rule-text">{p.text}</p></div>)}
  <h5>Fähigkeiten</h5>
  {c.abilities.map(a=><div key={a.id}><strong>{a.name} · {a.execution}</strong><p className="item-rule-text">{a.timing}</p><p className="item-rule-text">{a.text}</p></div>)}
  <h5>Spezialisierungsregeln</h5>
  {(s.rules??[]).map((rule,i)=><div key={i}><strong>Stufe {rule.level} · {rule.visibility==='player'?'Spielerfreigabe':'DM-intern'}</strong><p className="item-rule-text">{rule.text}</p></div>)}
  <h5>Originalregeln und Spezialisierung</h5>
  <p>{c.source.document} · Spezialisierung auf Seite {s.sourcePages.join(', ')} · {s.execution}</p>
  {c.source.pages.map(p=><details key={p.page}><summary>Regeltext Seite {p.page}</summary><p className="item-rule-text">{p.text}</p></details>)}
 </details>
}

export function PlayerClassReference({reference}:{reference:AssignedClassReference}){
 return <details className="item-card"><summary>Importierte Klassenregeln</summary>
  <p>Spezialisierung ab Stufe {reference.availableAtLevel}. Regeln am Spieltisch manuell auswerten.</p>
  {reference.progression.map((p,i)=><div key={i}><strong>Stufe {p.level}</strong><p className="item-rule-text">{p.text}</p></div>)}
  {reference.specializationRules.length>0&&<section aria-label="Regeln der gewählten Spezialisierung">
   <h4>Spezialisierungsregeln</h4>
   {reference.specializationRules.map((p,i)=><div key={i}><strong>Stufe {p.level}</strong><p className="item-rule-text">{p.text}</p></div>)}
  </section>}
  {reference.abilities.map((a,i)=><div key={i}><strong>{a.name}</strong><p className="item-rule-text">{a.timing}</p><p className="item-rule-text">{a.text}</p></div>)}
 </details>
}


function useSubmission(){
 const ticket=useRef<{payload:string,requestId:string}|undefined>(undefined)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function submit(url:string,body:object,after:()=>Promise<void>){
  const payload=JSON.stringify(body)
  if(ticket.current?.payload!==payload)ticket.current={payload,requestId:crypto.randomUUID()}
  setBusy(true)
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,requestId:ticket.current.requestId})})
   if(!response.ok)throw Error()
   await after()
   ticket.current=undefined
   setMessage('Gespeichert.')
  }catch{setMessage('Speichern fehlgeschlagen. Bitte erneut versuchen.')}
  finally{setBusy(false)}
 }
 return {submit,busy,message}
}
function Assignment({hero,templates,base,refresh}:{hero:Hero,templates:RuleTemplate[],base:string,refresh:()=>Promise<void>}){
 const action=useSubmission()
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  const profileId=String(new FormData(event.currentTarget).get('profile'))||null
  await action.submit(base+'/characters/'+hero.id+'/class-profile',{profileId},refresh)
 }
 return <form className="dm-editor" onSubmit={save}><label>Klassenvorlage für {hero.name}
  <select key={hero.classProfile?.id??''} name="profile" defaultValue={hero.classProfile?.id??''}>
   <option value="">Keine Vorlage</option>{templates.map(p=><option key={p.id} value={p.id}>{templateLabel(p)}</option>)}
  </select></label><button disabled={action.busy}>Klassenprofil speichern</button><span role="status">{action.message}</span>{hero.classFeatures.length>0&&<ClassFeatureList features={hero.classFeatures}/>}</form>
}
export function ClassProfiles({base,heroes,refresh}:{base:string,heroes:Hero[],refresh:()=>Promise<void>}){
 const [templates,setTemplates]=useState<RuleTemplate[]>(),[error,setError]=useState('')
 const action=useSubmission()
 async function load(signal?:AbortSignal){
  const r=await fetch(base+'/class-profiles',{signal})
  if(!r.ok)throw Error()
  const data=await r.json()
  if(!signal?.aborted){setTemplates(data.profiles);setError('')}
 }
 useEffect(()=>{const abort=new AbortController()
  load(abort.signal).catch(()=>{if(!abort.signal.aborted)setError('Vorlagen konnten nicht geladen werden.')})
  return ()=>abort.abort()
 },[base])
 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  const form=event.currentTarget,data=new FormData(form)
  const features=Object.fromEntries(scopes.flatMap(({id})=>{
   const name=String(data.get(id+'Name')).trim()
   return name?[[id,{name,level:Number(data.get(id+'Level')),armor:Number(data.get(id+'Armor'))}]]:[]
  }))
  await action.submit(base+'/class-profiles',{name:String(data.get('name')),specialization:String(data.get('specialization')),features},async()=>{await load();form.reset()})
 }
 return <div><h4>Klassenprofile</h4>
  <ArchiveBatch base={base} mode="classes" onImported={()=>load().catch(()=>setError('Vorlagen konnten nicht geladen werden.'))}/>
  <form className="dm-editor" onSubmit={create}>
   <label>Klassenname<input name="name" required maxLength={80}/></label>
   <label>Spezialisierung<input name="specialization" maxLength={80}/></label>
   <details><summary>Rüstungsmerkmale konfigurieren</summary>
   {scopes.map(({id,label})=><fieldset key={id}><legend>{label}</legend>
    <label>{label} · Name<input name={id+'Name'} maxLength={80}/></label>
    <label>{label} · ab Stufe<input type="number" name={id+'Level'} min={1} max={20} defaultValue={1} required/></label>
    <label>{label} · RK-Bonus<input type="number" name={id+'Armor'} min={1} max={5} defaultValue={1} required/></label>
   </fieldset>)}
   </details>
   <button disabled={action.busy}>Klassenvorlage anlegen</button><span role="status">{action.message}</span>
  </form>
  {error&&<p role="alert">{error} <button onClick={()=>load().catch(()=>setError('Vorlagen konnten nicht geladen werden.'))}>Erneut laden</button></p>}
  {templates?.some(template=>template.reference)&&<section aria-label="Importierte Klassenbibliothek">
   <h5>Importierte Klassenbibliothek</h5>
   {templates.map(template=>template.reference&&<ClassReferenceDetails key={template.id} reference={template.reference}/>)}
  </section>}
  {templates&&heroes.map(hero=><Assignment key={hero.id} hero={hero} templates={templates} base={base} refresh={refresh}/>)}
 </div>
}
