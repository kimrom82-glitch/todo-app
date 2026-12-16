# AIFFEL Campus Agent Code Review Templete
- 개발자 : 김찬슬
- 리뷰어 : 지수현

# ART(Agent Review Template)
- [x] **1. 원하는 기능이 의도한 대로 동작하나요?**
  - PRD의 기능(할 일 CRUD, 우선순위·태그·검색, 계획/실제 시간표, 이행률, 로그인)이 모두 구현되어 있다.
  - 리뷰어 실행: 서버를 켜고 로그인 화면이 뜨는 것까지 확인했다. (그림 1)
  - 로그인 뒤 기능은 개발자 캡처로 확인했다. (그림 5~8, 리뷰어 환경에 Supabase가 없음)

| 그림 1. 리뷰어 실행: 로그인 화면 | 그림 5. 개발자 캡처: 할 일 (우선순위별 칸) |
|---|---|
| ![로그인 화면](Review_fig/01-login.png) | ![할 일 화면](Review_fig/05-dev-todos.png) |

| 그림 6. 개발자 캡처: 서버 재시작 후에도 데이터 유지 | 그림 7. 개발자 캡처: 실제 시간표 |
|---|---|
| ![재시작 후 유지](Review_fig/06-dev-supabase-restart.jpg) | ![실제 시간표](Review_fig/07-dev-actual.png) |

| 그림 8. 개발자 캡처: 주간·월간 이행률 |
|---|
| ![이행률](Review_fig/08-dev-stats.png) |

- [x] **2. 보안 검토를 수행했나요?**
  - 하드코딩: 키는 `.env`에만 있고 git 기록에도 유출된 적이 없다. secret 키를 넣으면 서버가 시작하지 않는다. (그림 2, 4)
  - 입력·접근: 로그인 없이 부르면 401, 다른 사이트에서 요청하면 403, JSON이 아니면 415로 막힌다. 잘못된 입력은 400으로 거부한다. 모든 표에 RLS를 켰다. (그림 3)
  - 의존성: 실행 의존성이 2개뿐이고 `npm audit` 결과 취약점이 0건이다. (그림 4)

| 그림 2. 서버 시작 시 키 검사 | 그림 3. API 보안 응답 |
|---|---|
| ![키 검사](Review_fig/02-key-check.png) | ![API 보안 응답](Review_fig/03-api-security.png) |

| 그림 4. 비밀값 유출·의존성 점검 |
|---|
| ![비밀값 점검](Review_fig/04-secret-scan.png) |

- [x] **3. 에러가 난 부분을 디버깅하여 "문제를 해결한 기록"을 남겼나요?**
  - 커밋 `d09905a`에 "null" 글자 버그의 원인(`replaceChildren`에 `null`을 넘김)과 수정 내용이 남아 있다.
  - SQLite에서 Supabase로 바꾼 과정과 RLS 확인 결과가 커밋과 README "확인 기록"에 남아 있다.
  - 다만 README에 적힌 테스트 25개의 코드는 저장소에 없다.


# 참고 링크 및 코드 개선

## 1.리뷰 시 참고한 링크가 있다면 링크와 간략한 설명을 첨부합니다.
- [Supabase: Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
  - `schema.sql`의 RLS 정책(`user_id = auth.uid()`, `(select auth.uid())` 쓰는 방식)이 공식 권장 방식과 맞는지 확인할 때 참고했다.
- [Supabase: API Keys](https://supabase.com/docs/guides/api/api-keys)
  - publishable 키와 secret(`service_role`) 키의 차이, 그리고 secret 키를 막는 이유를 확인할 때 참고했다.
- [OWASP: Cross-Site Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
  - CSRF 방어(Origin 확인, JSON 요청만 허용, SameSite 쿠키)를 확인할 때 참고했다.
- [MDN: Element.replaceChildren()](https://developer.mozilla.org/en-US/docs/Web/API/Element/replaceChildren)
  - 커밋 `d09905a`의 "null" 글자 버그 원인 설명이 맞는지 확인할 때 참고했다.
  - 인자가 Node가 아니면 문자열로 바꿔 넣는다.

## 2.리뷰를 통해 개선을 제안할 부분이 있다면 내용과 간략한 설명을 첨부합니다.
> 아래 내용은 리뷰어가 코드를 읽고 판단한 것이다. 리뷰어 환경에 Supabase가 없어서 실제로 재현해 보지는 않았다.

**1) 테스트 코드를 저장소에 넣기**
- README "확인 기록"에 "로컬 Postgres(PGlite)에서 두 사용자로 RLS 시험, 테스트 25개 통과"라고 적혀 있다. 그런데 테스트 코드는 저장소에 없다.
- 테스트를 `test/` 폴더와 `npm test` 명령으로 함께 올리면, 리뷰어나 나중의 개발자가 RLS가 정말 막히는지 직접 다시 확인할 수 있다.

**2) 할 일 추가 버튼을 두 번 누르면 같은 할 일이 두 개 저장될 수 있음**
- 할 일 추가 코드(`public/app.js` 482~509행)의 흐름:
  - 버튼을 누르면 바로 서버에 저장 요청을 보낸다.
  - 응답이 온 뒤에야 입력칸을 비운다.
  - 그동안 버튼을 막아 두지 않는다.
- 그래서 응답이 오기 전에 한 번 더 누르면(더블클릭이나 Enter 두 번) 같은 제목으로 요청이 한 번 더 가서 할 일이 중복으로 저장될 수 있다.
- 서버가 Supabase까지 다녀오는 시간이 있어서 생각보다 일어나기 쉽다.
- 로그인 버튼은 누르는 동안 막아 두므로(`public/app.js` 91행), 할 일 추가 버튼도 같은 방식으로 막을 것을 제안한다.
  ```js
  const btn = e.submitter;      // 누른 "할 일 추가" 버튼
  btn.disabled = true;
  try { /* 저장 */ } finally { btn.disabled = false; }
  ```

**3) 검색·태그 필터를 DB에서 하기**
- `GET /api/todos`(`server/index.js` 292~311행)는 할 일을 전부 가져온 뒤 서버의 JavaScript로 검색어와 태그를 거른다.
- 개인용인 지금 규모에서는 문제없다. 다만 할 일이 많아지면 매번 전부 가져오느라 느려진다.
- Supabase 쿼리에서 거르면(`ilike` 등) 필요한 행만 받아 올 수 있다.


# 총평
- 화면 디자인이 깔끔하고 보기 좋다.
  - 우선순위를 색으로 나눈 칸, 원형 시간표, 달력 모양의 월간 이행률처럼 정보를 한눈에 알아보기 쉽게 잘 만들었다.
  - 로그인 화면부터 할 일·시간표·이행률 화면까지 색과 모양이 통일되어 있다.
- 보안도 잘 챙겼다.
  - secret 키를 넣으면 서버가 멈추게 했다.
  - 모든 표에 RLS를 켰다.
  - 토큰을 httpOnly 쿠키에 보관하고, CSRF도 막았다.
  - 리뷰어가 직접 시험한 항목은 모두 의도대로 막혔다.
- PRD, README, 커밋 메시지에 무엇을 왜 바꿨는지와 확인 결과가 잘 남아 있어 리뷰하기 쉬웠다.
- 테스트 코드를 저장소에 함께 올리고, 할 일 추가 버튼의 중복 저장만 막으면 더 완성도 높은 앱이 될 것 같다.
