export const MAX_CAMPAIGN_ARCHIVE_BYTES=1024*1024
export type CampaignArchivePreview={archiveVersion:1,sha256:string,ticket:string|null,blueprintVersion:1|2|3,items:number,recipes:number}

export function archiveOrderInput(sha256:string,name:string){
  return JSON.stringify([sha256,name.trim()])
}
