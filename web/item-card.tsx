import type {EquipmentProfile} from '../shared/equipment.ts'
import type {BlueprintV2} from '../shared/blueprint.ts'

type Rarity=BlueprintV2['items'][number]['rarity']
export const rarities:Record<Rarity,string>={common:'Gewöhnlich',uncommon:'Ungewöhnlich',rare:'Selten'}
export type ItemTraits={rarity?:Rarity,value?:number,equipment?:EquipmentProfile,eligible?:boolean,active?:boolean}
export function hasItemDetails(item:ItemTraits){return !!item.equipment||(!!item.rarity&&item.value!==undefined)}
export function gearBonuses(items:ItemTraits[]){
  const active=items.filter(item=>item.active&&item.equipment)
  return {attack:active.find(item=>item.equipment?.slot==='hand')?.equipment?.bonus??0,
    armor:active.find(item=>item.equipment?.slot==='body')?.equipment?.bonus??0}
}

export function ItemCard({item}:{item:ItemTraits & {name:string,description:string,quantity?:number,equipped?:boolean}}){
  return <details className="item-card"><summary aria-label={'Details zu '+item.name}>
    <strong>{item.name}</strong>{item.quantity!==undefined&&<small>Menge {item.quantity}{item.equipped?' · Ausgerüstet':''}</small>}
  </summary>
    <dl>{item.rarity&&<><div><dt>Seltenheit</dt><dd>{item.rarity&&rarities[item.rarity]}</dd></div>
      <div><dt>Basiswert</dt><dd>{item.value} Gold</dd></div></>}
      {item.equipment&&<><div><dt>Slot</dt><dd>{item.equipment.slot==='hand'?'Hand':'Körper'}</dd></div>
      <div><dt>{item.equipment.slot==='hand'?'Waffenbonus':'Rüstungsbonus'}</dt><dd>+{item.equipment.bonus}</dd></div>
      <div><dt>Voraussetzungen</dt><dd>Stufe {item.equipment.minLevel}{item.equipment.attribute?' · '+item.equipment.attribute+' '+item.equipment.minScore:''}</dd></div>
      {item.equipped&&<div><dt>Wirkung</dt><dd>{item.active?'Aktiv':'Inaktiv'}</dd></div>}</>}
    </dl>
    {item.description&&<p>{item.description}</p>}
  </details>
}
