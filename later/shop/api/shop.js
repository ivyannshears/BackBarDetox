// What signed-in people do in the shop that involves Stripe. Everything runs with the person's own sign-in,
// so the database checks who they are and what they may do. The price never comes from the browser.
import {db,finishRefund,finishRelease,json,live,log,ready,sendEmails,stripe,whoIs} from './_shop.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const REASONS = ['sold out','outside area','own shop','too many open','bad address','bad method','bad request','not yet','not possible','not allowed','disputed','payment is being released','nothing to refund'];
const goods = 'txcd_99999999', shipping = 'txcd_92010001'; // Stripe's tax codes

async function checkout(b, signIn, site){
  if(!UUID.test(b.offer)) return json(400,{error:'bad request'});
  const id = await db('start_order',{p_offer:b.offer,p_quantity:b.quantity,p_method:b.method,p_address:b.address},signIn);
  let session;
  try{
    const o = await db('shop_order',{p_order:id});
    if(o.live!==live()) throw new Error('wrong mode');
    const api = stripe(), to = o.method==='pickup' ? o.pickup_to : o.address;
    const line = (name,cents,quantity,code) => ({quantity,price_data:{currency:'usd',unit_amount:cents,tax_behavior:'exclusive',product_data:{name,tax_code:code}}});
    let who = {customer_email:o.customer_email};
    if(o.tax_on){ // Stripe works out sales tax from where the product changes hands
      const c = await api.customers.create({email:o.customer_email,shipping:{name:o.person,address:{line1:to.line1,line2:to.line2||undefined,city:to.city,state:to.state,postal_code:to.zip,country:'US'}}},{idempotencyKey:'customer-'+id});
      who = {customer:c.id};
    }
    session = await api.checkout.sessions.create({
      mode:'payment', payment_method_types:['card'], ...who, client_reference_id:id, metadata:{order:id},
      line_items:[line(o.product,o.item_cents,o.quantity,goods),...(o.fee_cents?[line(o.method==='delivery'?'Local delivery':'Shipping',o.fee_cents,1,shipping)]:[])],
      automatic_tax:{enabled:o.tax_on}, payment_intent_data:{transfer_group:id,metadata:{order:id}},
      expires_at:Math.floor(Date.now()/1000)+31*60,
      success_url:site+'/?order=paid', cancel_url:site+'/?order=cancelled',
    },{idempotencyKey:'checkout-'+id});
    await db('shop_session',{p_order:id,p_session:session.id});
    return json(200,{url:session.url});
  }catch(e){
    // Close the payment page first, so nobody can pay for stock we are about to put back
    if(session) await stripe().checkout.sessions.expire(session.id);
    await db('shop_expired',{p_order:id});
    throw e;
  }
}

// Stripe collects the stylist's bank and tax details on its own pages. We only keep the account's id.
const canBePaid = a => a.capabilities?.transfers==='active' && a.payouts_enabled===true;
async function connect(signIn, site, openForm){
  const user = await whoIs(signIn);
  if(!user) return json(401,{error:'signin'});
  const shop = await db('shop_account',{p_user:user,p_account:null,p_live:null,p_ok:null});
  if(shop?.status!=='approved') return json(400,{error:'not allowed'});
  const api = stripe();
  let account = shop.account && shop.live===live() ? await api.accounts.retrieve(shop.account) : null;
  if(!account){
    if(!openForm) return json(200,{ok:false});
    account = await api.accounts.create({country:'US',email:shop.email,capabilities:{transfers:{requested:true}},
      controller:{fees:{payer:'application'},losses:{payments:'application'},requirement_collection:'stripe',stripe_dashboard:{type:'express'}}},{idempotencyKey:'account-'+user});
  }
  await db('shop_account',{p_user:user,p_account:account.id,p_live:live(),p_ok:canBePaid(account)});
  if(!openForm) return json(200,{ok:canBePaid(account)});
  const url = account.details_submitted && canBePaid(account) ? (await api.accounts.createLoginLink(account.id)).url
    : (await api.accountLinks.create({account:account.id,type:'account_onboarding',refresh_url:site+'/?shop=bank',return_url:site+'/?shop=bank'})).url;
  return json(200,{url});
}

export async function POST(request){
  const signIn = request.headers.get('authorization')||'';
  if(!/^Bearer [\w.-]{20,4000}$/.test(signIn)) return json(401,{error:'signin'});
  let b;
  try{ const text = await request.text(); if(text.length>4000) throw 0; b = JSON.parse(text)||{}; }catch{ return json(400,{error:'bad request'}); }
  if(!ready()) return json(503,{error:'later'});
  const site = live() && process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://'+process.env.VERCEL_PROJECT_PRODUCTION_URL : new URL(request.url).origin;
  try{
    if(b.action==='checkout') return await checkout(b,signIn,site);
    if(b.action==='bank') return await connect(signIn,site,true);
    if(b.action==='bank-check') return await connect(signIn,site,false);
    if(b.action==='mail'){ if(!await whoIs(signIn)) return json(401,{error:'signin'}); await sendEmails(); return json(200,{ok:true}); }
    if(!UUID.test(b.order)) return json(400,{error:'bad request'});
    if(b.action==='decline'||b.action==='refund'){
      await db(b.action==='decline'?'decline_order':'owner_refund',{p_order:b.order},signIn);
      // From here the refund is recorded. If Stripe is slow, the daily check finishes it.
      try{ await finishRefund(b.order); }catch(e){ log('refund',e); return json(202,{ok:false}); }
      await sendEmails().catch(e=>log('emails',e));
      return json(200,{ok:true});
    }
    if(b.action==='release'){
      await db('owner_release',{p_order:b.order},signIn);
      let result;
      try{ result = await finishRelease(b.order); }catch(e){ log('release',e); return json(202,{ok:false}); }
      await sendEmails().catch(e=>log('emails',e));
      return json(200,{ok:result==='released',result});
    }
    return json(400,{error:'bad request'});
  }catch(e){
    if(e.status===401) return json(401,{error:'signin'});
    const known = REASONS.find(r=>e.reason===r);
    if(known) return json(409,{error:known});
    log('shop '+String(b.action).slice(0,12).replace(/\W/g,''),e);
    return json(503,{error:'later'});
  }
}
