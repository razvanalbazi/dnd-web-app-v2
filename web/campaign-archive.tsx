import {useEffect,useRef,useState,type ChangeEvent,type FormEvent} from 'react'
import {archiveOrderInput,MAX_CAMPAIGN_ARCHIVE_BYTES,type CampaignArchivePreview} from '../shared/campaign-archive.js'

const recoveryKey='spieltisch:zip-confirmation'
type Confirmation={archive:string,order:string}
function storedConfirmation():Confirmation|null{
  const saved=sessionStorage.getItem(recoveryKey)??''
  const match=/^([a-f0-9]{64})\/([a-f0-9]{64})$/.exec(saved)
  return match?{archive:match[1],order:match[2]}:null
}
export function CampaignArchiveCheck({onCreated}:{onCreated:(id:string)=>Promise<void>}){
  const [file,setFile]=useState<File|null>(null)
  const [preview,setPreview]=useState<CampaignArchivePreview|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [name,setName]=useState('')
  const [pending,setPending]=useState(storedConfirmation)
  const [canReselect,setCanReselect]=useState(false)
  const [needsLogin,setNeedsLogin]=useState(false)
  const [created,setCreated]=useState<string|null>(null)
  const confirmation=useRef(false)
  const fileField=useRef<HTMLInputElement>(null)
  const inFlight=useRef<AbortController|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    const saved=storedConfirmation()
    if(saved)void recover(saved,controller.signal)
    else sessionStorage.removeItem(recoveryKey)
    return ()=>{controller.abort();inFlight.current?.abort()}
  },[])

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
    if(!file||inFlight.current||confirmation.current||created||(pending&&!canReselect))return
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
        if(controller.signal.aborted)return
        if(pending&&pending.archive!==data.sha256){
          setError('Bitte das ZIP der ausstehenden Übernahme erneut auswählen.')
          return
        }
        setPreview(data)
      }else{
        const problem=await response.json().catch(()=>null)
        if(controller.signal.aborted)return
        if(response.status===401)expiredSession()
        else setError(response.status===413?'Das ZIP-Paket überschreitet 1 MiB.':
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

  function clearConfirmation(){
    sessionStorage.removeItem(recoveryKey)
    setPending(null)
    setCanReselect(false)
  }

  async function saved(id:string){
    clearConfirmation()
    setCreated(id)
    await open(id)
  }

  function expiredSession(){
    setNeedsLogin(true)
    setError('DM-Sitzung abgelaufen. Nach erneuter Anmeldung kann die Übernahme geprüft werden.')
  }

  async function recover(attempt:Confirmation,signal?:AbortSignal){
    setBusy(true)
    setError('')
    try{
      const response=await fetch('/api/dm/campaign-archives/receipt/'+attempt.archive+'/'+attempt.order,{signal})
      if(signal?.aborted)return
      if(response.status===401){expiredSession();return}
      if(response.status===404){
        setCanReselect(true)
        setPreview(null)
        setError('Noch keine Quittung gefunden. Für einen erneuten Versuch dasselbe ZIP und denselben Kampagnennamen verwenden.')
        return
      }
      if(!response.ok)throw Error()
      const data=await response.json()
      if(!signal?.aborted)await saved(data.id)
    }catch{
      if(!signal?.aborted)setError('Quittung konnte nicht abgerufen werden. Übernahme erneut prüfen.')
    }finally{if(!signal?.aborted)setBusy(false)}
  }

  async function confirm(event:FormEvent){
    event.preventDefault()
    if(!file||!preview?.ticket||confirmation.current||created||needsLogin)return
    const campaignName=name.trim()
    if(!campaignName||(pending&&pending.archive!==preview.sha256))return
    confirmation.current=true
    setBusy(true)
    setError('')
    try{
      const archive=preview.sha256
      const bytes=new TextEncoder().encode(archiveOrderInput(archive,campaignName))
      const fingerprint=await crypto.subtle.digest('SHA-256',bytes)
      const order=Array.from(new Uint8Array(fingerprint),byte=>byte.toString(16).padStart(2,'0')).join('')
      if(pending&&pending.order!==order){
        setError('Bitte den ursprünglichen Kampagnennamen eingeben oder die Wiederaufnahme verwerfen.')
        return
      }
      // Only fingerprints survive a reload. The confirmed name stays on the server.
      sessionStorage.setItem(recoveryKey,archive+'/'+order)
      setPending({archive,order})
      const response=await fetch('/api/dm/campaign-archives/import',{
        method:'POST',body:file,headers:{
          'Content-Type':'application/zip',
          'X-Archive-Ticket':preview.ticket,
          'X-Campaign-Name':encodeURIComponent(campaignName)
        }
      })
      if(response.status===401){expiredSession();return}
      if(!response.ok){
        if(response.status>=500)throw Error()
        const problem=await response.json().catch(()=>null)
        clearConfirmation()
        setPreview(null)
        setError(typeof problem?.error==='string'?problem.error:'ZIP-Übernahme abgelehnt.')
        return
      }
      const data=await response.json()
      if(typeof data.id!=='string')throw Error()
      await saved(data.id)
    }catch{
      setCanReselect(false)
      setPreview(null)
      setError('Bestätigung fehlt. Übernahme erneut prüfen.')
    }finally{confirmation.current=false;setBusy(false)}
  }

  return <section aria-label="ZIP-Vorprüfung">
    <h3>ZIP-Paket vorprüfen</h3>
    <p>Das Content Studio prüft ZIP-Pakete bis 1 MiB. Die Vorprüfung speichert und veröffentlicht keine Inhalte.</p>
    <form onSubmit={check}>
      <label>Kampagnenpaket ZIP<input ref={fileField} type="file" accept=".zip,application/zip" disabled={busy||(!!pending&&!canReselect)||!!created||needsLogin} onChange={select}/></label>
      <button disabled={!file||busy||(!!pending&&!canReselect)||!!created||needsLogin}>{inFlight.current?'Paket wird geprüft …':'ZIP prüfen'}</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {needsLogin&&<a href="/dm">Erneut anmelden</a>}
    {pending&&!needsLogin&&<button type="button" disabled={busy} onClick={()=>void recover(pending)}>Übernahme erneut prüfen</button>}
    {pending&&canReselect&&!needsLogin&&<button type="button" disabled={busy} onClick={()=>{
      clearConfirmation();setPreview(null);setError('')
    }}>Wiederaufnahme verwerfen</button>}
    {preview&&<div role="status">
      <strong>ZIP-Paket geprüft.</strong>
      <p>Paketformat V{preview.archiveVersion} · Bauplan V{preview.blueprintVersion} · {preview.items} Gegenstände · {preview.recipes} Rezepte</p>
      {preview.blueprintVersion===4&&<p>{preview.classes} Klassen · {preview.specializations} Spezialisierungen</p>}
    </div>}
    {preview?.blueprintVersion===1&&<p>Für die ZIP-Übernahme einen Bauplan ab V2 verwenden.</p>}
    {preview?.ticket&&!created&&<form onSubmit={confirm}>
      <label>Kampagnenname für ZIP<input value={name} maxLength={100} required disabled={busy||needsLogin} onChange={e=>setName(e.target.value)}/></label>
      <button disabled={busy||needsLogin||!name.trim()}>ZIP-Übernahme bestätigen</button>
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
