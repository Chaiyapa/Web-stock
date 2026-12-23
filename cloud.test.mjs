import assert from 'node:assert/strict';
import { ForgeCloudClient } from './cloud.js';
const storage = {getItem:()=>null, setItem:()=>{}, removeItem:()=>{}};
let row=null;
const account='00000000-0000-0000-0000-000000000001';
let loseResponse=false;
function response(body,status=200){return {ok:status<400,status,json:async()=>body}}
const mock=async(url,opts)=>{
  if(url.includes('/auth/v1/token')) return response({user:{id:account},access_token:'test-token',refresh_token:'refresh',expires_in:3600});
  assert.equal(opts.headers.Authorization,'Bearer test-token');
  if(opts.method==='POST'){if(row)return response({message:'duplicate'},409);row=JSON.parse(opts.body);return response([structuredClone(row)])}
  if(opts.method==='PATCH'){
    const rev=Number(new URL(url).searchParams.get('revision').slice(3));
    if(rev!==row.revision)return response([]);
    row={...row,...JSON.parse(opts.body)};
    if(loseResponse){loseResponse=false;throw new Error('network response lost')}
    return response([structuredClone(row)]);
  }
  return response(row?[structuredClone(row)]:[]);
};
const nativeLikeFetch=async function(url,opts){assert.equal(this,globalThis,'fetch must have correct global receiver');return mock(url,opts)};
const a=new ForgeCloudClient('https://example.supabase.co','sb_publishable_test',storage,nativeLikeFetch);
const b=new ForgeCloudClient('https://example.supabase.co','sb_publishable_test',storage,mock);
await a.login('admin@example.com','not-real');await b.login('admin@example.com','not-real');
assert.equal(await a.read(),null);
const first=await a.initialize({inventory:{qty:10},requests:[]});
assert.equal(first.revision,1);
const cached=await b.read();assert.equal(cached.payload.inventory.qty,10);
const second=await a.save({inventory:{qty:7},requests:[]},1);
assert.equal(second.revision,2);
await assert.rejects(b.save({inventory:{qty:4},requests:[]},cached.revision),/แก้จากเครื่องอื่น/);
assert.equal((await b.read()).payload.inventory.qty,7);
loseResponse=true;
const third=await a.save({inventory:{qty:6},requests:[]},2);
assert.equal(third.revision,3);assert.equal(third.payload.inventory.qty,6);
assert.equal(new ForgeCloudClient('https://example.supabase.co','sb_secret_test',storage,mock).configured,false);
console.log('PASS bound fetch receiver, login, initialization, shared read, revision conflict, lost response recovery, secret key rejection');
