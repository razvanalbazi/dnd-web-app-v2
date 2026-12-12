import {useId,useState,type FormEvent} from 'react'
import {useOrder} from './shop-requests.js'

type Item = {id:string,name:string}
export type Holding = {id:string,quantity:number,equipped:boolean}
type Buyback = Item & {itemId:string,price:number,stock:number,open:boolean}
type Recipe = {
  id:string,inputItemId:string,inputName:string,inputQuantity:number,
  outputItemId:string,outputName:string,fee:number,open:boolean
}
export type Services = {buybacks:Buyback[],recipes:Recipe[]}
type BuybackInput = {action:'buyback',itemId:string,price:number,stock:number}
type RecipeInput = {action:'recipe',inputItemId:string,inputQuantity:number,outputItemId:string,fee:number}
type CloseInput = {action:'close-service',offerId:string}
type OpenRecipeInput = {action:'open-recipe',offerId:string}
type Trade = {characterId:string,buyerScope:string,offerId:string,expectedPrice:number}
type MerchantProps = {url:string,items:Item[],data:Services,refresh:()=>void}

function ItemChoice({label,items,value,onChange}:{label:string,items:Item[],value:string,onChange:(id:string)=>void}){
  const id=useId()
  return <div><label htmlFor={id}>{label}</label><select id={id} required value={items.some(i=>i.id===value)?value:''} onChange={event=>onChange(event.target.value)}>
    <option value="">Gegenstand wählen</option>
    {items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
  </select></div>
}

function BuybackForm({url,items,refresh}:Pick<MerchantProps,'url'|'items'|'refresh'>){
  const create=useOrder<BuybackInput>(url,'buyback','Ankauf eröffnet.',refresh)
  const [itemId,setItemId]=useState(create.pending?.itemId??'')
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    if(!create.pending&&!items.some(item=>item.id===itemId))return
    if(await create.submit(create.pending??{action:'buyback',itemId,price:Number(form.get('price')),stock:Number(form.get('stock'))}))setItemId('')
  }
  return <form className="inventory-form" onSubmit={submit}>
    <h4>Ware ankaufen</h4><fieldset disabled={!!create.pending||create.busy}>
      <ItemChoice label="Ankaufsware" items={items} value={itemId} onChange={setItemId}/>
      <div className="inventory-recipient">
        <label>Ankaufspreis in Gold<input required name="price" type="number" min={1} max={9999} step={1} defaultValue={create.pending?.price??1}/></label>
        <label>Ankaufsmenge<input required name="stock" type="number" min={1} max={9999} step={1} defaultValue={create.pending?.stock??1}/></label>
      </div>
    </fieldset>
    <button disabled={create.busy||(!create.pending&&!items.some(item=>item.id===itemId))}>{create.pending?'Ankauf erneut bestätigen':'Ankauf eröffnen'}</button>
    <p role="status">{create.status}</p>
  </form>
}

function RecipeForm({url,items,refresh}:Pick<MerchantProps,'url'|'items'|'refresh'>){
  const create=useOrder<RecipeInput>(url,'recipe','Rezept eröffnet.',refresh)
  const [input,setInput]=useState(create.pending?.inputItemId??'')
  const [output,setOutput]=useState(create.pending?.outputItemId??'')
  const valid=input!==output&&items.some(item=>item.id===input)&&items.some(item=>item.id===output)
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    if(!create.pending&&!valid)return
    if(await create.submit(create.pending??{
      action:'recipe',inputItemId:input,inputQuantity:Number(form.get('quantity')),
      outputItemId:output,fee:Number(form.get('fee'))
    })){setInput('');setOutput('')}
  }
  return <form className="inventory-form" onSubmit={submit}>
    <h4>Schmiederezept</h4><fieldset disabled={!!create.pending||create.busy}>
      <ItemChoice label="Material" items={items} value={input} onChange={setInput}/>
      <div className="inventory-recipient">
        <label>Materialmenge<input required name="quantity" type="number" min={1} max={9999} step={1} defaultValue={create.pending?.inputQuantity??1}/></label>
        <label>Schmiedekosten in Gold<input required name="fee" type="number" min={0} max={9999} step={1} defaultValue={create.pending?.fee??0}/></label>
      </div>
      <ItemChoice label="Erzeugnis" items={items.filter(item=>item.id!==input)} value={output} onChange={setOutput}/>
      <p>Jeder Auftrag erzeugt ein Stück.</p>
    </fieldset>
    <button disabled={create.busy||(!create.pending&&!valid)}>{create.pending?'Rezept erneut bestätigen':'Rezept eröffnen'}</button>
    <p role="status">{create.status}</p>
  </form>
}

