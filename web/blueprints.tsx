import {CampaignArchiveCheck} from './campaign-archive.js'
import {CustomBuilder,CustomPreview} from './blueprint-v2.tsx'
import {useEffect,useRef,useState,type ChangeEvent,type FormEvent} from 'react'
import {catalog,MAX_BLUEPRINT_V2_BYTES,parseAnyBlueprint,parseBlueprint,type BlueprintV2,type AnyBlueprint,type Blueprint,type ItemKind} from '../shared/blueprint.ts'

type Recipe=Blueprint['recipes'][number]
type ImportRequest={name:string,source:string,requestId:string}
const pendingKey='spieltisch.content-studio.pending-import.v1'
const kinds=Object.keys(catalog) as ItemKind[]

function readPending():ImportRequest|null{
  try{
    const raw=sessionStorage.getItem(pendingKey)
    if(!raw)return null
    const pending=JSON.parse(raw)
    if(typeof pending.name!=='string'||typeof pending.requestId!=='string'||typeof pending.source!=='string')return null
    if(parseAnyBlueprint(pending.source).version>=3)return null
    return pending
  }catch{return null}
}

function download(blueprint:AnyBlueprint){
  const blob=new Blob([JSON.stringify(blueprint)],{type:'application/json'})
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url;link.download='spieltisch-bauplan-v'+blueprint.version+'.json'
  document.body.append(link);link.click();link.remove()
  window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}

function RecipeText({recipe}:{recipe:Recipe}){
  return <>{recipe.quantity} × {catalog[recipe.input].name} und {recipe.fee} Gold → 1 × {catalog[recipe.output].name}</>
}

