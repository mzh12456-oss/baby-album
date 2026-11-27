// 우리 아기 성장기록 사이트 설정
// 이 파일만 고치면 이메일, 이름, 생일을 바꿀 수 있어요.
window.APP_CONFIG = {
  // 구글 클라우드 콘솔 > API 및 서비스 > 사용자 인증 정보 > OAuth 2.0 클라이언트 ID
  CLIENT_ID: '372487624144-usnvvqnpv8drk78crrs79uuadg82l9je.apps.googleusercontent.com',

  // 로그인할 수 있는 두 계정 (이메일을 SHA-256으로 바꾼 값이라 공개돼도 주소를 알 수 없어요)
  OWNER_HASH: 'cf3a41f9a7afcd7a82d170987e50ea35b392709e6108ac34fadbe49df1fb317f',   // 아빠: 드라이브 폴더와 가족 캘린더의 주인
  PARTNER_HASH: 'cecc37ca20f0e6d50b13422162fbfc3ff5590a55ab6559259f808ef9786580f8', // 엄마: 폴더와 캘린더를 공유받아요

  TITLE: '찬빈이네',
  BABY_NAME: '우리 아기',
  BIRTHDAY: '2026-06-04',

  FOLDER_NAME: '우리아기 성장기록',
  CALENDAR_NAME: '우리 가족 일정'
};
