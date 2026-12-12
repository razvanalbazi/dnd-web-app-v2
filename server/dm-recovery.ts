import {randomBytes,randomUUID} from 'node:crypto'
import {existsSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {isAbsolute,join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {migrateDmAuth} from './dm-auth.ts'

process.umask(0o077)
const [dir,confirm]=process.argv.slice(2)
if(!dir||!isAbsolute(dir)||confirm!=='--reset-dm-access')throw Error('Aufruf: npm run studio:recover -- <absoluter Datenordner> --reset-dm-access')
const database=join(dir,'spieltisch.sqlite')
if(!existsSync(database))throw Error('Kein Spielstand am angegebenen Pfad.')
const db=new DatabaseSync(database)
const keyPath=join(dir,'dm-key'),temp=keyPath+'.'+randomUUID()+'.tmp'
try{
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='sessions'").get())throw Error('Kein gültiger Spielstand.')
  migrateDmAuth(db)
  db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE;')
  writeFileSync(temp,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600})
  renameSync(temp,keyPath)
  db.exec('DELETE FROM sessions; DELETE FROM dm_credential; DELETE FROM dm_attempts; COMMIT;')
  console.log('DM-Zugang zurückgesetzt. Neuen Erststartschlüssel aus der lokalen Datei dm-key verwenden.')
}finally{
  if(db.isTransaction)db.exec('ROLLBACK')
  if(existsSync(temp))unlinkSync(temp)
  db.close()
}
