import type {FastifyReply} from 'fastify'

export function sendImage(res:FastifyReply,row?:{body?:unknown,mime?:unknown}){
  if(!(row?.body instanceof Uint8Array))return res.code(404).send()
  return res.type(row.mime==='image/webp'||row.mime==='image/jpeg'?row.mime:'image/png').header('X-Content-Type-Options','nosniff').header('Cross-Origin-Resource-Policy','same-origin')
    .send(Buffer.from(row.body))
}
