import {ATMOSPHERE_PROJECTION_SCHEMA_VERSION} from './atmosphere-projection.ts'
import {existsSync} from 'node:fs'
import {isAbsolute,join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {DM_AUTH_SCHEMA_VERSION,rotateBootstrap} from './dm-auth.ts'

process.umask(0o077)
const [dir,confirm]=process.argv.slice(2)
if(!dir||!isAbsolute(dir)||confirm!=='--reset-dm-access')throw Error('Aufruf: npm run studio:recover -- <absoluter Datenordner> --reset-dm-access')
const database=join(dir,'spieltisch.sqlite')
if(!existsSync(database))throw Error('Kein Spielstand am angegebenen Pfad.')
const source=new DatabaseSync(database,{readOnly:true})
try{
  const version=source.prepare('PRAGMA user_version').get()?.user_version
  if(typeof version!=='number'||version<DM_AUTH_SCHEMA_VERSION||version>ATMOSPHERE_PROJECTION_SCHEMA_VERSION)throw Error('Kein unterstütztes DM-Zugangsschema.')
}finally{source.close()}
const db=new DatabaseSync(database)
try{
  db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE;')
  rotateBootstrap(join(dir,'dm-key'))
  db.exec('DELETE FROM sessions; DELETE FROM dm_credential; DELETE FROM dm_attempts; COMMIT;')
  console.log('DM-Zugang zurückgesetzt. Neuen Erststartschlüssel aus der lokalen Datei dm-key verwenden.')
}finally{
  if(db.isTransaction)db.exec('ROLLBACK')
  db.close()
}
