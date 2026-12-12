import { useEffect, useRef, useState, type FormEvent } from 'react'

type Target = {id:string,name:string}
type Heal = {index:number,name:string,maxRoll:number,remaining:number,targets:Target[]}
type Turn = {healingReceipt?:{amount:number}} & (
  | {phase:'inactive'|'waiting'}
  | {phase:'done',actor:string,revision:number,hit?:boolean,healed?:number}
  | {phase:'damage',actor:string,revision:number,pendingTarget:Target}
  | {phase:'attack',actor:string,revision:number,sheetRevision:number,targets:Target[],modifier:number,heals?:Heal[],
      abilities:{name:string,index:number,remaining:number,attackBonus:number,poolName?:string,spellAttribute?:string,modifier?:number}[]})

function scope(turn:Turn) {
  if(!('actor' in turn))return turn.phase
  return [turn.phase,turn.actor,turn.revision,turn.phase==='attack'?turn.sheetRevision:''].join(':')
}

function HealForm({heals,turnScope,busy,changed,submit}:{heals:Heal[],turnScope:string,busy:boolean,changed:()=>void,submit:(event:FormEvent<HTMLFormElement>)=>void}){
  const [chosen,setChosen]=useState<number>()
  const usable=heals.filter(a=>a.remaining>0&&a.targets.length>0)
  const active=usable.find(a=>a.index===chosen)??usable[0]
  return <form data-scope={turnScope} data-action="heal" onChange={changed} onSubmit={submit}>
    <fieldset disabled={busy||!active}><legend>Heilung</legend>
      <label>Heilfähigkeit<select name="ability" value={active?.index??''} onChange={e=>setChosen(Number(e.target.value))}>
        {!active&&<option value="">Keine Heilung verfügbar</option>}
        {heals.map(a=><option key={a.index} value={a.index} disabled={!a.remaining||!a.targets.length}>{a.name} ({a.remaining})</option>)}
      </select></label>
      {active&&<div key={active.index}>
        <label>Verletztes Heilziel<select name="target" required>{active.targets.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Physisch gewürfelte Heilung<input name="amount" type="number" min={1} max={active.maxRoll} inputMode="numeric" required/></label>
        <button>Heilung senden</button>
      </div>}
      {!active&&<p>Kein verletztes Ziel oder kein Einsatz verfügbar.</p>}
    </fieldset>
  </form>
}

export function PlayerTurn(){
  const [turn,setTurn]=useState<Turn>({phase:'inactive'})
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState({scope:'',text:''})
  const [reload,setReload]=useState(0)
  const generation=useRef(0)
  const inFlight=useRef(false)
  const alive=useRef(false)
  const latest=useRef('inactive')
  const dirty=useRef(false)
  const reconcile=useRef(false)
  useEffect(()=>{
    alive.current=true
    return ()=>{alive.current=false}
  },[])
  useEffect(()=>{
    const abort=new AbortController()
    let reading=false
    async function read(){
      if(reading||inFlight.current)return
      reading=true
      const version=generation.current
      try{
        const res=await fetch('/api/player/turn',{signal:abort.signal})
        if(!res.ok)throw Error()
        const next:Turn=await res.json()
        if(abort.signal.aborted || version!==generation.current)return
        const current=scope(next)
        if(reconcile.current){
          reconcile.current=false
          setNotice({scope:current,text:'Aktueller Spielstand geladen. Bitte vor einer neuen Aktion prüfen.'})
        }else if(latest.current!==current){
          setNotice({scope:current,text:dirty.current?'Spielstand geändert. Bitte die Eingabe erneut erfassen.':''})
        }
        if(latest.current!==current)dirty.current=false
        latest.current=current
        setTurn(next)
      }catch{
        if(!abort.signal.aborted && version===generation.current){
          dirty.current=false
          latest.current='inactive'
          setTurn({phase:'inactive'})
        }
      }finally{reading=false}
    }
    void read()
    const timer=setInterval(read,1600)
    return ()=>{abort.abort();clearInterval(timer)}
  },[reload])

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(inFlight.current || (turn.phase!=='attack' && turn.phase!=='damage'))return
    const data=new FormData(event.currentTarget)
    if(event.currentTarget.dataset.scope!==scope(turn) || latest.current!==scope(turn)){
      setNotice({scope:latest.current,text:'Spielstand geändert. Bitte die Eingabe erneut erfassen.'})
      return
    }
    const base={actor:turn.actor,revision:turn.revision,requestId:crypto.randomUUID()}
    const ability=data.get('ability')
    const heal=event.currentTarget.dataset.action==='heal'
    const body=turn.phase==='attack'
      ? heal
        ? {...base,action:'heal',target:data.get('target'),amount:Number(data.get('amount')),ability:Number(ability),sheetRevision:turn.sheetRevision}
        : {...base,action:'attack',target:data.get('target'),roll:Number(data.get('roll')),sheetRevision:turn.sheetRevision,
          ...(ability?{ability:Number(ability)}:{})}
      : {...base,action:'damage',target:turn.pendingTarget.id,amount:Number(data.get('amount'))}
    inFlight.current=true
    generation.current++
    setBusy(true)
    dirty.current=false
    const encoded=JSON.stringify(body)
    const send=async()=>{
      const response=await fetch('/api/player/turn',{method:'POST',headers:{'Content-Type':'application/json'},body:encoded})
      if(response.status>=500)throw Error()
      const next:Turn|undefined=response.ok?await response.json():undefined
      return {response,next}
    }
    setNotice({scope:scope(turn),text:'Wird bestätigt …'})
    try{
      const result=await send().catch(()=>{
        if(!alive.current)throw Error()
        setNotice({scope:scope(turn),text:'Antwort fehlt. Dieselbe Buchung wird geprüft …'})
        return send()
      })
      if(!alive.current)return
      const next=result.next
      if(!next){
        reconcile.current=true
        latest.current='inactive'
        setTurn({phase:'inactive'})
        setNotice({scope:'inactive',text:result.response.status===409?'Der Zug hat sich geändert. Der Spielstand wird geladen.':'Aktion abgelehnt. Der Spielstand wird geladen.'})
        return
      }
      latest.current=scope(next)
      setTurn(next)
      const confirmedHere='actor' in next && next.actor===body.actor && next.revision===body.revision+1
      const receipt=next.healingReceipt
      setNotice({scope:scope(next),text:receipt?'Heilung bestätigt: +'+receipt.amount+' LP.':
        confirmedHere?(body.action==='damage'?'Schaden bestätigt.':'Angriff bestätigt.'):''})
    }catch{
      if(!alive.current)return
      reconcile.current=true
      latest.current='inactive'
      setTurn({phase:'inactive'})
      setNotice({scope:'inactive',text:'Bestätigung ausstehend. Der Spielstand wird erneut geladen.'})
    }finally{
      setBusy(false)
      inFlight.current=false
      setReload(n=>n+1)
    }
  }

  const current=scope(turn)
  const message=notice.scope===current?notice.text:''
  if(turn.phase==='inactive'&&!message)return null
  return <section id="kampf" tabIndex={-1} className="player-panel"><h3>Kampf</h3>
    {turn.phase==='waiting'&&<p>Warte auf deinen Zug.</p>}
    {turn.phase==='done'&&<p>{turn.healed!==undefined?'Heilung angewendet: +'+turn.healed+' LP. ':turn.hit===false?'Angriff verfehlt. ':''}Deine Aktion für diesen Zug ist abgeschlossen.</p>}
    {turn.phase==='attack'&&(turn.targets.length
      ?<form key={current} data-scope={current} onChange={()=>{dirty.current=true}} onSubmit={submit}><fieldset disabled={busy}><legend>Dein Zug</legend>
        <label>Gegnerziel<select name="target" required>{turn.targets.map(t=><option value={t.id} key={t.id}>{t.name}</option>)}</select></label>
        <label>Physischer Angriffswurf<input type="number" name="roll" required min={1} max={20} inputMode="numeric"/></label>
        <p>Grundangriff · Modifikator {turn.modifier>=0?'+':''}{turn.modifier}</p>
        {!!turn.abilities.length&&<label>Fähigkeit einsetzen<select name="ability" defaultValue=""><option value="">Grundangriff</option>{turn.abilities.map(a=><option key={a.index} value={a.index} disabled={a.remaining<1}>{a.name} ({a.remaining}){a.poolName?" · "+a.poolName:""}{a.spellAttribute&&a.modifier!==undefined?" · Angriffszauber · "+a.spellAttribute+" · Gesamt "+(a.modifier>=0?"+":"")+a.modifier:a.attackBonus ? " · Angriff +"+a.attackBonus : ""}</option>)}</select></label>}
        <button>Angriff senden</button>
      </fieldset></form>:<p>Kein Gegnerziel verfügbar.</p>)}
    {turn.phase==='attack'&&!!turn.heals?.length&&<HealForm key={'heal:'+current} heals={turn.heals} turnScope={current} busy={busy} changed={()=>{dirty.current=true}} submit={submit}/>}
    {turn.phase==='damage'&&<form key={current} data-scope={current} onChange={()=>{dirty.current=true}} onSubmit={submit}><fieldset disabled={busy}><legend>Treffer · {turn.pendingTarget.name}</legend>
      <label>Physisch gewürfelter Schaden<input name="amount" type="number" min={0} max={9999} required inputMode="numeric"/></label>
      <button>Schaden senden</button>
    </fieldset></form>}
    <p role="status">{message}</p></section>
}
