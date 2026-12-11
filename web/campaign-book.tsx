import {useEffect,useRef,useState,type FormEvent} from 'react'

type Entry={id:string,title:string,text:string,createdAt:number}
type Page={entries:Entry[],nextBefore:number|null}
type Ticket={requestId:string,title:string,text:string}
const dateTime=new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short'})

function Chronicle({url}:{url:string}){
  const [history,setHistory]=useState<number[]>([]),[page,setPage]=useState<Page|null>(null)
  const [reload,setReload]=useState(0),[loadError,setLoadError]=useState(false)
  const [title,setTitle]=useState(''),[text,setText]=useState(''),[ticket,setTicket]=useState<Ticket|null>(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const sending=useRef(false),before=history.at(-1)
  useEffect(()=>{
    const controller=new AbortController()
    setPage(null);setLoadError(false)
    fetch(url+'?limit=20'+(before!==undefined?'&before='+before:''),{signal:controller.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error()
      const next:Page=await r.json()
      if(!controller.signal.aborted)setPage(next)
    }).catch(()=>{if(!controller.signal.aborted)setLoadError(true)})
    return ()=>controller.abort()
  },[url,before,reload])
  async function save(e:FormEvent){
    e.preventDefault()
    if(sending.current)return
    const command=ticket??{requestId:crypto.randomUUID(),title:title.trim(),text}
    sending.current=true;setTicket(command);setBusy(true)
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)})
      if([400,404,409,413,422].includes(response.status)){
        setTicket(null);setMessage('Eintrag abgelehnt. Bitte Titel und Text prüfen.');return
      }
      if(!response.ok)throw Error()
      const receipt=await response.json()
      if(typeof receipt.id!=='string'&&typeof receipt.id!=='number')throw Error()
      setTitle('');setText('');setTicket(null);setMessage('Chronikeintrag gespeichert.')
      setHistory([]);setReload(v=>v+1)
    }catch{setMessage('Bestätigung fehlt. Denselben Eintrag erneut bestätigen.')}
    finally{sending.current=false;setBusy(false)}
  }
  return <section id="dm-chronicle" className="dm-admin-section" aria-label="Chronik"><h3>Chronik</h3>
    <div className="inventory-workbench"><form className="inventory-form" onSubmit={save}><h4>Neuer Eintrag</h4>
      <fieldset disabled={busy||!!ticket}><label>Titel des Chronikeintrags<input maxLength={100} required value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <label>Chroniktext<textarea maxLength={4000} required rows={4} value={text} onChange={e=>setText(e.target.value)}/></label></fieldset>
      <button disabled={busy||!title.trim()||!text.trim()}>{ticket?'Chronikeintrag erneut bestätigen':'Chronikeintrag speichern'}</button><p role="status">{message}</p>
    </form><div><h4>Einträge</h4>
      {loadError?<p role="alert">Chronik konnte nicht geladen werden. <button onClick={()=>setReload(v=>v+1)}>Chronik erneut laden</button></p>:!page?<p>Lädt …</p>:
      page.entries.length?<ol className="inventory-stacks">{page.entries.map(entry=><li key={entry.id}><article><h4>{entry.title}</h4>
        <small>DM-Chronik · <time dateTime={new Date(entry.createdAt).toISOString()}>{dateTime.format(entry.createdAt)}</time></small>
        <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{entry.text}</p></article></li>)}</ol>:<p>Keine Chronikeinträge.</p>}
      <nav aria-label="Chronikseiten"><button disabled={!history.length} onClick={()=>setHistory(h=>h.slice(0,-1))}>Neuere Einträge</button>
        <button disabled={page?.nextBefore==null} onClick={()=>{if(page?.nextBefore!=null)setHistory(h=>[...h,page.nextBefore!])}}>Ältere Einträge</button></nav>
    </div></div></section>
}

