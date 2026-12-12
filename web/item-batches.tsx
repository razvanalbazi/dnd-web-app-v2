import {useState,type FormEvent} from 'react'
import {MAX_CAMPAIGN_ARCHIVE_BYTES,MAX_MEDIA_ARCHIVE_BYTES} from '../shared/campaign-archive.ts'

type Preview={added:number,unchanged:number,conflicts:string[],ticket?:string}
export function ItemBatch({campaign,onImported,artwork=false}:{campaign:string,onImported:()=>void,artwork?:boolean}){
  const title=artwork?'Gegenstandsbilder':'Gegenstandsstapel'
  const limit=artwork?MAX_MEDIA_ARCHIVE_BYTES:MAX_CAMPAIGN_ARCHIVE_BYTES
  const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<Preview|null>(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  async function submit(confirm:boolean){
    if(!file||busy||(confirm&&!preview?.ticket))return
    setBusy(true);setMessage('')
    if(!confirm)setPreview(null)
    try{
      const headers:Record<string,string>={'Content-Type':'application/zip'}
      if(confirm&&preview?.ticket)headers['X-Archive-Ticket']=preview.ticket
      const endpoint='/api/dm/campaigns/'+encodeURIComponent(campaign)+(artwork?'/item-artwork-archives/':'/item-archives/')+(confirm?'import':'preview')
      const response=await fetch(endpoint,{method:'POST',headers,body:file})
      const data=await response.json().catch(()=>null)
      if(!response.ok){
        if(response.status===409)setPreview(null)
        setMessage(typeof data?.error==='string'?data.error:(artwork?'Bildstapel':'Gegenstandsstapel')+' konnte nicht verarbeitet werden.')
      }else if(confirm){
        setPreview(null);onImported()
        setMessage(data.added+(artwork?' Bilder übernommen · ':' Vorlagen übernommen · ')+data.unchanged+' unverändert.')
      }else setPreview(data as Preview)
    }catch{setMessage('Antwort fehlt. Derselbe Stapel kann erneut geprüft und bestätigt werden.')}
    finally{setBusy(false)}
  }
  return <section aria-label={title} className="inventory-form">
    <h4>{title}</h4>
    <form onSubmit={(event:FormEvent)=>{event.preventDefault();void submit(false)}}>
      <label>{artwork?'Bildpaket ZIP':'Gegenstandspaket ZIP'}<input type="file" accept=".zip,application/zip" disabled={busy} onChange={event=>{
        const chosen=event.currentTarget.files?.[0]??null
        setPreview(null)
        setFile(chosen&&chosen.size<=limit?chosen:null)
        setMessage(chosen&&chosen.size>limit?'Das Paket überschreitet '+(limit/1024/1024)+' MiB.':'')
      }}/></label>
      <button disabled={busy||!file}>{artwork?'Bilder prüfen':'Stapel prüfen'}</button>
    </form>
    {preview&&<>
      <p>{preview.added} neu · {preview.unchanged} unverändert · {preview.conflicts.length} Konflikte</p>
      {preview.conflicts.length>0&&<p>{artwork?'Fehlende oder abweichende Gegenstands-IDs: ':'Abweichende Quell-IDs: '}{preview.conflicts.slice(0,8).join(', ')}{preview.conflicts.length>8?' …':''}</p>}
      {preview.ticket&&<button type="button" disabled={busy} onClick={()=>void submit(true)}>{artwork?'Bilder übernehmen':'Stapel übernehmen'}</button>}
    </>}
    <p role="status">{message}</p>
  </section>
}
