import { useEffect, useState, type FormEvent } from 'react'

type TextHandout = {title:string,text:string}
type Draft = TextHandout & {revision:number,published:TextHandout|null}

export function PublishedHandout({handout}:{handout:TextHandout|null}) {
  if(!handout)return null
  return <section className="player-panel" aria-label="Freigegebenes Handout"><h3>{handout.title}</h3>
    <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{handout.text}</p></section>
}

export function HandoutEditor({id}:{id:string}) {
  return <Editor key={id} id={id}/>
}

function Editor({id}:{id:string}){
  const url='/api/dm/campaigns/'+encodeURIComponent(id)+'/handout'
  const [saved,setSaved]=useState<Draft>()
  const [title,setTitle]=useState('')
  const [text,setText]=useState('')
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  const [conflict,setConflict]=useState(false)
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    fetch(url,{signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error()
      const draft:Draft=await response.json()
      if(controller.signal.aborted)return
      setSaved(draft);setTitle(draft.title);setText(draft.text);setConflict(false);setStatus('')
    }).catch(()=>{if(!controller.signal.aborted)setStatus('Handout konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[url,refresh])
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(busy||!saved||conflict)return
    const action=((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null)?.value??'save'
    setBusy(true)
    try{
      const onDisplay=action==='handout'
      const destination=onDisplay?'/api/dm/campaigns/'+encodeURIComponent(id)+'/projection':url
      const response=await fetch(destination,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,revision:saved.revision,...(onDisplay?{title:saved.title,text:saved.text}:action==='revoke'?{}:{title,text})})})
      if(response.status===409){
        setConflict(true);setStatus('Das Handout wurde inzwischen geändert. Dein Entwurf bleibt hier sichtbar.')
        return
      }
      if(!response.ok)throw Error()
      if(onDisplay){
        window.dispatchEvent(new CustomEvent('spieltisch:display-handout',{detail:{campaign:id,projectionRevision:response.headers.get('X-Projection-Revision'),title:saved.title}}))
        setStatus('Handout auf dem Beamer freigegeben.')
        return
      }
      const next:Draft=await response.json()
      setSaved(next)
      if(action==='save'){setTitle(next.title);setText(next.text)}
      setStatus(action==='save'?'Entwurf gespeichert.':action==='publish'?'Handout freigegeben.':'Freigabe widerrufen.')
    }catch{setStatus('Keine Bestätigung erhalten. Lade den aktuellen Stand, bevor du erneut speicherst.');setConflict(true)}
    finally{setBusy(false)}
  }
  const dirty=title.trim()!==saved?.title||text!==saved?.text
  return <section id="dm-handouts" className="dm-admin-section" aria-label="Text-Handout"><h3>Text-Handout</h3>
    {saved&&<form onSubmit={submit}><fieldset disabled={busy||conflict}><legend>Privater Entwurf</legend>
      <label>Handout-Titel<input maxLength={100} value={title} onChange={event=>setTitle(event.target.value)}/></label>
      <label>Handout-Text<textarea rows={5} maxLength={4000} value={text} onChange={event=>setText(event.target.value)}/></label>
      <button value="save" disabled={!dirty}>Handout-Entwurf speichern</button>
      <button value="publish" disabled={dirty||!title.trim()||!text.trim()}>Für zugewiesene Spieler freigeben</button>
      <button value="handout" disabled={dirty||!title.trim()||!text.trim()}>Handout auf Beamer zeigen</button>
      <button value="revoke" disabled={!saved.published}>Handout-Freigabe widerrufen</button>
    </fieldset></form>}
    {saved?.published&&<details><summary>Freigegebene Fassung</summary><PublishedHandout handout={saved.published}/></details>}
    {(conflict||(!saved&&status))&&<button onClick={()=>setRefresh(v=>v+1)}>
      {conflict?'Lokalen Entwurf durch aktuellen Stand ersetzen':'Handout erneut laden'}
    </button>}
    <p role="status">{status}</p>
  </section>
}