const types={all:'Alle Inhalte',item:'Gegenstände',class:'Klassenprofile',npc:'NSCs',quest:'Quests'}
type Filter=keyof typeof types
type SearchPage={results:{id:string,type:Filter,label:string,source:string}[],nextOffset:number|null}
type Detail={label:string,source:string,fields:{label:string,value:string}[]}
function EntryDetail({url,close}:{url:string,close:()=>void}){
  const [detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    setError('')
    fetch(url,{signal:controller.signal,cache:'no-store'}).then(async response=>{
      if(response.status===404)throw Error('Dieser Eintrag ist nicht mehr verfügbar.')
      if(!response.ok)throw Error('Eintrag konnte nicht geladen werden.')
      const result:Detail=await response.json()
      if(!controller.signal.aborted)setDetail(result)
    }).catch((err:unknown)=>{if(!controller.signal.aborted)setError(err instanceof Error?err.message:'Eintrag konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[url,attempt])
  return <section className="dm-panel" aria-label="Kompendiumdetail">
    {error?<p role="alert">{error} <button onClick={()=>setAttempt(v=>v+1)}>Eintrag erneut laden</button></p>:
      !detail?<p role="status">Eintrag wird geladen …</p>:<><h4>{detail.label}</h4><small>{detail.source}</small>
        <dl>{detail.fields.map(field=><div key={field.label}><dt>{field.label}</dt><dd style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{field.value||'—'}</dd></div>)}</dl></>}
    <button onClick={close}>Detail schließen</button>
  </section>
}
function Compendium({url}:{url:string}){
  const [selected,setSelected]=useState<SearchPage['results'][number]|null>(null)
  const [term,setTerm]=useState(''),[type,setType]=useState<Filter>('all')
  const [query,setQuery]=useState({q:'',type:'all' as Filter,offset:0}),[reload,setReload]=useState(0)
  const [page,setPage]=useState<SearchPage|null>(null),[error,setError]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    setPage(null);setError(false)
    const params=new URLSearchParams({q:query.q,type:query.type,offset:String(query.offset),limit:'20'})
    fetch(url+'?'+params,{signal:controller.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error()
      const next:SearchPage=await r.json()
      if(!controller.signal.aborted)setPage(next)
    }).catch(()=>{if(!controller.signal.aborted)setError(true)})
    return ()=>controller.abort()
  },[url,query,reload])
  return <section id="dm-compendium" className="dm-admin-section" aria-label="Kompendium"><h3>Kompendium</h3>
    <form className="inventory-form" onSubmit={e=>{e.preventDefault();setSelected(null);setQuery({q:term.trim(),type,offset:0})}}>
      <label>Kompendium durchsuchen<input type="search" maxLength={100} value={term} onChange={e=>setTerm(e.target.value)}/></label>
      <label>Inhaltstyp<select value={type} onChange={e=>setType(e.target.value as Filter)}>{Object.entries(types).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <button>Suchen</button></form>
    {error?<p role="alert">Suche konnte nicht geladen werden. <button onClick={()=>setReload(v=>v+1)}>Suche erneut laden</button></p>:!page?<p>Lädt …</p>:
    page.results.length?<ul className="inventory-stacks">{page.results.map(row=><li key={row.type+'/'+row.id}><div><button type="button" aria-label={row.label+' nachschlagen'} onClick={()=>setSelected(row)}>{row.label}</button><small>{row.source}</small></div></li>)}</ul>:<p>Keine passenden Inhalte gefunden.</p>}
    {selected&&<EntryDetail key={selected.type+'/'+selected.id} url={url+'/'+encodeURIComponent(selected.type)+'/'+encodeURIComponent(selected.id)} close={()=>setSelected(null)}/>}
    <nav aria-label="Kompendiumseiten"><button disabled={query.offset===0} onClick={()=>{setSelected(null);setQuery({...query,offset:Math.max(0,query.offset-20)})}}>Vorherige Treffer</button>
      <button disabled={page?.nextOffset==null} onClick={()=>{setSelected(null);if(page?.nextOffset!=null)setQuery({...query,offset:page.nextOffset})}}>Weitere Treffer</button></nav>
  </section>
}
export function CampaignBook({id}:{id:string}){
  const base='/api/dm/campaigns/'+encodeURIComponent(id)
  return <><Chronicle key={'chronicle-'+id} url={base+'/chronicle'}/><Compendium key={'compendium-'+id} url={base+'/compendium'}/></>
}
