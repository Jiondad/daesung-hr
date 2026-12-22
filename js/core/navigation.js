const menus=[['dashboard','마이홈'],['leave','연차현황'],['attendance','근태현황'],['apply','근태신청'],['inbox','전자결재함'],['plan','사용촉진·계획'],['pay','급여명세서'],['cert','제증명서'],['news','인사공지'],['alerts','알림센터'],['prefs','개인설정'],['staff','임직원정보 관리']];
let page='dashboard';
const records=new Map();
function profile(){if(!records.has(state.me))records.set(state.me,{read:[],certs:[],plans:[],submitted:false,month:'2026-12',query:''});return records.get(state.me)}
const newsItems=[['연차','연차 사용계획 등록 안내','마이홈의 사용촉진·계획에서 개인별 통지 일수를 확인하고 사용 예정일을 등록하세요.'],['급여','12월 급여명세서 조회 안내','급여명세서에서 지급월별 지급·공제 내역을 확인하고 인쇄할 수 있습니다.'],['인사','임직원 인사정보 확인 안내','개인설정에서 사번과 소속 정보를 확인해 주세요.']];
