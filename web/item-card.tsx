import type {BlueprintV2} from '../shared/blueprint.ts'

type Rarity=BlueprintV2['items'][number]['rarity']
export const rarities:Record<Rarity,string>={common:'Gewöhnlich',uncommon:'Ungewöhnlich',rare:'Selten'}
export type ItemTraits={rarity?:Rarity,value?:number}

export function ItemCard({item}:{item:ItemTraits & {name:string,description:string,quantity?:number,equipped?:boolean}}){
  return <details className="item-card"><summary aria-label={'Details zu '+item.name}>
    <strong>{item.name}</strong>{item.quantity!==undefined&&<small>Menge {item.quantity}{item.equipped?' · Ausgerüstet':''}</small>}
  </summary>
    <dl><div><dt>Seltenheit</dt><dd>{item.rarity&&rarities[item.rarity]}</dd></div>
      <div><dt>Basiswert</dt><dd>{item.value} Gold</dd></div></dl>
    {item.description&&<p>{item.description}</p>}
  </details>
}
