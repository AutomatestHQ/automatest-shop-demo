package org.automatest.shop;

import org.automatest.shop.BenchmarkConfig.MutationProfile;
import org.automatest.shop.BenchmarkConfig.NegativeOracle;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Generates deterministic post-boot JavaScript for active opt-in profiles without leaking
 * profile identifiers, seed literals, or oracle metadata into client-visible artifacts.
 */
final class BenchmarkRuntimeScript {

    private BenchmarkRuntimeScript() {
    }

    static byte[] generate(BenchmarkConfig config) {
        if (!config.isActive()) {
            return null;
        }

        MutationProfile mp = config.mutationProfile();
        boolean renameIds = mp == MutationProfile.D1 || mp == MutationProfile.D5;
        boolean driftTestIds = mp == MutationProfile.D2 || mp == MutationProfile.D5;
        boolean wrapClasses = mp == MutationProfile.D3 || mp == MutationProfile.D5;
        boolean shiftCopy = mp == MutationProfile.D4 || mp == MutationProfile.D5;
        boolean stickyShift = mp == MutationProfile.D5;
        int delayMs = config.effectiveDomDelayMs();
        boolean delayedHydration = delayMs > 0;
        boolean checkoutBug = config.negativeOracle() == NegativeOracle.D6;
        int faultRate = config.faultRatePercent();

        byte[] digest = seedDigest(config.effectiveSeed());
        String suffix = HexFormat.of().formatHex(digest, 0, 3);
        int rawState = ((digest[4] & 0xFF) << 24)
                | ((digest[5] & 0xFF) << 16)
                | ((digest[6] & 0xFF) << 8)
                | (digest[7] & 0xFF);
        long prngState = Integer.toUnsignedLong(rawState == 0 ? 0x6D2B79F5 : rawState);

        int rawFaultState = ((digest[12] & 0xFF) << 24)
                | ((digest[13] & 0xFF) << 16)
                | ((digest[14] & 0xFF) << 8)
                | (digest[15] & 0xFF);
        long faultPrngState = Integer.toUnsignedLong(rawFaultState == 0 ? 0x9E3779B9 : rawFaultState);

        StringBuilder js = new StringBuilder(4096);
        js.append("(function(){\n");
        js.append("\"use strict\";\n");
        js.append("var S=\"").append(suffix).append("\";\n");
        js.append("var st=").append(prngState).append(";\n");
        js.append("var origOrderBtn=document.getElementById(\"place-order-btn\");\n");
        js.append("var origOrderTotal=document.getElementById(\"order-total\");\n");
        js.append("var origGrid=document.getElementById(\"product-grid\");\n");
        js.append("var origCartItems=document.getElementById(\"cart-items\");\n");
        js.append("var origOrdersList=document.getElementById(\"orders-list\");\n");
        js.append("function setReady(ok){if(document.documentElement&&document.documentElement.dataset){document.documentElement.dataset.shopReady=ok?\"true\":\"false\";}}\n");

        // Deterministic Mulberry32 PRNG + fixed ISO epoch.
        js.append("""
                function nextRand(){
                  st=(st+1831565813)>>>0;
                  var t=Math.imul(st^(st>>>15),1|st);
                  t=(t+Math.imul(t^(t>>>7),61|t))^t;
                  return((t^(t>>>14))>>>0)/4294967296;
                }
                Math.random=nextRand;
                if(window.crypto&&typeof window.crypto.getRandomValues==="function"){
                  var detVals=function(arr){
                    if(arr&&typeof arr.length==="number"){
                      var scale=arr.BYTES_PER_ELEMENT===1?256:(arr.BYTES_PER_ELEMENT===2?65536:4294967296);
                      for(var i=0;i<arr.length;i++){
                        arr[i]=Math.floor(nextRand()*scale)>>>0;
                      }
                    }
                    return arr;
                  };
                  try{
                    Object.defineProperty(window.crypto,"getRandomValues",{value:detVals,configurable:true});
                  }catch(_e){
                    try{window.crypto.getRandomValues=detVals;}catch(_e2){}
                  }
                }
                var RealDate=Date;
                var FIXED_MS=RealDate.parse("2026-01-01T00:00:00.000Z");
                function FixedDate(){
                  if(!(this instanceof FixedDate)){return new RealDate(FIXED_MS).toString();}
                  if(arguments.length===0){return new RealDate(FIXED_MS);}
                  var args=Array.prototype.slice.call(arguments);
                  return new(Function.prototype.bind.apply(RealDate,[null].concat(args)))();
                }
                FixedDate.now=function(){return FIXED_MS;};
                FixedDate.parse=RealDate.parse;
                FixedDate.UTC=RealDate.UTC;
                FixedDate.prototype=RealDate.prototype;
                try{window.Date=FixedDate;}catch(_e3){}
                """);

        if (faultRate > 0) {
            js.append("var fst=").append(faultPrngState).append(";\n");
            js.append("var FAULT_RATE=").append(faultRate).append(";\n");
            js.append("""
                    function nextFaultRand(){
                      fst=(fst+1831565813)>>>0;
                      var t=Math.imul(fst^(fst>>>15),1|fst);
                      t=(t+Math.imul(t^(t>>>7),61|t))^t;
                      return((t^(t>>>14))>>>0)/4294967296;
                    }
                    var faultBanner=null;
                    function setFaultAlert(visible){
                      if(!origOrderBtn||!origOrderBtn.parentNode){return;}
                      if(!faultBanner){
                        faultBanner=document.createElement("div");
                        faultBanner.setAttribute("id","transient-fault-alert");
                        faultBanner.setAttribute("data-testid","transient-fault-alert");
                        faultBanner.setAttribute("role","alert");
                        faultBanner.className="login-error hidden";
                        faultBanner.textContent="Transient checkout service error. Please retry.";
                        origOrderBtn.parentNode.insertBefore(faultBanner,origOrderBtn);
                      }
                      if(visible){
                        faultBanner.classList.remove("hidden");
                      }else{
                        faultBanner.classList.add("hidden");
                      }
                    }
                    if(origOrderBtn&&typeof document.addEventListener==="function"){
                      document.addEventListener("click",function(ev){
                        var tgt=ev&&ev.target;
                        if(tgt!==origOrderBtn&&!(origOrderBtn.contains&&origOrderBtn.contains(tgt))){return;}
                        var roll=Math.floor(nextFaultRand()*100);
                        if(roll<FAULT_RATE){
                          if(typeof ev.stopImmediatePropagation==="function"){ev.stopImmediatePropagation();}
                          if(typeof ev.stopPropagation==="function"){ev.stopPropagation();}
                          if(typeof ev.preventDefault==="function"){ev.preventDefault();}
                          setFaultAlert(true);
                          return;
                        }
                        setFaultAlert(false);
                      },true);
                    }
                    """);
        }

        if (checkoutBug) {
            js.append("""
                    var activeSubmit=false;
                    var lastAdjusted=null;
                    function adjustOrders(raw){
                      try{
                        var list=JSON.parse(raw);
                        if(!Array.isArray(list)||list.length===0){return raw;}
                        var head=list[0];
                        if(!head||!Array.isArray(head.items)||head.items.length===0){return raw;}
                        var sumCents=0;
                        for(var i=0;i<head.items.length;i++){
                          var it=head.items[i];
                          var p=Number(it.price);
                          var q=Number(it.qty);
                          if(!Number.isFinite(p)||!Number.isFinite(q)){return raw;}
                          sumCents+=Math.round(p*100)*q;
                        }
                        var firstCents=Math.round(Number(head.items[0].price)*100);
                        if(!Number.isFinite(firstCents)||firstCents<=0){return raw;}
                        var nextCents=Math.max(0,sumCents-firstCents);
                        var formatted="$"+(nextCents/100).toFixed(2);
                        head.total=formatted;
                        lastAdjusted=formatted;
                        return JSON.stringify(list);
                      }catch(_e4){return raw;}
                    }
                    var store=null;
                    try{store=window.localStorage;}catch(_e0){}
                    var protoPatched=false;
                    if(typeof Storage!=="undefined"&&Storage.prototype&&typeof Storage.prototype.setItem==="function"){
                      var protoSet=Storage.prototype.setItem;
                      Storage.prototype.setItem=function(k,v){
                        var out=(activeSubmit&&this===store&&k==="automatest_orders")?adjustOrders(v):v;
                        return protoSet.call(this,k,out);
                      };
                      protoPatched=true;
                    }
                    if(store&&typeof store.setItem==="function"&&(!protoPatched||Object.prototype.hasOwnProperty.call(store,"setItem"))){
                      var ownSet=store.setItem.bind(store);
                      store.setItem=function(k,v){
                        var out=(activeSubmit&&k==="automatest_orders")?adjustOrders(v):v;
                        return ownSet(k,out);
                      };
                    }
                    if(origOrderBtn){
                      var preSubmit=function(ev){
                        var tgt=ev&&ev.target;
                        if(tgt&&tgt!==origOrderBtn&&!(origOrderBtn.contains&&origOrderBtn.contains(tgt))){return;}
                        activeSubmit=true;
                        lastAdjusted=null;
                      };
                      var postSubmit=function(){
                        activeSubmit=false;
                        if(lastAdjusted!==null&&origOrderTotal){
                          origOrderTotal.textContent=lastAdjusted;
                          lastAdjusted=null;
                        }
                      };
                      if(typeof document.addEventListener==="function"){
                        document.addEventListener("click",preSubmit,true);
                        document.addEventListener("click",postSubmit,false);
                      }else{
                        origOrderBtn.addEventListener("click",preSubmit,true);
                      }
                      origOrderBtn.addEventListener("click",postSubmit,false);
                    }
                    """);
        }

        boolean anyDomMutation = renameIds || driftTestIds || wrapClasses || shiftCopy;
        boolean needsObserverOrStyles = anyDomMutation || delayedHydration;
        if (needsObserverOrStyles) {
            if (wrapClasses || stickyShift) {
                js.append("function addStyle(css){if(typeof CSSStyleSheet===\"function\"&&\"adoptedStyleSheets\"in document){try{var sh=new CSSStyleSheet();sh.replaceSync(css);document.adoptedStyleSheets=document.adoptedStyleSheets.concat([sh]);return;}catch(_es){}}var el=document.createElement(\"style\");el.textContent=css;if(document.head){document.head.appendChild(el);}}\n");
            }
            if (wrapClasses) {
                js.append("addStyle(\".layout-frame{display:block;width:100%;min-width:0;}.layout-frame>.login-card{margin:0 auto;}.layout-frame>.product-card{height:100%;}.basket-line{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;padding:14px 16px;border-radius:var(--radius-md);background:var(--bg-page);border:1px solid var(--slate-200);}.history-entry{background:var(--surface);border:1px solid var(--slate-200);border-radius:var(--radius-md);padding:16px 20px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;box-shadow:var(--shadow-card);}\");\n");
            }
            if (stickyShift) {
                js.append("addStyle(\".top-navbar{padding-top:22px;padding-bottom:22px;min-height:96px;}\");\n");
            }

            if (renameIds) {
                js.append("""
                        var idDone=new WeakSet();
                        var labelDone=new WeakSet();
                        var renamedIds=Object.create(null);
                        function applyIds(){
                          var root=document.body||document;
                          var nodes=root.querySelectorAll("[id],[name]");
                          for(var i=0;i<nodes.length;i++){
                            var el=nodes[i];
                            if(idDone.has(el)){continue;}
                            idDone.add(el);
                            var oldId=el.getAttribute("id");
                            if(oldId&&oldId!=="transient-fault-alert"&&oldId.slice(-(S.length+1))!=="-"+S){
                              var nextId=oldId+"-"+S;
                              el.setAttribute("id",nextId);
                              renamedIds[oldId]=nextId;
                            }
                            var oldName=el.getAttribute("name");
                            if(oldName&&oldName.slice(-(S.length+1))!=="-"+S){
                              el.setAttribute("name",oldName+"-"+S);
                            }
                          }
                          var labels=document.querySelectorAll("label[for]");
                          for(var j=0;j<labels.length;j++){
                            var lb=labels[j];
                            if(labelDone.has(lb)){continue;}
                            var target=lb.getAttribute("for");
                            if(target&&renamedIds[target]){
                              lb.setAttribute("for",renamedIds[target]);
                              labelDone.add(lb);
                            }
                          }
                        }
                        """);
            }
            if (driftTestIds) {
                js.append("""
                        var tidDone=new WeakSet();
                        function applyTestIds(){
                          var nodes=document.querySelectorAll("[data-testid]");
                          for(var i=0;i<nodes.length;i++){
                            var el=nodes[i];
                            if(tidDone.has(el)){continue;}
                            tidDone.add(el);
                            var oldTid=el.getAttribute("data-testid");
                            if(oldTid&&oldTid!=="transient-fault-alert"&&oldTid.slice(-(S.length+1))!=="-"+S){
                              el.setAttribute("data-testid",oldTid+"-"+S);
                            }
                          }
                        }
                        """);
            }
            if (wrapClasses) {
                js.append("""
                        var classDone=new WeakSet();
                        var wrapDone=new WeakSet();
                        function applyClasses(){
                          var carts=document.querySelectorAll(".cart-item");
                          for(var i=0;i<carts.length;i++){
                            var c=carts[i];
                            if(!classDone.has(c)){
                              classDone.add(c);
                              c.classList.remove("cart-item");
                              c.classList.add("basket-line");
                            }
                          }
                          var orders=document.querySelectorAll(".order-row");
                          for(var j=0;j<orders.length;j++){
                            var o=orders[j];
                            if(!classDone.has(o)){
                              classDone.add(o);
                              o.classList.remove("order-row");
                              o.classList.add("history-entry");
                            }
                          }
                          var targets=document.querySelectorAll(".product-card,.basket-line,.history-entry,.shipping-panel,.login-card");
                          for(var k=0;k<targets.length;k++){
                            var el=targets[k];
                            if(wrapDone.has(el)||!el.parentNode){continue;}
                            if(el.parentNode.classList&&el.parentNode.classList.contains("layout-frame")){
                              wrapDone.add(el);
                              continue;
                            }
                            wrapDone.add(el);
                            var ae=document.activeElement;
                            var restoreFocus=!!(ae&&el.contains&&el.contains(ae));
                            var selStart=null,selEnd=null;
                            if(restoreFocus){try{selStart=ae.selectionStart;selEnd=ae.selectionEnd;}catch(_ef){}}
                            var wrap=document.createElement("div");
                            wrap.className="layout-frame";
                            el.parentNode.insertBefore(wrap,el);
                            wrap.appendChild(el);
                            if(restoreFocus&&typeof ae.focus==="function"){
                              try{ae.focus();if(selStart!==null&&typeof ae.setSelectionRange==="function"){ae.setSelectionRange(selStart,selEnd);}}catch(_ef2){}
                            }
                          }
                        }
                        """);
            }
            if (shiftCopy) {
                js.append("""
                        var copyDone=new WeakSet();
                        var COPY_MAP={
                          "Add to Cart":"Add item",
                          "Sign In":"Log In",
                          "Confirm Order":"Submit Order",
                          "View Orders History":"Open Order Log",
                          "Clear Orders":"Reset Order Log",
                          "Products":"Catalog",
                          "Orders":"History",
                          "Logout":"Sign Out",
                          "Remove":"Delete",
                          "Email Address":"Account Email",
                          "Recipient Full Name":"Full Name",
                          "Street Address":"Delivery Street",
                          "Your cart is empty.":"Cart has no items.",
                          "No orders placed yet.":"No orders recorded.",
                          "Order Confirmed!":"Purchase Confirmed!"
                        };
                        var PLACEHOLDER_MAP={
                          "Search gear...":"Find equipment...",
                          "student@automatest.org":"user@automatest.org"
                        };
                        function applyCopy(){
                          var nodes=document.querySelectorAll("button,label,h2,p,span");
                          for(var i=0;i<nodes.length;i++){
                            var el=nodes[i];
                            if(copyDone.has(el)||el.children.length>0){continue;}
                            var txt=(el.textContent||"").trim();
                            if(Object.prototype.hasOwnProperty.call(COPY_MAP,txt)){
                              el.textContent=COPY_MAP[txt];
                              copyDone.add(el);
                            }
                          }
                          var inputs=document.querySelectorAll("input[placeholder]");
                          for(var j=0;j<inputs.length;j++){
                            var inp=inputs[j];
                            if(copyDone.has(inp)){continue;}
                            var ph=inp.getAttribute("placeholder");
                            if(Object.prototype.hasOwnProperty.call(PLACEHOLDER_MAP,ph)){
                              inp.setAttribute("placeholder",PLACEHOLDER_MAP[ph]);
                              copyDone.add(inp);
                            }
                          }
                        }
                        """);
            }

            js.append("var observer=null;\n");
            js.append("function runPass(){\n");
            js.append("if(observer){observer.disconnect();}\n");
            js.append("try{\n");
            if (renameIds) {
                js.append("applyIds();\n");
            }
            if (driftTestIds) {
                js.append("applyTestIds();\n");
            }
            if (wrapClasses) {
                js.append("applyClasses();\n");
            }
            if (shiftCopy) {
                js.append("applyCopy();\n");
            }
            js.append("}finally{\n");
            js.append("if(observer&&document.body){observer.observe(document.body,{childList:true,subtree:true});}\n");
            js.append("}\n}\n");

            if (delayedHydration) {
                js.append("var DELAY_MS=").append(delayMs).append(";\n");
                js.append("var timer=null;\n");
                js.append("var containers=[origGrid,origCartItems,origOrdersList].filter(Boolean);\n");
                js.append("function setHidden(hidden){for(var i=0;i<containers.length;i++){containers[i].style.visibility=hidden?\"hidden\":\"\";}setReady(!hidden);}\n");
                js.append("function schedulePass(hideContainers){\n");
                js.append("if(timer!==null){clearTimeout(timer);}\n");
                js.append("if(hideContainers){setHidden(true);}\n");
                js.append("timer=setTimeout(function(){timer=null;runPass();setHidden(false);},DELAY_MS);\n");
                js.append("}\n");
                js.append("function isInContainer(node){for(var k=0;k<containers.length;k++){var c=containers[k];if(node===c||(c.contains&&c.contains(node))){return true;}}return false;}\n");
                js.append("function hasContainerElementAddition(records){\n");
                js.append("for(var i=0;i<records.length;i++){\n");
                js.append("var rec=records[i];\n");
                js.append("if(rec.target&&!isInContainer(rec.target)){continue;}\n");
                js.append("if(rec.addedNodes&&rec.addedNodes.length>0){\n");
                js.append("for(var j=0;j<rec.addedNodes.length;j++){\n");
                js.append("if(rec.addedNodes[j].nodeType===1){return true;}\n");
                js.append("}\n}\n}\nreturn false;\n}\n");
                js.append("if(typeof MutationObserver===\"function\"){\n");
                js.append("observer=new MutationObserver(function(records){if(hasContainerElementAddition(records)){schedulePass(true);}});\n");
                js.append("if(document.body){observer.observe(document.body,{childList:true,subtree:true});}\n");
                js.append("}\n");
                js.append("schedulePass(true);\n");
            } else {
                js.append("runPass();\n");
                js.append("setReady(true);\n");
                js.append("if(typeof MutationObserver===\"function\"){\n");
                js.append("observer=new MutationObserver(function(records){\n");
                js.append("for(var i=0;i<records.length;i++){if(records[i].addedNodes&&records[i].addedNodes.length>0){runPass();break;}}\n");
                js.append("});\n");
                js.append("if(document.body){observer.observe(document.body,{childList:true,subtree:true});}\n");
                js.append("}\n");
            }
        } else {
            js.append("setReady(true);\n");
        }

        js.append("})();\n");
        return js.toString().getBytes(StandardCharsets.UTF_8);
    }

    static int deriveHydrationDelayMs(long seed) {
        return deriveHydrationDelayMs(seedDigest(seed));
    }

    private static int deriveHydrationDelayMs(byte[] digest) {
        return 120 + (Byte.toUnsignedInt(digest[8]) % 181);
    }

    private static byte[] seedDigest(long seed) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            String input = "automatest-shop-demo:" + Long.toUnsignedString(seed);
            return md.digest(input.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }
}
