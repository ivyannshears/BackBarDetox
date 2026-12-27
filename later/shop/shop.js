// ── BUYING ─────────────────────────────────────────────────
// Screens for customers, stylists and the owner. This page never decides a price or a payment:
// database/shop.sql works out every amount and checks who is asking, and api/shop.js talks to Stripe.
// The customer always pays first. If this file doesn't load, the rest of the app still works.
const SHOP={offers:[],product:null,mine:null};
const SHOP_LATER="Buying isn't available right now. Please try again later.";
const SHOP_SAYS={
  'sold out':'Sorry, this just sold out.', 'outside area':"The stylist doesn't deliver to that ZIP code.", 'own shop':"You can't buy from your own shop.",
  'too many open':'You have several unpaid orders open. They close by themselves in about half an hour.', 'bad address':'Please fill in your name and full address.',
  'bad method':"The stylist doesn't offer that any more.", 'bad request':'Please check what you typed.', 'bad zip':'Please type 5-digit ZIP codes with commas between them.',
  'pick a way':'Choose at least one: pickup, delivery or shipping.', 'tracking needed':'Please type the tracking number.', 'not yet':"This can't be released yet.",
  'not possible':"That isn't possible any more. The page may be out of date.", 'too late':"This can't be reported here any more.", 'say more':'Please say a little more.',
  'disputed':'The bank is deciding this one, so it can\'t be refunded here. Answer it in Stripe.', 'payment is being released':'The payment is being released right now. Try again in a few minutes.',
  'not approved':'Your shop has to be approved first.', 'not allowed':'Please sign in again with your two-step code.', 'locked':'Too many wrong codes. We need to unlock this order.', 'signin':'Please sign in again.',
};
const WAYS={pickup:'Pickup',delivery:'Local delivery',shipping:'Shipping'};
const money=cents=>'$'+(cents/100).toFixed(2);
const centsOf=id=>{const v=valueOf(id).replace(/^\$/,''); return /^\d{1,4}(\.\d{1,2})?$/.test(v)?Math.round(v*100):null;};
const shopDay=d=>new Date(d).toLocaleDateString('en-US',{month:'short',day:'numeric'});
const shopError=e=>SHOP_SAYS[e?.message]||SHOP_LATER;
const shopStatus=(msg,kind)=>{showPortalStatus('shop-status',msg,kind); document.getElementById('shop-status').scrollIntoView({block:'nearest'});};
function forgetShop(){SHOP.offers=[];SHOP.product=null;SHOP.mine=null;}
function brandShown(key){return esc(Object.values(KNOWN).find(k=>k.displayName&&compactBrandKey(k.displayName)===key)?.displayName||key);}

