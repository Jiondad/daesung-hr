// ERP E_DILIG approved request types. The API independently validates the codebook.
// Values remain the established internal attendance labels; the ERP code is assigned server-side.
const attendanceKinds=Object.freeze([
  {
    "code": "02",
    "kind": "연차휴가",
    "label": "연차휴가",
    "unit": 1
  },
  {
    "code": "03",
    "kind": "보건휴가",
    "label": "보건휴가",
    "unit": 1
  },
  {
    "code": "06",
    "kind": "산재병가",
    "label": "산재병가",
    "unit": 1
  },
  {
    "code": "07",
    "kind": "유급휴가",
    "label": "유급휴가",
    "unit": 1
  },
  {
    "code": "08",
    "kind": "무급휴가",
    "label": "무급휴가",
    "unit": 1
  },
  {
    "code": "09",
    "kind": "사외근무",
    "label": "사외근무",
    "unit": 1
  },
  {
    "code": "13",
    "kind": "교육/훈련",
    "label": "교육/훈련",
    "unit": 1
  },
  {
    "code": "14",
    "kind": "휴직",
    "label": "휴직",
    "unit": 1
  },
  {
    "code": "15",
    "kind": "병가",
    "label": "병가",
    "unit": 1
  },
  {
    "code": "17",
    "kind": "오전 반차",
    "label": "반차휴가 (오전)",
    "unit": 0.5
  },
  {
    "code": "17",
    "kind": "오후 반차",
    "label": "반차휴가 (오후)",
    "unit": 0.5
  },
  {
    "code": "19",
    "kind": "육아휴직",
    "label": "육아휴직",
    "unit": 1
  },
  {
    "code": "20",
    "kind": "출산유급",
    "label": "출산유급",
    "unit": 1
  },
  {
    "code": "22",
    "kind": "반반차",
    "label": "반반차",
    "unit": 0.25
  }
]);
const attendanceKindUnit=kind=>attendanceKinds.find(item=>item.kind===kind)?.unit??1;
