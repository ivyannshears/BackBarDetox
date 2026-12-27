// Stripe's notices: a payment went through, a payment page closed, a refund or a dispute.
// Only notices signed with STRIPE_WEBHOOK_SECRET count. The notice itself is never trusted for amounts:
// settle() asks Stripe again. Any failure answers 500, so Stripe sends the notice again later.
import {db,finishRefund,json,live,log,ready,sendEmails,settle,stripe} from './_shop.js';

export async function POST(request){
  if(!ready()||!process.env.STRIPE_WEBHOOK_SECRET) return json(503,{});
  let event;
  try{ event = await stripe().webhooks.constructEventAsync(await request.text(),request.headers.get('stripe-signature')||'',process.env.STRIPE_WEBHOOK_SECRET); }
  catch{ return json(400,{}); }
  if(event.livemode!==live()) return json(200,{});
  try{
    if(!await db('shop_event_new',{p_event:event.id})) return json(200,{});
    const x = event.data.object, payment = x.payment_intent?.id||x.payment_intent;
    if(event.type.startsWith('checkout.session.')) await settle(x.id);
    else if(event.type==='charge.dispute.created') await db('shop_disputed',{p_payment:payment,p_open:true});
    else if(event.type==='charge.dispute.closed'&&x.status!=='lost') await db('shop_disputed',{p_payment:payment,p_open:false});
    else if(event.type==='charge.refunded'&&x.refunded===true){ // only when all of it went back
      const order = await db('shop_refund_seen',{p_payment:payment});
      if(order) await finishRefund(order);
    }
    await db('shop_event_done',{p_event:event.id});
  }catch(e){ log('notice',e); return json(500,{}); }
  await sendEmails().catch(e=>log('emails',e));
  return json(200,{});
}
