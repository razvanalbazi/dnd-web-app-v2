import {useRef,useState} from 'react'

type Ticket<T> = T & {requestId:string}
function getTicket<T>(key:string):Ticket<T>|null {
  try {return JSON.parse(sessionStorage.getItem(key)??'null')}
  catch {return null}
}

export function useOrder<T extends object>(url:string,scope:string,confirmed:string,refresh:()=>void) {
  const key='spieltisch.shop.'+url+':'+scope
  const [pending,setPending]=useState<Ticket<T>|null>(()=>getTicket<T>(key))
  const [status,setStatus]=useState(pending?'Bestätigung ausstehend.':'')
  const [busy,setBusy]=useState(false)
  const sending=useRef(false)

  async function submit(values:T){
    if(sending.current)return
    sending.current=true;setBusy(true)
    const ticket=pending??{...values,requestId:crypto.randomUUID()}
    setPending(ticket)
    try {sessionStorage.setItem(key,JSON.stringify(ticket))} catch { /* Keep the ticket in this tab. */ }
    function finish(){
      try {
        if(getTicket<T>(key)?.requestId===ticket.requestId)sessionStorage.removeItem(key)
      } catch { /* In-memory state still clears. */ }
      setPending(null)
    }
    setStatus('Bestätigung ausstehend …')
    try {
      const response=await fetch(url,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(ticket)
      })
      if([400,404,409,422].includes(response.status)){
        finish();setStatus('Vorgang abgelehnt. Bitte Bestand, Preis und Gold prüfen.');refresh()
        return false
      }
      if(response.status===401||response.status===403){
        setStatus('Zugang oder Zuordnung geändert. Mit der ursprünglichen Berechtigung erneut bestätigen.')
        refresh();return false
      }
      if(!response.ok)throw Error()
      if('action' in ticket && ['offer','buyback','recipe'].includes(String(ticket.action))){
        const result=await response.json()
        if(typeof result?.id!=='string')throw Error()
      }else if(response.status!==204)throw Error()
      finish();setStatus(confirmed);refresh()
      return true
    } catch {
      setStatus('Bestätigung fehlt. Erneut bestätigen prüft denselben Vorgang.')
      return false
    } finally {sending.current=false;setBusy(false)}
  }
  return {pending,status,busy,submit}
}