export function MerchantServices({url,items,data,refresh}:MerchantProps){
  const close=useOrder<CloseInput>(url,'close-service','Dienst geschlossen.',refresh)
  const open=useOrder<OpenRecipeInput>(url,'open-recipe','Rezept freigegeben.',refresh)
  function closer(id:string,label:string){
    return <button type="button" aria-label={label} disabled={close.busy||!!close.pending}
      onClick={()=>close.submit({action:'close-service',offerId:id})}>Schließen</button>
  }
  return <section aria-label="Ankauf und Schmiede"><h3>Ankauf und Schmiede</h3>
    <div className="inventory-workbench"><BuybackForm url={url} items={items} refresh={refresh}/><RecipeForm url={url} items={items} refresh={refresh}/></div>
    <ul className="inventory-stacks">
      {data.buybacks.map(b=><li key={b.id}><div><strong>{b.name}</strong>
        <small>Ankauf · {b.price} Gold pro Stück · Restmenge {b.stock} · {b.open?'Offen':'Geschlossen'}</small></div>
        {b.open&&closer(b.id,'Ankauf '+b.name+' schließen')}</li>)}
      {data.recipes.map(r=><li key={r.id}><div><strong>{r.outputName}</strong>
        <small>1 Stück aus {r.inputQuantity} × {r.inputName} · Gebühr {r.fee} Gold · {r.open?'Offen':'Geschlossen'}</small></div>
        {r.open?closer(r.id,'Rezept '+r.outputName+' schließen'):
          <button type="button" aria-label={'Rezept '+r.outputName+' freigeben'} disabled={open.busy||!!open.pending}
            onClick={()=>open.submit({action:'open-recipe',offerId:r.id})}>Freigeben</button>}</li>)}
    </ul>
    {close.pending&&<button type="button" disabled={close.busy} onClick={()=>close.submit(close.pending!)}>Dienstschließung erneut bestätigen</button>}
    <p role="status">{close.status}</p>
    {open.pending&&<button type="button" disabled={open.busy} onClick={()=>open.submit(open.pending!)}>Rezeptfreigabe erneut bestätigen</button>}
    <p role="status">{open.status}</p>
  </section>
}

type PlayerProps = {
  data:Services,holdings:Holding[],characterId:string,buyerScope:string,
  gold:number,refresh:()=>void,onTrade:()=>void
}
export function PlayerServices({data,holdings,characterId,buyerScope,gold,refresh,onTrade}:PlayerProps){
  const scope=characterId+':'+buyerScope
  const sell=useOrder<Trade>('/api/player/shop/sell',scope,'Verkauf bestätigt.',refresh)
  const craft=useOrder<Trade>('/api/player/shop/craft',scope,'Schmiedeauftrag bestätigt.',refresh)
  function available(id:string){
    const item=holdings.find(row=>row.id===id)
    return item?Math.max(0,item.quantity-(item.equipped?1:0)):0
  }
  async function act(order:Trade,operation:typeof sell){
    if(order.characterId!==characterId||order.buyerScope!==buyerScope)return
    if(await operation.submit(order))onTrade()
  }
  const locked=!!sell.pending||sell.busy||!!craft.pending||craft.busy
  return <>
    <section className="player-panel" aria-label="Verkaufen"><h3>Verkaufen</h3>
      {data.buybacks.length?<ul className="inventory-stacks">{data.buybacks.map(b=><li key={b.id}>
        <div><strong>{b.name}</strong><small>1 Stück abgeben · Ertrag {b.price} Gold</small>
          <p>Verkaufbar: {available(b.itemId)} · Händler nimmt noch {b.stock} Stück.</p></div>
        <button type="button" aria-label={b.name+' verkaufen'} disabled={locked||available(b.itemId)<1||b.stock<1}
          onClick={()=>act({characterId,buyerScope,offerId:b.id,expectedPrice:b.price},sell)}>Verkaufen</button>
      </li>)}</ul>:<p>Zurzeit keine Ankaufsangebote.</p>}
      {sell.pending&&<button type="button" disabled={sell.busy} onClick={()=>act(sell.pending!,sell)}>Verkauf erneut bestätigen</button>}
      <p role="status">{sell.status}</p>
    </section>
    <section className="player-panel" aria-label="Schmiede"><h3>Schmiede</h3>
      {data.recipes.length?<ul className="inventory-stacks">{data.recipes.map(r=><li key={r.id}>
        <div><strong>{r.outputName}</strong><small>Ertrag: 1 × {r.outputName}</small>
          <p>Kosten: {r.inputQuantity} × {r.inputName} und {r.fee} Gold. Freies Material: {available(r.inputItemId)}.</p></div>
        <button type="button" aria-label={r.outputName+' schmieden'} disabled={locked||available(r.inputItemId)<r.inputQuantity||gold<r.fee}
          onClick={()=>act({characterId,buyerScope,offerId:r.id,expectedPrice:r.fee},craft)}>Schmieden</button>
      </li>)}</ul>:<p>Zurzeit keine offenen Rezepte.</p>}
      {craft.pending&&<button type="button" disabled={craft.busy} onClick={()=>act(craft.pending!,craft)}>Schmieden erneut bestätigen</button>}
      <p role="status">{craft.status}</p>
    </section>
  </>
}
