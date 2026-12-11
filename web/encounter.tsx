import {useEffect, useState, type FormEvent} from 'react'

type Hero = {id:string, name:string}
type Fighter = Hero & {hp:number, initiative:number, hero:boolean, conditions?:string[]}
type Battle = {
  fighters:Fighter[]
  turn:number
  round:number
  revision:number
  pending:string|null
  log:string[]
}
type BattleResponse = {battle:Battle|null, history:Battle[]}

function NumberField({label,name,value,min,max}:{
  label:string,name:string,value:number,min:number,max:number
}) {
  return <label>{label}<input name={name} type="number" required min={min} max={max} defaultValue={value}/></label>
}

export function Encounter({id, heroes, changed}:{id:string, heroes:Hero[], changed:()=>Promise<void>}) {
  const [battle,setBattle]=useState<Battle|null>(null)
  const [history,setHistory]=useState<Battle[]>([])
  const [ready,setReady]=useState(false)
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  const [choice,setChoice]=useState('')
  const url='/api/dm/campaigns/'+id+'/battle'

  async function readBattle():Promise<BattleResponse> {
    const response=await fetch(url)
    if(!response.ok)throw Error()
    return response.json()
  }

  useEffect(()=>{
    let active=true
    readBattle().then(data=>{
      if(active){setBattle(data.battle);setHistory(data.history);setReady(true)}
    }).catch(()=>{if(active)setStatus('Begegnung konnte nicht geladen werden.')})
    return ()=>{active=false}
  },[url])

  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    const action=((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value
    const number=(key:string)=>Number(data.get(key))
    const body={
      action, revision:battle?.revision??history[0]?.revision??0, requestId:crypto.randomUUID(),
      heroes:data.getAll('hero'), initiatives:data.getAll('initiative').map(Number), enemy:data.get('enemy'),
      hp:number('hp'), armor:number('armor'), target:data.get('target'), roll:number('roll'),
      modifier:number('modifier'), amount:number('amount'), reason:data.get('reason'), condition:data.get('condition')
    }
    setBusy(true)
    try {
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      if(!response.ok){
        if(response.status===409){const latest=await readBattle();setBattle(latest.battle);setHistory(latest.history)}
        throw Error()
      }
      const result=await response.json()
      setBattle(result.battle)
      if(action==='finish')setHistory((await readBattle()).history)
      if(action==='start'||action==='next'||action==='finish')setChoice('')
      await changed()
      setStatus('')
    } catch {
      setStatus('Aktion fehlgeschlagen. Werte und aktuellen Zug prüfen.')
    } finally {
      setBusy(false)
    }
  }

  if(!ready)return <p role="status" className="dm-battle-status">{status}</p>
  const actor=battle?.fighters[battle.turn]
  const targets=battle?.fighters.filter(f=>f.id!==actor?.id)??[]
  const target=targets.find(f=>f.id===choice)??targets[0]
  const archive=history.map(h=><details key={h.revision} className="dm-history">
    <summary>Abgeschlossene Begegnung · {h.fighters.map(f=>f.name).join(', ')}</summary>
    <ol>{h.log.map((entry,i)=><li key={i}>{entry}</li>)}</ol>
  </details>)

  if(!battle||!actor)return <section className="dm-battle-setup dm-panel">
    <h3>Begegnung</h3>
    <form onSubmit={submit}>
      <div className="dm-setup-fields">{[0,1].map(i=><div key={i} className="dm-fighter-input">
        <label>Held {i+1}<select name="hero" required defaultValue={heroes[i]?.id}>
          {heroes.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}
        </select></label>
        <NumberField label={'Initiative Held '+(i+1)} name="initiative" value={0} min={-20} max={50}/>
      </div>)}</div>
      <div className="dm-enemy-input">
        <label>Gegnername<input required name="enemy" maxLength={100}/></label>
        <NumberField label="Initiative Gegner" name="initiative" value={0} min={-20} max={50}/>
        <NumberField label="Gegner-LP" name="hp" value={10} min={1} max={9999}/>
        <NumberField label="Gegner-Rüstungsklasse" name="armor" value={10} min={1} max={50}/>
      </div>
      <p>Helden beginnen mit Rüstungsklasse 10. Initiative am Tisch würfeln und eintragen.</p>
      <button disabled={busy||heroes.length<2} value="start">Begegnung beginnen</button>
    </form>
    <p role="status">{status}</p>
    {archive}
  </section>

  return <>
    <aside className="dm-combat-aside" aria-label="Initiative und Aktionsprotokoll">
      <section className="dm-panel dm-initiative">
        <div className="dm-panel-heading"><h3>Initiative</h3><span>Runde {battle.round}</span></div>
        <ul>{battle.fighters.map((fighter,i)=>{
          const isActor=i===battle.turn
          return <li key={fighter.id} className={isActor?'current-fighter':''}>
            <button type="button" disabled={isActor||busy} aria-label={isActor?fighter.name+' am Zug':fighter.name+' als Ziel wählen'}
              aria-pressed={!isActor&&target?.id===fighter.id} onClick={()=>setChoice(fighter.id)}>
              <span className="initiative-value" aria-label={'Initiative '+fighter.initiative}>{fighter.initiative}</span>
              <span className="fighter-name"><b>{fighter.name}</b><small>{isActor?'Am Zug':target?.id===fighter.id?'Ziel gewählt':fighter.hero?'Held':'Gegner'}</small></span>
              <span className="fighter-hp">{fighter.hp} LP</span>
            </button>
            {!!fighter.conditions?.length&&<p className="fighter-conditions">{fighter.conditions.join(' · ')}</p>}
          </li>
        })}</ul>
      </section>
      <section className="dm-panel dm-journal"><h3>Aktionsprotokoll</h3><ol reversed tabIndex={0} aria-label="Letzte Aktionen zuerst">
        {battle.log.slice().reverse().map((entry,i)=><li key={battle.log.length-i}>{entry}</li>)}
      </ol></section>
    </aside>
    <section className="dm-panel dm-battle-actions">
      <div className="dm-panel-heading"><div><p className="dm-kicker">Begegnung</p><h3>Runde {battle.round} · {actor.name} am Zug</h3></div>
        <form onSubmit={submit}><button disabled={busy} value="next">Zug wechseln</button></form>
      </div>
      <form className="dm-strike" onSubmit={submit}>
        <label>Ziel<select aria-label="Ziel" name="target" value={target?.id??''} onChange={e=>setChoice(e.target.value)}>
          {targets.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
        <NumberField label="Physischer Angriffswurf" name="roll" value={1} min={1} max={20}/>
        <NumberField label="Angriffsmodifikator" name="modifier" value={0} min={-20} max={20}/>
        <button className="action-primary" disabled={busy||!target} value="attack">Angriff auswerten</button>
      </form>
      {battle.pending&&<form className="dm-damage" onSubmit={submit}>
        <input type="hidden" name="target" value={battle.pending}/>
        <strong>Treffer · {battle.fighters.find(f=>f.id===battle.pending)?.name}</strong>
        <NumberField label="Physisch gewürfelter Schaden" name="amount" value={0} min={0} max={9999}/>
        <button className="action-primary" disabled={busy} value="damage">Schaden anwenden</button>
      </form>}
      <div className="dm-battle-footer">
        <details><summary>Zustände</summary>
          <form onSubmit={submit}><label>Teilnehmer<select aria-label="Teilnehmer für Zustand" name="target">{battle.fighters.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label>Zustandsname<input required name="condition" maxLength={48}/></label><button disabled={busy} value="condition-add">Zustand hinzufügen</button></form>
          {battle.fighters.flatMap(f=>(f.conditions??[]).map(label=><form key={f.id+label} onSubmit={submit}><input type="hidden" name="target" value={f.id}/><input type="hidden" name="condition" value={label}/><button disabled={busy} value="condition-remove">{label} bei {f.name} entfernen</button></form>))}
        </details>
        <details><summary>DM-Korrektur</summary><form onSubmit={submit}>
          <label>Figur<select aria-label="Figur" name="target">{battle.fighters.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <NumberField label="Korrigierte LP" name="amount" value={0} min={0} max={9999}/>
          <label>Begründung<input required name="reason" maxLength={200}/></label>
          <button disabled={busy} value="correct">Korrektur speichern</button>
        </form></details>
        <form onSubmit={submit}><button disabled={busy} value="finish">Begegnung abschließen</button></form>
      </div>
      <p role="status">{status}</p>
      {archive}
    </section>
  </>
}