async function callShop(body){
  const {data}=await DB.auth.getSession(), token=data?.session?.access_token;
  if(!token) throw new Error('signin');
  const res=await fetch('/api/shop',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
  const answer=await res.json();
  if(!res.ok) throw new Error(answer.error);
  return answer;
}
// Only ever sends people to Stripe's own pages
function goToStripe(url){
  if(!/^https:\/\/(checkout|connect)\.stripe\.com\//.test(url||'')) throw new Error('later');
  location.href=url;
}
const sendMail=()=>callShop({action:'mail'}).catch(()=>{}); // the daily check sends anything missed
function openShopForm(title,sub,html){
  document.getElementById('shop-title').textContent=title;
  document.getElementById('shop-sub').textContent=sub;
  document.getElementById('shop-body').innerHTML=html;
  document.getElementById('shop-status').style.display='none';
  openPortalModal('shop-modal');
}
// Runs one button press: no double taps, and says what went wrong
async function shopDo(button,work,after=loadShopDash){
  if(button.disabled) return;
  button.disabled=true;
  try{await work(); await after();}
  catch(e){button.closest('#shop-modal')?shopStatus(shopError(e),'error'):alert(shopError(e));}
  finally{button.disabled=false;}
}

// ── On a product's page ──
async function showOffers(p){
  if(!DB) return;
  try{
    const [offers,mine]=await Promise.all([ask(DB.rpc('product_offers',{p_product:p.id})),CURRENT_USER?ask(DB.rpc('my_shop')):null]);
    const box=document.getElementById('offers-box');
    if(!box||PRODUCTS.open!==p.id) return;
    SHOP.offers=offers; SHOP.product=p; SHOP.mine=mine;
    const ways=o=>[o.pickup&&'Pickup',o.delivery!=null&&'Local delivery '+money(o.delivery),o.shipping!=null&&'Shipping '+money(o.shipping)].filter(Boolean).join(' · ');
    box.innerHTML=(offers.length?`<div class="product-part">Buy from a stylist</div>${offers.map((o,i)=>`<button class="product-row" onclick="openOrder(${i})">${money(o.price)} · ${esc(o.shop)}<small>${esc([o.city,o.state].filter(Boolean).join(', '))} · ${ways(o)}</small></button>`).join('')}`:'')
      +(mine?.status==='approved'&&p.label.complete?`<button class="product-row" onclick="openSell(SHOP.product.id,[SHOP.product.name,SHOP.product.size].filter(Boolean).join(', '))">🏷️ Sell this product</button>`:'');
  }catch(e){} // the ingredients still show
}
async function openOrder(i){
  const o=SHOP.offers[i], p=SHOP.product;
  if(!await requireUser()){openAuthModal(); showPortalStatus('auth-status','Please sign in or create an account to buy. Then open the product again.','error'); return;}
  const ways=[o.pickup&&'pickup',o.delivery!=null&&'delivery',o.shipping!=null&&'shipping'].filter(Boolean);
  openShopForm(p.name,[p.brand,p.shade,p.size].filter(Boolean).join(' · ')+' · from '+o.shop,`
    <div class="portal-field"><label for="order-way">How do you want it?</label><select id="order-way" onchange="orderTotal(${i})">${ways.map(w=>`<option value="${w}">${WAYS[w]}${w==='pickup'?', '+esc([o.city,o.state].filter(Boolean).join(', ')):' '+money(o[w])}</option>`).join('')}</select></div>
    <div class="portal-field"><label for="order-many">How many?</label><select id="order-many" onchange="orderTotal(${i})">${Array.from({length:o.most},(_,n)=>`<option>${n+1}</option>`).join('')}</select></div>
    ${field('order-person','Your name','',80)}
    <div id="order-address">${field('order-line1','Street address','',100)}${field('order-line2','Apartment (optional)','',100)}${field('order-city','City','',60)}${stateField('order-state','')}${field('order-zip','ZIP code','',5)}</div>
    <div class="check-note" id="order-total"></div>
    <p class="portal-help">You pay now, on Stripe's secure page. Any sales tax is shown there before you pay. If the stylist can't fill your order, you get a full refund. See <a href="/returns.html" target="_blank">Returns</a> and <a href="/terms.html" target="_blank">Terms</a>.</p>
    <div class="portal-actions"><button class="portal-submit" onclick="payOrder(this,${i})">Continue to payment</button></div>`);
  orderTotal(i);
}
const STATES='AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const stateField=(id,value)=>`<div class="portal-field"><label for="${id}">State</label><select id="${id}"><option value="">Choose</option>${STATES.map(s=>`<option${s===value?' selected':''}>${s}</option>`).join('')}</select></div>`;
function orderTotal(i){
  const o=SHOP.offers[i], way=valueOf('order-way'), many=Number(valueOf('order-many')), fee=way==='pickup'?0:o[way];
  document.getElementById('order-address').hidden=way==='pickup';
  document.getElementById('order-total').innerHTML=`${many} × ${money(o.price)}${fee?`<br>${WAYS[way]}: ${money(fee)}`:''}<br><strong>Total before tax: ${money(o.price*many+fee)}</strong>`
    +(way==='pickup'?'<br>You get the pickup address once the stylist accepts.':way==='delivery'?`<br>Delivers to: ${esc(o.zips.join(', '))}`:'');
}
function payOrder(button,i){
  const o=SHOP.offers[i], way=valueOf('order-way'), at=id=>way==='pickup'?'':valueOf('order-'+id);
  const address={person:valueOf('order-person'),line1:at('line1'),line2:at('line2'),city:at('city'),state:at('state'),zip:at('zip')};
  if(address.person.length<2||(way!=='pickup'&&!(address.line1&&address.city&&address.state&&/^\d{5}$/.test(address.zip)))){shopStatus(SHOP_SAYS['bad address'],'error'); return;}
  if(way==='delivery'&&!o.zips.includes(address.zip)){shopStatus(SHOP_SAYS['outside area'],'error'); return;}
  shopStatus('Opening the payment page…');
  return shopDo(button,async()=>goToStripe((await callShop({action:'checkout',offer:o.id,quantity:Number(valueOf('order-many')),method:way,address})).url),()=>{});
}
// Coming back from Stripe
async function shopReturn(){
  const q=new URLSearchParams(location.search), order=q.get('order'), bank=q.get('shop')==='bank';
  if(!order&&!bank) return;
  history.replaceState(null,'',location.pathname);
  if(bank) await callShop({action:'bank-check'}).catch(()=>{});
  await openDashboard();
  const note=order==='paid'?'Thank you. Your payment can take a minute to show below.':order==='cancelled'?'You left before paying, so nothing was charged.':'';
  if(note) document.getElementById('shop-dash').insertAdjacentHTML('afterbegin',`<div class="check-note" role="status">${note}</div>`);
}

// ── In My Portal ── each part loads alone, so one failing can't blank the others
async function loadShopDash(){
  const box=document.getElementById('shop-dash');
  if(!document.getElementById('shop-orders')) box.innerHTML='<div id="shop-orders"></div><div id="shop-mine"></div><div id="shop-owner"></div>';
  const part=async(id,name,draw)=>{
    const spot=document.getElementById(id);
    try{const data=await ask(DB.rpc(name)); if(spot) spot.innerHTML=draw(data);}
    catch(e){if(spot) spot.innerHTML=['PGRST202','42501'].includes(e?.code)?'':'<div class="check-note">Part of the shop could not be loaded. Please try again.</div>';}
  };
  await Promise.all([part('shop-orders','my_orders',drawOrders),part('shop-mine','my_shop',drawShop),part('shop-owner','owner_shop',drawOwner)]);
}
const act=(name,id,text,strong)=>`<button class="${strong?'portal-submit':'portal-muted'}" data-id="${esc(id)}" onclick="${name}(this,this.dataset.id)">${text}</button>`;
const actions=list=>list.some(Boolean)?`<div class="portal-actions">${list.filter(Boolean).join('')}</div>`:'';
const orderHead=o=>`<strong>${brandShown(o.brand_key)} ${esc(o.product)}</strong> × ${o.quantity}<br>${WAYS[o.method]} · Order ${esc(o.id.slice(0,8))}`;
function orderState(o){
  return {awaiting:'Not paid yet',paid:'Paid. Waiting for the stylist to accept',accepted:'Accepted. Being prepared',
    ready:{pickup:'Ready for pickup',delivery:'On its way',shipping:'Shipped'}[o.method],done:'Done',refunding:'Refund on its way',refunded:'Refunded in full'}[o.status]||'';
}
function drawOrders(orders){
  return orders.length?`<div class="product-part">My orders</div>`+orders.map(o=>`<div class="activity-item">${orderHead(o)} · ${esc(o.shop)}<br><strong>${orderState(o)}</strong>${o.total!=null?` · ${money(o.total)}`:''}
    ${o.reason?`<br>${esc(o.reason)}`:''}${o.tracking?`<br>Tracking number: ${esc(o.tracking)}`:''}${o.pickup?`<br>Pick up at: ${esc(o.pickup)}`:''}
    ${o.code?`<br>Your code: <strong>${esc(o.code)}</strong>. Give it to the stylist only when the product is in your hand.`:''}${o.problem?'<br>You reported a problem. We are looking into it.':''}
    ${actions([o.method==='shipping'&&o.status==='ready'&&act('gotOrder',o.id,'I got it'),o.can_report&&act('openProblem',o.id,"There's a problem")])}</div>`).join(''):'';
}
const gotOrder=(b,id)=>shopDo(b,()=>ask(DB.rpc('got_order',{p_order:id})));
function openProblem(b,id){
  openShopForm("There's a problem",'Order '+id.slice(0,8),`<div class="portal-field"><label for="problem-text">What went wrong?</label><textarea id="problem-text" maxlength="500"></textarea></div>
    <p class="portal-help">We hold the payment while we look into it. Please don't include health details.</p>
    <div class="portal-actions">${act('sendProblem',id,'Send',true)}</div>`);
}
const sendProblem=(b,id)=>shopDo(b,async()=>{await ask(DB.rpc('report_order',{p_order:id,p_text:valueOf('problem-text')})); sendMail();},openDashboard);

// ── Stylists ──
function drawShop(s){
  SHOP.mine=s;
  if(!s) return `<button class="product-row" onclick="openApply()">🛍️ Sell sealed products<small>For licensed stylists. We approve each shop.</small></button>`;
  const head=`<div class="product-part">My shop: ${esc(s.name)}</div>`;
  if(s.status==='waiting') return head+'<div class="check-note">Waiting for approval. We check every license by hand.</div>';
  if(s.status==='rejected') return head+`<div class="check-note">Not approved.</div><button class="product-row" onclick="openApply()">Correct my details and try again</button>`;
  const pay={none:'You are paid after it is done and the 7-day wait is over',releasing:'Payment on its way',released:'Paid to you',failed:'Payment is being sorted out',taken_back:'Payment returned',owed:'Refunded. This is taken off your next payment'};
  return head+(s.status==='paused'?'<div class="check-note">Your shop is paused, so nothing new can be bought. Please finish your open orders.</div>':'')
    +(s.owed?`<div class="check-note">${money(s.owed)} from refunded orders will be taken off your next payments.</div>`:'')
    +(s.payouts_ok?'':'<div class="check-note">Connect your bank account before anyone can buy from you.</div>')
    +`<button class="product-row" onclick="openBank(this)">🏦 ${s.payouts_ok?'My payments on Stripe':'Connect my bank account'}<small>Stripe keeps your bank and tax details. We never see them.</small></button>
    <button class="product-row" onclick="openPickup()">📍 Pickup address<small>${s.pickup_address?esc(s.pickup_address+', '+s.pickup_city):'Not set, so pickup is off'}</small></button>`
    +s.offers.map((o,i)=>`<button class="product-row" onclick="editOffer(${i})">${brandShown(o.brand_key)} ${esc(o.product)}<small>You get ${money(o.pay)} · Customer pays ${o.price==null?'(not set yet)':money(o.price)} · ${o.stock} left${o.paused?' · Paused by us':o.active?'':' · Off'}</small></button>`).join('')
    +'<p class="portal-help">To list a product, open it on its brand card and tap Sell this product.</p>'
    +(s.orders.length?'<div class="product-part">Orders to fill</div>':'')
    +s.orders.map(o=>`<div class="activity-item">${orderHead(o)}<br><strong>${o.status==='paid'?'New. Please accept or decline within 2 days':orderState(o)}</strong> · You get ${money(o.pay)}
      ${o.person?`<br>For: ${esc(o.person)}`:''}${o.address?`<br>${esc([o.address.line1,o.address.line2,o.address.city,o.address.state+' '+o.address.zip].filter(Boolean).join(', '))}`:''}${o.tracking?`<br>Tracking: ${esc(o.tracking)}`:''}
      ${o.problem?`<br>Problem reported: ${esc(o.problem)}`:''}${o.status==='done'||o.payout!=='none'?`<br>${pay[o.payout]}`:''}
      ${o.status==='accepted'&&o.method==='shipping'?field('track-'+o.id,'Tracking number','',40):''}${(o.status==='accepted'||o.status==='ready')&&o.method!=='shipping'?field('code-'+o.id,"Customer's 6-digit code",'',6):''}
      ${actions([o.status==='paid'&&act('acceptOrder',o.id,'Accept',true),
        o.status==='accepted'&&act('readyOrder',o.id,{pickup:'Ready for pickup',delivery:"I'm on my way",shipping:'Mark as shipped'}[o.method],o.method==='shipping'),
        (o.status==='accepted'||o.status==='ready')&&o.method!=='shipping'&&act('finishOrder',o.id,'Handed over',true),
        (o.status==='paid'||o.status==='accepted')&&act('declineOrder',o.id,"I can't fill this"),o.status==='done'&&!(o.problem||'').includes('came back')&&act('returnedOrder',o.id,'It was returned to me')])}</div>`).join('');
}
function openApply(){
  openShopForm('Sell sealed products','We check your license, then approve your shop.',`${field('apply-name','Shop or salon name','',60)}${field('apply-person','Your full name','',80)}${field('apply-license','License number','',40)}${stateField('apply-state','')}
    <p class="portal-help">Customers pay us first. You fill the order, and we pay you after it's done. By applying you agree to the <a href="/terms.html" target="_blank">Terms</a>.</p>
    <div class="portal-actions"><button class="portal-submit" onclick="applyShop(this)">Send</button></div>`);
}
const applyShop=b=>{
  const [p_name,p_person,p_license,p_state]=['name','person','license','state'].map(x=>valueOf('apply-'+x));
  if(p_name.length<2||p_person.length<2||p_license.length<2||!p_state){shopStatus('Please fill in every box.','error'); return;}
  return shopDo(b,async()=>{await ask(DB.rpc('apply_shop',{p_name,p_person,p_license,p_state})); sendMail();},openDashboard);
};
const openBank=b=>shopDo(b,async()=>goToStripe((await callShop({action:'bank'})).url),()=>{});
function openPickup(){
  const s=SHOP.mine;
  openShopForm('Pickup address','Customers see it only after you accept their paid order.',`${field('pickup-address','Street address',s.pickup_address,200)}${field('pickup-city','City',s.pickup_city,60)}${field('pickup-zip','ZIP code',s.pickup_zip,5)}
    <p class="portal-help">In ${esc(s.state)}. A salon is safer than a home. Your city and state show on your listings. Leave the street empty to turn pickup off.</p>
    <div class="portal-actions"><button class="portal-submit" onclick="savePickup(this)">Save</button></div>`);
}
const savePickup=b=>{
  if(valueOf('pickup-address')&&!(valueOf('pickup-city')&&/^\d{5}$/.test(valueOf('pickup-zip')))){shopStatus('Please add the city and a 5-digit ZIP code.','error'); return;}
  return shopDo(b,()=>ask(DB.rpc('save_pickup',{p_address:valueOf('pickup-address'),p_city:valueOf('pickup-city'),p_zip:valueOf('pickup-zip')})),openDashboard);
};
const editOffer=i=>{const o=SHOP.mine.offers[i]; openSell(o.product_id,o.product);};
function openSell(product,name){
  const o=SHOP.mine.offers.find(x=>x.product_id===product), dollars=c=>c==null?'':(c/100).toFixed(2);
  const tick=(id,text,on)=>`<label class="shop-tick"><input type="checkbox" id="${id}"${on?' checked':''}> ${text}</label>`;
  openShopForm(o?'Change my listing':'Sell this product',name,`<div class="check-note">Sealed and unused products only. Please check that the maker allows you to resell it.</div>
    ${field('sell-pay','What you want to be paid for one ($)',dollars(o?.pay),7)}${field('sell-stock','How many you have',o?.stock??'',3)}
    ${tick('sell-pickup','Pickup',o?.pickup)}${tick('sell-delivery','I deliver nearby',o?.delivery!=null)}${field('sell-delivery-fee','Delivery fee ($)',dollars(o?.delivery),6)}${field('sell-zips','ZIP codes you deliver to, with commas',(o?.zips||[]).join(', '),500)}
    ${tick('sell-shipping','I ship',o?.shipping!=null)}${field('sell-shipping-fee','Shipping fee ($)',dollars(o?.shipping),6)}${tick('sell-active','Show it for sale',o?.active??true)}
    <p class="portal-help">We add our markup to your price. Delivery and shipping fees go to you.</p>
    <div class="portal-actions"><button class="portal-submit" data-id="${esc(product)}" onclick="saveOffer(this,this.dataset.id)">Save</button></div>`);
}
const saveOffer=(b,product)=>{
  const on=id=>document.getElementById('sell-'+id).checked, pay=centsOf('sell-pay'), stock=valueOf('sell-stock'), delivery=on('delivery')?centsOf('sell-delivery-fee'):null, shipping=on('shipping')?centsOf('sell-shipping-fee'):null;
  const zips=[...new Set(valueOf('sell-zips').split(/[\s,]+/).filter(Boolean))];
  const wrong=pay==null||pay<100||pay>50000?'Your price must be from $1 to $500, like 18.50.':!/^\d{1,3}$/.test(stock)?'How many do you have? Use a number up to 999.'
    :!(on('pickup')||on('delivery')||on('shipping'))?SHOP_SAYS['pick a way']:on('pickup')&&!SHOP.mine.pickup_address?'Save your pickup address in My Portal first.'
    :on('delivery')&&(delivery==null||delivery>5000)||on('shipping')&&(shipping==null||shipping>5000)?'Fees must be from $0 to $50, like 6.50.'
    :on('delivery')&&(!zips.length||zips.length>60||zips.some(z=>!/^\d{5}$/.test(z)))?SHOP_SAYS['bad zip']:'';
  if(wrong){shopStatus(wrong,'error'); return;}
  return shopDo(b,()=>ask(DB.rpc('save_offer',{p_product:product,p_pay:pay,p_stock:Number(stock),p_pickup:on('pickup'),p_delivery:delivery,p_zips:on('delivery')?zips:[],p_shipping:shipping,p_active:on('active')})),openDashboard);
};
const acceptOrder=(b,id)=>shopDo(b,async()=>{await ask(DB.rpc('accept_order',{p_order:id})); sendMail();});
const readyOrder=(b,id)=>shopDo(b,async()=>{await ask(DB.rpc('ready_order',{p_order:id,p_tracking:document.getElementById('track-'+id)?.value||''})); sendMail();});
const finishOrder=(b,id)=>shopDo(b,async()=>{if(!await ask(DB.rpc('finish_order',{p_order:id,p_code:valueOf('code-'+id)}))) alert("That code isn't right. The customer can see it in My Portal.");});
const declineOrder=(b,id)=>confirm('The customer gets a full refund. Decline this order?')&&shopDo(b,()=>callShop({action:'decline',order:id}));
const returnedOrder=(b,id)=>confirm('Do you have the product back? We will then refund the customer.')&&shopDo(b,async()=>{await ask(DB.rpc('returned_order',{p_order:id})); sendMail();});

// ── The owner, signed in with the two-step code ──
function drawOwner(x){
  const t=x.settings, waiting=x.shops.filter(s=>s.status==='waiting'), rest=x.shops.filter(s=>s.status!=='waiting');
  const shopRow=s=>`<div class="activity-item"><strong>${esc(s.name)}</strong> · ${esc(s.person)}<br>License ${esc(s.license)}, ${esc(s.state)} · ${{waiting:'Waiting for you',approved:'Approved',paused:'Paused',rejected:'Not approved'}[s.status]}${s.status==='approved'&&!s.payouts_ok?' · No bank account yet':''}${s.owed?`<br>Owes us ${money(s.owed)}`:''}
    ${actions([s.status!=='approved'&&act('approveShop',s.id,s.status==='paused'?'Unpause':'Approve',s.status==='waiting'),s.status==='waiting'&&act('rejectShop',s.id,'Reject'),s.status==='approved'&&act('pauseShop',s.id,'Pause shop')])}</div>`;
  const orderRow=o=>{
    const cost=Math.round(o.total*.029)+30, gone=o.status==='refunded'||o.status==='refunding';
    return `<div class="activity-item">${orderHead(o)} · ${esc(o.shop)}${o.live?'':' · <strong>TEST</strong>'}<br><strong>${orderState(o)}</strong>${o.late?' · <strong>Late</strong>':''}${o.disputed?' · <strong>Disputed with the bank. Answer in Stripe</strong>':''}
      <br>Customer paid ${money(o.total)}${o.tax?` (${money(o.tax)} is tax)`:''} · Stylist gets ${money(o.pay)}${gone?'':`<br>You keep about ${money(o.item*o.quantity+o.fee-o.pay-cost)} after card fees`}
      ${o.tracking?`<br>Tracking: ${esc(o.tracking)}`:''}${o.problem?`<br><strong>Problem:</strong> ${esc(o.problem)}`:''}
      ${o.payout==='released'?'<br>Stylist paid':o.payout==='releasing'?'<br>Payment sent to Stripe, waiting for its answer':o.payout==='failed'?'<br>Stripe refused the payment. Check the stylist\'s bank account, then try again':o.payout==='taken_back'?'<br>Stylist\'s payment taken back':o.payout==='owed'?'<br>Stylist still owes us this':o.status==='done'&&!o.can_release&&!o.problem?`<br>You can release it from ${shopDay(o.release_on)}`:''}
      ${actions([(o.can_release||o.payout==='releasing')&&act('releaseOrder',o.id,o.payout==='releasing'?'Check payment':'Release payment',true),(o.status==='accepted'||o.status==='ready')&&act('doneOrder',o.id,'Mark as handed over'),
        o.problem&&!gone&&act('solveOrder',o.id,'Problem solved'),o.status!=='refunded'&&!o.disputed&&o.payout!=='releasing'&&act('refundOrder',o.id,o.status==='refunding'?'Try refund again':'Refund')])}</div>`;
  };
  const tick=(id,text,on)=>`<label class="shop-tick"><input type="checkbox" id="${id}"${on?' checked':''}> ${text}</label>`;
  return `<div class="product-part">Shop settings${t.live?'':' (test mode, pretend cards only)'}</div>${x.unsent?`<div class="check-note">${x.unsent} email${x.unsent>1?'s':''} could not be sent yet.</div>`:''}
    ${field('set-markup','Your markup (%)',t.markup_percent??'',3)}${field('set-least','Smallest markup on one product ($)',(t.min_markup_cents/100).toFixed(2),6)}
    ${tick('set-open','Shop is open',t.open)}${tick('set-tax','Let Stripe work out sales tax',t.tax_on)}
    <div class="portal-actions"><button class="portal-submit" onclick="saveSettings(this)">Save settings</button></div>
    ${waiting.length?`<div class="product-part">Stylists waiting (${waiting.length})</div>${waiting.map(shopRow).join('')}`:''}
    <div class="product-part">Orders (${x.orders.length})</div>${x.orders.map(orderRow).join('')||'<div class="check-note">No paid orders yet.</div>'}
    ${rest.length?`<div class="product-part">Stylists (${rest.length})</div>${rest.map(shopRow).join('')}`:''}
    ${x.offers.length?`<div class="product-part">Listings (${x.offers.length})</div>${x.offers.map(o=>`<div class="activity-item"><strong>${brandShown(o.brand_key)} ${esc(o.product)}</strong> · ${esc(o.shop)}<br>Stylist gets ${money(o.pay)} · ${o.stock} left${actions([act(o.paused?'unpauseOffer':'pauseOffer',o.id,o.paused?'Unpause':'Pause')])}</div>`).join('')}`:''}`;
}
const saveSettings=b=>{
  const percent=valueOf('set-markup'), least=centsOf('set-least');
  if(!/^\d{1,3}$/.test(percent)||percent>300||least==null||least>10000){alert('Markup must be a whole number from 0 to 300, and the smallest markup from $0 to $100.'); return;}
  return shopDo(b,()=>ask(DB.rpc('save_shop_settings',{p_percent:Number(percent),p_min:least,p_open:document.getElementById('set-open').checked,p_tax:document.getElementById('set-tax').checked})));
};
const setShop=(b,id,status)=>shopDo(b,async()=>{await ask(DB.rpc('set_shop_status',{p_shop:id,p_status:status})); sendMail();});
const approveShop=(b,id)=>setShop(b,id,'approved'), rejectShop=(b,id)=>setShop(b,id,'rejected'), pauseShop=(b,id)=>setShop(b,id,'paused');
const pauseOffer=(b,id)=>shopDo(b,()=>ask(DB.rpc('pause_offer',{p_offer:id,p_paused:true}))), unpauseOffer=(b,id)=>shopDo(b,()=>ask(DB.rpc('pause_offer',{p_offer:id,p_paused:false})));
const solveOrder=(b,id)=>shopDo(b,()=>ask(DB.rpc('solve_problem',{p_order:id})));
const doneOrder=(b,id)=>confirm('Only do this if you are sure the customer has the product. Mark it as handed over?')&&shopDo(b,()=>ask(DB.rpc('owner_done',{p_order:id})));
const releaseOrder=(b,id)=>confirm('Pay the stylist for this order now?')&&shopDo(b,async()=>{const r=await callShop({action:'release',order:id}); if(!r.ok) alert(r.result==='failed'?"Stripe refused the payment. Check the stylist's bank account.":"Stripe hasn't answered yet. Press Check payment in a few minutes.");});
const refundOrder=(b,id)=>confirm('Refund the customer in full?')&&shopDo(b,async()=>{const r=await callShop({action:'refund',order:id}); if(!r.ok) alert("The refund is recorded, but Stripe hasn't answered yet. We try again every day, or press Try refund again.");});
