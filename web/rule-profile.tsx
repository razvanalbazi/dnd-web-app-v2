import {useState,type FormEvent} from 'react'
import type {RuleProfile} from '../shared/combat.js'

export function RuleProfileEditor({base,profile,refresh}:{base:string,profile:RuleProfile,refresh:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(busy)return
  const baseArmor=Number(new FormData(event.currentTarget).get('armor'))
  setBusy(true)
  try{
   const response=await fetch(base+'/rule-profile',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({baseArmor,revision:profile.revision})})
   if(response.status===409){
    const conflict=await response.json()
    await refresh()
    setMessage(conflict.reason==='battle'?'Die Begegnung zuerst beenden.':'Das Regelprofil wurde geändert. Bitte erneut prüfen.')
   }else if(response.ok){
    await refresh()
    setMessage('Regelprofil gespeichert.')
   }else throw Error()
  }catch{setMessage('Regelprofil konnte nicht gespeichert werden. Bitte erneut versuchen.')}
  finally{setBusy(false)}
 }
 return <form className="dm-editor" onSubmit={save}>
  <h3>Kampagnenregelprofil</h3>
  <label>Basis-Rüstungsklasse der Figuren<input key={profile.revision} name="armor" type="number" min={1} max={50} required defaultValue={profile.baseArmor}/></label>
  <p>Ausrüstung und Klassenmerkmale werden zusätzlich eingerechnet. Die Basis gilt ab der nächsten Begegnung.</p>
  <button disabled={busy}>Regelprofil speichern</button><p role="status">{message}</p>
 </form>
}
