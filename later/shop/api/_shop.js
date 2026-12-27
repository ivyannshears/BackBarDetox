// Shared by the shop helpers. Vercel does not serve files that start with an underscore.
// The database decides what is allowed and what everything costs. Stripe moves the money. This only connects the two.
// Secrets, in Vercel's settings only: STRIPE_SECRET_KEY, SHOP_PASSWORD, RESEND_API_KEY, EMAIL_FROM.
// Never log names, addresses, emails or secrets.
import Stripe from 'stripe';

const SUPABASE = 'https://zjvdyufogdyldcdnpema.supabase.co';
const PUBLIC_KEY = 'sb_publishable_jr1Ih3eMuYPr_OXn0ax7-Q_bia858oW'; // the same public key index.html uses

export const ready = () => !!process.env.STRIPE_SECRET_KEY && !!process.env.SHOP_PASSWORD;
export const live = () => /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY||'');
export const stripe = () => new Stripe(process.env.STRIPE_SECRET_KEY,{timeout:15000,maxNetworkRetries:1,httpClient:Stripe.createFetchHttpClient()});
export const json = (status, body) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export const log = (what,e) => console.error(what+' failed:', e?.code||e?.type||e?.status||e?.name);

// Runs a database function: as the signed-in person when given their sign-in, otherwise as the helper.
export async function db(name, args, signIn){
  const reply = await fetch(`${SUPABASE}/rest/v1/rpc/${name}`,{
    method:'POST', signal:AbortSignal.timeout(8000),
    headers:{apikey:PUBLIC_KEY,'Content-Type':'application/json',...(signIn?{authorization:signIn}:{})},
    body:JSON.stringify(signIn?args:{p_password:process.env.SHOP_PASSWORD,...args}),
  });
  const text = await reply.text();
  if(!reply.ok){
    const e = new Error('database'); e.status = reply.status;
    try{ e.reason = JSON.parse(text).message; }catch{}
    throw e;
  }
  return text ? JSON.parse(text) : null;
}
export async function whoIs(signIn){
  const reply = await fetch(SUPABASE+'/auth/v1/user',{headers:{apikey:PUBLIC_KEY,authorization:signIn},signal:AbortSignal.timeout(8000)});
  return reply.ok ? (await reply.json()).id : null;
}

// Asks Stripe what really happened to a payment page, then tells the database.
// Safe to run any number of times.
export async function settle(sessionId){
  const s = await stripe().checkout.sessions.retrieve(sessionId,{expand:['payment_intent']});
  const order = s.metadata?.order;
  if(!order || s.livemode!==live()) return;
  if(s.status==='expired') return db('shop_expired',{p_order:order});
  if(s.status!=='complete' || s.payment_status!=='paid' || s.currency!=='usd') return;
  const charge = s.payment_intent.latest_charge;
  const result = await db('shop_paid',{p_order:order,p_session:s.id,p_payment:s.payment_intent.id,p_charge:charge?.id||charge,
    p_subtotal:s.amount_subtotal,p_tax:s.total_details?.amount_tax||0,p_total:s.amount_total,p_live:s.livemode});
  if(result==='refund') await finishRefund(order);
}

// Finishes a refund the database has already started. Checks Stripe first, so it can't refund twice.
export async function finishRefund(id){
  const o = await db('shop_order',{p_order:id});
  if(o?.status!=='refunding' || o.live!==live()) return;
  const api = stripe();
  const {data} = await api.refunds.list({payment_intent:o.stripe_payment,limit:100});
  const back = data.filter(r=>r.status!=='failed'&&r.status!=='canceled').reduce((sum,r)=>sum+r.amount,0);
  const {amount_received:paid} = await api.paymentIntents.retrieve(o.stripe_payment);
  if(back<paid) await api.refunds.create({payment_intent:o.stripe_payment,amount:paid-back},{idempotencyKey:`refund-${id}-${data.length}`});
  // If the stylist was already paid, take that back. Their account may be empty, so record what is still owed.
  let result = null;
  if(o.payout==='released'){
    result = 'taken_back';
    if(o.stripe_transfer){
      const t = await api.transfers.retrieve(o.stripe_transfer);
      if(t.amount_reversed<t.amount){
        try{ await api.transfers.createReversal(t.id,{amount:t.amount-t.amount_reversed},{idempotencyKey:`reverse-${id}`}); }
        catch(e){ if(e.type!=='StripeInvalidRequestError') throw e; result = 'owed'; }
      }
    }
  }
  await db('shop_refunded',{p_order:id,p_back:result});
}

