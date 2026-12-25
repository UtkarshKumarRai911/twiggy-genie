// The Neon fetch entry point forwards requests only to the local Express listener.
import {Pool} from 'pg'
import {createApp} from './app.ts'
import {once} from 'node:events'
const db=new Pool({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:10000})
const server=createApp(db).listen(0,'127.0.0.1')
const ready=once(server,'listening')
export default {async fetch(request:Request){
 await ready
 const a=server.address()
 if(!a||typeof a==='string')return new Response('Unavailable',{status:503})
 const url=new URL(request.url)
 const headers=new Headers(request.headers)
 for(const key of ['connection','content-length','transfer-encoding','host','upgrade','expect','keep-alive','te','accept-encoding'])headers.delete(key)
 const body=request.body?await request.text():undefined
 if(body&&body.length>12288)return new Response('Request too large',{status:413})
 return fetch('http://127.0.0.1:'+a.port+url.pathname+url.search,{method:request.method,headers,body,redirect:'manual',signal:request.signal})
}}
