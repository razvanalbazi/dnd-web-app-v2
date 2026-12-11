import {useEffect,useRef,useState,type FormEvent} from 'react'

type Template={id:string,name:string,specialization:string}
type Hero={id:string,name:string,classProfile:Template|null}

function useSubmission(){
 const ticket=useRef<{payload:string,requestId:string}|undefined>(undefined)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function submit(url:string,body:object,after:()=>Promise<void>){
  const payload=JSON.stringify(body)
  if(ticket.current?.payload!==payload)ticket.current={payload,requestId:crypto.randomUUID()}
  setBusy(true)
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,requestId:ticket.current.requestId})})
   if(!response.ok)throw Error()
   await after()
   ticket.current=undefined
   setMessage('Gespeichert.')
  }catch{setMessage('Speichern fehlgeschlagen. Bitte erneut versuchen.')}
  finally{setBusy(false)}
 }
 return {submit,busy,message}
}
function Assignment({hero,templates,base,refresh}:{hero:Hero,templates:Template[],base:string,refresh:()=>Promise<void>}){
 const action=useSubmission()
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  const profileId=String(new FormData(event.currentTarget).get('profile'))||null
  await action.submit(base+'/characters/'+hero.id+'/class-profile',{profileId},refresh)
 }
 return <form className="dm-editor" onSubmit={save}><label>Klassenvorlage für {hero.name}
  <select key={hero.classProfile?.id??''} name="profile" defaultValue={hero.classProfile?.id??''}>
   <option value="">Keine Vorlage</option>{templates.map(p=><option key={p.id} value={p.id}>{[p.name,p.specialization].filter(Boolean).join(' · ')}</option>)}
  </select></label><button disabled={action.busy}>Klassenprofil speichern</button><span role="status">{action.message}</span></form>
}
export function ClassProfiles({base,heroes,refresh}:{base:string,heroes:Hero[],refresh:()=>Promise<void>}){
 const [templates,setTemplates]=useState<Template[]>(),[error,setError]=useState('')
 const action=useSubmission()
 async function load(signal?:AbortSignal){
  const r=await fetch(base+'/class-profiles',{signal})
  if(!r.ok)throw Error()
  const data=await r.json()
  if(!signal?.aborted){setTemplates(data.profiles);setError('')}
 }
 useEffect(()=>{const abort=new AbortController()
  load(abort.signal).catch(()=>{if(!abort.signal.aborted)setError('Vorlagen konnten nicht geladen werden.')})
  return ()=>abort.abort()
 },[base])
 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  const form=event.currentTarget,data=new FormData(form)
  await action.submit(base+'/class-profiles',{name:String(data.get('name')),specialization:String(data.get('specialization'))},async()=>{await load();form.reset()})
 }
 return <div><h4>Klassenprofile</h4>
  <form className="dm-editor" onSubmit={create}>
   <label>Klassenname<input name="name" required maxLength={80}/></label>
   <label>Spezialisierung<input name="specialization" maxLength={80}/></label>
   <button disabled={action.busy}>Klassenvorlage anlegen</button><span role="status">{action.message}</span>
  </form>
  {error&&<p role="alert">{error} <button onClick={()=>load().catch(()=>setError('Vorlagen konnten nicht geladen werden.'))}>Erneut laden</button></p>}
  {templates&&heroes.map(hero=><Assignment key={hero.id} hero={hero} templates={templates} base={base} refresh={refresh}/>)}
 </div>
}
