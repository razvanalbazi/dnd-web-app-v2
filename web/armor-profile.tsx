import {useRef,useState,type FormEvent} from 'react'
import type {ArmorProfile} from '../shared/combat.js'

export function ArmorProfileEditor({name,url,profile,refresh}:{name:string,url:string,profile:ArmorProfile,refresh:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const pending=useRef(false)

 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(pending.current)return
  const data=new FormData(event.currentTarget)
  const submitter=(event.nativeEvent as SubmitEvent).submitter
  const source=submitter instanceof HTMLButtonElement&&submitter.value==='campaign'?null:{
   recordedArmor:Number(data.get('recordedArmor')),includedArmor:Number(data.get('includedArmor'))
  }
  if(source&&source.includedArmor>=source.recordedArmor){
   setMessage('Der enthaltene Bonus muss kleiner als die erfasste RK sein.')
   return
  }
  pending.current=true
  setBusy(true)
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source,revision:profile.revision})})
   if(response.status===409){
    const {reason}=await response.json()
    await refresh()
    setMessage(reason==='battle'?'Die Begegnung zuerst beenden.':'Die RK-Herkunft wurde geändert. Bitte erneut prüfen.')
   }else if(response.ok){
    await refresh()
    setMessage('RK-Herkunft gespeichert.')
   }else throw Error()
  }catch{setMessage('RK-Herkunft konnte nicht gespeichert werden.')}
  finally{pending.current=false;setBusy(false)}
 }

 return <details>
  <summary>RK-Herkunft für {name}</summary>
  <form key={profile.revision} className="dm-editor" onSubmit={save}>
   <p>Erfasste RK inklusive Startausrüstung und den bereits enthaltenen Ausrüstungsbonus getrennt eintragen. Aktuell getragene Ausrüstung und Klassenmerkmale werden danach aus den aktiven Regeln berechnet.</p>
   <label>Erfasste Rüstungsklasse<input type="number" min={1} max={50} required name="recordedArmor" defaultValue={profile.source?.recordedArmor}/></label>
   <label>Enthaltener Ausrüstungsbonus<input type="number" min={0} max={49} required name="includedArmor" defaultValue={profile.source?.includedArmor??0}/></label>
   <button disabled={busy}>Figurenbasis speichern</button>
   {profile.source&&<button className="secondary" disabled={busy} formNoValidate value="campaign">Kampagnenbasis verwenden</button>}
  </form>
  <p role="status">{message}</p>
 </details>
}
