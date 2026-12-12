import {useEffect,useState,useRef,type FormEvent} from 'react'

type State='open'|'done'
type Draft={title:string,text:string,status:State}
export type PublicQuest=Draft & {id:string}
type Quest=PublicQuest & {revision:number,published:Draft|null}
type Command={requestId:string} & (
  {action:'create'} & Draft |
  {action:'save',id:string,revision:number} & Draft |
  {action:'publish'|'revoke',id:string,revision:number}
)
const empty:Draft={title:'',text:'',status:'open'}
const stateLabel={open:'Offen',done:'Erledigt'}
const same=(a:Draft,b:Draft)=>a.title===b.title&&a.text===b.text&&a.status===b.status

export function PlayerQuests({quests}:{quests:PublicQuest[]}){
  return <section id="quests" className="player-panel" aria-label="Quests"><h3>Quests</h3>
    {quests.length?(['open','done'] as const).map(status=>{
      const entries=quests.filter(q=>q.status===status)
      return entries.length?<section key={status}><h4>{stateLabel[status]}</h4>{entries.map(q=><article key={q.id}>
        <strong>{q.title}</strong><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{q.text}</p>
      </article>)}</section>:null
    }):<p>Keine Quests freigegeben.</p>}
  </section>
}
export function QuestEditor({id}:{id:string}){return <Directory key={id} campaign={id}/>}
function Directory({campaign}:{campaign:string}){
  const url='/api/dm/campaigns/'+encodeURIComponent(campaign)+'/quests'
  const [rows,setRows]=useState<Quest[]>([]),[base,setBase]=useState<Quest|null>(null),[draft,setDraft]=useState<Draft>(empty)
  const [pending,setPending]=useState<Command|null>(null),[busy,setBusy]=useState(false)
  const [conflict,setConflict]=useState(false),[status,setStatus]=useState(''),[loadError,setLoadError]=useState(false)
  const [reload,setReload]=useState(0),[refreshId,setRefreshId]=useState<string|null>(null)
  const sending=useRef(false)
  const dirty=!same(draft,base??empty),locked=busy||!!pending||!!refreshId
  function select(row:Quest|null){
    setBase(row);setDraft(row?{title:row.title,text:row.text,status:row.status}:empty);setConflict(false)
  }
  useEffect(()=>{
    const controller=new AbortController()
    fetch(url,{signal:controller.signal,cache:'no-store'}).then(async response=>{
      if(!response.ok)throw Error()
      const result:{quests:Quest[]}=await response.json()
      if(controller.signal.aborted)return
      setRows(result.quests);setLoadError(false)
      if(refreshId){
        const row=result.quests.find(q=>q.id===refreshId)
        if(!row)throw Error()
        select(row);setRefreshId(null)
      }
    }).catch(()=>{if(!controller.signal.aborted)setLoadError(true)})
    return ()=>controller.abort()
  },[url,refreshId,reload])
  useEffect(()=>{
    function draftAdded(event:Event){
      if((event as CustomEvent<{campaign:string}>).detail?.campaign===campaign)setReload(value=>value+1)
    }
    window.addEventListener('spieltisch:quest-draft',draftAdded)
    return ()=>window.removeEventListener('spieltisch:quest-draft',draftAdded)
  },[campaign])
  async function send(command:Command){
    if(sending.current)return
    sending.current=true;setBusy(true);setPending(command)
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)})
      if([400,404,409,413,422].includes(response.status)){
        setPending(null);setConflict(response.status===409&&command.action!=='create')
        setStatus(response.status===409?'Speicherkonflikt. Dein Entwurf bleibt sichtbar.':'Queständerung abgelehnt. Bitte Eingaben prüfen.')
        return
      }
      if(!response.ok)throw Error()
      const receipt=await response.json()
      if(typeof receipt.id!=='string')throw Error()
      setPending(null);setRefreshId(receipt.id);setStatus('Auftrag bestätigt.')
    }catch{setStatus('Bestätigung fehlt. Bitte denselben Vorgang erneut bestätigen.')}
    finally{sending.current=false;setBusy(false)}
  }
  function save(e:FormEvent){e.preventDefault()
    if(locked||conflict||!draft.title.trim())return
    const fields={...draft,requestId:crypto.randomUUID()}
    void send(base?{...fields,action:'save',id:base.id,revision:base.revision}:{...fields,action:'create'})
  }
  function publication(action:'publish'|'revoke'){
    if(!base||locked||dirty||conflict)return
    void send({action,requestId:crypto.randomUUID(),id:base.id,revision:base.revision})
  }
  return <section id="dm-quests" className="dm-admin-section" aria-label="Questverwaltung"><h3>Questverwaltung</h3>
    <div className="inventory-workbench"><div><h4>Quests dieser Kampagne</h4>
      {loadError&&<p role="alert">Questliste konnte nicht geladen werden. <button onClick={()=>setReload(v=>v+1)}>Questliste erneut laden</button></p>}
      {rows.length?<ul className="inventory-stacks">{rows.map(q=><li key={q.id}><div><strong>{q.title}</strong><small>Entwurf · {stateLabel[q.status]}</small><small>{q.published?'Spielerfassung · '+q.published.title+' · '+stateLabel[q.published.status]:'Keine Spielerfreigabe'}</small></div>
        <button disabled={locked||dirty||conflict} aria-label={q.title+' bearbeiten'} onClick={()=>{select(q);setStatus('')}}>Bearbeiten</button>
      </li>)}</ul>:!loadError&&<p>Keine Quests angelegt.</p>}
    </div><div><form className="inventory-form" onSubmit={save}><h4>{base?'Quest bearbeiten':'Neue Quest'}</h4><fieldset disabled={locked}>
      <label>Questtitel<input required maxLength={100} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      <label>Questbeschreibung<textarea maxLength={4000} value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/></label>
      <label>Queststatus<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value as State})}><option value="open">Offen</option><option value="done">Erledigt</option></select></label>
      </fieldset><button disabled={locked||conflict||!dirty||!draft.title.trim()}>{base?'Quest speichern':'Quest anlegen'}</button>
      {dirty&&!locked&&<button type="button" onClick={()=>{select(base);setStatus('Entwurf verworfen.')}}>Entwurf verwerfen</button>}
      {base&&!dirty&&!locked&&<button type="button" onClick={()=>{select(null);setStatus('')}}>Neue Quest beginnen</button>}
    </form>
    {base&&<div><p>{base.published?'Spielerfreigabe: '+base.published.title+' · '+stateLabel[base.published.status]:'Private Quest'}</p>
      {base.published&&<details><summary>Freigegebene Beschreibung</summary><p style={{whiteSpace:'pre-wrap'}}>{base.published.text}</p></details>}
      <button disabled={locked||dirty||conflict||!base.text.trim()||!!base.published&&same(base,base.published)} onClick={()=>publication('publish')}>Gespeicherte Quest veröffentlichen</button>
      <button disabled={locked||dirty||conflict||!base.published} onClick={()=>publication('revoke')}>Questfreigabe widerrufen</button>
    </div>}
    {conflict&&base&&<button disabled={locked} onClick={()=>{setRefreshId(base.id);setStatus('Aktueller Queststand wird geladen.')}}>Aktuellen Queststand laden</button>}
    {pending&&<button disabled={busy} onClick={()=>send(pending)}>Quest erneut bestätigen</button>}
    <p role="status">{status}</p></div></div>
  </section>
}
