import {useEffect,useState,type FormEvent} from 'react'
import type {LootFind,SceneLoot} from '../shared/scene-loot.ts'
import {ArchiveBatch} from './archive-batches.js'

type Choice={id:string,name:string}
type Data={scenes:(SceneLoot&{title:string})[],claimed:string[],awards:{find:string,allocations:{itemId:string,characterId:string,quantity:number}[]}[],cards:Choice[]}
type Line={characterId:string,itemId:string,quantity:string}
const emptyLine:Line={characterId:'',itemId:'',quantity:''}

function AwardForm({find,endpoint,heroes,cards,refresh}:{find:LootFind,endpoint:string,heroes:Choice[],cards:Choice[],refresh:()=>void}){
  const [lines,setLines]=useState<Line[]>([emptyLine])
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('')
  const [pending,setPending]=useState<{requestId:string,allocations:{characterId:string,itemId:string,quantity:number}[]}|null>(null)
  function change(index:number,field:keyof Line,value:string){
    setLines(current=>current.map((line,i)=>i===index?{...line,[field]:value}:line))
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(busy)return
    const order=pending??{requestId:crypto.randomUUID(),allocations:lines.map(({quantity,...line})=>({...line,quantity:Number(quantity)}))}
    setBusy(true);setPending(order);setStatus('')
    try{
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(order)})
      if(response.status===409){setPending(null);refresh();setStatus('Dieser Fund wurde inzwischen verteilt.');return}
      if([400,404,413,422].includes(response.status)){setPending(null);setStatus('Verteilung abgelehnt. Gegenstände und Empfänger prüfen.');return}
      if(!response.ok)throw Error()
      setPending(null);refresh()
    }catch{setStatus('Antwort fehlt. Dieselbe Verteilung erneut bestätigen.')}
    finally{setBusy(false)}
  }
  if(!find.itemIds.length)return <p>Dieser Fund enthält keine direkt zuteilbare Gegenstandsvorlage.</p>
  if(!heroes.length)return <p>Lege eine Figur an, um Gegenstände zuzuteilen.</p>
  return <form className="inventory-form" onSubmit={submit} aria-label={'Verteilung '+find.title}>
    <p>Mengen anhand des Fundtexts festlegen. Diese Verteilung wird einmal für die Kampagne gebucht.</p>
    <fieldset disabled={busy||pending!==null}>
      {lines.map((line,index)=><div className="inventory-recipient" key={index}>
        <label>Figur {index+1}<select required value={line.characterId} onChange={e=>change(index,'characterId',e.target.value)}>
          <option value="">Figur auswählen</option>{heroes.map(hero=><option key={hero.id} value={hero.id}>{hero.name}</option>)}
        </select></label>
        <label>Gegenstand {index+1}<select required value={line.itemId} onChange={e=>change(index,'itemId',e.target.value)}>
          <option value="">Gegenstand auswählen</option>{cards.filter(card=>find.itemIds.includes(card.id)).map(card=><option key={card.id} value={card.id}>{card.name}</option>)}
        </select></label>
        <label>Menge {index+1}<input required type="number" min={1} max={9999} value={line.quantity} onChange={e=>change(index,'quantity',e.target.value)}/></label>
        {lines.length>1&&<button type="button" onClick={()=>setLines(items=>items.filter((_,i)=>i!==index))}>Zeile entfernen</button>}
      </div>)}
      <button type="button" disabled={lines.length>=24} onClick={()=>setLines(items=>[...items,emptyLine])}>Zuteilung hinzufügen</button>
    </fieldset>
    <button disabled={busy}>{pending?'Verteilung erneut bestätigen':'Fund einmalig verteilen'}</button>
    <p role="status">{status}</p>
  </form>
}

export function LootLibrary({campaign,heroes}:{campaign:string,heroes:Choice[]}){
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)
  const [data,setData]=useState<Data>(),[revision,setRevision]=useState(0),[error,setError]=useState('')
  const refresh=()=>setRevision(value=>value+1)
  useEffect(()=>{
    const controller=new AbortController()
    void fetch(base+'/loot-library',{cache:'no-store',signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error()
      const current:Data=await response.json()
      if(!controller.signal.aborted){setData(current);setError('')}
    }).catch(()=>{if(!controller.signal.aborted)setError('Fundbibliothek konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[base,revision])
  return <section id="dm-loot" className="dm-admin-section" aria-label="Funde">
    <h3>Funde</h3>
    <details className="scene-settings"><summary>Fundbibliothek</summary>
      <ArchiveBatch mode="loot" base={base} onImported={refresh}/>
      {error&&<p role="alert">{error}</p>}
      {data?.scenes.map(scene=><details key={scene.sceneId}><summary>{scene.title} · {scene.finds.length} Funde · {scene.sceneId}</summary>
        <p>{scene.summary}</p>{scene.introText.map((text,index)=><p key={index}>{text}</p>)}
        {scene.finds.map(find=>{
          const award=data.awards.find(row=>row.find===find.id)
          return <details key={find.id}><summary>{find.title}{award?' · Verteilt':''}</summary>
            <p>Markierung {find.marker}</p><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{find.text}</p>
            {award?<ul>{award.allocations.map(line=><li key={line.characterId+':'+line.itemId}>
              {line.quantity} × {data.cards.find(card=>card.id===line.itemId)?.name??line.itemId} · {heroes.find(hero=>hero.id===line.characterId)?.name??line.characterId}
            </li>)}</ul>:<AwardForm find={find} heroes={heroes} cards={data.cards} refresh={refresh}
              endpoint={base+'/loot-library/'+encodeURIComponent(find.id)+'/award'}/>}
          </details>
        })}
      </details>)}
    </details>
  </section>
}
