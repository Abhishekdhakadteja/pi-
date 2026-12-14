(function(){
const W=["रवि","सोम","मंगल","बुध","गुरु","शुक्र","शनि"],M=["जन","फ़र","मार्च","अप्रै","मई","जून","जुला","अग","सित","अक्टू","नव","दिस"];
const S=[{id:"सुबह",r:"8–12",t:[8,9,10,11]},{id:"दोपहर",r:"12–4",t:[12,13,14,15]},{id:"शाम",r:"4–9",t:[16,17,18,19,20]}];
const P=["🏥 मेरी clinic पर आइए","📞 फ़ोन कॉल","🎥 वीडियो कॉल"];
const ist=new Date(Date.now()+330*60000);const today=new Date(Date.UTC(ist.getUTCFullYear(),ist.getUTCMonth(),ist.getUTCDate()));const nowH=ist.getUTCHours()+ist.getUTCMinutes()/60;
let st={d:0,s:null,t:null,p:0};
const lbl=i=>{if(i===0)return"आज";if(i===1)return"कल";const d=new Date(today.getTime()+i*864e5);return W[d.getUTCDay()]+", "+d.getUTCDate()+" "+M[d.getUTCMonth()];};
const tl=h=>(h%12||12)+(h<12?" AM":" PM");
const gone=h=>st.d===0&&h<=nowH;
function chip(txt,on,fn,dis){const b=document.createElement("button");b.type="button";b.className="c"+(on?" on":"");b.innerHTML=txt;b.disabled=!!dis;b.onclick=fn;return b;}
function draw(){
 const days=document.getElementById("days");days.innerHTML="";for(let i=0;i<14;i++)days.appendChild(chip(lbl(i),st.d===i,()=>{st.d=i;st.t=null;if(st.s!==null&&S[st.s].t.every(gone))st.s=null;draw();}));
 const sl=document.getElementById("slots");sl.innerHTML="";S.forEach((s,i)=>sl.appendChild(chip(s.id+"<small>"+s.r+"</small>",st.s===i,()=>{st.s=i;st.t=null;draw();},s.t.every(gone))));
 const tm=document.getElementById("times");tm.innerHTML="";if(st.s!==null)S[st.s].t.forEach(h=>tm.appendChild(chip(tl(h),st.t===h,()=>{st.t=st.t===h?null:h;draw();},gone(h))));
 const pl=document.getElementById("places");pl.innerHTML="";P.forEach((p,i)=>pl.appendChild(chip(p,st.p===i,()=>{st.p=i;draw();})));
 document.getElementById("go").disabled=st.s===null;
}
document.getElementById("go").onclick=function(){
 const d=new Date(today.getTime()+st.d*864e5);const ds=W[d.getUTCDay()]+", "+d.getUTCDate()+" "+M[d.getUTCMonth()];
 const txt="🗓 मीटिंग का समय\n"+ME.name+(ME.clinic?" ("+ME.clinic+")":"")+"\n⏰ "+ds+" · "+S[st.s].id+(st.t!==null?" "+tl(st.t):" ("+S[st.s].r+")")+"\n📍 "+P[st.p]+"\n🔖 "+ME.ref;
 location.href="https://wa.me/"+TO+"?text="+encodeURIComponent(txt);
};
if(S.every(s=>s.t.every(gone)))st.d=1;
draw();})();