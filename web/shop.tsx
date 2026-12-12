import type {MerchantTemplate} from '../shared/merchant-template.ts'
import {ArchiveBatch} from './archive-batches.js'
import {useCallback,useEffect,useState,type FormEvent} from 'react'
import {useOrder} from './shop-requests.js'
import {MerchantServices,PlayerServices,type Services,type Holding} from './shop-services.js'

type Item = {id:string,name:string}
type Offer = Item & {description:string,price:number,stock:number,merchant?:string}
type Merchant = Services & {items:Item[],offers:(Offer & {itemId:string,open:boolean})[]}
type Catalogue = Services & {characterId:string,buyerScope:string,gold:number,offers:Offer[]}
type Order =
  | {action:'offer',itemId:string,price:number,stock:number}
  | {action:'close',offerId:string}
  | {characterId:string,buyerScope:string,offerId:string,expectedPrice:number}

async function read<T>(url:string,signal:AbortSignal):Promise<T> {
  const response=await fetch(url,{signal,cache:'no-store'})
  if(!response.ok)throw Error()
  return response.json()
}

function useCatalogue<T>(load:(signal:AbortSignal)=>Promise<T>) {
  const [data,setData]=useState<T>()
  const [error,setError]=useState('')
  const [version,setVersion]=useState(0)
  const refresh=()=>setVersion(n=>n+1)
  useEffect(()=>{
    const controller=new AbortController()
    let working=false
    async function update(){
      if(working)return
      working=true
      try {
        const next=await load(controller.signal)
        if(!controller.signal.aborted){setData(next);setError('')}
      } catch {
        if(!controller.signal.aborted){setData(undefined);setError('Angebote konnten nicht geladen werden.')}
      } finally {working=false}
    }
    void update()
    const timer=window.setInterval(()=>{if(!document.hidden)void update()},2500)
    return ()=>{controller.abort();window.clearInterval(timer)}
  },[load,version])
  return {data,error,refresh}
}

function MerchantLibrary({base,onRelease}:{base:string,onRelease:()=>void}){
  const [merchants,setMerchants]=useState<MerchantTemplate[]>([])
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  const reload=useCallback(async(signal:AbortSignal)=>{
    try{
      const data=await read<{merchants:MerchantTemplate[]}>(base+'/merchant-library',signal)
      if(!signal.aborted)setMerchants(data.merchants)
    }catch{if(!signal.aborted)setStatus('Händlerbibliothek konnte nicht geladen werden.')}
  },[base])
  useEffect(()=>{
    const controller=new AbortController()
    void reload(controller.signal)
    return ()=>controller.abort()
  },[reload])
  async function release(id:string,open:boolean){
    setBusy(true);setStatus('')
    try{
      const response=await fetch(base+'/merchant-library/'+encodeURIComponent(id)+'/release',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({open})
      })
      if(!response.ok)throw Error()
      const result=await response.json() as {open:number,total:number}
      setStatus(open?result.open+' von '+result.total+' Angeboten freigegeben.':'Angebote geschlossen.')
      onRelease()
    }catch{setStatus('Die Freigabe konnte nicht bestätigt werden.')}
    finally{setBusy(false)}
  }
  return <details className="inventory-form">
    <summary>Händlerbibliothek</summary>
    <ArchiveBatch base={base} mode="merchants" onImported={()=>{void reload(new AbortController().signal);onRelease()}}/>
    {merchants.map(merchant=><details key={merchant.id}>
      <summary>{merchant.name} · {merchant.offers.length} Angebote</summary>
      {merchant.services.map((service,index)=><p key={index}>{service}</p>)}
      {merchant.upgrades.length>0&&<><h4>Aufwertungsvorgaben zur manuellen Auswertung</h4>
        <ul>{merchant.upgrades.map((upgrade,index)=><li key={index}>
          Rang {upgrade.fromRank} auf {upgrade.toRank} · {upgrade.feeGold} Gold · {upgrade.materialCount} × {upgrade.materialId}
        </li>)}</ul></>}
      {merchant.groups.map(group=><p key={group.id}>Gemeinsam auf {group.maximum} Käufe begrenzt. Freigabe nach Begegnung {group.afterEncounter}.</p>)}
      {merchant.offers.some(offer=>offer.availability||offer.condition)&&<details><summary>Hinweise zu Angeboten</summary><ul>
        {merchant.offers.filter(offer=>offer.availability||offer.condition).map(offer=><li key={offer.id}>{offer.itemId} · {offer.availability}{offer.condition&&' · '+offer.condition}</li>)}
      </ul></details>}
      {merchant.offers.length>0&&<>
        <button type="button" disabled={busy} onClick={()=>void release(merchant.id,true)}>Verfügbare Angebote freigeben</button>
        <button type="button" disabled={busy} onClick={()=>void release(merchant.id,false)}>Alle Angebote schließen</button>
      </>}
    </details>)}
    <p role="status">{status}</p>
  </details>
}

