import {useState,type FormEvent} from 'react'
import {parseBlueprintV2,type BlueprintV2} from '../shared/blueprint.ts'

type Item=BlueprintV2['items'][number]
const rarities={common:'Gewöhnlich',uncommon:'Ungewöhnlich',rare:'Selten'}

export function CustomPreview({manifest,removeItem,removeRecipe}:{
  manifest:BlueprintV2, removeItem?:(id:string)=>void,removeRecipe?:(index:number)=>void
}){
  const [itemPage,setItemPage]=useState(0),[recipePage,setRecipePage]=useState(0)
  const pageSize=20
  function pageControls(title:string,start:number,total:number,go:(page:number)=>void){
    if(total<=pageSize)return null
    const page=Math.floor(start/pageSize)
    return <nav aria-label={title}><button type="button" disabled={!page} onClick={()=>go(page-1)}>Zurück</button>
      <span>{start+1}–{Math.min(start+pageSize,total)} von {total}</span>
      <button type="button" disabled={start+pageSize>=total} onClick={()=>go(page+1)}>Weiter</button></nav>
  }
  const start=(page:number,total:number)=>Math.max(0,Math.min(page,Math.ceil(total/pageSize)-1))*pageSize
  const itemStart=start(itemPage,manifest.items.length),recipeStart=start(recipePage,manifest.recipes.length)
  const names=new Map(manifest.items.map(item=>[item.id,item.name]))
  return <><ul className="inventory-stacks">{manifest.items.slice(itemStart,itemStart+pageSize).map(item=><li key={item.id}>
    <span><strong>{item.name}</strong> · {item.id} · {rarities[item.rarity]} · {item.value} Gold</span>
    {removeItem&&<button type="button" aria-label={item.id+' entfernen'} onClick={()=>removeItem(item.id)}>Entfernen</button>}
  </li>)}</ul>{pageControls('Gegenstände blättern',itemStart,manifest.items.length,setItemPage)}{manifest.recipes.length>0&&<ul className="inventory-stacks">{manifest.recipes.slice(recipeStart,recipeStart+pageSize).map((r,i)=><li key={r.input+'/'+r.output}>
    <span>{r.quantity} × {names.get(r.input)} ({r.input}) und {r.fee} Gold → 1 × {names.get(r.output)} ({r.output})</span>
    {removeRecipe&&<button type="button" aria-label={'Rezept '+r.input+' zu '+r.output+' entfernen'} onClick={()=>removeRecipe(recipeStart+i)}>Entfernen</button>}
  </li>)}</ul>}{pageControls('Rezepte blättern',recipeStart,manifest.recipes.length,setRecipePage)}</>
}

export function CustomBuilder({visible,download}:{visible:boolean,download:(manifest:BlueprintV2)=>void}){
  const [manifest,setManifest]=useState<BlueprintV2>({version:2,items:[],recipes:[]})
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('')
  const [input,setInput]=useState(''),[output,setOutput]=useState('')
  if(!visible)return null
  function add(event:FormEvent<HTMLFormElement>,kind:'item'|'recipe'){
    event.preventDefault()
    const form=event.currentTarget,fields=new FormData(form)
    const str=(key:string)=>String(fields.get(key)??'')
    const next=kind==='item'?{...manifest,items:[...manifest.items,{id:str('id'),name:str('name').normalize('NFC'),rarity:str('rarity'),value:Number(str('value'))}]}:
      {...manifest,recipes:[...manifest.recipes,{input,output,quantity:Number(str('quantity')),fee:Number(str('fee'))}]}
    try{
      setManifest(parseBlueprintV2(JSON.stringify(next)));form.reset()
      if(kind==='recipe'){setInput('');setOutput('')}
      setStatus(kind==='item'?'Gegenstand hinzugefügt.':'Rezept hinzugefügt.')
    }catch{setStatus(kind==='item'?'Gegenstand prüfen. Schlüssel müssen eindeutig sein. Namen erlauben Buchstaben, Ziffern, Leerzeichen, Apostrophe und Bindestriche.':'Rezept prüfen. Jedes Material-Erzeugnis-Paar darf nur einmal vorkommen.')}
  }
  async function exportFile(){
    setBusy(true)
    try{
      const response=await fetch('/api/dm/blueprints/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:JSON.stringify(manifest)})})
      if(!response.ok)throw Error()
      download(parseBlueprintV2(await response.text()));setStatus('Bauplan zum Download bereit.')
    }catch{setStatus('Bauplan konnte nicht exportiert werden.')}
    finally{setBusy(false)}
  }
  function removeItem(id:string){
    if(manifest.recipes.some(r=>r.input===id||r.output===id)){setStatus('Entferne zuerst die zugehörigen Rezepte.');return}
    if(input===id)setInput('')
    if(output===id)setOutput('')
    setManifest({...manifest,items:manifest.items.filter(item=>item.id!==id)})
    setStatus('Gegenstand entfernt.')
  }
  const options=manifest.items.map(item=><option key={item.id} value={item.id}>{item.name} ({item.id})</option>)
  return <div className="blueprint-builder"><h4>Bauplan zusammenstellen</h4>
    <form onSubmit={e=>add(e,'item')}><fieldset disabled={busy||manifest.items.length>=512}><legend>Eigener Gegenstand</legend>
      <div className="blueprint-fields">
      <label>Gegenstandsschlüssel<input required name="id" maxLength={64} pattern="[a-z][a-z0-9]*(?:\x2d[a-z0-9]+)*" placeholder="z. B. silber-erz" autoCapitalize="none" spellCheck={false}/></label>
      <label>Name des Gegenstands<input required name="name"/></label>
      <label>Seltenheit<select name="rarity">{Object.entries(rarities).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label>Basiswert in Gold<input name="value" required type="number" min={0} max={99999} defaultValue="0"/></label>
      </div><button>Gegenstand hinzufügen</button>
    </fieldset></form>
    <form onSubmit={e=>add(e,'recipe')}><fieldset disabled={busy||manifest.items.length<2||manifest.recipes.length>=1024}><legend>Optionales Schmiederezept</legend>
      <div className="blueprint-fields">
      <label>Rezeptmaterial<select required value={input} onChange={e=>{setInput(e.target.value);if(output===e.target.value)setOutput('')}}><option value="">Material wählen</option>{options}</select></label>
      <label>Rezepterzeugnis<select required value={output} onChange={e=>setOutput(e.target.value)}><option value="">Erzeugnis wählen</option>{options.filter(option=>option.key!==input)}</select></label>
      <label>Material je Auftrag<input name="quantity" required type="number" min={1} max={99} defaultValue="1"/></label>
      <label>Gebühr je Auftrag<input name="fee" required type="number" min={0} max={999} defaultValue="0"/></label>
      </div><button disabled={!input||!output}>Rezept hinzufügen</button>
    </fieldset></form>
    <CustomPreview manifest={manifest} removeItem={busy?undefined:removeItem} removeRecipe={busy?undefined:i=>{setManifest({...manifest,recipes:manifest.recipes.filter((_,index)=>index!==i)});setStatus('Rezept entfernt.')}}/>
    <button type="button" disabled={busy||!manifest.items.length} onClick={exportFile}>Bauplan herunterladen</button>
    <p role="status">{status}</p>
  </div>
}
