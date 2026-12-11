import { useState, type FormEvent } from 'react'
import {attributes,spellAttributes,spellModifier,resourceFor,type Pool,type Ability,type Details} from '../shared/sheet.js'

export function AbilityList({details}:{details:Details}){
 const pools=details.pools??[]
 return <>{pools.length>0&&<section aria-label="Ressourcenpools"><h4>Ressourcenpools</h4><ul>{pools.map(p=><li key={p.id}><strong>{p.name}</strong> · {p.remaining}/{p.maximum}</li>)}</ul></section>}
 {details.abilities.length?details.abilities.map((a,i)=>{
   const source=resourceFor(a,pools)
   return <div className="ability-row" key={i}><p><strong>{a.name}</strong> · {source?source.remaining+'/'+source.maximum:'Quelle fehlt'}{a.poolId&&source?' · '+source.name:''}</p><p>{a.description}</p>{a.healing?<p>Heilung · {a.healing.target==='self'?'Nur selbst':'Selbst oder verbündete Figur'} · Physisches Ergebnis bis {a.healing.maxRoll}</p>:a.spellAttribute?<p>Angriffszauber · {a.spellAttribute} · Gesamtmodifikator {spellModifier(details.scores,a.spellAttribute,a.attackBonus??0)}</p>:!!a.attackBonus&&<p>Angriffsbonus +{a.attackBonus}</p>}</div>
 }):<p>Keine Fähigkeiten eingetragen.</p>}</>
}
export function SheetEditor({name,details,url,reload}:{name:string,details:Details,url:string,reload:()=>Promise<void>}){
 const [draft,setDraft]=useState(details),[status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const outdated=draft.revision!==details.revision
 async function update(action:string,index?:number){
  setBusy(true)
  try{
   const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,index,revision:draft.revision,...(action==='edit'?{editorVersion:3,scores:draft.scores,abilities:draft.abilities,pools:draft.pools??[]}:{})})})
   if(res.status===409){await reload();throw Error('Der Bogen wurde inzwischen geändert. Bitte Werte erneut prüfen.')}
   if(!res.ok)throw Error('Änderung konnte nicht gespeichert werden.')
   setDraft(await res.json());setStatus('Gespeichert.');await reload()
  }catch(err){setStatus(err instanceof Error?err.message:'Verbindung fehlgeschlagen.')}
  finally{setBusy(false)}
 }
 function ability(index:number,patch:Partial<Ability>){setDraft({...draft,abilities:draft.abilities.map((a,i)=>i===index?{...a,...patch}:a)})}
 const pools=draft.pools??[]
 function pool(id:string,patch:Partial<Pool>){setDraft({...draft,pools:pools.map(p=>p.id===id?{...p,...patch}:p)})}
 function submit(e:FormEvent){e.preventDefault();void update('edit')}
 const dirty=JSON.stringify(draft)!==JSON.stringify(details)
 return <details><summary>Charakterbogen · {name}</summary><form onSubmit={submit}><fieldset disabled={busy}><legend>Attribute</legend>
 {attributes.map(key=><label key={key}>{key}<input type="number" required min={1} max={30} value={draft.scores[key]} onChange={e=>setDraft({...draft,scores:{...draft.scores,[key]:Number(e.target.value)}})}/></label>)}</fieldset>
 {pools.map((p,i)=><fieldset key={p.id} disabled={busy}><legend>Ressourcenpool {i+1}</legend>
 <label>Poolname<input required maxLength={80} value={p.name} onChange={e=>pool(p.id,{name:e.target.value})}/></label>
 <label>Poolmaximum<input type="number" required min={0} max={99} value={p.maximum} onChange={e=>pool(p.id,{maximum:Number(e.target.value)})}/></label>
 <label>Verfügbarer Poolstand<input type="number" required min={0} max={p.maximum} value={p.remaining} onChange={e=>pool(p.id,{remaining:Number(e.target.value)})}/></label>
 <label>Pool-Erholung<select value={p.recovery} onChange={e=>pool(p.id,{recovery:e.target.value as Pool['recovery']})}><option value="none">Manuell</option><option value="short">Ab kurzer Rast</option><option value="long">Bei langer Rast</option></select></label>
 <button type="button" disabled={draft.abilities.some(a=>a.poolId===p.id)} onClick={()=>setDraft({...draft,pools:pools.filter(row=>row.id!==p.id)})}>Pool entfernen</button></fieldset>)}
 <button type="button" disabled={busy||pools.length>=12} onClick={()=>setDraft({...draft,pools:[...pools,{id:crypto.randomUUID(),name:'',maximum:1,remaining:1,recovery:'long'}]})}>Ressourcenpool ergänzen</button>
 {draft.abilities.map((a,i)=><fieldset key={i} disabled={busy}><legend>Fähigkeit {i+1}</legend>
 <label>Name der Fähigkeit<input required maxLength={80} value={a.name} onChange={e=>ability(i,{name:e.target.value})}/></label>
 <label>Beschreibung<input maxLength={500} value={a.description} onChange={e=>ability(i,{description:e.target.value})}/></label>
 <label>Wirkung<select value={a.healing?'heal':'attack'} onChange={e=>ability(i,e.target.value==='heal'
  ?{healing:{target:'self',maxRoll:8},spellAttribute:undefined,attackBonus:0}
  :{healing:undefined})}><option value="attack">Angriff</option><option value="heal">Heilung</option></select></label>
 {a.healing?<><label>Heilziel<select value={a.healing.target} onChange={e=>ability(i,{healing:{...a.healing!,target:e.target.value==='party'?'party':'self'}})}>
  <option value="self">Nur selbst</option><option value="party">Selbst oder verbündete Figur</option>
 </select></label>
 <label>Maximales physisches Heilergebnis<input type="number" required min={1} max={99} value={a.healing.maxRoll}
  onChange={e=>ability(i,{healing:{...a.healing!,maxRoll:Number(e.target.value)}})}/></label></>:<>
 <label>Zauberattribut<select aria-label="Zauberattribut" value={a.spellAttribute??''} onChange={e=>ability(i,{spellAttribute:(e.target.value||undefined) as Ability['spellAttribute']})}><option value="">Kein Angriffszauber</option>{spellAttributes.map(attribute=><option key={attribute}>{attribute}</option>)}</select></label>
 <label>Angriffsbonus<input type="number" required min={0} max={10} value={a.attackBonus??0} onChange={e=>ability(i,{attackBonus:Number(e.target.value)})}/></label></>}
 <label>Ressourcenquelle<select value={a.poolId??''} onChange={e=>ability(i,{poolId:e.target.value||undefined})}><option value="">Eigene Einsätze</option>{pools.map((p,j)=><option key={p.id} value={p.id}>{p.name||'Ressourcenpool '+(j+1)}</option>)}</select></label>
 {a.poolId?<p>{pools.find(p=>p.id===a.poolId)?.name} · {resourceFor(a,pools)?.remaining}/{resourceFor(a,pools)?.maximum}</p>:<><label>Maximale Einsätze<input type="number" required min={0} max={99} value={a.maximum} onChange={e=>ability(i,{maximum:Number(e.target.value)})}/></label>
 <label>Verfügbare Einsätze<input type="number" required min={0} max={a.maximum} value={a.remaining} onChange={e=>ability(i,{remaining:Number(e.target.value)})}/></label>
 <label>Erholung<select aria-label="Erholung" value={a.recovery} onChange={e=>ability(i,{recovery:e.target.value as Ability['recovery']})}><option value="none">Manuell</option><option value="short">Ab kurzer Rast</option><option value="long">Bei langer Rast</option></select></label></>}
 <button type="button" onClick={()=>setDraft({...draft,abilities:draft.abilities.filter((_,j)=>j!==i)})}>Fähigkeit entfernen</button></fieldset>)}
 <button type="button" disabled={busy||draft.abilities.length>=12} onClick={()=>setDraft({...draft,abilities:[...draft.abilities,{name:'',description:'',maximum:1,remaining:1,recovery:'long'}]})}>Fähigkeit ergänzen</button>
 <button disabled={busy||outdated}>Bogen speichern</button></form>

 {outdated&&<div><p role="alert">Eine neuere Version liegt vor. Dein Entwurf ist noch sichtbar.</p><button onClick={()=>{setDraft(details);setStatus('Aktueller Bogen geladen.')}}>Entwurf durch aktuellen Bogen ersetzen</button></div>}
 {(details.abilities.length>0||pools.length>0)&&<div>{details.abilities.map((a,i)=>{const source=resourceFor(a,details.pools??[]);return <button key={i} disabled={dirty||busy||!!a.healing||!source||source.remaining<1} onClick={()=>update('use',i)}>{a.name} einsetzen ({source?.remaining??0}/{source?.maximum??0}){a.poolId&&source?' · '+source.name:''}</button>})}<button disabled={dirty||busy} onClick={()=>update('short')}>Kurze Rast</button><button disabled={dirty||busy} onClick={()=>update('long')}>Lange Rast</button></div>}<p role="status">{status}</p></details>
}
