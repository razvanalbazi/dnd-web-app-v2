export const MAX_CAMPAIGN_ARCHIVE_BYTES=1024*1024
export const MAX_MEDIA_ARCHIVE_BYTES=6*1024*1024
export const MAX_ITEM_ARTWORK_FILES=32
export type CampaignArchivePreview={archiveVersion:1,sha256:string,ticket:string|null,blueprintVersion:1|2|3|4,items:number,recipes:number,classes?:number,specializations?:number}

export function archiveOrderInput(sha256:string,name:string){
  return JSON.stringify([sha256,name.trim()])
}
