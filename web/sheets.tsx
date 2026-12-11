import { useState, type FormEvent } from 'react'
import {attributes,type Ability,type Details} from '../shared/sheet.js'

export function Summary({details}:{details:Details}){
 return <><h4>Attribute</h4><dl className="attributes">{attributes.map(key=><div key={key}><dt>{key}</dt><dd>{details.scores[key]} ({Math.floor((details.scores[key]-10)/2)>=0?'+':''}{Math.floor((details.scores[key]-10)/2)})</dd></div>)}</dl>
 {details.abilities.length>0&&<><h4>Fähigkeiten</h4><ul>{details.abilities.map((a,i)=><li key={i}><strong>{a.name}</strong> · {a.remaining}/{a.maximum}<p>{a.description}</p></li>)}</ul></>}</>
}
export function SheetEditor({name,details,url,reload}:{name:string,details:Details,url:string,reload:()=>Promise<void>}){
 const [draft,setDraft]=useState(details),[status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const outdated=draft.revision!==details.revision
 async function update(action:string,index?:number){
  setBusy(true)
  try{
   const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,index,revision:draft.revision,...(action==='edit'?{scores:draft.scores,abilities:draft.abilities}:{})})})
   if(res.status===409){await reload();throw Error('Der Bogen wurde inzwischen geändert. Bitte Werte erneut prüfen.')}
   if(!res.ok)throw Error('Änderung konnte nicht gespeichert werden.')
   setDraft(await res.json());setStatus('Gespeichert.');await reload()
  }catch(err){setStatus(err instanceof Error?err.message:'Verbindung fehlgeschlagen.')}
  finally{setBusy(false)}
 }
 function ability(index:number,patch:Partial<Ability>){setDraft({...draft,abilities:draft.abilities.map((a,i)=>i===index?{...a,...patch}:a)})}
 function submit(e:FormEvent){e.preventDefault();void update('edit')}
 const dirty=JSON.stringify(draft)!==JSON.stringify(details)
 return <details><summary>Charakterbogen · {name}</summary><form onSubmit={submit}><fieldset disabled={busy}><legend>Attribute</legend>
 {attributes.map(key=><label key={key}>{key}<input type="number" required min={1} max={30} value={draft.scores[key]} onChange={e=>setDraft({...draft,scores:{...draft.scores,[key]:Number(e.target.value)}})}/></label>)}</fieldset>
 {draft.abilities.map((a,i)=><fieldset key={i} disabled={busy}><legend>Fähigkeit {i+1}</legend>
 <label>Name der Fähigkeit<input required maxLength={80} value={a.name} onChange={e=>ability(i,{name:e.target.value})}/></label>
 <label>Beschreibung<input maxLength={500} value={a.description} onChange={e=>ability(i,{description:e.target.value})}/></label>
 <label>Angriffsbonus<input type="number" required min={0} max={10} value={a.attackBonus??0} onChange={e=>ability(i,{attackBonus:Number(e.target.value)})}/></label>
 <label>Maximale Einsätze<input type="number" required min={0} max={99} value={a.maximum} onChange={e=>ability(i,{maximum:Number(e.target.value)})}/></label>
 <label>Verfügbare Einsätze<input type="number" required min={0} max={a.maximum} value={a.remaining} onChange={e=>ability(i,{remaining:Number(e.target.value)})}/></label>
 <label>Erholung<select aria-label="Erholung" value={a.recovery} onChange={e=>ability(i,{recovery:e.target.value as Ability['recovery']})}><option value="none">Manuell</option><option value="short">Ab kurzer Rast</option><option value="long">Bei langer Rast</option></select></label>
 <button type="button" onClick={()=>setDraft({...draft,abilities:draft.abilities.filter((_,j)=>j!==i)})}>Fähigkeit entfernen</button></fieldset>)}
 <button type="button" disabled={busy||draft.abilities.length>=12} onClick={()=>setDraft({...draft,abilities:[...draft.abilities,{name:'',description:'',maximum:1,remaining:1,recovery:'long'}]})}>Fähigkeit ergänzen</button>
 <button disabled={busy||outdated}>Bogen speichern</button></form>

 {outdated&&<div><p role="alert">Eine neuere Version liegt vor. Dein Entwurf ist noch sichtbar.</p><button onClick={()=>{setDraft(details);setStatus('Aktueller Bogen geladen.')}}>Entwurf durch aktuellen Bogen ersetzen</button></div>}
 {details.abilities.length>0&&<div>{details.abilities.map((a,i)=><button key={i} disabled={dirty||busy||a.remaining<1} onClick={()=>update('use',i)}>{a.name} einsetzen ({a.remaining}/{a.maximum})</button>)}<button disabled={dirty||busy} onClick={()=>update('short')}>Kurze Rast</button><button disabled={dirty||busy} onClick={()=>update('long')}>Lange Rast</button></div>}<p role="status">{status}</p></details>
}
