export type ItemAmounts={
  baseGold:number|null,saleGoldAtRank0:number|null,printedBuyGold:number|null
}
export type ItemRules={
  rarity:string,kind:string,category:string,slot:string|null,stats:{label:string,text:string,value:number|null}[],
  requirements:string[],effect:{title:string,text:string,sourceExecution:string},timing:string[]
}
export type ItemTradeMode='tradable'|'unknown'|'not-tradable'
export type ItemUpgrade=boolean|null|'not-applicable'
export type ItemCardProfile=ItemRules & {
  id:string,name:string,
  prices:ItemAmounts & {offerGold:number|null,status:string,upgradeAllowed:ItemUpgrade,tradeMode?:ItemTradeMode,reference:string,saleCardText:string},
  source:{catalogue:string,legacyId:string,anchor:string}
}
export type OwnedItemProfile=Omit<ItemRules,'effect'> & {effect:{title:string,text:string},prices:ItemAmounts}

function invalid():never{throw Error('Ungültiges Gegenstandsprofil.')}
function object(value:unknown,keys:string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||
    Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k)))invalid()
  return value as Record<string,unknown>
}
function text(value:unknown,max:number,empty=false){
  if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())||
    /[\p{Cf}\p{Cs}]/u.test(value)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(value))invalid()
  return value
}
function lines(value:unknown){
  if(!Array.isArray(value)||value.length>32)invalid()
  return value.map(line=>text(line,2000))
}
function number(value:unknown,min:number){
  if(value===null)return null
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>999999)invalid()
  return value
}
export function sourceItemId(value:unknown):value is string{
  return typeof value==='string'&&/^[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*$/.test(value)&&value.length<=96
}

export function readItemCardProfile(value:unknown):ItemCardProfile{
  const i=object(value,['id','name','rarity','kind','category','slot','stats','requirements','effect','timing','prices','source'])
  if(!sourceItemId(i.id)||!Array.isArray(i.stats)||i.stats.length>32)invalid()
  const effect=object(i.effect,['title','text','sourceExecution'])
  const priceKeys=['baseGold','saleGoldAtRank0','printedBuyGold','offerGold','status','reference','saleCardText']
  for(const key of ['upgradeAllowed','tradeMode']){
    if(i.prices&&typeof i.prices==='object'&&Object.hasOwn(i.prices,key))priceKeys.push(key)
  }
  const prices=object(i.prices,priceKeys)
  const source=object(i.source,['catalogue','legacyId','anchor'])
  const upgrade=prices.upgradeAllowed??null,tradeMode=prices.tradeMode
  if(typeof upgrade!=='boolean'&&upgrade!==null&&upgrade!=='not-applicable')invalid()
  if(tradeMode!==undefined&&tradeMode!=='tradable'&&tradeMode!=='unknown'&&tradeMode!=='not-tradable')invalid()
  const noTradePrice=[prices.printedBuyGold,prices.saleGoldAtRank0,prices.offerGold].every(value=>value===null)
  if((tradeMode==='not-tradable'&&!noTradePrice)||(tradeMode==='tradable'&&noTradePrice))invalid()
  const effectiveTradeMode=tradeMode??(typeof upgrade!=='boolean'&&noTradePrice?'unknown':undefined)
  return {id:i.id,name:text(i.name,100),rarity:text(i.rarity,100),kind:text(i.kind,120),category:text(i.category,120),
    slot:i.slot===null?null:text(i.slot,80),stats:i.stats.map(stat=>{
      const s=object(stat,['label','text','value'])
      return {label:text(s.label,100),text:text(s.text,1000,true),value:number(s.value,-999999)}
    }),
    requirements:lines(i.requirements),effect:{title:text(effect.title,160,true),text:text(effect.text,12000,true),
      sourceExecution:text(effect.sourceExecution,160)},timing:lines(i.timing),
    prices:{baseGold:number(prices.baseGold,0),saleGoldAtRank0:number(prices.saleGoldAtRank0,0),printedBuyGold:number(prices.printedBuyGold,0),
      offerGold:number(prices.offerGold,0),status:text(prices.status,160),upgradeAllowed:upgrade,
      ...(effectiveTradeMode?{tradeMode:effectiveTradeMode}:{}),
      reference:text(prices.reference,500),saleCardText:text(prices.saleCardText,2000,true)},
    source:{catalogue:text(source.catalogue,160),legacyId:text(source.legacyId,160,true),anchor:text(source.anchor,500,true)}}
}

export function ownedItemProfile({rarity,kind,category,slot,stats,requirements,effect,timing,prices}:ItemCardProfile):OwnedItemProfile{
  return {rarity,kind,category,slot,stats,requirements,effect:{title:effect.title,text:effect.text},timing,
    prices:{baseGold:prices.baseGold,saleGoldAtRank0:prices.saleGoldAtRank0,printedBuyGold:prices.printedBuyGold}}
}

export function itemOperationAllowed(card:ItemCardProfile|undefined,operation:'trade'|'craft-input'|'craft-output'){
  if(!card)return true
  const {tradeMode,upgradeAllowed,printedBuyGold,saleGoldAtRank0,offerGold}=card.prices
  if(tradeMode==='unknown'||tradeMode==='not-tradable')return false
  if(typeof upgradeAllowed!=='boolean'&&printedBuyGold===null&&saleGoldAtRank0===null&&offerGold===null)return false
  if(operation!=='craft-input')return true
  if(upgradeAllowed===null||upgradeAllowed==='not-applicable')return false
  return tradeMode!=='tradable'||upgradeAllowed
}
