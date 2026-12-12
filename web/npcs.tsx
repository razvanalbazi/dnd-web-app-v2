import {ArchiveBatch} from './archive-batches.tsx'
import type {NpcReference} from '../shared/npc-reference.ts'
import {useEffect,useRef,useState,type FormEvent} from 'react'

type Draft={name:string,role:string,note:string,id?:string,revision?:number}
type Npc=Required<Draft>&{reference?:NpcReference}
type Ticket=Draft & {requestId:string}
type Receipt=Pick<Ticket,'requestId'|'id'|'revision'> & {fingerprint:string}
function readReceipt(key:string):Receipt|null{
  try{
    const raw=sessionStorage.getItem(key)
    if(!raw)return null
    const r=JSON.parse(raw)
    if(typeof r?.requestId==='string'&&typeof r.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(r.fingerprint)&&
      Object.keys(r).every(k=>['requestId','fingerprint','id','revision'].includes(k)))return r
    sessionStorage.removeItem(key)
  }catch{/* Browser storage can be unavailable. */}
  return null
}
async function fingerprint(d:Ticket){
  const source=JSON.stringify([d.requestId,d.id??null,d.revision??null,d.name,d.role,d.note])
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
}
const empty:Draft={name:'',role:'',note:''}
function NpcSource({source}:{source:NpcReference}){
  return <details>
    <summary>Importierte NSC-Referenz</summary>
    <dl>
      <div><dt>Quell-ID</dt><dd>{source.id}</dd></div>
      <div><dt>Region und Kapitel</dt><dd>{source.region} · {source.chapter}</dd></div>
      {source.species&&<div><dt>Herkunft</dt><dd>{source.species}</dd></div>}
      {source.quantity!==null&&<div><dt>Anzahl</dt><dd>{source.quantity}</dd></div>}
      {source.roles.length>0&&<div><dt>Rollen</dt><dd>{source.roles.join(', ')}</dd></div>}
      {source.locations.length>0&&<div><dt>Orte</dt><dd>{source.locations.join(', ')}</dd></div>}
      {source.availability&&<div><dt>Verfügbarkeit</dt><dd>{source.availability}</dd></div>}
      {source.appearance&&<div><dt>Erscheinung</dt><dd>{source.appearance}</dd></div>}
    </dl>
    {source.description&&<><h5>Originalbeschreibung</h5><p className="item-rule-text">{source.description}</p></>}
    {source.dialogue&&<p className="item-rule-text">{source.dialogue}</p>}
    {source.topics.length>0&&<><h5>Gesprächsthemen</h5><ul>{source.topics.map((line,index)=><li key={index}>{line}</li>)}</ul></>}
    {source.notes.length>0&&<><h5>Spielleitungsnotizen</h5><ul>{source.notes.map((line,index)=><li key={index}>{line}</li>)}</ul></>}
    {(source.portraitReference||source.combatReference||source.questReferences.length>0)&&<dl>
      {source.portraitReference&&<div><dt>Porträtquelle</dt><dd>{source.portraitReference}</dd></div>}
      {source.combatReference&&<div><dt>Kampfquelle</dt><dd>{source.combatReference}</dd></div>}
      {source.questReferences.length>0&&<div><dt>Questquellen</dt><dd>{source.questReferences.join(', ')}</dd></div>}
    </dl>}
    {source.sources.length>0&&<dl>{source.sources.map((row,index)=><div key={index}><dt>{row.label}</dt><dd>{row.reference}</dd></div>)}</dl>}
  </details>
}
function Directory({campaign}:{campaign:string}){
  const url='/api/dm/campaigns/'+encodeURIComponent(campaign)+'/npcs'
  const key='spieltisch.npcs.pending.'+campaign
  const [receipt,setReceipt]=useState<Receipt|null>(()=>readReceipt(key))
  const [ticket,setTicket]=useState<Ticket|null>(null)
  const [draft,setDraft]=useState<Draft>({...empty,id:receipt?.id,revision:receipt?.revision}),[rows,setRows]=useState<Npc[]>([])
  const [busy,setBusy]=useState(false),[conflict,setConflict]=useState(false)
  const [status,setStatus]=useState(receipt?'Bestätigung offen. Prüfe den Speicherstand oder gib Name, Rolle und Notiz wie zuvor ein.':''),[listError,setListError]=useState(false),[refresh,setRefresh]=useState(0)
  const [missing,setMissing]=useState(false)
  const sending=useRef(false)
  useEffect(()=>{
    const controller=new AbortController()
    fetch(url,{signal:controller.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error()
      const result=await r.json()
      if(!controller.signal.aborted){setRows(result.npcs);setListError(false)}
    }).catch(()=>{if(!controller.signal.aborted)setListError(true)})
    return ()=>controller.abort()
  },[url,refresh])
  function remember(next:Receipt|null){
    setReceipt(next);setMissing(false)
    if(!next)setTicket(null)
    try{if(next)sessionStorage.setItem(key,JSON.stringify(next));else sessionStorage.removeItem(key)}catch{/* In-memory ticket stays available. */}
  }
  function edit({id,revision,name,role,note}:Draft){setDraft({id,revision,name,role,note});setStatus('');setConflict(false)}
  async function submit(e:FormEvent){
    e.preventDefault()
    if(sending.current||conflict)return
    const command=ticket??{...draft,requestId:receipt?.requestId??crypto.randomUUID()}
    sending.current=true;setBusy(true)
    try{
      const hash=await fingerprint(command)
      if(receipt&&hash!==receipt.fingerprint){
        setStatus('Die Eingaben stimmen nicht mit dem offenen Vorgang überein. Bitte erneut prüfen.');return
      }
      remember({requestId:command.requestId,id:command.id,revision:command.revision,fingerprint:hash})
      setTicket(command)
      const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)})
      if([400,404,409,413,422].includes(r.status)){
        remember(null)
        setStatus(r.status===409?'Speicherkonflikt. Dein Entwurf bleibt sichtbar.':'Eintrag abgelehnt. Bitte Eingaben prüfen.')
        setConflict(r.status===409&&!!command.id)
        setRefresh(v=>v+1);return
      }
      if(!r.ok)throw Error()
      const result=await r.json()
      if(typeof result.id!=='string'||!Number.isSafeInteger(result.revision))throw Error()
      remember(null);setDraft(empty);setStatus('NSC gespeichert.');setRefresh(v=>v+1)
    }catch{setStatus('Bestätigung fehlt. Bitte denselben Vorgang erneut bestätigen.')}
    finally{sending.current=false;setBusy(false)}
  }
  async function checkReceipt(){
    if(!receipt||sending.current)return
    sending.current=true;setBusy(true);setMissing(false)
    try{
      const response=await fetch(url+'/requests/'+encodeURIComponent(receipt.requestId),{cache:'no-store'})
      if(response.status===404){
        setMissing(true);setStatus('Kein Speicherbeleg gefunden. Bestätige die ursprünglichen Angaben erneut oder verwirf den lokalen Beleg.');return
      }
      if(!response.ok)throw Error()
      const result=await response.json()
      if(typeof result.id!=='string'||!Number.isSafeInteger(result.revision)||result.revision<1)throw Error()
      remember(null);edit(empty);setStatus('Speicherung bestätigt.');setRefresh(v=>v+1)
    }catch{setStatus('Speicherstand konnte nicht geprüft werden. Der lokale Beleg bleibt erhalten.')}
    finally{sending.current=false;setBusy(false)}
  }
  async function current(){
    setBusy(true)
    try{
      const r=await fetch(url,{cache:'no-store'})
      if(!r.ok)throw Error()
      const {npcs}:{npcs:Npc[]}=await r.json()
      const row=npcs.find(n=>n.id===draft.id)
      if(!row)throw Error()
      setRows(npcs);edit(row)
    }catch{setStatus('Aktueller Stand konnte nicht geladen werden.')}
    finally{setBusy(false)}
  }
  return <section id="dm-npcs" className="dm-admin-section" aria-label="NSC-Verzeichnis"><h3>NSC-Verzeichnis</h3>
    <ArchiveBatch base={'/api/dm/campaigns/'+encodeURIComponent(campaign)} mode="npcs" onImported={()=>setRefresh(value=>value+1)}/>
    <div className="inventory-workbench"><div><h4>NSC dieser Kampagne</h4>
      {listError?<p role="alert">Liste konnte nicht geladen werden. <button onClick={()=>setRefresh(v=>v+1)}>Liste erneut laden</button></p>:
      rows.length?<ul className="inventory-stacks">{rows.map(n=><li key={n.id}><div><strong>{n.name}</strong><small>{n.role}</small></div>
        <button disabled={busy||!!receipt} aria-label={n.name+' bearbeiten'} onClick={()=>edit(n)}>Bearbeiten</button>{n.reference&&<NpcSource source={n.reference}/>}</li>)}</ul>:<p>Keine NSC eingetragen.</p>}</div>
      <form className="inventory-form" onSubmit={submit}><h4>{draft.id?'NSC bearbeiten':'Neuer NSC'}</h4><fieldset disabled={busy||!!ticket}>
        <label>NSC-Name<input required maxLength={100} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
        <label>NSC-Rolle<input maxLength={100} value={draft.role} onChange={e=>setDraft({...draft,role:e.target.value})}/></label>
        <label>DM-Notiz<textarea maxLength={4000} value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})}/></label>
      </fieldset><button disabled={busy||conflict||!draft.name.trim()}>{receipt?'NSC erneut bestätigen':draft.id?'NSC speichern':'NSC anlegen'}</button>
        {conflict&&<button type="button" disabled={busy} onClick={current}>Aktuellen Stand laden</button>}
        {receipt&&<button type="button" disabled={busy} onClick={checkReceipt}>Speicherstand prüfen</button>}
        {receipt&&missing&&<button type="button" disabled={busy} onClick={()=>{remember(null);edit(empty);setRefresh(v=>v+1);setStatus('Wiederholungsbeleg verworfen. Prüfe vor einer neuen Anlage das Verzeichnis.')}}>Wiederholungsbeleg verwerfen</button>}
        {draft.id&&!receipt&&<button type="button" disabled={busy||!!ticket} onClick={()=>edit(empty)}>Bearbeitung verlassen</button>}
        <p role="status">{status}</p></form>
    </div></section>
}
export function Npcs({id}:{id:string}){return <Directory key={id} campaign={id}/>}
