// Runs once a day (see vercel.json). Refunds orders nobody accepted and finishes anything left half done.
// Vercel sends CRON_SECRET, so nobody else can start it.
import {timingSafeEqual} from 'node:crypto';
import {db,finishRefund,finishRelease,json,live,log,ready,sendEmails,settle} from './_shop.js';

export const config = {maxDuration:60};

export async function GET(request){
  const given = Buffer.from(request.headers.get('authorization')||''), real = Buffer.from('Bearer '+process.env.CRON_SECRET);
  if((process.env.CRON_SECRET||'').length<16 || given.length!==real.length || !timingSafeEqual(given,real)) return json(401,{});
  if(!ready()) return json(503,{});
  const work = await db('shop_daily',{p_live:live()});
  let failed = 0;
  const each = async(ids,run)=>{ for(const id of ids) try{ await run(id); }catch(e){ failed++; log('daily',e); } };
  await each(work.waiting,async id=>settle((await db('shop_order',{p_order:id})).stripe_session));
  await each(work.refunding,finishRefund);
  await each(work.releasing,finishRelease);
  await sendEmails().catch(e=>log('emails',e));
  return json(failed?500:200,{failed});
}
