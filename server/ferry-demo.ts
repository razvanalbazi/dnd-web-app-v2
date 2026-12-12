import {randomUUID} from 'node:crypto'
import type {FastifyInstance} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'
import {initialDetails,type SpellAttribute,type Scores} from '../shared/sheet.ts'

const title='Die Fähre am Nebelwehr'
const guide=[
  {title:'Ankunft am Wehr',text:'Die Fähre hängt schräg im Strom. Eine Glocke schlägt unter Wasser. Zeige die vorbereitete Atmosphäre im Bereich Szene erst nach Freigabe. Lege die Miniaturen an ein Ufer und frage jede Figur, weshalb sie übersetzen muss.'},
  {title:'Erkundung und Auftrag',text:'Im NSC-Verzeichnis kennt Mara die Glockenfolge; Tovin hat das lose Sicherungsseil entdeckt. Lasse die Gruppe einen Zeugen befragen oder die gelöste Kette untersuchen. Ein physischer Wurf auf Weisheit oder Stärke gegen 12 gibt den Hinweis sofort. Bei Misserfolg gelingt die Bergung, aber die Glocke weckt den Hüter. Veröffentliche die Quest und auf Wunsch das Fährzeichen-Handout.'},
  {title:'Vorräte verteilen',text:'Öffne Gruppenbeute und Gold. Verteile die Bergeseile und Münzen. Zugewiesene Figuren können bei der Anlegestelle für 2 Gold Kreide kaufen und die sichere Furt markieren. Die Seile können am Tisch zur Rettung einer Figur verwendet werden.'},
  {title:'Begegnung am Kettenrad',text:'Wähle alle Demofiguren in der Begegnung. Als Boss tritt der Wehrhüter an (RK 13, 24 LP bei vier Figuren, 30 LP bei fünf). Initiative physisch auswürfeln. Stelle seine Miniatur ans Kettenrad. Trage bei der Bossphase den Namen „Steigendes Wasser“, die LP-Schwelle 12 (vier Figuren) oder 15 (fünf Figuren) und die RK-Änderung +2 ein. Sobald die Phase auslöst, lege eine Markierung am Kartenrand aus. Falls ein physischer Schadenswurf falsch übertragen wurde, wähle unter DM-Korrektur den Wehrhüter, trage seine tatsächlichen LP ein und begründe die Korrektur mit dem Wurfergebnis. Soll auch die ausgelöste Phase zurückgenommen werden, öffne „Bossphasen“, wähle den inaktiven Zustand und gib den Grund der Phasenkorrektur an. Wer die Glockenfolge nennt und ein Seil befestigt, kann den Kampf auch ohne letzten Treffer beenden.'},
  {title:'Atempause und Überfahrt',text:'Lasse die Figuren ihre Fähigkeit im eigenen Zug einsetzen. Nach der Begegnung können sie am Fährhaus eine kurze Rast einlegen und ihren Fokus zurückerhalten. Beschreibe, wer die Kette löst und wer zuerst übersetzt. Markiere die Quest als erledigt und veröffentliche die neue Fassung ausdrücklich.'},
  {title:'Chronik und nächste Fahrt',text:'Halte unter Chronik fest, wem die Gruppe geholfen hat, was aus dem Hüter wurde und welcher Gegenstand am anderen Ufer fehlt. Schalte den Beamer am Ende auf Schwarzbild. Sichere die Partie im Projektordner mit npm run backup -- .data ~/spieltisch-sicherung.sqlite. Verwende den tatsächlichen Datenordner und eine neue Zieldatei in einem geschützten Ordner.'}
]
type Hero={name:string,role:string,ability:string,attribute:keyof Scores,spell?:SpellAttribute,hp:number}
const heroes:Hero[]=[
  {name:'Jora',role:'Fährwache',ability:'Standhafter Stoß',attribute:'Stärke',hp:18},
  {name:'Enno',role:'Uferkundige',ability:'Schilfruf',attribute:'Weisheit',spell:'Weisheit',hp:14},
  {name:'Siva',role:'Zeichenleserin',ability:'Kreidefunke',attribute:'Intelligenz',spell:'Intelligenz',hp:12},
  {name:'Olin',role:'Seilwart',ability:'Kettenhieb',attribute:'Stärke',hp:16},
  {name:'Lume',role:'Glockensängerin',ability:'Glockenton',attribute:'Charisma',spell:'Charisma',hp:14}
]
function populate(db:DatabaseSync,id:string,size:number){
  db.prepare('INSERT INTO campaigns(id,name) VALUES(?,?)').run(id,title)
  const book=db.prepare('INSERT INTO treasury(campaign,request,action,character,item,quantity) VALUES(?,?,?,?,?,?)')
  book.run(id,randomUUID(),'gold-add',null,null,12+3*size)
  for(const hero of heroes.slice(0,size)){
    const character=randomUUID(),details=initialDetails()
    details.scores[hero.attribute]=16
    details.pools=[{id:'fokus',name:'Fokus',maximum:2,remaining:2,recovery:'short'}]
    details.abilities=[{name:hero.ability,description:'Ein gezielter Angriff am Wehr.',maximum:1,remaining:1,recovery:'short',poolId:'fokus',attackBonus:1,...(hero.spell?{spellAttribute:hero.spell}:{})}]
    db.prepare('INSERT INTO characters(id,campaign,name,hp,archetype,level,max_hp) VALUES(?,?,?,?,?,?,?)').run(character,id,hero.name,hero.hp,hero.role,2,hero.hp)
    db.prepare('INSERT INTO character_details(character,contents) VALUES(?,?)').run(character,JSON.stringify(details))
    book.run(id,randomUUID(),'gold-give',character,null,3)
  }
  const rope=randomUUID(),chalk=randomUUID()
  const item=db.prepare('INSERT INTO items(id,campaign,request,name,description) VALUES(?,?,?,?,?)')
  item.run(rope,id,randomUUID(),'Bergeseil','Ein trockenes Seil vom Fährhaus mit einer Schlaufe am Ende.')
  item.run(chalk,id,randomUUID(),'Fährkreide','Ein Kreidestück zum Markieren der sicheren Furt.')
  book.run(id,randomUUID(),'loot-add',null,rope,2)
  db.prepare('INSERT INTO shop_offers(id,campaign,item,price,stock) VALUES(?,?,?,?,?)').run(randomUUID(),id,chalk,2,size)
  const npc=db.prepare('INSERT INTO npcs(id,campaign,name,role,note,revision) VALUES(?,?,?,?,?,1)')
  npc.run(randomUUID(),id,'Mara','Fährmeisterin','Nur die Spielleitung: Zwei kurze Glockenschläge und ein langer beruhigen den Hüter.')
  npc.run(randomUUID(),id,'Tovin','Stegwart','Die Sicherungskette hat sich unter dem dritten Brett gelöst.')
  db.prepare('INSERT INTO quests(id,campaign,title,body,status,revision) VALUES(?,?,?,?,?,1)').run(randomUUID(),id,'Die Kette der Fähre','Findet die Ursache für den Stillstand und bringt die Fähre ans andere Ufer.','open')
  db.prepare('INSERT INTO scenes(campaign,mode,atmosphere,draft) VALUES(?,?,?,?)').run(id,'atmosphere','Nebel über dem Wehr','Das Kettenrad')
  db.prepare('INSERT INTO handouts(campaign,title,body,revision) VALUES(?,?,?,1)').run(id,'Fährzeichen','Ein eingeritztes Boot liegt zwischen zwei Wellenlinien. Darunter erkennt ihr drei Kerben.')
  db.prepare('INSERT INTO chronicle_entries(id,campaign,request,title,body,created_at) VALUES(?,?,?,?,?,?)').run(randomUUID(),id,randomUUID(),'Die Glocke im Nebel','Bei Tagesanbruch ist die Fähre zum ersten Mal ohne Fahrgäste zurückgekehrt.',Date.now())
}
export function ferryDemo(app:FastifyInstance,db:DatabaseSync){
  if(db.prepare('PRAGMA user_version').get()?.user_version===21){
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare('PRAGMA user_version').get()?.user_version===21)db.exec('CREATE TABLE ferry_demos(request TEXT PRIMARY KEY,party_size INTEGER NOT NULL CHECK(party_size IN (4,5)),campaign TEXT NOT NULL UNIQUE REFERENCES campaigns(id)); PRAGMA user_version=22;')
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  app.get<{Params:{campaign:string}}>('/api/dm/campaigns/:campaign/demo',(req,res)=>{
    if(!db.prepare('SELECT 1 FROM ferry_demos WHERE campaign=?').get(req.params.campaign))return res.code(404).send()
    return {guide}
  })
  app.post<{Body:{requestId:string,partySize:number}}>('/api/dm/demo/ferry',(req,res)=>{
    const b=req.body
    if(!b||typeof b.requestId!=='string'||!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(b.requestId)||
       ![4,5].includes(b.partySize)||Object.keys(b).length!==2)return res.code(400).send()
    db.exec('BEGIN IMMEDIATE')
    try{
      const prior=db.prepare('SELECT campaign,party_size FROM ferry_demos WHERE request=?').get(b.requestId)
      if(prior){
        db.exec('COMMIT')
        return prior.party_size===b.partySize?{id:String(prior.campaign)}:res.code(409).send()
      }
      const id=randomUUID()
      populate(db,id,b.partySize)
      db.prepare('INSERT INTO ferry_demos(request,party_size,campaign) VALUES(?,?,?)').run(b.requestId,b.partySize,id)
      db.exec('COMMIT')
      return {id}
    }catch(error){db.exec('ROLLBACK');throw error}
  })
}
