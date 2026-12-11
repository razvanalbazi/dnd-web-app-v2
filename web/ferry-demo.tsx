import {useEffect,useRef,useState,type FormEvent} from 'react'

type Ticket={requestId:string,partySize:number}
const key='spieltisch.demo.ferry.pending'
function pending():Ticket|null{
  try{
    const value=JSON.parse(sessionStorage.getItem(key)??'null')
    return value&&typeof value.requestId==='string'&&[4,5].includes(value.partySize)?value:null
  }catch{return null}
}
export function DemoStart({onCreated}:{onCreated:(id:string)=>Promise<void>}){
  const [ticket,setTicket]=useState<Ticket|null>(pending),[size,setSize]=useState(ticket?.partySize??4)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[created,setCreated]=useState('')
  const sending=useRef(false)
  function remember(next:Ticket|null){
    setTicket(next)
    try{if(next)sessionStorage.setItem(key,JSON.stringify(next));else sessionStorage.removeItem(key)}catch{/* Keep the in-memory ticket. */}
  }
  async function open(id:string){
    try{await onCreated(id);setCreated('');setMessage('Demo-Kampagne angelegt.')}
    catch{setMessage('Demo angelegt. Die Kampagne kann erneut geöffnet werden.')}
  }
  async function submit(e:FormEvent){
    e.preventDefault()
    if(sending.current||created)return
    sending.current=true;setBusy(true)
    const command=ticket??{requestId:crypto.randomUUID(),partySize:size}
    remember(command)
    try{
      const response=await fetch('/api/dm/demo/ferry',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)})
      if([400,409].includes(response.status)){remember(null);setMessage('Anlage abgelehnt. Bitte Gruppengröße prüfen.');return}
      if(!response.ok)throw Error()
      const receipt=await response.json()
      if(typeof receipt.id!=='string')throw Error()
      remember(null);setCreated(receipt.id);await open(receipt.id)
    }catch{setMessage('Bestätigung fehlt. Derselbe Auftrag kann erneut bestätigt werden.')}
    finally{sending.current=false;setBusy(false)}
  }
  return <form className="inventory-form" onSubmit={submit}><h3>Die Fähre am Nebelwehr</h3>
    <p>Lege das Demoabenteuer als eigene Kampagne mit vorbereiteten Figuren an.</p>
    <label>Anzahl der Demofiguren<select disabled={busy||!!ticket||!!created} value={size} onChange={e=>setSize(Number(e.target.value))}><option value={4}>4 Figuren</option><option value={5}>5 Figuren</option></select></label>
    <button disabled={busy||!!created}>{ticket?'Demo erneut bestätigen':'Demo-Kampagne anlegen'}</button>
    {created&&<button type="button" disabled={busy} onClick={()=>open(created)}>Demo öffnen</button>}<p role="status">{message}</p>
  </form>
}
export function DemoGuide({id}:{id:string}){
  const [guide,setGuide]=useState<{title:string,text:string}[]>([]),[error,setError]=useState(false),[attempt,setAttempt]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/dm/campaigns/'+encodeURIComponent(id)+'/demo',{signal:controller.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error()
      const data=await r.json()
      if(!controller.signal.aborted){setGuide(data.guide);setError(false)}
    }).catch(()=>{if(!controller.signal.aborted)setError(true)})
    return ()=>controller.abort()
  },[id,attempt])
  return <section id="dm-demo-guide" className="dm-admin-section" aria-label="Spielleitfaden"><h3>Spielleitfaden</h3>
    {error?<p role="alert">Leitfaden konnte nicht geladen werden. <button onClick={()=>setAttempt(n=>n+1)}>Leitfaden erneut laden</button></p>:
      guide.map(step=><details key={step.title}><summary>{step.title}</summary><p>{step.text}</p></details>)}
  </section>
}
