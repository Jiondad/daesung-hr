// Department is the highest sorting key. The employee queries already sort by
// rank, promotion date, original hire date, and employee number (nulls last).
// A stable department sort retains that existing seniority order within each department.
const employeeDepartmentPriority=new Map(['임원','관리팀','영업팀','생산팀'].map((name,index)=>[name,index]));
function compareEmployeeDepartments(a,b){
  const normalize=value=>String(value??'').trim().replace(/\s+/g,'');
  const x=normalize(a),y=normalize(b);
  const rank=name=>!name||name==='미지정'?5:employeeDepartmentPriority.get(name)??4;
  return rank(x)-rank(y)||x.localeCompare(y,'ko');
}
function orderEmployeeDepartments(departments){
  return [...departments].sort((a,b)=>compareEmployeeDepartments(a.name,b.name));
}
function orderEmployeesByDepartment(employees,departmentName){
  return [...employees].sort((a,b)=>compareEmployeeDepartments(departmentName(a),departmentName(b)));
}
function employeeDepartmentLookup(departments){
  const lookup=new Map(departments.map(d=>[d.id,d.name]));
  return employee=>lookup.get(employee.department_id)??'미지정';
}
async function employeeDepartments(){
  return orderEmployeeDepartments(await list('departments','select=id,name&order=name'));
}