function Builder({visible}:{visible:boolean}){
  const [items,setItems]=useState<ItemKind[]>([])
  const [recipes,setRecipes]=useState<Recipe[]>([])
  const [input,setInput]=useState<ItemKind|''>(''),[output,setOutput]=useState<ItemKind|''>('')
  const [quantity,setQuantity]=useState('1'),[fee,setFee]=useState('0')
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('')

  function select(kind:ItemKind,checked:boolean){
    if(!checked&&recipes.some(r=>r.input===kind||r.output===kind)){
      setStatus('Dieser Gegenstand wird in einem Rezept verwendet. Entferne zuerst das Rezept.')
      return
    }
    if(!checked&&input===kind)setInput('')
    if(!checked&&output===kind)setOutput('')
    setItems(prev=>kinds.filter(k=>k===kind?checked:prev.includes(k)))
    setStatus('')
  }
  function add(event:FormEvent){
    event.preventDefault()
    if(!input||!output)return
    try{
      const blueprint=parseBlueprint(JSON.stringify({version:1,items,recipes:[...recipes,{input,output,quantity:Number(quantity),fee:Number(fee)}]}))
      setRecipes(blueprint.recipes);setInput('');setOutput('');setStatus('')
    }catch{setStatus('Rezept prüfen. Material und Erzeugnis müssen verschieden und das Paar eindeutig sein.')}
  }
  async function exportFile(){
    setBusy(true)
    try{
      const source=JSON.stringify({version:1,items,recipes})
      const response=await fetch('/api/dm/blueprints/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source})})
      if(!response.ok)throw Error()
      download(parseBlueprint(await response.text()))
      setStatus('Bauplan zum Download bereit.')
    }catch{setStatus('Bauplan konnte nicht exportiert werden.')}
    finally{setBusy(false)}
  }
  if(!visible)return null
  return <div className="blueprint-builder"><h4>Bauplan zusammenstellen</h4>
    <fieldset disabled={busy}><legend>Gegenstände aus dem Katalog</legend><div className="blueprint-options">{kinds.map(kind=>
      <label key={kind}><input type="checkbox" checked={items.includes(kind)} onChange={e=>select(kind,e.target.checked)}/>{catalog[kind].name}</label>)}</div></fieldset>
    <form onSubmit={add}><fieldset disabled={busy||items.length<2}><legend>Optionales Schmiederezept</legend>
      <div className="blueprint-fields">
        <label>Rezeptmaterial<select required value={input} onChange={e=>{const next=e.target.value as ItemKind;setInput(next);if(output===next)setOutput('')}}>
          <option value="">Material wählen</option>{items.map(k=><option key={k} value={k}>{catalog[k].name}</option>)}
        </select></label>
        <label>Rezepterzeugnis<select required value={output} onChange={e=>setOutput(e.target.value as ItemKind)}>
          <option value="">Erzeugnis wählen</option>{items.filter(k=>k!==input).map(k=><option key={k} value={k}>{catalog[k].name}</option>)}
        </select></label>
        <label>Material je Auftrag<input type="number" required min={1} max={99} step={1} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
        <label>Gebühr je Auftrag<input type="number" required min={0} max={999} step={1} value={fee} onChange={e=>setFee(e.target.value)}/></label>
      </div>
      <button disabled={!input||!output||recipes.length>=12}>Rezept hinzufügen</button>
    </fieldset></form>
    {recipes.length>0&&<ul className="inventory-stacks">{recipes.map(r=><li key={r.input+'/'+r.output}><span><RecipeText recipe={r}/></span>
      <button type="button" disabled={busy} aria-label={'Rezept '+catalog[r.output].name+' aus '+catalog[r.input].name+' entfernen'} onClick={()=>setRecipes(recipes.filter(row=>row!==r))}>Entfernen</button></li>)}</ul>}
    <button type="button" disabled={busy||!items.length} onClick={exportFile}>Bauplan herunterladen</button>
    <p role="status">{status}</p>
  </div>
}

function Importer({onCreated}:{onCreated:(id:string)=>Promise<void>}){
  const [pending,setPending]=useState<ImportRequest|null>(readPending)
  const [source,setSource]=useState<string|null>(pending?.source??null)
  const [preview,setPreview]=useState<Blueprint|BlueprintV2|null>(()=>{const plan=pending?parseAnyBlueprint(pending.source):null;return plan?.version===1||plan?.version===2?plan:null})
  const [name,setName]=useState(pending?.name??'')
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(pending?'Importbestätigung ausstehend.':'')
  const [createdId,setCreatedId]=useState('')
  const generation=useRef(0),sending=useRef(false),fileField=useRef<HTMLInputElement>(null)

  function remember(value:ImportRequest|null){
    setPending(value)
    try{
      if(value)sessionStorage.setItem(pendingKey,JSON.stringify(value))
      else sessionStorage.removeItem(pendingKey)
    }catch{ /* The current tab retains the original request. */ }
  }
  async function readFile(event:ChangeEvent<HTMLInputElement>){
    const seq=++generation.current,file=event.target.files?.[0]
    setPreview(null);setSource(null);setStatus('');setCreatedId('')
    if(!file)return
    try{
      if(file.size>MAX_BLUEPRINT_V2_BYTES)throw Error()
      const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
      const validated=parseAnyBlueprint(raw)
      if(seq!==generation.current)return
      if(validated.version===3||validated.version===4){setStatus('Bauplan V'+validated.version+' über die ZIP-Vorprüfung importieren.');return}
      setSource(raw);setPreview(validated)
    }catch{if(seq===generation.current)setStatus('Ungültige Bauplandatei. Bitte Dateiversion, Gegenstände, Rezeptverweise und Dateigröße prüfen (V1 bis 4 KiB, V2 bis 256 KiB).')}
  }
  async function openCreated(id:string){
    try{await onCreated(id)}
    catch{setStatus('Kampagne angelegt. Erneut öffnen, um sie zu laden.')}
  }
  async function submit(event:FormEvent){
    event.preventDefault()
    if(sending.current||!source||!preview||!name.trim())return
    const ticket=pending??{source,name:name.trim(),requestId:crypto.randomUUID()}
    sending.current=true;setBusy(true);remember(ticket)
    try{
      const response=await fetch('/api/dm/blueprints/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(ticket)})
      if([400,404,409,413,422].includes(response.status)){
        remember(null);setStatus('Import abgelehnt. Bauplan und Kampagnenname prüfen.');return
      }
      if(!response.ok)throw Error()
      const result=await response.json()
      if(typeof result?.id!=='string')throw Error()
      remember(null);setCreatedId(result.id);setSource(null);setPreview(null);setName('')
      if(fileField.current)fileField.current.value=''
      setStatus('Neue Kampagne angelegt.')
      await openCreated(result.id)
    }catch{setStatus('Bestätigung fehlt. Beim erneuten Bestätigen wird derselbe Import geprüft.')}
    finally{sending.current=false;setBusy(false)}
  }
  return <form className="blueprint-import" onSubmit={submit}><h4>Bauplandatei importieren</h4>
    <fieldset disabled={busy||!!pending}><legend>Lokale Datei</legend>
      <label>Bauplandatei<input ref={fileField} type="file" accept="application/json,.json" onChange={readFile}/></label>
    </fieldset>
    {preview&&<section className="blueprint-preview" aria-label="Importvorschau"><h4>Importvorschau</h4>
      <p>Version {preview.version} · {preview.items.length} Gegenstände · {preview.recipes.length} Rezepte</p>
      {preview.version===2?<CustomPreview manifest={preview}/>:<><ul>{preview.items.map(k=><li key={k}>{catalog[k].name}</li>)}</ul>
      {preview.recipes.length>0&&<ul>{preview.recipes.map(r=><li key={r.input+'/'+r.output}><RecipeText recipe={r}/></li>)}</ul>}</>}
    </section>}
    <label>Name der neuen Kampagne<input maxLength={100} required value={name} disabled={busy||!!pending} onChange={e=>setName(e.target.value)}/></label>
    <button disabled={busy||!preview||!name.trim()}>{pending?'Import erneut bestätigen':'Als neue Kampagne anlegen'}</button>
    <p role="status">{status}</p>
    {createdId&&<button type="button" onClick={()=>openCreated(createdId)}>Erstellte Kampagne öffnen</button>}
  </form>
}

function SavedBlueprint({campaign}:{campaign:{id:string,name:string}}){
  const [manifest,setManifest]=useState<AnyBlueprint|null>(null)
  const [error,setError]=useState(false),[attempt,setAttempt]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/dm/campaigns/'+encodeURIComponent(campaign.id)+'/blueprint',{signal:controller.signal,cache:'no-store'}).then(async response=>{
      if(response.status===404)return null
      if(!response.ok)throw Error()
      return parseAnyBlueprint(await response.text())
    }).then(result=>{if(!controller.signal.aborted){setManifest(result);setError(false)}})
      .catch(()=>{if(!controller.signal.aborted){setManifest(null);setError(true)}})
    return ()=>controller.abort()
  },[campaign.id,attempt])
  if(error)return <p role="alert">Kampagnenbauplan konnte nicht geladen werden. <button type="button" onClick={()=>setAttempt(n=>n+1)}>Erneut laden</button></p>
  return manifest?<div><h4>Bauplan von {campaign.name}</h4><button type="button" onClick={()=>download(manifest)}>Gespeicherten Bauplan herunterladen</button></div>:null
}

export function ContentStudio({active,onCreated}:{active?:{id:string,name:string},onCreated:(id:string)=>Promise<void>}){
  const [version,setVersion]=useState('1')
  return <section className="dm-admin-section" id="dm-content-studio" aria-label="Content Studio">
    <h2>Kampagnenbaupläne</h2><div className="blueprint-workbench"><div><label>Bauplanversion<select value={version} onChange={e=>setVersion(e.target.value)}><option value="1">V1 · Standardkatalog</option><option value="2">V2 · Eigene Gegenstände</option></select></label><Builder visible={version==='1'}/><CustomBuilder visible={version==='2'} download={download}/></div><Importer onCreated={onCreated}/></div>
    <CampaignArchiveCheck onCreated={onCreated}/>
    {active&&<SavedBlueprint key={active.id} campaign={active}/>}
  </section>
}
