import {spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {cleanTestEnv,testTempRoot} from './test-environment.ts'

process.umask(0o077)
const root=mkdtempSync(join(testTempRoot,'spieltisch-tests-'))
const token=randomBytes(32).toString('hex')
try{
  writeFileSync(join(root,'.test-run'),process.pid+':'+token,{mode:0o600,flag:'wx'})
  const env={...cleanTestEnv(process.env),SP_TEST_ROOT:root,SP_TEST_TOKEN:token,TMPDIR:root}
  const build=spawnSync('npm',['run','build','--','--outDir',join(root,'web')],{env,stdio:'inherit'})
  if(build.status!==0){process.exitCode=build.status??1}
  else{
    const runner=spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','test',...process.argv.slice(2)],{env,stdio:'inherit'})
    process.exitCode=runner.status??1
  }
}finally{
  rmSync(root,{recursive:true})
}