function MerchantControls({campaign}:{campaign:string}){
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)
  const load=useCallback(async(signal:AbortSignal):Promise<Merchant>=>{
    const [catalogue,market]=await Promise.all([
      read<{items:Item[]}>(base+'/items',signal),read<Services & {offers:Merchant['offers']}>(base+'/shop',signal)
    ])
    return {items:catalogue.items,...market}
  },[base])
  const {data,error,refresh}=useCatalogue(load)
  const create=useOrder<Extract<Order,{action:'offer'}>>(base+'/shop','offer','Angebot eröffnet.',refresh)
  const close=useOrder<Extract<Order,{action:'close'}>>(base+'/shop','close','Angebot geschlossen.',refresh)
  const [itemId,setItemId]=useState(create.pending?.itemId??'')
  const [price,setPrice]=useState(String(create.pending?.price??1))
  const [stock,setStock]=useState(String(create.pending?.stock??1))
  const selected=data?.items.find(item=>item.id===itemId)

  async function open(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!create.pending&&!selected)return
    const success=await create.submit(create.pending??{action:'offer',itemId:selected!.id,price:Number(price),stock:Number(stock)})
    if(success)setItemId('')
  }
  return <section id="dm-shop" className="dm-admin-section" aria-label="Händler">
    <div className="dm-panel-heading"><h3>Händler</h3><button type="button" onClick={refresh}>Angebote aktualisieren</button></div>
    {error&&<p role="alert">{error}</p>}
    <MerchantLibrary base={base} onRelease={refresh}/>
    <form className="inventory-form" onSubmit={open}>
      <fieldset disabled={create.busy||!!create.pending}>
        <label>Handelsware<select required value={selected?.id??''} onChange={e=>setItemId(e.target.value)}>
          <option value="">Gegenstand wählen</option>
          {data?.items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
        </select></label>
        <div className="inventory-recipient">
          <label>Preis in Gold<input type="number" min={1} max={9999} step={1} required value={price} onChange={e=>setPrice(e.target.value)}/></label>
          <label>Angebotsbestand<input type="number" min={1} max={9999} step={1} required value={stock} onChange={e=>setStock(e.target.value)}/></label>
        </div>
      </fieldset>
      <button disabled={create.busy||(!selected&&!create.pending)}>{create.pending?'Angebot erneut bestätigen':'Angebot eröffnen'}</button>
      <p role="status">{create.status}</p>
    </form>
    {data&&<ul className="inventory-stacks">{data.offers.map(offer=><li key={offer.id}>
      <div><strong>{offer.name}</strong><small>{offer.price} Gold · Bestand {offer.stock} · {offer.open?'Offen':'Geschlossen'}</small></div>
      {offer.open&&<button type="button" aria-label={offer.name+' schließen'} disabled={close.busy||!!close.pending}
        onClick={()=>close.submit({action:'close',offerId:offer.id})}>Schließen</button>}
    </li>)}</ul>}
    {close.pending&&<button type="button" disabled={close.busy} onClick={()=>close.submit(close.pending!)}>Schließung erneut bestätigen</button>}
    <p role="status">{close.status}</p>
    {data&&<MerchantServices url={base+'/shop'} items={data.items} data={data} refresh={refresh}/>}
  </section>
}

export function MerchantShop({id}:{id:string}){
  return <MerchantControls key={id} campaign={id}/>
}

function CustomerControls({characterId,holdings,onPurchase}:{characterId:string,holdings:Holding[],onPurchase:()=>void}){
  const load=useCallback(async(signal:AbortSignal)=>{
    const next=await read<Catalogue>('/api/player/shop',signal)
    if(next.characterId!==characterId||typeof next.buyerScope!=='string'||!next.buyerScope)throw Error()
    return next
  },[characterId])
  const {data,error,refresh}=useCatalogue(load)
  return <section className="player-panel" id="handel" tabIndex={-1} aria-label="Händlerangebote"><h3>Händlerangebote</h3>
    {error&&<p role="alert">{error}</p>}
    {data&&<CustomerOrders key={data.characterId+':'+data.buyerScope} data={data} holdings={holdings} refresh={refresh} onPurchase={onPurchase}/>}
  </section>
}

function CustomerOrders({data,holdings,refresh,onPurchase}:{data:Catalogue,holdings:Holding[],refresh:()=>void,onPurchase:()=>void}){
  const {characterId,buyerScope}=data
  const buy=useOrder<Extract<Order,{expectedPrice:number}>>(
    '/api/player/shop/buy',characterId+':'+buyerScope,'Kauf bestätigt.',refresh)
  async function purchase(order:Extract<Order,{expectedPrice:number}>){
    if(order.characterId!==characterId||order.buyerScope!==buyerScope)return
    if(await buy.submit(order))onPurchase()
  }
  return <><p>Verfügbar: {data.gold} Gold</p>
    {data.offers.length?<ul className="inventory-stacks">{data.offers.map(offer=><li key={offer.id}>
      <div><strong>{offer.name}</strong><small>{offer.price} Gold · Bestand {offer.stock}</small>{offer.merchant&&<small>{offer.merchant}</small>}<p>{offer.description}</p></div>
      <button type="button" aria-label={offer.name+' kaufen'} disabled={!!buy.pending||buy.busy||offer.stock<1||offer.price>data.gold}
        onClick={()=>purchase({characterId,buyerScope,offerId:offer.id,expectedPrice:offer.price})}>Kaufen</button>
    </li>)}</ul>:<p>Zurzeit keine offenen Angebote.</p>}
    {buy.pending&&buy.pending.characterId===characterId&&buy.pending.buyerScope===buyerScope&&<button type="button" disabled={buy.busy}
      onClick={()=>purchase(buy.pending!)}>Kauf erneut bestätigen</button>}
    <p role="status">{buy.status}</p>
    <PlayerServices data={data} holdings={holdings} characterId={characterId} buyerScope={buyerScope} gold={data.gold} refresh={refresh} onTrade={onPurchase}/>
  </>
}

export function PlayerShop(props:{characterId:string,holdings:Holding[],onPurchase:()=>void}){
  return <CustomerControls key={props.characterId} {...props}/>
}
