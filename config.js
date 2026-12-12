/* AI 비서실 웹 — 공개 설정만 둡니다. 비밀값(공유 키 등)은 절대 넣지 마세요.
 *
 * GOOGLE_CLIENT_ID : Google Cloud > OAuth 클라이언트 ID (공개 값)
 * RELAY_BASE_URL   : Render에 올린 ai-office-relay 주소 (끝에 / 없이)
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "880319501892-7u10f3rvp8k3ebsec7nmiisds9rsird1.apps.googleusercontent.com",
  RELAY_BASE_URL: "https://cj-pickle2.onrender.com",

  // 폴링 주기 (밀리초). 비워 두면 25초 / 28초가 쓰입니다.
  ORDER_POLL_MS: 25000,
  FEED_POLL_MS: 28000,
};
