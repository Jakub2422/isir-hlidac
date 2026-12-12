import assert from 'node:assert/strict';
import {runScheduledSync} from './scheduled-sync.mjs';
const config={url:'https://example.test',collectorSecret:'collector'};
const calls=[];
const mock=async(url,options)=>{calls.push({url:String(url),options});return Response.json({complete:true,fetched:2,sources:[{name:'ÚZSVM',ok:true,count:2}]});};
assert.equal((await runScheduledSync(config,mock,()=>{})).length,1);
assert.equal(calls.length,1);
assert.equal(calls[0].url,'https://example.test/api/auctions/sync');
assert.equal(calls[0].options.headers.Authorization,'Bearer collector');
assert.equal(calls[0].options.redirect,'error');
assert.equal(calls[0].options.method,'POST');
await assert.rejects(()=>runScheduledSync(config,async()=>Response.json({busy:true},{status:409}),()=>{}),/incomplete/);
for(const body of [{complete:false},{complete:true,alerts:{pending:true}},{complete:true,persistence:{failed:1}},{complete:true,crawlTracking:{failed:1}},{complete:true,sources:[{name:'ÚZSVM',ok:false}]}]){
 await assert.rejects(()=>runScheduledSync(config,async()=>Response.json(body),()=>{}),/incomplete/);
}
await assert.rejects(()=>runScheduledSync(config,async()=>Response.json({complete:true},{status:207}),()=>{}),/incomplete/);
await assert.rejects(()=>runScheduledSync(config,async()=>new Response('<html>blocked</html>',{status:403}),()=>{}),/invalid JSON/);
await assert.rejects(()=>runScheduledSync({...config,url:'http://example.test'},mock),/HTTPS/);
await assert.rejects(()=>runScheduledSync({...config,collectorSecret:''},mock),/required/);
assert.equal(calls.length,1,'no insolvency or history calls');
console.log('Auction-only scheduled sync regressions passed');
