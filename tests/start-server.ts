import {primaryData,testServerEnv} from './test-environment.ts'

const env=testServerEnv(primaryData(),43172)
for(const name of Object.keys(process.env)){
  if(!Object.hasOwn(env,name))delete process.env[name]
}
Object.assign(process.env,env)
await import('../server/start.ts')
