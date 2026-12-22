const view=()=>el('workspace');
function node(parent,tag,txt,cls){const n=append(parent,tag,txt);if(cls)n.className=cls;return n}
function button(p,label,fn,cls='alt'){const b=node(p,'button',label,cls);b.onclick=fn;return b}
function panel(title,p=view()){const n=node(p,'section','','module');node(n,'h2',title);return n}
function go(id){page=id;el('msg').textContent='';draw()}
function rows(parent,head,data){const wrap=node(parent,'div','','scrollTable');const t=node(wrap,'table','');let r=t.insertRow();head.forEach(h=>node(r,'th',h));data.forEach(line=>{const row=t.insertRow();line.forEach(v=>node(row,'td',String(v)))})}
function printButton(p){button(p,'인쇄 · PDF 저장',()=>{document.body.classList.add('printing');p.classList.add('printMe');window.print();p.classList.remove('printMe');document.body.classList.remove('printing')})}
function field(p,label,type){const l=node(p,'label',label);return node(l,type,'')}
function selectList(p,label,items,active,cb){const s=field(p,label,'select');items.forEach(v=>s.add(new Option(v,v)));s.value=active;s.onchange=()=>cb(s.value);return s}
function tiles(p,items){const g=node(p,'div','','tiles');items.forEach(([l,v])=>{const x=node(g,'div','');node(x,'small',l);node(x,'b',v)})}
function jump(p,l,id){button(p,l,()=>go(id))}
