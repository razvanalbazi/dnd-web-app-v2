export function attackHits(roll:number, modifier:number, armor:number):boolean {
  if (roll === 1) return false
  return roll === 20 || roll + modifier >= armor
}
