function render_news({pr,myDocs,waiting,bal,eligible,w}){

 const p=panel('공지 게시판');const search=field(p,'공지 검색','input');search.type='search';search.value=pr.query;const list=node(p,'div','');const paint=()=>{list.replaceChildren();newsItems.forEach(([cat,title,body],i)=>{if(!(cat+title+body).includes(pr.query))return;const d=node(list,'details','');d.open=pr.open===i;node(d,'summary',cat+' · '+title);node(d,'p',body);button(d,pr.read.includes(i)?'확인 완료':'공지 확인',()=>{if(!pr.read.includes(i))pr.read.push(i);pr.open=i;draw()})});if(!list.children.length)node(list,'p','검색 결과가 없습니다.')};search.oninput=()=>{pr.query=search.value;paint()};paint();return
 
}
