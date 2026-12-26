import { getCountries, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import type {Prisma} from '@prisma/client';
import type {Item} from './sources';

const regionNames=new Intl.DisplayNames(['en'],{type:'region'})
const regions=new Map<string,CountryCode>([['uk','GB'],['usa','US'],['england','GB']])
for(const code of getCountries()){
 regions.set(code.toLowerCase(),code)
 regions.set((regionNames.of(code)||code).toLowerCase(),code)
}
export function canonicalPhone(value:string, country?:string|null){
 const digits=value.trim().replace(/[\s().-]/g,'').replace(/^00/,'+')
 if(!/^\+?\d{7,15}$/.test(digits))return ''
 const region=regions.get(country?.trim().toLowerCase()||'')
 const parsed=parsePhoneNumberFromString(digits,region)
 if(parsed?.isPossible())return parsed.number
 return digits.startsWith('+')?digits:(region||'local')+':'+digits
}
type Details=NonNullable<Item['record']>
export function keys(r:Details={},fallback?:string|null){
 const emails=[r.primaryEmail,...r.secondaryEmails??[]].map(e=>e?.trim().toLowerCase()).filter((v):v is string=>!!v&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
 const phones=[r.primaryPhone,...r.secondaryPhones??[]].map(p=>p?canonicalPhone(p,r.country||fallback):'').filter(Boolean)
 return {emails:new Set(emails),phones:new Set(phones)}
}
export function sameContact(r:Details,other:Details){
 const a=keys(r,other.country),b=keys(other,r.country)
 for(const v of a.emails)if(b.emails.has(v))return 'email' as const
 for(const v of a.phones)if(b.phones.has(v))return 'phone' as const
}
export function duplicateInQueue(item:Item,items:Item[],skip=-1):Item['duplicate']{
 for(const [i,prior] of items.entries()){
 if(i===skip||prior.decision||!prior.collectedAt)continue
 const reason=item.placeId&&item.placeId===prior.placeId?'place ID':sameContact(item.record??{},prior.record??{})
 if(reason)return {reason,name:prior.record?.name||prior.maps?.label||'Pending business'}
 }
}
type Db=Pick<Prisma.TransactionClient,'collectionJob'|'business'>
export async function findDuplicate(db:Db,jobId:string,items:Item[],index:number,item:Item):Promise<Item['duplicate']>{
 const r=item.record??{}
 const {emails,phones}=keys(r)
 if(!emails.size&&!phones.size&&!item.placeId)return
 const local=duplicateInQueue(item,items,index)
 if(local)return local
 // Local MySQL may have legacy, formatted numbers. Read bounded projections,
 // including secondary contacts, and compare canonical values in the same region.
 let cursor:string|undefined
 for(;;){
 const rows=await db.business.findMany({
 where:{deletedAt:null,...cursor?{id:{gt:cursor}}:{},OR:[
 ...(item.placeId?[{placeId:item.placeId}]:[]),
 ...(emails.size?[{primaryEmail:{in:[...emails]}},{contacts:{some:{value:{in:[...emails]}}}}]:[]),
 ...(phones.size?[{primaryPhone:{not:null}},{contacts:{some:{type:{in:['PHONE' as const,'SUPPORT_PHONE' as const]}}}}]:[])
 ]},
 select:{id:true,name:true,country:true,placeId:true,primaryPhone:true,primaryEmail:true,contacts:{select:{type:true,value:true}}},
 orderBy:{id:'asc'},take:250})
 for(const row of rows){
 const reason=item.placeId&&item.placeId===row.placeId?'place ID':sameContact(r,{
 ...row,secondaryEmails:row.contacts.filter(c=>c.type.endsWith('EMAIL')).map(c=>c.value),
 secondaryPhones:row.contacts.filter(c=>c.type.endsWith('PHONE')).map(c=>c.value)})
 if(reason)return {reason,name:row.name}
 }
 if(rows.length<250)break
 cursor=rows[rows.length-1].id
 }
 const active=await db.collectionJob.findMany({where:{id:{not:jobId},status:{in:['COLLECT','PAUSED','REVIEW','FAILED']}},select:{queue:true}})
 for(const job of active){
 const pending=duplicateInQueue(item,job.queue as Item[])
 if(pending)return pending
 }
}
export function markDuplicate(item:Item,duplicate:NonNullable<Item['duplicate']>){
 item.duplicate=duplicate
 item.decision='duplicate'
 item.collectedAt=new Date().toISOString()
 delete item.refreshMaps
}
