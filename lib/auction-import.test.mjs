import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cevd,exdrazby,portalDrazeb,prokonzulta,uzsvm,parseBurzaSpravcu,parseExekutorOstrava} from './auction-import.ts';
import {toPersistableObservation} from './auction-observation.ts';
const html=readFileSync(new URL('./fixtures/burza-spravcu.html',import.meta.url),'utf8');
const burza=parseBurzaSpravcu(html);
assert.equal(burza.length,30);
assert.equal(burza.filter(x=>x.msk).length,4);
assert.ok(burza.every(x=>x.title!=='Zobrazit'));
const card='<h2><a href="/inzerat/brno/">Rodinný dům Brno</a></h2><a href="/inzerat/brno/">Zobrazit</a>';
assert.equal(parseBurzaSpravcu(card+'<p>Správce Ostrava</p>')[0].msk,false);
assert.equal(parseBurzaSpravcu(card+card).length,1);
assert.throws(()=>parseBurzaSpravcu('<html>Maintenance</html>'),/strukturu/);
const ostrava=parseExekutorOstrava(readFileSync(new URL('./fixtures/exekutor-ostrava.xml',import.meta.url),'utf8'));
assert.equal(ostrava.length,4);
assert.ok(ostrava.every(x=>!x.msk)); // Office address does not establish the property's location.
assert.equal(toPersistableObservation(ostrava.find(x=>/odročen/.test(x.title))).status,'postponed');
assert.throws(()=>parseExekutorOstrava('<html>Error</html>'),/RSS/);
for(const x of [...burza,...ostrava]){
 const p=toPersistableObservation(x);
 assert.ok(p?.sourceCode);assert.ok(p.canonicalKey);assert.equal(p.sourceUrl,x.url.replace(/\/$/,''));
 assert.equal(p.title,x.title);assert.equal(p.rawData.msk,x.msk);
}
console.log('collector regression: real Burza (30) and Ostrava (4), titles, region, status, normalization passed');

// The live CEVD API reports total before filtering Published items. Traverse
// every raw page, including a full page containing only unpublished entries.
const originalFetch=globalThis.fetch;
const item=id=>({id,name:'Pozemek Ostrava '+id,status:'Published',startingBid:0,auction:{}});
const page=Array.from({length:100},(_,i)=>item(i+1));
async function collect(pages,msk=false){
 const requests=[];
 globalThis.fetch=async input=>{
  const url=new URL(input);requests.push(url);
  const response=pages[requests.length-1];
  if(response instanceof Error)throw response;
  assert.ok(response,'Unexpected additional CEVD request');
  return Response.json(response);
 };
 try{return {items:await cevd(msk),requests};}finally{globalThis.fetch=originalFetch;}
}
const paginated=await collect([{total:149,items:page},{total:149,items:Array.from({length:49},(_,i)=>item(i+101))}]);
assert.equal(paginated.items.length,149);
assert.deepEqual(paginated.requests.map(u=>u.searchParams.get('skip')),['0','100']);
assert.ok(paginated.requests.every(u=>u.searchParams.get('categoryIds')==='1'));
assert.equal(paginated.items.at(-1).url,'https://cevd.gov.cz/seznam-drazeb/detail/149');
const regional=await collect([{total:101,items:page.map(x=>({...x,status:'Draft'}))},{total:101,items:[item(101)]}],true);
assert.equal(regional.items.length,1);
assert.ok(regional.requests.every(u=>u.searchParams.get('regionIds')==='132'));
assert.deepEqual((await collect([{total:0,items:[]}])).items,[]);
assert.equal((await collect([{items:page},{items:[item(101)]}])).items.length,101);
assert.equal((await collect([{total:100,items:page}])).requests.length,1);
await assert.rejects(()=>collect([{total:149,items:page},{total:149,items:page.slice(0,49)}]),/opakovaná/);
await assert.rejects(()=>collect([{total:149,items:page},{total:149,items:[]}]),/předčasný/);
await assert.rejects(()=>collect([{total:149,items:page},{total:150,items:[item(101)]}]),/změnil/);
await assert.rejects(()=>collect([{items:page},new Error('HTTP 503')]),/HTTP 503/);
await assert.rejects(()=>collect([{total:1,items:{}}]),/Neplatná/);
const overLimit=Array.from({length:25},(_,p)=>({total:2501,items:page.map(x=>item(p*100+x.id))}));
await assert.rejects(()=>collect(overLimit),/limit stránek/);
console.log('CEVD pagination: 149 items, region, raw status pages, exact boundary, empty, unknown total and incomplete/error cases passed');