// Pays the stylist for an order the owner has released. Looks for an earlier try first, so it can't pay twice.
// Returns 'released' or 'failed'. Throws when the answer isn't known yet; the daily check finds out.
export async function finishRelease(id){
  const o = await db('shop_order',{p_order:id});
  if(o?.payout!=='releasing') return o?.payout;
  if(o.live!==live()) throw new Error('wrong mode');
  let transfer = null;
  if(o.payout_cents>0){
    const api = stripe();
    transfer = (await api.transfers.list({transfer_group:id,limit:1})).data[0];
    if(!transfer){
      try{
        if(!o.shop_account || o.shop_live!==o.live){ await db('shop_release_failed',{p_order:id}); return 'failed'; }
        transfer = await api.transfers.create({amount:o.payout_cents,currency:'usd',destination:o.shop_account,source_transaction:o.stripe_charge,transfer_group:id},
          {idempotencyKey:`release-${id}-${o.payout_tries}`});
      }catch(e){
        if(e.type!=='StripeInvalidRequestError' && e.type!=='StripePermissionError') throw e;
        log('payout',e); await db('shop_release_failed',{p_order:id}); return 'failed';
      }
    }
  }
  await db('shop_released',{p_order:id,p_transfer:transfer?.id||null});
  return 'released';
}

// Plain emails with fixed words. They link to the app instead of including anyone's details.
const SITE = 'https://back-bar-detox.vercel.app';
const HOW = {pickup:'pickup',delivery:'delivery',shipping:'shipping'};
const EMAILS = {
  new_order:m=>['New paid order',`You have a new order: ${m.quantity} x ${m.product}, for ${HOW[m.method]}. It is already paid. Please accept or decline it within 2 days, or the customer is refunded.`],
  paid:m=>['Your order is paid',`Thank you. We told the stylist about your order: ${m.quantity} x ${m.product}. If they can't fill it, you get a full refund.`],
  accepted:m=>['Your order was accepted',`The stylist accepted your order: ${m.product}.${m.method==='shipping'?'':' Open My Portal to see your code. Only give it to the stylist when you have the product in your hand.'}`],
  ready:m=>[m.method==='pickup'?'Your order is ready for pickup':'Your order is on its way',`${m.product} is ${m.method==='pickup'?'ready for pickup':'on its way'}. Open My Portal for the details.`],
  refunded:m=>['Your order was refunded',`Your payment for ${m.product} was refunded in full. Banks usually take 5 to 10 days to show it.`],
  refunded_shop:m=>['An order was refunded',`The customer was refunded for ${m.product}. Please don't hand it over. Open My Portal for the details.`],
  released:m=>['You have been paid',`Your payment for ${m.product} is on its way to your bank through Stripe.`],
  problem:m=>['A problem with an order',`Someone reported a problem with an order for ${m.product}. Open My Portal to read it.`],
  late:m=>['An order is late',`An order for ${m.product} was accepted 7 days ago and is not done. Open My Portal to check on it.`],
  disputed:m=>['A customer disputed a payment',`The bank is looking into the payment for ${m.product}. Reply to it in your Stripe dashboard. The stylist's payment is on hold.`],
  shop:()=>['A stylist wants to open a shop','Open My Portal to check their license and approve them.'],
  shop_approved:()=>['Your shop is approved','Open My Portal to connect your bank account and list your first product.'],
  shop_rejected:()=>['About your shop',"We couldn't approve your shop with the details you sent. You can correct them in My Portal and try again."],
};
export async function sendEmails(){
  if(!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return;
  for(const m of await db('shop_next_emails',{})){
    const make = EMAILS[m.kind];
    if(!make || !m.to) continue;
    try{
      const [subject,text] = make(m);
      const reply = await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(8000),
        headers:{authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'email-'+m.id},
        body:JSON.stringify({from:process.env.EMAIL_FROM,to:[m.to],subject:'BackBar Detox: '+subject,text:`${text}${m.order?`\n\nOrder ${m.order}`:''}\n\n${SITE}`})});
      if(!reply.ok) throw Object.assign(new Error('email'),{status:reply.status});
      await db('shop_email_sent',{p_id:m.id});
    }catch(e){ log('email',e); } // stays in the queue and is tried again
  }
}
