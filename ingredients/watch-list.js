// Ingredients worth checking, and the code that compares a label with them.
// AI never decides what is on this list or what matches it. Every group needs a source we opened.
// Plain script, so the web page, the tests and later Beyond the Chair can all use it.
(function(root){
const FDA={source:'https://www.fda.gov/cosmetics/cosmetic-ingredients/allergens-cosmetics',sourceName:'FDA',checked:'2026-12-27'};
const HAIR_REVIEW={source:'https://pmc.ncbi.nlm.nih.gov/articles/PMC11088418/',sourceName:'Hair product allergy review',checked:'2026-12-27'};
const SALON_REVIEW={source:'https://pmc.ncbi.nlm.nih.gov/articles/PMC10209293/',sourceName:'Hairdresser allergy review',checked:'2026-12-27'};
const KENTUCKY={source:'https://publications.ca.uky.edu/sites/publications.ca.uky.edu/files/FCS3646.pdf',sourceName:'University of Kentucky alpha-gal guide',checked:'2026-12-27'};
const AGS_DOCTORS={source:'https://pmc.ncbi.nlm.nih.gov/articles/PMC8344025/',sourceName:'Alpha-gal doctors’ review',checked:'2026-12-27'};

// The three strengths of watch-out. The wording never says a product is safe or unsafe.
const KINDS={
  allergen:{icon:'⚠️',label:'Commonly reported allergen'},
  mammal:{icon:'🐄',label:'Comes from mammals'},
  unclear:{icon:'❔',label:'Source unclear, ask the maker'},
};

// names: whole ingredient names. family: whole words that mark every member of a family.
const WATCH_LIST=[
  {id:'ppd',kind:'allergen',title:'PPD (hair dye)',why:'A leading cause of hair dye allergy.',...FDA,
    names:['p-phenylenediamine','paraphenylenediamine','para-phenylenediamine','ppd','1,4-diaminobenzene','1,4-benzenediamine','1,4-phenylenediamine','p-diaminobenzene','p-phenylenediamine hcl','p-phenylenediamine sulfate','p-phenylenediamine dihydrochloride']},
  {id:'ptd',kind:'allergen',title:'Toluene-2,5-diamine (hair dye)',why:'A hair dye related to PPD. Some people who react to PPD react to this too.',...HAIR_REVIEW,
    names:['toluene-2,5-diamine','toluene-2,5-diamine sulfate','2,5-diaminotoluene','2,5-diaminotoluene sulfate','2,5-toluenediamine','2,5-toluenediamine sulfate','p-toluenediamine','p-toluenediamine sulfate','para-toluenediamine','para-toluenediamine sulfate','ptd','ptds']},
  {id:'dye-others',kind:'allergen',title:'Aminophenols (hair dye)',why:'Hair dye ingredients that are known allergens.',...SALON_REVIEW,
    names:['p-aminophenol','p-aminophenol hcl','p-aminophenol sulfate','m-aminophenol','m-aminophenol hcl','m-aminophenol sulfate','p-methylaminophenol','p-methylaminophenol sulfate']},
  {id:'me-ppd',kind:'allergen',title:'ME-PPD (hair dye)',why:'A milder relative of PPD. Some people who react to PPD still react to it.',...HAIR_REVIEW,
    names:['2-methoxymethyl-p-phenylenediamine','2-methoxymethyl-p-phenylenediamine sulfate','me-ppd','me+']},
  {id:'persulfates',kind:'allergen',title:'Persulfates (bleach)',why:'Found in bleach. Can cause skin reactions, and asthma or allergy symptoms from the dust.',...SALON_REVIEW,
    names:['ammonium persulfate','potassium persulfate','sodium persulfate','ammonium persulphate','potassium persulphate','sodium persulphate','ammonium peroxydisulfate']},
  {id:'thioglycolates',kind:'allergen',title:'Thioglycolates (perms and relaxers)',why:'Used in perms and relaxers. Glyceryl thioglycolate is a relatively strong allergen.',...SALON_REVIEW,
    family:/\b(mono)?thioglycolates?\b/,names:['thioglycolic acid']},
  {id:'mi',kind:'allergen',title:'Methylisothiazolinone (preservative)',why:'Preservatives on the FDA’s list of common cosmetic allergens.',...FDA,
    names:['methylisothiazolinone','methylchloroisothiazolinone','mi','mit','mci','cmit','mci/mi','kathon cg']},
  {id:'formaldehyde',kind:'allergen',title:'Formaldehyde and releasers',why:'Formaldehyde, or a preservative that can release it.',...FDA,
    names:['formaldehyde','formalin','bronopol','2-bromo-2-nitropropane-1,3-diol','5-bromo-5-nitro-1,3-dioxane','diazolidinyl urea','dmdm hydantoin','imidazolidinyl urea','sodium hydroxymethylglycinate','quaternium-15','methylene glycol']},
  {id:'capb',kind:'allergen',title:'Cocamidopropyl betaine',why:'A foaming ingredient in shampoos that some people become allergic to.',...HAIR_REVIEW,
    names:['cocamidopropyl betaine','cocamidopropyl dimethylamine','dimethylaminopropylamine']},
  {id:'propylene-glycol',kind:'allergen',title:'Propylene glycol',why:'Reported as a cause of hair product allergy.',...HAIR_REVIEW,names:['propylene glycol']},
  {id:'fragrance',kind:'allergen',title:'Fragrance',why:'One word can stand for many ingredients that are not listed one by one.',...FDA,
    names:['fragrance','parfum','perfume','aroma','flavor','fragrance (parfum)','parfum (fragrance)']},
  {id:'fragrance-named',kind:'allergen',title:'Named fragrance allergens',why:'Scent ingredients on the FDA’s list of common allergens.',...FDA,
    names:['amyl cinnamal','amylcinnamyl alcohol','anisyl alcohol','anise alcohol','benzyl alcohol','benzyl benzoate','benzyl cinnamate','benzyl salicylate','cinnamyl alcohol','cinnamaldehyde','cinnamal','citral','citronellol','coumarin','eugenol','farnesol','geraniol','hexyl cinnamal','hexyl cinnamaldehyde','hydroxycitronellal','hydroxyisohexyl 3-cyclohexene carboxaldehyde','isoeugenol','lilial','butylphenyl methylpropional','limonene','d-limonene','linalool','methyl 2-octynoate','alpha-isomethyl ionone','evernia prunastri extract','evernia furfuracea extract','oakmoss extract','treemoss extract',
      'acetyl cedrene','alpha-terpinene','amyl salicylate','anethole','benzaldehyde','beta-caryophyllene','camphor','carvone','dimethyl phenethyl acetate','eugenyl acetate','geranyl acetate','hexadecanolactone','hexamethylindanopyran','isoeugenyl acetate','linalyl acetate','menthol','methyl salicylate','pinene','alpha-pinene','beta-pinene','rose ketones','rose ketone-4','salicylaldehyde','santalol','sclareol','tetramethyl acetyloctahydronaphthalenes','terpineol','terpinolene','trimethylbenzenepropanol','trimethylcyclopentenyl methylisopentenol','turpentine','vanillin','3-propylidenephthalide','6-methyl coumarin']},
  {id:'essential-oils',kind:'allergen',title:'Scented plant oils and extracts',why:'Essential oils and extracts on the FDA’s list of common allergens.',...FDA,
    names:['peppermint oil','spearmint oil','lavender oil','ylang ylang oil','clove oil','lemongrass oil','eucalyptus oil','sandalwood oil','patchouli oil','cedarwood oil','bergamot oil','lemon oil','lemon peel oil','jasmine oil','jasmine extract','rose oil','neroli oil','geranium oil','cinnamon oil','balsam of peru','myroxylon pereirae','peru balsam','narcissus extract'],
    family:/^(cananga odorata|cedrus atlantica|cinnamomum (cassia|zeylanicum)|citrus (aurantium|limon)|eucalyptus globulus|eugenia caryophyllus|jasminum|juniperus virginiana|laurus nobilis|lavandula|cymbopogon|lippia citriodora|mentha (piperita|viridis)|myroxylon pereirae|narcissus|pelargonium graveolens|pinus (mugo|pumila)|pogostemon cablin|rosa \w+ flower|santalum album)\b.*\b(oil|extract|absolute|resin)\b/},
  {id:'latex',kind:'allergen',title:'Natural rubber latex',why:'On the FDA’s list. Found in some lash and hair glues.',...FDA,names:['latex','rubber latex','natural rubber latex','natural rubber']},

  // Alpha-gal. Coming from a mammal does not prove an ingredient contains alpha-gal, and reactions vary.
  {id:'lanolin',kind:'mammal',alphaGal:true,title:'Lanolin and wool ingredients',why:'Made from sheep’s wool. Doctors suggest people with alpha-gal syndrome avoid creams and lotions with lanolin.',...AGS_DOCTORS,
    names:['adeps lanae'],family:/\b(lanolin\w*|lanolates?|laneth|lanosterol|wool)\b/},
  {id:'tallow',kind:'mammal',alphaGal:true,title:'Tallow, lard and animal fats',why:'Fat from cows, sheep or pigs, linked to alpha-gal reactions.',...KENTUCKY,
    names:['adeps bovis','adeps suillus'],family:/\b((di|bis|dihydrogenated)?tallow\w*|lard)\b/},
  {id:'milk',kind:'mammal',alphaGal:true,title:'Milk ingredients',why:'Casein, whey and other milk ingredients have been linked to alpha-gal reactions.',...KENTUCKY,
    names:['lactis proteinum','butyrum'],family:/\b(casein|caseinate|whey|lac|milk|buttermilk)\b/,not:/\b(coconut|almond|oat|rice|soy|hemp|cocos|avena|oryza|nut|sativa|peanut|pea)\b/},
  {id:'castoreum',kind:'mammal',alphaGal:true,title:'Castoreum',why:'A scent ingredient from beavers.',...AGS_DOCTORS,names:['castoreum']},
  {id:'carrageenan',kind:'unclear',alphaGal:true,title:'Carrageenan',why:'Comes from seaweed but contains alpha-gal. How much, and the risk, are not clear.',...AGS_DOCTORS,names:['carrageenan','chondrus crispus','chondrus crispus extract','chondrus crispus powder','sodium carrageenan']},
  {id:'gelatin',kind:'unclear',alphaGal:true,title:'Gelatin and collagen',why:'Often from cows or pigs, sometimes from fish. Linked to alpha-gal reactions.',...KENTUCKY,family:/\b(gelatin|collagen|atelocollagen)\b/},
  {id:'glycerin',kind:'unclear',alphaGal:true,title:'Glycerin',why:'Can come from animal fat or plants, and labels rarely say.',...AGS_DOCTORS,names:['glycerin','glycerine','glycerol','vegetable glycerin']},
  {id:'fatty-acids',kind:'unclear',alphaGal:true,title:'Stearic, oleic and myristic acid',why:'Can come from animal fat or plants, and labels rarely say.',...AGS_DOCTORS,
    names:['stearic acid','magnesium stearate','oleic acid','myristic acid','arachidonic acid','arachidyl propionate']},
];

// Real names the European list leaves out, mostly US spellings.
const ALSO_REAL=['water','eau','purified water','deionized water','alcohol','sd alcohol 40','sd alcohol 40-b','sd alcohol 39-c','sd alcohol 40-2','mineral oil','petrolatum','beeswax','titanium dioxide','iron oxides','mica','sodium lauryl sulfate','aloe vera','shea butter','coconut oil','argan oil','jojoba oil','castor oil','olive oil','sunflower oil','hydrolyzed keratin','hydrolyzed silk','hydrolyzed wheat protein','hydrolyzed soy protein','hydrolyzed rice protein','hydrolyzed quinoa','caramel','annatto'];
const REAL_PATTERN=/^((fd and c|d and c|ext d and c) )?(yellow|red|blue|green|orange|violet|black|brown)( no)? \d+( lake)?$|^ci \d{5}(:\d)?$|^polyquaternium \d+$/;

const words=v=>String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
const key=v=>words(v).replace(/ /g,'');
const NAME_INDEX=new Map();
WATCH_LIST.forEach(g=>(g.names||[]).forEach(n=>NAME_INDEX.set(key(n),g)));
const ALSO=new Set(ALSO_REAL.map(key));

const UNREADABLE=/\[?\bunreadable\b\]?|\?{2,}|…|\.{3,}/i;

// "Aqua (Water)" and "Water/Aqua/Eau" are one ingredient with several names. Check every one.
function namesIn(item){
  const all=new Set([item, item.replace(/[([][^)\]]*[)\]]/g,' ')]);
  (item.match(/[([]([^)\]]*)[)\]]/g)||[]).forEach(p=>all.add(p.slice(1,-1)));
  [...all].forEach(n=>n.split('/').forEach(p=>all.add(p)));
  return [...all].map(n=>n.trim()).filter(n=>words(n));
}
function groupsFor(item){
  const found=new Set();
  namesIn(item).forEach(n=>{
    const w=words(n),exact=NAME_INDEX.get(key(n));
    if(exact) found.add(exact);
    WATCH_LIST.forEach(g=>{if(g.family&&g.family.test(w)&&!(g.not&&g.not.test(w))) found.add(g);});
  });
  return [...found];
}
function isReal(item,realNames){
  return namesIn(item).some(n=>{const k=key(n);return NAME_INDEX.has(k)||ALSO.has(k)||REAL_PATTERN.test(words(n))||realNames.has(k);});
}
// Splits a label into ingredients. A comma between two digits (1,4-) is part of a name.
function splitIngredients(text){
  let may=false;
  return String(text||'').replace(/\s+/g,' ').replace(/^\s*(active |inactive |other )?(ingredients?|ingr[eé]dients?)( \([^)]*\))?\s*[:\-–]\s*/i,'')
    .replace(/\(?\[?\s*(\+\s*\/\s*-|±)\s*:?\s*/g,', may contain: ')
    .replace(/[([]([^()[\]]*,(?!\d)[^()[\]]*)[)\]]/g,', $1, ') // "Water (Aqua, Eau)": check each name
    .replace(/(inactive|active|other) ingredients?\s*:/gi,', ')
    .replace(/\b(may contain|peut contenir|puede contener)\b\s*:?\s*/gi,', \u0001')
    .split(/[;•·|\u2022]|,(?!\d)|(?<!\d),|\.\s+(?=[A-Z\u0001])/)
    .map(x=>{if(x.includes('\u0001')) may=true;return {name:x.replace(/\u0001/g,'').replace(/^[\s*.:]+|[\s*.:]+$/g,''),mayContain:may};})
    .filter(x=>words(x.name));
}
/* Returns the ingredients, the watch-outs and anything we could not check.
   checked is true only when the whole label was read and every ingredient is a real, known name. */
function checkIngredients(text,{complete=false,realNames=null}={}){
  const items=splitIngredients(text), byGroup=new Map(), unknown=[];
  items.forEach(item=>{
    item.groups=groupsFor(item.name).map(g=>g.id);
    groupsFor(item.name).forEach(g=>{
      if(!byGroup.has(g.id)) byGroup.set(g.id,{group:g,ingredients:[]});
      byGroup.get(g.id).ingredients.push(item);
    });
    item.known=!UNREADABLE.test(item.name)&&!!realNames&&isReal(item.name,realNames);
    if(!item.known) unknown.push(item.name);
  });
  const order=Object.keys(KINDS);
  return {items,unknown,
    watchOuts:[...byGroup.values()].sort((a,b)=>order.indexOf(a.group.kind)-order.indexOf(b.group.kind)),
    checked:complete===true&&items.length>0&&!!realNames&&!unknown.length&&!UNREADABLE.test(text)};
}
root.Ingredients={WATCH_LIST,KINDS,splitIngredients,checkIngredients,key};
})(typeof window==='undefined'?globalThis:window);
