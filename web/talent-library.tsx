import {useEffect,useState} from 'react'
import type {TalentTemplate} from '../shared/talent-template.ts'
import {ArchiveBatch} from './archive-batches.js'

type Hero={id:string,name:string,level:number}
type Data={talents:TalentTemplate[],assignments:{characterId:string,talentId:string,assigned:number,revision:number}[]}

export function TalentLibrary({campaign,heroes}:{campaign:string,heroes:Hero[]}){
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)
  const [data,setData]=useState<Data>(),[revision,setRevision]=useState(0),[character,setCharacter]=useState('')
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('')
  const hero=heroes.find(hero=>hero.id===character)
  const refresh=()=>setRevision(value=>value+1)
  useEffect(()=>{
    const controller=new AbortController()
    void fetch(base+'/talent-library',{cache:'no-store',signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error()
      const current:Data=await response.json()
      if(!controller.signal.aborted)setData(current)
    }).catch(()=>{if(!controller.signal.aborted)setStatus('Talentbibliothek konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[base,revision])
  async function assign(talent:string,assigned:boolean,revision:number){
    if(!hero)return
    setBusy(true);setStatus('')
    try{
      const response=await fetch(base+'/talent-library/assignment',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({characterId:hero.id,talentId:talent,assign:!assigned,revision})})
      if(response.status===422){setStatus('Die Figur hat die notwendige Stufe noch nicht erreicht.');return}
      if(response.status===409){refresh();setStatus('Die Zuweisung wurde inzwischen geändert.');return}
      if(!response.ok)throw Error()
      refresh();setStatus(assigned?'Talentzuweisung aufgehoben.':'Talent der gewählten Figur zugewiesen.')
    }catch{setStatus('Zuweisung konnte nicht bestätigt werden.')}
    finally{setBusy(false)}
  }
  return <details className="scene-settings"><summary>Talentbibliothek</summary>
    <ArchiveBatch mode="talents" base={base} onImported={refresh}/>
    <label>Figur für Talentzuweisung<select value={hero?.id??''} disabled={busy} onChange={event=>{setCharacter(event.target.value);setStatus('')}}>
      <option value="">Figur auswählen</option>{heroes.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
    {data?.talents.map(talent=>{
      const current=hero&&data.assignments.find(row=>row.characterId===hero.id&&row.talentId===talent.id)
      const assigned=current?.assigned===1
      return <details key={talent.id}><summary>{talent.name}{assigned?' · Zugewiesen':''}</summary>
        <p>Ab Stufe {talent.minimumLevel} · Manuelle Auswertung</p>
        <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{talent.text}</p>
        {hero&&<button type="button" disabled={busy||(!assigned&&hero.level<talent.minimumLevel)}
          onClick={()=>void assign(talent.id,assigned,current?.revision??0)}>{assigned?'Zuweisung aufheben':'Talent zuweisen'}</button>}
      </details>
    })}
    <p role="status">{status}</p>
  </details>
}
