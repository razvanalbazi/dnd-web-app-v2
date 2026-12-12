import type {ItemAmounts,ItemCardProfile,OwnedItemProfile} from '../shared/blueprint-item.ts'
import type {EquipmentProfile} from '../shared/equipment.ts'
import type {BlueprintV2} from '../shared/blueprint.ts'

type Rarity=BlueprintV2['items'][number]['rarity']
export const rarities:Record<Rarity,string>={common:'Gewöhnlich',uncommon:'Ungewöhnlich',rare:'Selten'}
export type ItemTraits={card?:ItemCardProfile|OwnedItemProfile,rarity?:Rarity,value?:number,equipment?:EquipmentProfile,eligible?:boolean,active?:boolean}
export function hasItemDetails(item:ItemTraits){return !!item.card||!!item.equipment||(!!item.rarity&&item.value!==undefined)}
export function gearBonuses(items:ItemTraits[]){
  const active=items.filter(item=>item.active&&item.equipment)
  return {attack:active.find(item=>item.equipment?.slot==='hand')?.equipment?.bonus??0,
    armor:active.find(item=>item.equipment?.slot==='body')?.equipment?.bonus??0}
}

const amountLabels:Record<keyof ItemAmounts,string>={
  baseGold:'Grundwert',saleGoldAtRank0:'Verkaufswert bei Rang 0',printedBuyGold:'Kaufwert laut Vorlage'
}

function ImportedCard({card}:{card:ItemCardProfile|OwnedItemProfile}){
  const source='source' in card?card:null
  return <>
    <dl>
      <div><dt>Seltenheit</dt><dd>{card.rarity}</dd></div>
      <div><dt>Art</dt><dd>{card.kind}</dd></div>
      <div><dt>Kategorie</dt><dd>{card.category}</dd></div>
      {card.slot&&<div><dt>Slot laut Vorlage</dt><dd>{card.slot}</dd></div>}
      {(Object.keys(amountLabels) as (keyof ItemAmounts)[]).map(key=>card.prices[key]!==null&&
        <div key={key}><dt>{amountLabels[key]}</dt><dd>{card.prices[key]} Gold</dd></div>)}
      {card.stats.map((stat,index)=><div key={index}><dt>{stat.label}</dt><dd>
        {stat.value!==null&&<span>{stat.value}</span>}{stat.text&&<span> {stat.text}</span>}
      </dd></div>)}
      {source&&<>
        {source.prices.offerGold!==null&&<div><dt>Erfasstes Händlerangebot</dt><dd>{source.prices.offerGold} Gold</dd></div>}
        <div><dt>Preisstatus</dt><dd>{source.prices.status}</dd></div>
        {source.prices.tradeMode==='unknown'&&<div><dt>Handel</dt><dd>Ungeklärt · gesperrt</dd></div>}
        {source.prices.tradeMode==='not-tradable'&&<div><dt>Handel</dt><dd>Nicht handelbar</dd></div>}
        <div><dt>Aufwertung laut Vorlage</dt><dd>{source.prices.upgradeAllowed===null?'Keine Angabe':
          source.prices.upgradeAllowed==='not-applicable'?'Nicht anwendbar':source.prices.upgradeAllowed?'Möglich':'Nicht vorgesehen'}</dd></div>
        <div><dt>Quell-ID</dt><dd>{source.id}</dd></div>
        <div><dt>Katalog</dt><dd>{source.source.catalogue}</dd></div>
        {source.source.legacyId&&<div><dt>Frühere ID</dt><dd>{source.source.legacyId}</dd></div>}
        {source.source.anchor&&<div><dt>Fundstelle</dt><dd>{source.source.anchor}</dd></div>}
        <div><dt>Preisreferenz</dt><dd>{source.prices.reference}</dd></div>
        <div><dt>Ausführung laut Vorlage</dt><dd>{source.effect.sourceExecution}</dd></div>
      </>}
    </dl>
    {card.requirements.length>0&&<><h4>Voraussetzungen</h4><ul>{card.requirements.map((line,index)=><li key={index}>{line}</li>)}</ul></>}
    {(card.effect.title||card.effect.text)&&<><h4>{card.effect.title||'Effekt'}</h4>
      <p>Wirkung am Spieltisch manuell auswerten.</p>
      {card.effect.text&&<p className="item-rule-text">{card.effect.text}</p>}</>}
    {card.timing.length>0&&<><h4>Regelhinweise</h4><ul>{card.timing.map((line,index)=><li className="item-rule-text" key={index}>{line}</li>)}</ul></>}
    {source?.prices.saleCardText&&<p className="item-rule-text">{source.prices.saleCardText}</p>}
  </>
}

export function ItemCard({item,image}:{item:ItemTraits & {name:string,description:string,quantity?:number,equipped?:boolean},image?:string}){
  return <details className={image?"item-card item-card-illustrated":"item-card"}><summary aria-label={'Details zu '+item.name}>
    {image&&<img className="item-card-art" src={image} alt={'Bild zu '+item.name} loading="lazy"/>}
    <strong>{item.name}</strong>{item.quantity!==undefined&&<small>Menge {item.quantity}{item.equipped?' · Ausgerüstet':''}</small>}
  </summary>
    <dl>{item.rarity&&<><div><dt>Seltenheit</dt><dd>{item.rarity&&rarities[item.rarity]}</dd></div>
      <div><dt>Basiswert</dt><dd>{item.value} Gold</dd></div></>}
      {item.equipment&&<><div><dt>Slot</dt><dd>{item.equipment.slot==='hand'?'Hand':'Körper'}</dd></div>
      <div><dt>{item.equipment.slot==='hand'?'Waffenbonus':'Rüstungsbonus'}</dt><dd>+{item.equipment.bonus}</dd></div>
      <div><dt>Voraussetzungen</dt><dd>Stufe {item.equipment.minLevel}{item.equipment.attribute?' · '+item.equipment.attribute+' '+item.equipment.minScore:''}</dd></div>
      {item.equipped&&<div><dt>Wirkung</dt><dd>{item.active?'Aktiv':'Inaktiv'}</dd></div>}</>}
    </dl>
    {item.card&&<ImportedCard card={item.card}/>}
    {item.description&&<p>{item.description}</p>}
  </details>
}
