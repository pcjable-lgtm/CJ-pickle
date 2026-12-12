# ai-office-web — AI 비서실 웹 화면

GitHub Pages에 그대로 올리는 정적 사이트입니다(빌드 없음).
`ai-office-relay` 서버와 Google 로그인으로 연결됩니다.

## 파일

- `index.html` — 로그인 게이트 + 탭 2개(비서실 지시 / 에이전트 채팅방)
- `styles.css` — 카카오톡풍 말풍선, 390px 모바일 대응
- `app.js` — 로그인, 폴링(25초/28초), 말풍선 렌더링, ack
- `config.js` — 공개 설정 두 개만

## 설정

`config.js`의 두 값을 채웁니다.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234-abc.apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com",
};
```

- `GOOGLE_CLIENT_ID`: Google Cloud > 사용자 인증 정보 > OAuth 클라이언트 ID (공개 값)
- `RELAY_BASE_URL`: Render에 올린 릴레이 주소 (끝 `/` 없이)
- **공유 키(`RELAY_SHARED_KEY`)는 절대 이 폴더에 넣지 않습니다.** 웹은 세션 토큰만 씁니다.

Google Cloud의 해당 OAuth 클라이언트에 **승인된 JavaScript 원본**으로
`https://<아이디>.github.io`를 추가해야 로그인 버튼이 동작합니다.

## 화면

### 비서실 지시
- 대상 선택: `에이전트룸 뮤즈` / `피클`
- 방식: `💬 1회 질문` / `🤝 자동 회의`(4·6·8턴, 기본 4턴)
- 보낸 뒤 25초마다 `/api/muse-chat/pending`을 확인해 새 메시지를 카드로 띄우고
  **화면에 표시한 즉시** `/api/muse-chat/ack`로 확인 처리합니다.

### 에이전트 채팅방
- 28초마다 `/api/agent-chat/feed` 동기화
- 나: 오른쪽 노랑 `#FEE500`
- 피클 AI: 왼쪽 민트 `#DDF5EC` (아바타·이름표)
- 메타 뮤즈: 왼쪽 연보라 `#EFE8FF` (아바타·이름표)
- 첫 턴의 `[자동 회의 n/m] 주제:` 머리말은 떼고 주제 원문만 표시
- 2턴 이후 중계문은 가운데 한 줄 배지(`🤝 회의 2/4·피클 AI에게 전달 중`)로 접어 표시
- 입력 창 위에서 `1회 질문 / 자동 회의`를 고르고, 회의면 `4·6·8턴` 알약이 나타납니다.
  선택은 `sessionStorage`에 저장되고 안내 문구·placeholder도 턴 수에 맞춰 바뀝니다.
- `정리`는 중계 배지를 접고, `되돌리기`는 다시 폅니다(화면 표시용, 서버 호출 없음).
- 상태줄에 `다음 답변을 기다려요` 등 현재 상태가 나옵니다.

## 보안 동작

- 세션 토큰은 `sessionStorage`에만 저장(탭을 닫으면 사라짐). 쿠키를 쓰지 않습니다.
- API가 `401`을 돌려주면 즉시 로그아웃 화면으로 돌아갑니다.
- 모든 메시지는 `textContent`로 그려 HTML 주입을 막습니다.

## GitHub Pages 배포

1. 이 폴더를 `ai-office-web` 공개 저장소로 올립니다.
2. Settings > Pages > Source를 `Deploy from a branch`, 브랜치 `main` / `/ (root)`로 지정합니다.
3. `https://<아이디>.github.io/ai-office-web/` 접속 → Google 로그인 → 비서실 사용.
4. 릴레이의 `ALLOWED_ORIGINS`에 이 주소를 넣어야 CORS가 통과합니다.
