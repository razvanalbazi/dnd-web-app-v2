import {useState,type FormEvent} from 'react'
import {MAX_CAMPAIGN_ARCHIVE_BYTES,MAX_MEDIA_ARCHIVE_BYTES} from '../shared/campaign-archive.ts'

type Preview={added:number,unchanged:number,conflicts:string[],ticket?:string,replaced?:number}
const modes={
  items:{title:'Gegenstandsstapel',input:'Gegenstandspaket ZIP',check:'Stapel prüfen',apply:'Stapel übernehmen',unit:'Vorlagen',conflict:'Abweichende Quell-IDs',endpoint:'item-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  artwork:{title:'Gegenstandsbilder',input:'Bildpaket ZIP',check:'Bilder prüfen',apply:'Bilder übernehmen',unit:'Bilder',conflict:'Fehlende oder abweichende Gegenstands-IDs',endpoint:'item-artwork-archives',limit:MAX_MEDIA_ARCHIVE_BYTES},
  portraits:{title:'Porträtstapel',input:'Porträtstapel ZIP',check:'Porträtstapel prüfen',apply:'Porträtstapel übernehmen',unit:'Porträts',conflict:'Abweichende Medienverweise',endpoint:'portrait-library-archives',limit:MAX_MEDIA_ARCHIVE_BYTES},
  enemyPortraits:{title:'Gegnerporträts',input:'Gegnerporträt-ZIP',check:'Gegnerporträts prüfen',apply:'Gegnerporträts übernehmen',unit:'Gegnerporträts',conflict:'Abweichende Medienverweise',endpoint:'enemy-portrait-archives',limit:MAX_MEDIA_ARCHIVE_BYTES},
  sceneImages:{title:'Szenenbilder',input:'Szenenbildpaket ZIP',check:'Szenenbilder prüfen',apply:'Szenenbilder übernehmen',unit:'Bilder',conflict:'Fehlende Medienverweise oder abweichende Abmessungen',endpoint:'scene-image-archives',limit:MAX_MEDIA_ARCHIVE_BYTES},
  talents:{title:'Talentstapel',input:'Talentpaket ZIP',check:'Talentstapel prüfen',apply:'Talentstapel übernehmen',unit:'Talente',conflict:'Abweichende Quell-ID',endpoint:'talent-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  loot:{title:'Fundstapel',input:'Fundpaket ZIP',check:'Fundstapel prüfen',apply:'Fundstapel übernehmen',unit:'Szenenblöcke',conflict:'Abweichende oder fehlende Verweise',endpoint:'loot-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  story:{title:'Kapitelstapel',input:'Kapitelpaket ZIP',check:'Kapitelstapel prüfen',apply:'Kapitelstapel übernehmen',unit:'Kapitelpakete',conflict:'Abweichende oder fehlende Verweise',endpoint:'story-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  scenes:{title:'Szenenstapel',input:'Szenenpaket ZIP',check:'Szenenstapel prüfen',apply:'Szenenstapel übernehmen',unit:'Szenen',conflict:'Abweichende Quell-IDs',endpoint:'scene-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  merchants:{title:'Händlerstapel',input:'Händlerpaket ZIP',check:'Händlerstapel prüfen',apply:'Händlerstapel übernehmen',unit:'Händler',conflict:'Abweichende oder fehlende Verweise',endpoint:'merchant-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  encounters:{title:'Begegnungsstapel',input:'Begegnungspaket ZIP',check:'Begegnungsstapel prüfen',apply:'Begegnungsstapel übernehmen',unit:'Begegnungen',conflict:'Abweichende oder fehlende Verweise',endpoint:'encounter-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  enemies:{title:'Gegnerstapel',input:'Gegnerpaket ZIP',check:'Gegnerstapel prüfen',apply:'Gegnerstapel übernehmen',unit:'Gegnerprofile',conflict:'Abweichende Quell-IDs',endpoint:'enemy-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  npcs:{title:'NSC-Stapel',input:'NSC-Paket ZIP',check:'NSC-Stapel prüfen',apply:'NSC-Stapel übernehmen',unit:'NSC',conflict:'Abweichende Quell-IDs',endpoint:'npc-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES},
  classes:{title:'Klassenstapel',input:'Klassenpaket ZIP',check:'Klassenstapel prüfen',apply:'Klassenstapel übernehmen',unit:'Klassen und Pfade',conflict:'Abweichende Quell-IDs',endpoint:'class-archives',limit:MAX_CAMPAIGN_ARCHIVE_BYTES}
}
export function ArchiveBatch({base,onImported,mode}:{base:string,onImported:()=>void,mode:keyof typeof modes}){
  const settings=modes[mode],{title,limit}=settings
  const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<Preview|null>(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  async function submit(confirm:boolean){
    if(!file||busy||(confirm&&!preview?.ticket))return
    setBusy(true);setMessage('')
    if(!confirm)setPreview(null)
    try{
      const headers:Record<string,string>={'Content-Type':'application/zip'}
      if(confirm&&preview?.ticket)headers['X-Archive-Ticket']=preview.ticket
      const endpoint=base+'/'+settings.endpoint+'/'+(confirm?'import':'preview')
      const response=await fetch(endpoint,{method:'POST',headers,body:file})
      const data=await response.json().catch(()=>null)
      if(!response.ok){
        if(response.status===409)setPreview(null)
        setMessage(typeof data?.error==='string'?data.error:'Das ZIP konnte nicht verarbeitet werden.')
      }else if(confirm){
        setPreview(null);onImported()
        setMessage(data.added+' '+settings.unit+' übernommen · '+data.unchanged+' unverändert.'+(data.replaced?' '+data.replaced+' ersetzt.':''))
      }else setPreview(data as Preview)
    }catch{setMessage('Antwort fehlt. Derselbe Stapel kann erneut geprüft und bestätigt werden.')}
    finally{setBusy(false)}
  }
  return <section aria-label={title} className="inventory-form">
    <h4>{title}</h4>
    <form onSubmit={(event:FormEvent)=>{event.preventDefault();void submit(false)}}>
      <label>{settings.input}<input type="file" accept=".zip,application/zip" disabled={busy} onChange={event=>{
        const chosen=event.currentTarget.files?.[0]??null
        setPreview(null)
        setFile(chosen&&chosen.size<=limit?chosen:null)
        setMessage(chosen&&chosen.size>limit?'Das Paket überschreitet '+(limit/1024/1024)+' MiB.':'')
      }}/></label>
      <button disabled={busy||!file}>{settings.check}</button>
    </form>
    {preview&&<>
      <p>{preview.added} neu · {preview.unchanged} unverändert · {preview.conflicts.length} Konflikte{preview.replaced?' · '+preview.replaced+' ersetzen':''}</p>
      {preview.conflicts.length>0&&<p>{settings.conflict}: {preview.conflicts.slice(0,8).join(', ')}{preview.conflicts.length>8?' …':''}</p>}
      {preview.ticket&&<button type="button" disabled={busy} onClick={()=>void submit(true)}>{settings.apply}</button>}
    </>}
    <p role="status">{message}</p>
  </section>
}
