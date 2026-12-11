import {useEffect,useState,type FormEvent} from 'react'
type Hero={id:string,name:string}
type Battle={fighters:(Hero & {hp:number,initiative:number})[],turn:number,round:number,revision:number,pending:string|null,log:string[]}
export function Encounter({id,heroes,changed}:{id:string,heroes:Hero[],changed:()=>Promise<void>}){
 const [battle,setBattle]=useState<Battle|null>(null),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[history,setHistory]=useState<Battle[]>([])
 const url='/api/dm/campaigns/'+id+'/battle'
 useEffect(()=>{let active=true;fetch(url).then(async r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{if(active){setBattle(data.battle);setHistory(data.history);setReady(true)}}).catch(()=>setStatus('Begegnung konnte nicht geladen werden.'));return()=>{active=false}},[url])
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,data=new FormData(form),action=((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value
  const n=(key:string)=>Number(data.get(key))
  const body={action,revision:battle?.revision??history[0]?.revision??0,requestId:crypto.randomUUID(),heroes:data.getAll('hero'),initiatives:data.getAll('initiative').map(Number),enemy:data.get('enemy'),hp:n('hp'),armor:n('armor'),target:data.get('target'),roll:n('roll'),modifier:n('modifier'),amount:n('amount'),reason:data.get('reason')}
  setBusy(true)
  try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
   if(!r.ok){if(r.status===409)setBattle((await(await fetch(url)).json()).battle);throw Error()}
   const result=await r.json();setBattle(result.battle);if(action==='finish'){const latest=await(await fetch(url)).json();setHistory(latest.history)}await changed();setStatus('')
  }catch{setStatus('Aktion fehlgeschlagen. Werte und aktuellen Zug prüfen.')}finally{setBusy(false)}
 }
 if(!ready)return <p role="status">{status}</p>
 const num=(label:string,name:string,value:number,min:number,max:number)=><label>{label}<input name={name} type="number" required min={min} max={max} defaultValue={value}/></label>
 return <section><h3>Begegnung</h3>{!battle?<form onSubmit={submit}>{[0,1].map(i=><div key={i}><label>Held {i+1}<select name="hero" required defaultValue={heroes[i]?.id}>{heroes.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}</select></label>{num('Initiative Held '+(i+1),'initiative',0,-20,50)}</div>)}<label>Gegnername<input required name="enemy" maxLength={100}/></label>{num('Initiative Gegner','initiative',0,-20,50)}{num('Gegner-LP','hp',10,1,9999)}{num('Gegner-Rüstungsklasse','armor',10,1,50)}<p>Helden beginnen mit Rüstungsklasse 10. Initiative am Tisch würfeln und eintragen.</p><button disabled={busy||heroes.length<2} value="start">Begegnung beginnen</button></form>:<><h4>Runde {battle.round} · {battle.fighters[battle.turn].name} am Zug</h4><ul>{battle.fighters.map(f=><li key={f.id}>{f.name} · Initiative {f.initiative} · {f.hp} LP</li>)}</ul><form onSubmit={submit}><label>Ziel<select aria-label="Ziel" name="target" key={battle.turn} defaultValue={battle.fighters.find(f=>f.id!==battle.fighters[battle.turn].id)?.id}>{battle.fighters.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>{num('Physischer Angriffswurf','roll',1,1,20)}{num('Angriffsmodifikator','modifier',0,-20,20)}<button disabled={busy} value="attack">Angriff auswerten</button></form>
 {battle.pending&&<form onSubmit={submit}><input type="hidden" name="target" value={battle.pending}/>{num('Physisch gewürfelter Schaden','amount',0,0,9999)}<button disabled={busy} value="damage">Schaden anwenden</button></form>}
 <form onSubmit={submit}><button disabled={busy} value="next">Zug wechseln</button></form>
 <details><summary>DM-Korrektur</summary><form onSubmit={submit}><label>Figur<select aria-label="Figur" name="target">{battle.fighters.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>{num('Korrigierte LP','amount',0,0,9999)}<label>Begründung<input required name="reason" maxLength={200}/></label><button disabled={busy} value="correct">Korrektur speichern</button></form></details>
 <form onSubmit={submit}><button disabled={busy} value="finish">Begegnung abschließen</button></form><h4>Aktionsprotokoll</h4><ol>{battle.log.map((entry,i)=><li key={i}>{entry}</li>)}</ol></>}<p role="status">{status}</p>{history.map(h=><details key={h.revision}><summary>Abgeschlossene Begegnung · {h.fighters.map(f=>f.name).join(", ")}</summary><ol>{h.log.map((entry,i)=><li key={i}>{entry}</li>)}</ol></details>)}</section>
}
