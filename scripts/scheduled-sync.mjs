import {pathToFileURL} from 'node:url';

// Server-side auction collection only. Insolvency/ISIR endpoints are intentionally disabled.
export async function runScheduledSync(config, fetcher=fetch, report=console.log){
 const url=new URL(config.url);
 if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash)throw new Error('SYNC_BASE_URL must be an HTTPS origin');
 if(!config.collectorSecret)throw new Error('COLLECTOR_SECRET is required');
 const path='/api/auctions/sync';
 const startedAt=new Date().toISOString();
 let response;
 try{
  response=await fetcher(new URL(path,url),{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${config.collectorSecret}`,Accept:'application/json'},signal:AbortSignal.timeout(240_000)});
 }catch{throw new Error('Auction collector request failed');}
 let body;
 try{body=await response.json();}catch{throw new Error(`Auction collector returned invalid JSON (HTTP ${response.status})`);}
 const result={path,startedAt,finishedAt:new Date().toISOString(),status:response.status,skipped:body.busy===true||body.skipped===true,complete:body.complete===true,fetched:body.fetched??null,created:body.persistence?.created??null,failedSources:Array.isArray(body.sources)?body.sources.filter(s=>!s.ok).map(s=>s.name):[],alertsPending:body.alerts?.pending===true};
 report(JSON.stringify(result));
 if(!response.ok||response.status===207||result.skipped||!result.complete||result.failedSources.length>0||body.persistence?.failed>0||body.crawlTracking?.failed>0||body.mirror?.failed>0||body.alerts?.failed===true||result.alertsPending)throw new Error(`Auction sync incomplete (HTTP ${response.status}, complete=${result.complete}, failed sources=${result.failedSources.join(',')||'none'})`);
 return [result];
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 runScheduledSync({url:process.env.SYNC_BASE_URL,collectorSecret:process.env.COLLECTOR_SECRET}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
