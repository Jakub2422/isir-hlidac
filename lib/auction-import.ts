import type {AuctionIdentity} from './auction-dedup.ts';
export type Listing={potentialDuplicateIds?:string[];identity?:AuctionIdentity;provenance?:Array<{source:string;url:string}>;auctionId?:string;source:string;title:string;url:string;date:string;published:string;price:string;location:string;msk:boolean;status:string};
const region=/(?:moravskoslezsk|ostrav(?:a|ě|y)|karvin(?:á|é|ou)|havířov|bohumín|orlová|český těšín|frýdek.místek|třinec|opav(?:a|ě)|krnov|bruntál|nový jičín|kopřivnic(?:e|i)|rymařov|rýmařov|příbor|rychvald|komorní lhotka|milíkov|šilheřovic|jablunkov|frenštát|bílovec|fulnek|hlučín|petřvald|dolní lutyn|čeladn|frýdlant nad ostravic)/i;
const property=/(?:nemovit|pozem|parcel|rodinn|dům|domu|byt\b|bytov|budov|stavb|garáž|jednotk|chata|chalup)/i;
function decode(s:string){return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#x[\da-f]+|#\d+);/gi,v=>{const m:Record<string,string>={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' '};if(m[v])return m[v];let n=0;if(/^&#x/i.test(v))n=parseInt(v.slice(3,-1),16);else if(/^&#/.test(v))n=parseInt(v.slice(2,-1),10);return n>0&&n<0x110000?String.fromCodePoint(n):v}).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()}
function safeLink(value:string,base:string){try{const u=new URL(decode(value),base);return u.protocol==='https:'?u.href:''}catch{return ''}}
async function get(url:string,max=1_600_000){const res=await fetch(url,{signal:AbortSignal.timeout(18000),headers:{'Accept':'text/html, application/json, application/rss+xml, */*','User-Agent':'ISIR-Reality-MSK/1.0'}});if(!res.ok)throw Error('HTTP '+res.status);const len=Number(res.headers.get('content-length')||0);if(len>max)throw Error('Příliš velká odpověď');const body=await res.text();if(body.length>max)throw Error('Příliš velká odpověď');return {body,res}}
function unique(a:Listing[]){return [...new Map(a.filter(x=>x.url&&x.title).map(x=>[x.url,x])).values()]}
export async function cevd(msk:boolean):Promise<Listing[]>{
 const pageSize=100,maxPages=25;
 const p=new URLSearchParams({take:String(pageSize),skip:'0',categoryIds:'1',eventStartDateFrom:new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Prague'}),orderBy:'auction.publicationDate desc'});
 if(msk)p.set('regionIds','132');
 type Item={id:number;name:string;status:string;startingBid:number|null;description?:string;auction?:{eventStart?:string;publicationDate?:string;status?:string;number?:string}};
 const items:Item[]=[],seen=new Set<number>();let expectedTotal:number|undefined;
 for(let page=0;page<maxPages;page++){
  p.set('skip',String(page*pageSize));
  const {body}=await get('https://cevd.gov.cz/api/auctions/items?'+p,4_000_000);
  const j=JSON.parse(body) as {items:Item[];total?:number};
  if(!Array.isArray(j.items)||j.items.length>pageSize)throw Error('Neplatná odpověď CEVD');
  if(j.total!==undefined){
   if(!Number.isSafeInteger(j.total)||j.total<0)throw Error('CEVD: neplatný celkový počet');
   if(expectedTotal!==undefined&&j.total!==expectedTotal)throw Error('CEVD: katalog se během stránkování změnil; sběr není úplný');
   expectedTotal=j.total;
  }
  for(const item of j.items){
   if(!Number.isSafeInteger(item.id)||seen.has(item.id))throw Error('CEVD: opakovaná nebo neplatná stránka; sběr není úplný');
   seen.add(item.id);items.push(item);
  }
  if(expectedTotal!==undefined&&items.length>expectedTotal)throw Error('CEVD: nesouhlasí celkový počet');
  const done=expectedTotal!==undefined?items.length===expectedTotal:j.items.length<pageSize;
  if(done)return items.map(x=>({source:'CEVD',title:x.name||'Nemovitost',url:'https://cevd.gov.cz/seznam-drazeb/detail/'+x.id,date:x.auction?.eventStart||'',published:x.auction?.publicationDate||'',price:x.startingBid!=null?`${x.startingBid.toLocaleString('cs-CZ')} Kč`:'',location:x.name||'',msk:msk||region.test((x.name||'')+' '+(x.description||'').slice(0,500)),status:x.status||x.auction?.status||''})).filter(x=>x.status==='Published'&&x.url);
  if(j.items.length<pageSize)throw Error('CEVD: předčasný konec katalogu; sběr není úplný');
 }
 throw Error('CEVD: dosažen limit stránek; sběr není úplný');
}
export async function financial():Promise<Listing[]>{const {body}=await get('https://financnisprava.gov.cz/cs/financni-sprava/drazby-financni-spravy/drazby-prehled?rss=1');if(!/<rss\b/i.test(body))throw Error('Neplatný RSS');const out:Listing[]=[];for(const m of body.matchAll(/<item>([\s\S]*?)<\/item>/gi)){const field=(k:string)=>decode(new RegExp('<'+k+'>([\\s\\S]*?)<\\/'+k+'>','i').exec(m[1])?.[1]||'');const title=field('description'),location=title,url=safeLink(field('link'),'https://financnisprava.gov.cz');if(!property.test(title)||!url.startsWith('https://financnisprava.gov.cz/'))continue;out.push({source:'Finanční správa',title,url,date:field('pubDate'),published:'',price:'',location,msk:region.test(location),status:'Aktuální v RSS'})}return unique(out)}
export async function okdrazby():Promise<Listing[]>{const base='https://okdrazby.cz/';const {body}=await get(base);const a:Listing[]=[];for(const m of body.matchAll(/<a[^>]+class="AuctionsList_auctionName[^"\n]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)){const title=decode(m[2]);if(!property.test(title))continue;const tail=body.slice(m.index,m.index+850);const date=decode(/AuctionsList_auctionExactDateTime[^>]*>(.*?)<\/span>/i.exec(tail)?.[1]||'');const url=safeLink(m[1],base);a.push({source:'OKdražby',title,url,date,published:'',price:'',location:title,msk:region.test(title),status:'Zveřejněno na portálu'})}return unique(a)}
export async function prokonzulta():Promise<Listing[]>{const base='https://www.prokonzulta.cz/nabidky';const {body}=await get(base);const a:Listing[]=[];for(const m of body.matchAll(/<a\s+href="(https:\/\/www\.prokonzulta\.cz\/(?:drazba|aukce|prodej)\/[^" ]+)"[^>]*>[\s\S]{0,1800}?<h3 class="offer-label">([\s\S]*?)<\/h3>/gi)){const title=decode(m[2]),url=safeLink(m[1],base);if(!property.test(title))continue;a.push({source:'Prokonzulta',title,url,date:'',published:'',price:'',location:title,msk:region.test(title),status:'Zveřejněno na portálu'})}if(!a.length)throw Error('Prokonzulta: nelze potvrdit strukturu katalogu ani prázdný výsledek');return unique(a)}
export async function asis():Promise<Listing[]>{const base='https://portal.asis.cz/Katalog/-/1/';const {body}=await get(base);const a:Listing[]=[];for(const m of body.matchAll(/<a\s+href="([.\/]*Majetek\/Detail\/[^" ]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,170}?<p[^>]*>([\s\S]*?)<\/p>/gi)){const title=decode(m[3])||decode(m[2]);const url=safeLink(m[1],base);a.push({source:'ASIS – insolvenční majetek',title,url,date:'',published:'',price:'',location:title,msk:region.test(title),status:'Zveřejněno na portálu'})}return unique(a)}
export async function karvina():Promise<Listing[]>{const base='https://aukce.karvina.cz/';const {body}=await get(base);const a:Listing[]=[];for(const m of body.matchAll(/<div[^>]+class="[^"]*drazbaitem\s+([^"]+)"[\s\S]*?<a href="(https:\/\/aukce\.karvina\.cz\/drazba\/[^" ]+)"[^>]*>\s*<h4>([\s\S]*?)<\/h4>/gi)){if(/ended|ukončen/i.test(m[1]))continue;const title=decode(m[3]),url=safeLink(m[2],base);a.push({source:'Aukce města Karviná',title,url,date:'',published:'',price:'',location:'Karviná',msk:true,status:'Aktivní aukce'})}return unique(a)}
export async function portalDrazeb(msk:boolean):Promise<Listing[]>{
 const base='https://www.portaldrazeb.cz/drazby';
 const {body,res}=await get(base);
 const csrf=/<meta name="csrf-token" content="([^"]+)"/.exec(body)?.[1];
 const cookie=res.headers.get('set-cookie')?.split(';')[0];
 if(!csrf||!cookie)throw Error('Relace portálu není dostupná');
 const pageSize=100,maxPages=10,a:Listing[]=[];
 const seenIds=new Set<string>();
 const filter:Record<string,unknown>={category:[1],sort:'desc',sort_by:'published_at',limit:pageSize,offset:0};
 if(msk)filter.county_item=['Ostrava-město','Karviná','Frýdek-Místek','Opava','Nový Jičín','Bruntál'];
 for(let page=0;page<maxPages;page++){
  filter.offset=page*pageSize;
  const response=await fetch(base+'.json',{method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-TOKEN':csrf,'Cookie':cookie},body:JSON.stringify({filter}),signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw Error('Portál dražeb HTTP '+response.status);
  const raw=await response.text();
  if(raw.length>3_000_000)throw Error('Příliš velká odpověď');
  const j=JSON.parse(raw) as Record<string,unknown>;
  if(!j||typeof j!=='object'||Array.isArray(j))throw Error('Portál dražeb: neplatná odpověď');
  const entries=Object.entries(j).filter(([key])=>/^\d+$/.test(key));
  if(entries.some(([,value])=>!value||typeof value!=='object'))throw Error('Portál dražeb: neplatná nabídka');
  const declared=j['@count'];
  if(declared!==undefined&&(!Number.isSafeInteger(declared)||Number(declared)<0))throw Error('Portál dražeb: neplatný počet');
  if(typeof declared==='number'&&entries.length!==Math.min(pageSize,Math.max(0,declared-page*pageSize)))throw Error('Portál dražeb: neúplná stránka');
  for(const [id] of entries){if(seenIds.has(id))throw Error('Portál dražeb: opakované ID');seenIds.add(id)}
  for(const [,value] of entries){
   const x=value as {item?:{title?:string;category?:{full_path?:string};location_district?:{district_name?:string;county?:{county_name?:string}}};status?:string;link?:string;start_at?:string;published_at?:string;item_price?:number};
   const title=decode(x.item?.title||''),url=safeLink(x.link||'',base),location=x.item?.location_district?.district_name||title;
   if(!x.item?.category?.full_path?.startsWith('/Nemovitosti')||!url||x.status==='finished')continue;
   a.push({source:'Portál dražeb',title,url,date:x.start_at||'',published:x.published_at||'',price:x.item_price?`${x.item_price.toLocaleString('cs-CZ')} Kč`:'',location,msk:msk||x.item?.location_district?.county?.county_name==='Moravskoslezský kraj'||region.test(title),status:x.status||'Aktuální'});
  }
  if(entries.length<pageSize)return unique(a);
 }
 throw Error('Portál dražeb: dosažen limit stránek; katalog může být neúplný')
}
export async function portalElektronickych(msk:boolean):Promise<Listing[]>{const base='https://www.portal-elektronickych-drazeb.cz'+(msk?'/kraj-moravskoslezsky/':'/drazby/');const {body}=await get(base);const a:Listing[]=[];for(const m of body.matchAll(/<div class="drazba-home">[\s\S]{0,700}?<div class="drazba-title"><a href="([^"]+)">([\s\S]*?)<\/a>/gi)){const title=decode(m[2]),url=safeLink(m[1],base);a.push({source:'Portál elektronických dražeb',title,url,date:'',published:'',price:'',location:title,msk:msk||region.test(title),status:'Zveřejněno na portálu'})}return unique(a)}
export async function drazbyProst():Promise<Listing[]>{const base='https://www.drazbyprost.cz/';const {body}=await get(base);const a:Listing[]=[];for(const m of body.matchAll(/<h2[^>]*><a href="(\/\d+-[^" ]+)"[^>]*>([\s\S]*?)<\/a><\/h2>/gi)){const title=decode(m[2]),url=safeLink(m[1],base);if(!property.test(title))continue;a.push({source:'DražbyProst',title,url,date:'',published:'',price:'',location:title,msk:region.test(title),status:'Zveřejněno na portálu'})}return unique(a)}
export async function elektronickeDrazby():Promise<Listing[]>{const base='https://www.elektronickedrazby.cz/';const {body}=await get(base);const a:Listing[]=[];for(const m of body.matchAll(/<div class='a-holder' data-href='(\/view\/\d+)'[\s\S]{0,850}?<h4><strong>([\s\S]*?)<\/strong><\/h4>/gi)){const title=decode(m[2]),url=safeLink(m[1],base);if(!property.test(title))continue;a.push({source:'Elektronické dražby',title,url,date:'',published:'',price:'',location:title,msk:region.test(title),status:'Zveřejněno na portálu'})}return unique(a)}
export async function uzsvm(msk:boolean):Promise<Listing[]>{
 const endpoint='https://www.nabidkamajetku.gov.cz/api/Property/AuctionList';
 const pageSize=100,maxPages=25;
 const districts=['Ostrava-město','Karviná','Frýdek-Místek','Opava','Nový Jičín','Bruntál'];
 const out:Listing[]=[];
 const seen=new Set<number>();
 for(let page=1;page<=maxPages;page++){
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ListType:'all',Page:page,PageSize:pageSize,Order:'PublishedFrom',OrderDesc:'true',CategoryId:0,LocalityId:msk?'r0008':0}),signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw Error('ÚZSVM HTTP '+response.status+' na stránce '+page);
  const raw=await response.text();
  if(raw.length>4_000_000)throw Error('Příliš velká odpověď ÚZSVM');
  const data=JSON.parse(raw) as {Auctions?:Array<{Id:number;Name:string;CategoryName:string;DistrictName?:string;Price?:string;StartDate?:string;UpdatedDate?:string;StatusName?:string}>};
  if(!data||!Array.isArray(data.Auctions))throw Error('Neplatná odpověď ÚZSVM na stránce '+page);
  if(data.Auctions.length>pageSize)throw Error('ÚZSVM: překročen počet položek na stránce '+page);
  for(const x of data.Auctions){
   if(!Number.isSafeInteger(x.Id)||seen.has(x.Id))throw Error('ÚZSVM: neplatné nebo opakované ID na stránce '+page);
   seen.add(x.Id);
   if(!/pozem|stavb|byt|dům|nemovit|garáž|jednotk|budov/i.test(x.CategoryName||''))continue;
   out.push({source:'ÚZSVM – aukce majetku',title:x.Name,url:`https://www.nabidkamajetku.gov.cz/Home/AuctionDetail/${x.Id}`,date:x.StartDate||'',published:x.UpdatedDate||'',price:x.Price?`${x.Price} Kč`:'',location:x.DistrictName||'',msk:districts.includes(x.DistrictName||''),status:x.StatusName||'Aktuální nabídka'});
  }
  if(data.Auctions.length<pageSize)return out;
 }
 throw Error('ÚZSVM: dosažen limit stránek; katalog může být neúplný');
}
export async function insolvencniZamery():Promise<Listing[]>{const base='https://www.portaldrazeb.cz/insolvencni-zamery';const {body}=await get(base,4_000_000);const encoded=/data-intentions="([^"]+)"/.exec(body)?.[1];if(!encoded)throw Error('Seznam záměrů není dostupný');const records=JSON.parse(decode(encoded)) as Array<{title:string;hash:string;status:string;publishedAt:string;monetizationTo?:string;minimumPrice?:number;item:{category?:string;location?:{county?:{name?:string};city?:{name?:string}}}}>;if(!Array.isArray(records))throw Error('Neplatný seznam záměrů');return records.filter(x=>x.item?.category?.startsWith('Nemovitosti')&&x.status!=='finished').map(x=>({source:'Insolvenční záměry',title:x.title,url:safeLink('/insolvencni-zamer/'+x.hash,base),date:x.monetizationTo||'',published:x.publishedAt||'',price:x.minimumPrice?`${x.minimumPrice.toLocaleString('cs-CZ')} Kč`:'',location:x.item.location?.city?.name||x.title,msk:x.item.location?.county?.name==='Moravskoslezský kraj'||region.test(x.title),status:'Záměr ke zpeněžení'}))}
export async function exdrazby(msk:boolean):Promise<Listing[]>{
 const pageSize=100,maxPages=25;
 const filters:Array<{property:string;operator:string;value:string|number}>=[{property:'auction.status',operator:'eq',value:'prepared'}];
 if(msk)filters.push({property:'auctionAddress.region',operator:'eq',value:14});
 const seen=new Set<number>(),items:Listing[]=[];
 for(let page=1;page<=maxPages;page++){
  const params=new URLSearchParams({page:String(page),perPage:String(pageSize),sort:JSON.stringify({property:'auction.timeCreated',direction:'DESC'}),filter:JSON.stringify(filters)});
  const {body}=await get('https://exdrazby.cz/api/web/auction/?'+params,4_000_000);
  const data=JSON.parse(body) as {data:Array<{id:number;title:string;startDt?:string;minimalBid?:number;parentStatus?:string;statusTranslation?:string;auctionCategory?:{parentTitle?:string};auctionAddress?:{city?:string;region?:{name?:string}}}>};
  if(!Array.isArray(data.data)||data.data.length>pageSize)throw Error('Neplatná odpověď exdrazby');
  for(const x of data.data){
   if(!Number.isSafeInteger(x.id)||seen.has(x.id))throw Error('exdrazby: opakovaná nebo neplatná stránka; sběr není úplný');
   seen.add(x.id);
   if(x.parentStatus!=='prepared'||x.auctionCategory?.parentTitle!=='Nemovitosti')continue;
   items.push({source:'exdrazby',title:x.title,url:`https://www.exdrazby.cz/drazba/${x.id}`,date:x.startDt||'',published:'',price:x.minimalBid?`${x.minimalBid.toLocaleString('cs-CZ')} Kč`:'',location:x.auctionAddress?.city||'',msk:x.auctionAddress?.region?.name==='Moravskoslezský kraj',status:x.statusTranslation||'Připravovaná dražba'});
  }
  if(data.data.length<pageSize)return items;
 }
 throw Error('exdrazby: dosažen limit stránek; sběr není úplný');
}
export async function spravaZeleznic():Promise<Listing[]>{
 const base='https://iframe.ipp.spravazeleznic.cz/prodeje-pronajmy/api/iframe/advertisements';
 const {body}=await get(base+'?PaymentType=Sell&pageSize=100',4_000_000);
 if(/<title>\s*Request Rejected\s*<\/title>/i.test(body))throw Error('Správa železnic: server odmítl požadavek (HTTP 200, Request Rejected)');
 const result=JSON.parse(body) as {data:Array<{id:number;name:string;address?:string;region?:string;paymentType?:string;offerType?:string;publishFrom?:string;publishTo?:string;price?:number;showPrice?:boolean}>};
 if(!Array.isArray(result.data))throw Error('Neplatná odpověď Správy železnic');
 const now=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Prague'});
 return result.data.filter(x=>x.paymentType==='Sell'&&!!x.publishFrom&&x.publishFrom.slice(0,10)<=now&&(!x.publishTo||x.publishTo.slice(0,10)>=now)).map(x=>({source:'Správa železnic – prodej',title:x.name,url:`https://www.spravazeleznic.cz/nemovitosti/inzerat?id=${x.id}`,date:x.publishTo||'',published:x.publishFrom||'',price:x.showPrice&&x.price?`${x.price.toLocaleString('cs-CZ')} Kč`:'',location:x.address||'',msk:x.region==='Moravskoslezský kraj',status:x.offerType==='ETender'?'Elektronická aukce':'Výběrové řízení'}));
}
const exekutoriBase='https://www.drazby-exekutori.cz/';

function htmlAttribute(tag:string,name:string){return new RegExp('(?:^|\\s)'+name+'\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27)','i').exec(tag)?.slice(1).find(x=>x!==undefined)||''}

const pragueAuctionClock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function exekutoriDate(label:string){
 const m=/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/.exec(label);
 if(!m)return '';
 const [,day,month,year,hour,minute]=m;
 const pad=(v:string)=>v.padStart(2,'0');
 const local=year+'-'+pad(month)+'-'+pad(day)+' '+pad(hour)+':'+minute;
 const wall=Date.parse(local.replace(' ','T')+':00Z');
 if(!Number.isFinite(wall))return '';
 const matches=[1,2].map(offset=>new Date(wall-offset*3_600_000)).filter(date=>pragueAuctionClock.format(date)===local);
 return matches.length===1?matches[0].toISOString():'';
}

export function parseDrazbyExekutori(body:string){
 const pager=/stránka\s+(\d+)\s+z\s+(\d+)/iu.exec(body);
 const cards=[...body.matchAll(/<table\b[^>]*\bclass=["']tblDrazbaMala["'][^>]*>([\s\S]*?)<\/table>/gi)];
 if(!pager||!cards.length)throw Error('dražby-exekutoři: nelze potvrdit strukturu katalogu');
 const page=Number(pager[1]),pages=Number(pager[2]);
 if(page<1||page>pages)throw Error('dražby-exekutoři: neplatné stránkování');
 const items:Listing[]=[],ids:string[]=[];
 for(const [,card] of cards){
  const anchor=[...card.matchAll(/<a\b[^>]*>/gi)].find(([tag])=>htmlAttribute(tag,'class').split(/\s+/).includes('linkDrazbaMala'))?.[0]||'';
  const href=htmlAttribute(anchor,'href'),id=/^\/(DR\d+)\/[^/]+\/?$/i.exec(href)?.[1]?.toUpperCase();
  const title=decode(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(card)?.[1]||'');
  if(!id||!title||ids.includes(id))throw Error('dražby-exekutoři: neplatná nebo opakovaná karta');
  ids.push(id);
  if(!property.test(title)&&!/\bRD\b/i.test(title))continue;
  const time=/<(?:span|time)\b[^>]*\bid=["']zacatekDrazby["'][^>]*>([\s\S]*?)<\/(?:span|time)>/i.exec(card);
  const label=decode((time?card.slice(0,time.index):'').split(/<p\b[^>]*>/i).at(-1)||'');
  const statusText=decode(/<span\b[^>]*class=["']spanUcZakazana["'][^>]*>([\s\S]*?)<\/span>/i.exec(card)?.[1]||'');
  const status=/zrušen/i.test(statusText)?'Zrušená dražba':/odročen|odložen/i.test(statusText)?'Odročená dražba':/ukončen/i.test(label)?'Ukončená dražba':/probíhá|právě/i.test(label)?'Probíhající dražba':'Připravovaná dražba';
  const price=decode(/nejnižší podání\s*(?:&nbsp;\s*)?<strong\b[^>]*>([\s\S]*?)<\/strong>/i.exec(card)?.[1]||'');
  // The portal lists the municipality in a declined form without a district.
  const heraltice=/(?:^|[^\p{L}])velk(?:é\s+heraltice|ých\s+heraltic(?:ích)?|ými\s+heralticemi|ým\s+heralticím)(?!\p{L})/iu.test(title);
  items.push({source:'dražby-exekutoři',title,url:safeLink(href,exekutoriBase),date:exekutoriDate(decode(time?.[1]||'')),published:'',price,location:heraltice?'Velké Heraltice, okres Opava':title,...(heraltice?{municipality:'Velké Heraltice',district:'Opava',region:'Moravskoslezský kraj'}:{}),msk:heraltice||region.test(title),status});
 }
 return {items,ids,page,pages};
}

export async function drazbyExekutori():Promise<Listing[]>{
 const {body,res}=await get(exekutoriBase);
 const first=parseDrazbyExekutori(body);
 if(first.page!==1)throw Error('dražby-exekutoři: neočekávaná úvodní stránka');
 if(first.pages===1)return first.items;
 // Use the site's ordinary public page-size control rather than reading only
 // the first 10 items from the separate "newly added" view.
 const controls=[...body.matchAll(/<a\b[^>]*>\s*100\s*<\/a>/gi)];
 const target=controls.map(([tag])=>/^javascript:__doPostBack\('([\w$]+)',''\)$/i.exec(decode(htmlAttribute(tag,'href')))?.[1]).find(x=>x?.endsWith('$lbPocetPolozek3'));
 if(!target)throw Error('dražby-exekutoři: chybí ovládání velikosti stránky');
 const form=new URLSearchParams({__EVENTTARGET:target,__EVENTARGUMENT:''});
 for(const [tag] of body.matchAll(/<input\b[^>]*>/gi)){
  const name=htmlAttribute(tag,'name');
  if(/^__(?:VIEWSTATE(?:\d+|FIELDCOUNT|GENERATOR)?|EVENTVALIDATION)$/.test(name))form.set(name,decode(htmlAttribute(tag,'value')));
 }
 if(!form.get('__VIEWSTATE')||!form.get('__EVENTVALIDATION'))throw Error('dražby-exekutoři: chybí stav veřejného formuláře');
 const cookie=res.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const response=await fetch(exekutoriBase,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',...(cookie?{Cookie:cookie}:{})},body:form,signal:AbortSignal.timeout(18000)});
 if(!response.ok)throw Error('dražby-exekutoři HTTP '+response.status);
 const nextBody=await response.text();
 if(nextBody.length>2_500_000)throw Error('dražby-exekutoři: příliš velká odpověď');
 const expanded=parseDrazbyExekutori(nextBody);
 if(expanded.page!==1||expanded.pages!==1||expanded.ids.length<first.ids.length||!first.ids.every(id=>expanded.ids.includes(id)))throw Error('dražby-exekutoři: nelze potvrdit úplný katalog');
 return expanded.items;
}

/** Insolvency administrators' own marketplace: property sale tenders (not necessarily auctions). */
export function parseBurzaSpravcu(body:string):Listing[]{
 const base='https://www.burzaspravcu.cz/kategorie/nemovite-veci/';
 const out:Listing[]=[];
 // Only heading links are titles. Image and "Zobrazit" links share the same URL.
 for(const m of body.matchAll(/<h[23]\b[^>]*>\s*<a\b[^>]*href=["']([^"']*\/inzerat\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/h[23]>/gi)){
  const url=safeLink(m[1],base),title=decode(m[2]);
  if(!url.startsWith('https://www.burzaspravcu.cz/inzerat/')||!title)continue;
  // Do not borrow locality from neighbouring cards or the administrator's address.
  out.push({source:'Burza správců – nemovitosti',title,url,date:'',published:'',price:'',location:title,msk:region.test(title),status:'Nabídka zpeněžení'});
 }
 if(!out.length)throw Error('Burza správců: nelze potvrdit strukturu nebo prázdný katalog');
 return unique(out);
}
export async function burzaSpravcu():Promise<Listing[]>{
 const {body}=await get('https://www.burzaspravcu.cz/kategorie/nemovite-veci/',3_000_000);
 return parseBurzaSpravcu(body);
}

/** Official RSS feed of Exekutorský úřad Ostrava; restrict to real estate. */
export function parseExekutorOstrava(body:string):Listing[]{
 const base='https://www.eurad-ova.cz/sitemap.xml?typ=rss';
 if(!/<rss\b|<rdf:RDF\b/i.test(body))throw Error('Neplatný RSS exekutora Ostrava');
 const out:Listing[]=[];
 for(const m of body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)){
  const field=(name:string)=>decode(new RegExp('<'+name+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+name+'>','i').exec(m[1])?.[1]||'');
  const title=field('title'),description=field('description');
  const url=safeLink(field('link'),base);
  if(!property.test(title+' '+description)||!url.startsWith('https://www.eurad-ova.cz/'))continue;
  out.push({source:'Exekutorský úřad Ostrava',title:title||description.slice(0,120),url,date:'',published:field('pubDate'),price:'',location:title+' '+description.slice(0,150),msk:region.test(title+' '+description),status:/odročen|odrocen|odlož/i.test(title)?'Odročená dražba':/zrušen|zrusen/i.test(title)?'Zrušená dražba':'Zveřejněno exekutorem'});
 }
 return unique(out);
}

export async function exekutorOstrava():Promise<Listing[]>{
 const {body}=await get('https://www.eurad-ova.cz/sitemap.xml?typ=rss',2_000_000);
 return parseExekutorOstrava(body);
}
