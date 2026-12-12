import {useEffect,useRef,useState,type ChangeEvent,type FormEvent} from 'react'
import {MAX_CAMPAIGN_ARCHIVE_BYTES,type CampaignArchivePreview} from '../shared/campaign-archive.js'

export function CampaignArchiveCheck(){
  const [file,setFile]=useState<File|null>(null)
  const [preview,setPreview]=useState<CampaignArchivePreview|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const inFlight=useRef<AbortController|null>(null)
  useEffect(()=>()=>inFlight.current?.abort(),[])

  function select(event:ChangeEvent<HTMLInputElement>){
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
    if(!file||inFlight.current)return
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

  return <section aria-label="ZIP-Vorprüfung">
    <h3>ZIP-Paket vorprüfen</h3>
    <p>Das Content Studio prüft ZIP-Pakete bis 1 MiB. Die Vorprüfung speichert und veröffentlicht keine Inhalte.</p>
    <form onSubmit={check}>
      <label>Kampagnenpaket ZIP<input type="file" accept=".zip,application/zip" onChange={select}/></label>
      <button disabled={!file||busy}>{busy?'Paket wird geprüft …':'ZIP prüfen'}</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {preview&&<div role="status">
      <strong>ZIP-Paket geprüft.</strong>
      <p>Paketformat V{preview.archiveVersion} · Bauplan V{preview.blueprintVersion} · {preview.items} Gegenstände · {preview.recipes} Rezepte</p>
    </div>}
  </section>
}
