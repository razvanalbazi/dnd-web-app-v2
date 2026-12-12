import {useEffect,useRef,useState,type ChangeEvent,type FormEvent} from 'react'
import {MAX_CAMPAIGN_ARCHIVE_BYTES,type CampaignArchivePreview} from '../shared/campaign-archive.js'

type Ticket={name:string,sha256:string,requestId:string}
export function CampaignArchiveCheck({onCreated}:{onCreated:(id:string)=>Promise<void>}){
  const [file,setFile]=useState<File|null>(null)
  const [preview,setPreview]=useState<CampaignArchivePreview|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [name,setName]=useState('')
  const [pending,setPending]=useState<Ticket|null>(null)
  const [created,setCreated]=useState<string|null>(null)
  const confirmation=useRef(false)
  const fileField=useRef<HTMLInputElement>(null)
  const inFlight=useRef<AbortController|null>(null)
  useEffect(()=>()=>inFlight.current?.abort(),[])

  function select(event:ChangeEvent<HTMLInputElement>){
    if(confirmation.current)return
    inFlight.current?.abort()
    inFlight.current=null
    setBusy(false)
    setPreview(null)
    setError('')
    const chosen=event.currentTarget.files?.[0]??null
    if(chosen&&chosen.size>MAX_CAMPAIGN_ARCHIVE_BYTES){
      setError('Das ZIP-Paket überschreitet 1 MiB.')
      setFile(null)
    }else setFile(chosen)
  }

  async function check(event:FormEvent){
    event.preventDefault()
    if(!file||inFlight.current||pending||created)return
    const controller=new AbortController()
    inFlight.current=controller
    setError('')
    setPreview(null)
    setBusy(true)
    try{
      const response=await fetch('/api/dm/campaign-archives/preview',{method:'POST',headers:{'Content-Type':'application/zip'},body:file,signal:controller.signal})
      if(controller.signal.aborted)return
      if(response.ok){
        const data=await response.json() as CampaignArchivePreview
        if(!controller.signal.aborted)setPreview(data)
      }else{
        const problem=await response.json().catch(()=>null)
        if(!controller.signal.aborted)setError(response.status===401?'DM-Sitzung abgelaufen.':
          response.status===413?'Das ZIP-Paket überschreitet 1 MiB.':
          typeof problem?.error==='string'&&response.status===400?problem.error:'ZIP-Paket konnte nicht geprüft werden.')
      }
    }catch{
      if(!controller.signal.aborted)setError('ZIP-Paket konnte nicht geprüft werden.')
    }finally{
      if(inFlight.current===controller){inFlight.current=null;setBusy(false)}
    }
  }

  async function open(id:string){
    try{await onCreated(id);setError('')}
    catch{setError('Kampagne gespeichert. Sie kann erneut geöffnet werden.')}
  }

  async function confirm(event:FormEvent){
    event.preventDefault()
    if(!file||preview?.blueprintVersion!==2||confirmation.current||created)return
    const ticket=pending??{name:name.trim(),sha256:preview.sha256,requestId:crypto.randomUUID()}
    if(!ticket.name)return
    confirmation.current=true
    setPending(ticket)
    setBusy(true)
    setError('')
    try{
      const response=await fetch('/api/dm/campaign-archives/import',{
        method:'POST',body:file,headers:{
          'Content-Type':'application/zip',
          'X-Archive-Sha256':ticket.sha256,
          'X-Import-Request':ticket.requestId,
          'X-Campaign-Name':encodeURIComponent(ticket.name)
        }
      })
      if(!response.ok){
        if(response.status>=500)throw Error()
        const problem=await response.json().catch(()=>null)
        setPending(null)
        setError(response.status===401?'DM-Sitzung abgelaufen.':typeof problem?.error==='string'?problem.error:'ZIP-Übernahme abgelehnt.')
        return
      }
      const data=await response.json()
      if(typeof data.id!=='string')throw Error()
      setCreated(data.id)
      setPending(null)
      await open(data.id)
    }catch{setError('Bestätigung fehlt. Dieselbe Übernahme erneut senden.')}
    finally{confirmation.current=false;setBusy(false)}
  }

  return <section aria-label="ZIP-Vorprüfung">
    <h3>ZIP-Paket vorprüfen</h3>
    <p>Das Content Studio prüft ZIP-Pakete bis 1 MiB. Die Vorprüfung speichert und veröffentlicht keine Inhalte.</p>
    <form onSubmit={check}>
      <label>Kampagnenpaket ZIP<input ref={fileField} type="file" accept=".zip,application/zip" disabled={!!pending||!!created} onChange={select}/></label>
      <button disabled={!file||busy||!!pending||!!created}>{busy?'Paket wird geprüft …':'ZIP prüfen'}</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {preview&&<div role="status">
      <strong>ZIP-Paket geprüft.</strong>
      <p>Paketformat V{preview.archiveVersion} · Bauplan V{preview.blueprintVersion} · {preview.items} Gegenstände · {preview.recipes} Rezepte</p>
    </div>}
    {preview?.blueprintVersion===1&&<p>Für die ZIP-Übernahme einen Bauplan V2 verwenden.</p>}
    {preview?.blueprintVersion===2&&!created&&<form onSubmit={confirm}>
      <label>Kampagnenname für ZIP<input value={name} maxLength={100} required disabled={busy||!!pending} onChange={e=>setName(e.target.value)}/></label>
      <button disabled={busy||!name.trim()}>{pending?'Dieselbe Übernahme erneut senden':'ZIP-Übernahme bestätigen'}</button>
    </form>}
    {created&&<div>
      <p role="status">Kampagne gespeichert.</p>
      <button type="button" onClick={()=>open(created)}>Importierte Kampagne öffnen</button>
      <button type="button" onClick={()=>{
        setCreated(null);setFile(null);setPreview(null);setName('');setError('')
        if(fileField.current)fileField.current.value=''
      }}>Weiteres ZIP prüfen</button>
    </div>}
  </section>
}