const exItem=id=>({id,title:'Pozemek Ostrava '+id,parentStatus:'prepared',auctionCategory:{parentTitle:'Nemovitosti'},auctionAddress:{city:'Ostrava',region:{name:'Moravskoslezský kraj'}}});
async function collectEx(pages){
 const requests=[];globalThis.fetch=async input=>{
  const url=new URL(input);requests.push(url);
  const response=pages[requests.length-1];
  if(response instanceof Error)throw response;
  assert.ok(response,'Unexpected exdrazby request');
  return Response.json(response);
 };
 try{return {items:await exdrazby(true),requests};}finally{globalThis.fetch=originalFetch;}
}
const exFirst=Array.from({length:100},(_,i)=>exItem(i+1));
const exResult=await collectEx([{data:exFirst},{data:[exItem(101)]}]);
assert.equal(exResult.items.length,101);
assert.deepEqual(exResult.requests.map(u=>u.searchParams.get('page')),['1','2']);
assert.ok(exResult.requests.every(u=>u.searchParams.get('perPage')==='100'));
assert.equal(exResult.items.at(-1).url,'https://www.exdrazby.cz/drazba/101');
assert.deepEqual((await collectEx([{data:[]}])).items,[]);
await assert.rejects(()=>collectEx([{data:exFirst},{data:[exItem(1)]}]),/opakovaná/);
await assert.rejects(()=>collectEx([{data:exFirst},{data:{}}]),/Neplatná/);
await assert.rejects(()=>collectEx([{data:exFirst},new Error('HTTP 503')]),/HTTP 503/);
const exLimit=Array.from({length:25},(_,p)=>({data:exFirst.map(x=>exItem(p*100+x.id))}));
await assert.rejects(()=>collectEx(exLimit),/limit stránek/);
console.log('exdrazby pagination: multiple pages, empty, duplicate, malformed, source error and cap passed');

const portalOriginalFetch=globalThis.fetch;
async function collectPortal(pages){
 let calls=0;
 globalThis.fetch=async(input)=>{
  const url=String(input);
  if(!url.endsWith('.json'))return new Response('<meta name="csrf-token" content="token">',{headers:{'set-cookie':'session=abc; Path=/'}});
  const page=pages[calls++];
  assert.ok(page,'Unexpected portal request');
  return Response.json(page);
 };
 try{return {items:await portalDrazeb(true),calls};}finally{globalThis.fetch=portalOriginalFetch;}
}
const portalItem=(id)=>({item:{title:'Byt Ostrava '+id,category:{full_path:'/Nemovitosti/Byty'},location_district:{district_name:'Ostrava-město',county:{county_name:'Moravskoslezský kraj'}}},link:'https://www.portaldrazeb.cz/drazba/'+id,status:'prepared'});
const portalPage=(start,count,total)=>Object.fromEntries([['@count',total],...Array.from({length:count},(_,i)=>[String(start+i),portalItem(start+i)])]);
assert.equal((await collectPortal([portalPage(1,0,0)])).items.length,0);
const portalTwo=await collectPortal([portalPage(1,100,101),portalPage(101,1,101)]);
assert.equal(portalTwo.items.length,101);
assert.equal(portalTwo.calls,2);
await assert.rejects(()=>collectPortal([portalPage(1,100,101),portalPage(101,0,101)]),/neúplná stránka/);
await assert.rejects(()=>collectPortal([portalPage(1,100,200),portalPage(1,100,200)]),/opakované ID/);
await assert.rejects(()=>collectPortal(Array.from({length:10},(_,i)=>portalPage(i*100+1,100,1100))),/limit stránek/);
console.log('Portál dražeb: empty, pagination, missing records, duplicate IDs and cap passed');

// Prokonzulta must not report a successful empty catalogue when its markup changes.
const previousProkonzultaFetch=globalThis.fetch;
async function parseProkonzultaFixture(html){
 globalThis.fetch=async()=>new Response(html,{status:200,headers:{'content-type':'text/html'}});
 try{return await prokonzulta();}finally{globalThis.fetch=previousProkonzultaFetch;}
}
await assert.rejects(()=>parseProkonzultaFixture('<html><body>Changed catalogue markup</body></html>'),/Prokonzulta: nelze potvrdit/);
const prokonzultaCard='<a href="https://www.prokonzulta.cz/drazba/123"><h3 class="offer-label">Rodinný dům Ostrava</h3></a>';
assert.equal((await parseProkonzultaFixture(prokonzultaCard)).length,1);
console.log('Prokonzulta: changed markup fails closed; valid property listing passes');

// ÚZSVM must fetch every page and fail on duplicate records or a page cap.
const oldUzsvmFetch=globalThis.fetch;
async function collectUzsvm(pages){
 let calls=0;
 globalThis.fetch=async(_url,options)=>{
  const request=JSON.parse(options.body);
  assert.equal(request.Page,calls+1);
  const data=pages[calls++];
  assert.ok(data,'Unexpected ÚZSVM page');
  return Response.json({Auctions:data});
 };
 try{return {items:await uzsvm(true),calls};}finally{globalThis.fetch=oldUzsvmFetch;}
}
const uzsvmItem=(id)=>({Id:id,Name:'Pozemek Ostrava '+id,CategoryName:'Pozemky',DistrictName:'Ostrava-město'});
const uzsvmPages=[Array.from({length:100},(_,i)=>uzsvmItem(i+1)),[uzsvmItem(101)]];
const uzsvmResult=await collectUzsvm(uzsvmPages);
assert.equal(uzsvmResult.items.length,101);
assert.equal(uzsvmResult.calls,2);
await assert.rejects(()=>collectUzsvm([uzsvmPages[0],[uzsvmItem(1)]]),/opakované ID/);
await assert.rejects(()=>collectUzsvm(Array.from({length:25},(_,page)=>Array.from({length:100},(_,i)=>uzsvmItem(page*100+i+1)))),/limit stránek/);
console.log('ÚZSVM: multi-page, duplicate ID and page cap checks passed');
